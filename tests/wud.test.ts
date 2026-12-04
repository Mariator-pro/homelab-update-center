import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readToken, releaseLink, toServices, wudClient } from '../src/core/wud.ts';

// Shapes after openapi.yaml of WUD 9.8.0.
const containers = [
  { name: 'gitea', watcher: 'local', labels: { 'com.docker.compose.service': 'gitea' }, updateAvailable: true, updateKind: { kind: 'tag', localValue: '1.25.1', remoteValue: '1.25.2' }, link: 'https://github.com/go-gitea/gitea/releases/tag/v1.25.2' },
  { name: 'docker-uptime-kuma-1', watcher: 'docker2', labels: { 'com.docker.compose.service': 'uptime-kuma' }, updateAvailable: true, updateKind: { kind: 'digest' } },
  { name: 'homepage', watcher: 'local', updateAvailable: false, updateKind: { kind: 'unknown' } },
];

describe('new versions from What’s Up Docker', () => {
  it('maps containers to compose services', () => {
    expect(toServices(containers)).toEqual({
      gitea: { kind: 'version', to: '1.25.2', link: 'https://github.com/go-gitea/gitea/releases/tag/v1.25.2' },
      'uptime-kuma': { kind: 'image' },
      homepage: { kind: 'current' },
    });
  });

  it('derives the release notes from the image when the label gives no https link', () => {
    const at = (url: string, name: string, link?: string) => releaseLink({ link, image: { name, registry: { url } } });
    expect(at('https://ghcr.io/v2', 'go-gitea/gitea', 'https://gitea.com/changes')).toBe('https://gitea.com/changes');
    expect(at('https://ghcr.io/v2', 'netalertx/netalertx', 'http://example.com')).toBe('https://github.com/netalertx/netalertx/releases');
    expect(at('https://lscr.io/v2', 'linuxserver/sonarr')).toBe('https://github.com/linuxserver/docker-sonarr/releases');
    expect(at('https://registry-1.docker.io/v2', 'louislam/uptime-kuma')).toBe('https://hub.docker.com/r/louislam/uptime-kuma/tags');
    expect(at('https://registry-1.docker.io/v2', 'library/nginx')).toBe('https://hub.docker.com/_/nginx/tags');
    expect(at('registry-1.docker.io', 'nginx')).toBe('https://hub.docker.com/_/nginx/tags');
    expect(at('https://quay.io/v2', 'prometheus/node-exporter')).toBeUndefined();
    expect(releaseLink({})).toBeUndefined();
  });

  it('links a new tag to its own release', () => {
    const at = (url: string, name: string, link?: string) => releaseLink({ link, image: { name, registry: { url } } }, 'v1.2.0');
    expect(at('https://ghcr.io/v2', 'gethomepage/homepage')).toBe('https://github.com/gethomepage/homepage/releases/tag/v1.2.0');
    expect(at('https://lscr.io/v2', 'linuxserver/sonarr')).toBe('https://github.com/linuxserver/docker-sonarr/releases/tag/v1.2.0');
    expect(at('https://registry-1.docker.io/v2', 'louislam/uptime-kuma')).toBe('https://hub.docker.com/r/louislam/uptime-kuma/tags?name=v1.2.0');
    expect(at('https://registry-1.docker.io/v2', 'nginx')).toBe('https://hub.docker.com/_/nginx/tags?name=v1.2.0');
    expect(at('https://ghcr.io/v2', 'go-gitea/gitea', 'https://gitea.com/changes')).toBe('https://gitea.com/changes');
    expect(toServices([{ name: 'npm', watcher: 'local', image: { name: 'jc21/nginx-proxy-manager', registry: { url: 'https://registry-1.docker.io/v2' }, tag: { value: 'latest' } } }])).toEqual({
      npm: { kind: 'current', installedLink: 'https://hub.docker.com/r/jc21/nginx-proxy-manager/tags' },
    });
    expect(toServices([{ name: 'gitea', watcher: 'local', image: { name: 'go-gitea/gitea', registry: { url: 'https://ghcr.io/v2' }, tag: { value: '1.25.1' } } }])).toEqual({
      gitea: { kind: 'current', installedLink: 'https://github.com/go-gitea/gitea/releases/tag/v1.25.1' },
    });
    expect(toServices([{ name: 'homepage', watcher: 'local', image: { name: 'gethomepage/homepage', registry: { url: 'https://ghcr.io/v2' } }, updateAvailable: true, updateKind: { kind: 'tag', remoteValue: 'v1.2.0' } }])).toEqual({
      homepage: { kind: 'version', to: 'v1.2.0', link: 'https://github.com/gethomepage/homepage/releases/tag/v1.2.0', installedLink: 'https://github.com/gethomepage/homepage/releases' },
    });
  });

  it('says so without a token, without asking', async () => {
    expect(await wudClient(undefined, 'http://127.0.0.1:1')('local')).toEqual({ error: 'noToken' });
  });

  it('sends the token as Bearer header, asks per watcher and tells a refusal apart', async () => {
    const seen: { auth?: string; url?: string }[] = [];
    const server = createServer((req, res) => {
      seen.push({ auth: req.headers.authorization, url: req.url });
      if (req.headers.authorization !== 'Bearer gut') return void res.writeHead(401).end();
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(containers.slice(0, 1)));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      expect(await wudClient('gut', base)('local')).toEqual({ services: { gitea: expect.objectContaining({ kind: 'version' }) } });
      expect(seen[0]).toEqual({ auth: 'Bearer gut', url: '/api/containers?watcher=local' });
      expect(await wudClient('falsch', base)('local')).toEqual({ error: 'refused' });
    } finally {
      server.close();
    }
  });

  it('reports an unreachable server', async () => {
    expect(await wudClient('gut', 'http://127.0.0.1:1')('local')).toEqual({ error: 'unreachable' });
  });
});

// A stand-in for PowerShell that prints the file it was handed through the environment; a shell script, so it runs
// only on macOS and Linux (the release build runs the tests on Windows too).
describe.skipIf(process.platform === 'win32')('token on Windows', () => {
  it('hands the file to PowerShell through the environment and reads the token from stdout', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uc-token-'));
    const bin = join(dir, 'fake-powershell');
    await writeFile(bin, '#!/bin/sh\necho "token-for $UC_TOKEN_FILE"\n');
    await chmod(bin, 0o755);
    expect(await readToken('C:\\data\\wud-token.dpapi', 'win32', bin)).toBe('token-for C:\\data\\wud-token.dpapi');
  });

  it('has no token when PowerShell fails', async () => {
    expect(await readToken('missing', 'win32', 'false')).toBeUndefined();
  });
});
