// New container versions from What's Up Docker (ADR 0009): read-only token, kept in memory only. On the Mac it
// comes from the keychain, on Windows from a file in the data folder encrypted for this user with DPAPI (ADR 0020).
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { paths, SYSTEM32 } from './paths.ts';
import type { NewVersion, WudAnswer, WudWatchersView } from '../server/api.ts';

const KEYCHAIN = ['find-generic-password', '-s', 'update-center-wud', '-a', 'update-center', '-w'];

// The file comes in through the environment, so no path is on the command line of PowerShell.
const DPAPI = ['-NoProfile', '-NonInteractive', '-Command', "[Net.NetworkCredential]::new('', (Get-Content -Raw -LiteralPath $env:UC_TOKEN_FILE | ConvertTo-SecureString)).Password"];

// The token comes back on stdout of the child, never on a command line. Missing or unreadable: no token.
export function readToken(file = paths().wudToken, platform = process.platform, bin?: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const done = (err: unknown, stdout: string) => resolve(err ? undefined : stdout.trim() || undefined);
    if (platform === 'win32') execFile(bin ?? join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), DPAPI, { env: { ...process.env, UC_TOKEN_FILE: file } }, done);
    else execFile(bin ?? 'security', KEYCHAIN, done);
  });
}

// The fields of GET /api/containers the app reads (openapi.yaml and app/model/container.ts of WUD 9.8.0).
interface WudContainer {
  name: string;
  watcher: string;
  changelogUrl?: string; // of the running version: from the label wud.link.changelog, else the releases of the source repo
  labels?: Record<string, string>;
  image?: { name?: string; registry?: { url?: string }; tag?: { value?: string } }; // registry.url like https://ghcr.io/v2
  updateAvailable?: boolean;
  updateKind?: { kind?: string; remoteValue?: string };
  result?: { tag?: string; changelogUrl?: string }; // changelogUrl of the new version, only with the label
}

// Docker Hub under the names the registry goes by.
const HUB = new Set(['registry-1.docker.io', 'docker.io', 'index.docker.io', 'registry.hub.docker.com']);

const CHANGELOG_LABEL = 'wud.link.changelog';

// Release notes: the label wud.link.changelog if it gives an https link, else a page derived from the image. With a new
// tag, the page of that release on GitHub (with a v in front of a tag that starts with a digit) or the tag list on
// Docker Hub filtered to it. Outside ghcr.io and lscr.io the release page What's Up Docker found itself goes first, for
// example from the label org.opencontainers.image.source of the image. Anything else gets no link.
// changelog: changelogUrl of What's Up Docker for that version. Its field link is no use, it may lead to the docs.
export function releaseLink(c: Pick<WudContainer, 'image' | 'labels'>, tag?: string, changelog?: string): string | undefined {
  const known = changelog && URL.parse(changelog)?.protocol === 'https:' ? changelog : undefined;
  if (known && c.labels?.[CHANGELOG_LABEL]) return known;
  const name = c.image?.name;
  const url = c.image?.registry?.url;
  if (!name || !url) return undefined;
  const host = URL.parse(url.includes('://') ? url : `https://${url}`)?.hostname;
  const parts = name.split('/');
  // GitHub releases mostly carry a v that image tags leave out (NetAlertX 26.11.1, release v26.11.1)
  const release = tag ? `/tag/${encodeURIComponent(/^\d/.test(tag) ? `v${tag}` : tag)}` : '';
  const filter = tag ? `?name=${encodeURIComponent(tag)}` : '';
  if (host === 'ghcr.io' && parts.length === 2) return `https://github.com/${name}/releases${release}`;
  if (host === 'lscr.io' && parts.length === 2 && parts[0] === 'linuxserver')
    return `https://github.com/linuxserver/docker-${parts[1]}/releases${release}`;
  if (known) return known;
  if (host && HUB.has(host)) {
    if (parts.length === 1 || (parts.length === 2 && parts[0] === 'library'))
      return `https://hub.docker.com/_/${parts.at(-1)}/tags${filter}`;
    if (parts.length === 2) return `https://hub.docker.com/r/${name}/tags${filter}`;
  }
  return undefined;
}

// Service name: the compose label, else the container name.
export function toServices(containers: WudContainer[]): Record<string, NewVersion> {
  const out: Record<string, NewVersion> = {};
  for (const c of containers) {
    const service = c.labels?.['com.docker.compose.service'] ?? c.name;
    const kind = c.updateKind?.kind;
    const to = c.updateKind?.remoteValue ?? c.result?.tag;
    const url = releaseLink(c, kind === 'tag' ? to : undefined, c.result?.changelogUrl ?? c.changelogUrl);
    const link = url ? { link: url } : {};
    // The running tag: its own release only if it reads as a version, for "latest" or "2" the page of all releases.
    const tag = c.image?.tag?.value;
    const installedUrl = releaseLink(c, tag && /^v?\d+\.\d+/.test(tag) ? tag : undefined, c.changelogUrl);
    const installed = installedUrl ? { installedLink: installedUrl } : {};
    if (!c.updateAvailable) out[service] = { kind: 'current', ...installed };
    else if (kind === 'tag' && to) out[service] = { kind: 'version', to, ...link, ...installed };
    else out[service] = { kind: 'image', ...link, ...installed };
  }
  return out;
}

// The watchers What's Up Docker knows, for the assistant to offer per Docker VM.
export async function wudWatchers(token: string | undefined, base: string): Promise<WudWatchersView> {
  if (!token) return { error: 'noToken' };
  let res: Response;
  try {
    res = await fetch(`${base}/api/containers`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  } catch {
    return { error: 'unreachable' };
  }
  if (res.status === 401 || res.status === 403) return { error: 'refused' };
  if (!res.ok) return { error: 'unreachable' };
  try {
    const containers = (await res.json()) as WudContainer[];
    return { watchers: [...new Set(containers.map((c) => c.watcher))].filter((w) => typeof w === 'string').sort() };
  } catch {
    return { error: 'unreachable' };
  }
}

export function wudClient(token: string | undefined, base: string) {
  return async (watcher: string): Promise<WudAnswer> => {
    if (!token) return { error: 'noToken' };
    let res: Response;
    try {
      res = await fetch(`${base}/api/containers?watcher=${encodeURIComponent(watcher)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return { error: 'unreachable' };
    }
    if (res.status === 401 || res.status === 403) return { error: 'refused' };
    if (!res.ok) return { error: 'unreachable' };
    try {
      return { services: toServices((await res.json()) as WudContainer[]) };
    } catch {
      return { error: 'unreachable' };
    }
  };
}
