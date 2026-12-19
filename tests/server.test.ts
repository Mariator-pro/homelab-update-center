import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import { ensureRoot, paths, type Paths } from '../src/core/paths.ts';
import type { RunResult } from '../src/core/ssh.ts';
import { TOKEN_HEADER, type AppUpdateView, type SetupCheckView, type SetupView, type StateView } from '../src/server/api.ts';
import { packageSum, SECURITY_HEADERS, startServer, type RunningServer } from '../src/server/server.ts';

// never the keychain of this computer
const noToken = async () => undefined;
const CONFIG = parseConfig(readFileSync(join(import.meta.dirname, 'fixtures', 'systems.json'), 'utf8'));

// A request with any Host header (fetch does not let a test set it).
function call(url: string, o: { host?: string; headers?: Record<string, string>; method?: string; body?: unknown } = {}) {
  const u = new URL(url);
  return new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: u.port, path: u.pathname + u.search, method: o.method ?? 'GET', headers: { host: o.host ?? `localhost:${u.port}`, ...o.headers } },
      (res) => {
        let text = '';
        res.on('data', (c: Buffer) => (text += c.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
      },
    );
    req.on('error', reject);
    req.end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
}

let dir: string;
let p: Paths;
let server: RunningServer;
let opened: string[];
const fakeRun = async (_s: unknown, command: string, onLine: (l: string) => void): Promise<RunResult> => {
  const output = command === 'pruefen' ? '== paketliste ==\napt-get update: ok\n== pakete ==\n== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein' : '';
  output.split('\n').forEach(onLine);
  return { code: 0, output };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'update-center-'));
  p = paths(join(dir, 'data'));
  await ensureRoot(p);
  opened = [];
  server = await startServer({ paths: p, config: CONFIG,
      readWudToken: noToken, port: 0, run: fakeRun, openFolder: (dir) => opened.push(dir) });
});

afterEach(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

describe('protection of the local server (ADR 0001)', () => {
  it('refuses another name in the Host header', async () => {
    const res = await call(`${server.url}/api/state`, { host: 'evil.example:80', headers: { [TOKEN_HEADER]: server.token } });
    expect(res.status).toBe(403);
  });

  it('refuses API requests without or with a wrong key', async () => {
    expect((await call(`${server.url}/api/state`)).status).toBe(403);
    expect((await call(`${server.url}/api/state`, { headers: { [TOKEN_HEADER]: 'falsch' } })).status).toBe(403);
    expect((await call(`${server.url}/api/events?token=falsch`)).status).toBe(403);
  });

  it('answers with the right key, under localhost and 127.0.0.1', async () => {
    for (const host of ['localhost', '127.0.0.1']) {
      const res = await call(`${server.url}/api/state`, { host, headers: { [TOKEN_HEADER]: server.token } });
      expect(res.status).toBe(200);
      expect((JSON.parse(res.text) as StateView).systems.map((s) => s.id)).toEqual(['pve', 'pbs', 'docker1', 'docker2']);
    }
  });

  it('sends the security headers with every answer, also refusals', async () => {
    for (const res of [await call(`${server.url}/api/state`), await call(`${server.url}/api/state`, { headers: { [TOKEN_HEADER]: server.token } })]) {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers[name.toLowerCase()]).toBe(value);
    }
  });

  it('keeps the key out of the address it is opened at, behind #', () => {
    expect(server.open).toBe(`${server.url}/#token=${server.token}`);
  });

  it.skipIf(process.platform === 'win32')('keeps the data folder for this user only', async () => {
    expect((await stat(p.root)).mode & 0o777).toBe(0o700);
  });
});

describe('prefs', () => {
  const post = (body: unknown) => call(`${server.url}/api/prefs`, { method: 'POST', headers: { [TOKEN_HEADER]: server.token, 'Content-Type': 'application/json' }, body });

  it('keeps light or dark for the next start and puts it into the page', async () => {
    expect(server.page('<head></head>')).toContain('content="{}"');
    expect((await post({ theme: 'dark' })).status).toBe(200);
    expect(JSON.parse(await readFile(p.settings, 'utf8')).ui).toEqual({ theme: 'dark' });
    await server.close();
    server = await startServer({ paths: p, config: CONFIG,
      readWudToken: noToken, port: 0, run: fakeRun });
    expect(server.page('<head></head>')).toContain('content="{&quot;theme&quot;:&quot;dark&quot;}"');
  });

  it('turns away an unknown theme', async () => {
    expect((await post({ theme: 'system' })).status).toBe(200);
    expect((await post({ theme: 'pink' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('keeps the language next to the theme', async () => {
    expect((await post({ theme: 'dark' })).status).toBe(200);
    expect((await post({ lang: 'en' })).status).toBe(200);
    expect(JSON.parse(await readFile(p.settings, 'utf8')).ui).toEqual({ theme: 'dark', lang: 'en' });
    expect((await post({ lang: 'english' })).status).toBe(400);
    expect((await post({ lang: ['de'] })).status).toBe(400);
  });

  it('keeps the collapsed sidebar next to the theme', async () => {
    expect((await post({ theme: 'light' })).status).toBe(200);
    expect((await post({ sidebarCollapsed: true })).status).toBe(200);
    expect(JSON.parse(await readFile(p.settings, 'utf8')).ui).toEqual({ theme: 'light', sidebarCollapsed: true });
    expect((await post({ sidebarCollapsed: false })).status).toBe(200);
    expect(JSON.parse(await readFile(p.settings, 'utf8')).ui).toEqual({ theme: 'light', sidebarCollapsed: false });
    expect((await post({ sidebarCollapsed: 'yes' })).status).toBe(400);
  });
});

describe('app update', () => {
  // a server with app updates as the desktop app gives it; install fails once on request
  const start = async (installable: boolean, fail = false) => {
    let changed = () => {};
    const view: AppUpdateView = { version: '9.0.0', url: 'https://example.com/v9.0.0', installable };
    const s = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: fakeRun,
      appUpdates: {
        view: () => view,
        onChange: (fn) => (changed = fn),
        install: async () => {
          if (fail) throw new Error('net::ERR_INTERNET_DISCONNECTED');
          view.percent = 50;
          changed();
          view.percent = undefined;
          view.restarting = true;
          changed();
        },
      },
    });
    const ask = async (path: string, method = 'GET') => {
      const r = await call(`${s.url}${path}`, { method, headers: { [TOKEN_HEADER]: s.token } });
      return { status: r.status, json: JSON.parse(r.text || 'null') as unknown };
    };
    return { s, ask };
  };

  it('shows a newer release and installs it where the app can', async () => {
    const { s, ask } = await start(true);
    try {
      expect(((await ask('/api/state')).json as StateView).appUpdate).toMatchObject({ version: '9.0.0', installable: true });
      expect((await ask('/api/app-update', 'POST')).status).toBe(200);
      expect(((await ask('/api/state')).json as StateView).appUpdate?.restarting).toBe(true);
    } finally {
      await s.close();
    }
  });

  it('only links to the download where the app cannot install it', async () => {
    const { s, ask } = await start(false);
    try {
      const r = await ask('/api/app-update', 'POST');
      expect(r.status).toBe(400);
      expect((r.json as { code: string }).code).toBe('invalidRequest');
    } finally {
      await s.close();
    }
  });

  it('reports a failed download as a code the interface translates', async () => {
    const { s, ask } = await start(true, true);
    try {
      const r = await ask('/api/app-update', 'POST');
      expect(r.status).toBe(502);
      expect((r.json as { code: string }).code).toBe('appUpdateFailed');
    } finally {
      await s.close();
    }
  });
});

describe('runs', () => {
  const run = (body: unknown) => call(`${server.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: server.token, 'Content-Type': 'application/json' }, body });

  it('refuses unknown systems and commands', async () => {
    expect((await run({ system: 'nas', command: 'pruefen' })).status).toBe(404);
    expect((await run({ system: 'pve', command: 'herunterfahren' })).status).toBe(400);
  });

  it('runs pruefen and keeps the result, without a run log', async () => {
    expect((await run({ system: 'pve', command: 'pruefen' })).status).toBe(200);
    let s: StateView['systems'][number] | undefined;
    for (let i = 0; i < 50 && !s?.lastRun; i++) {
      await new Promise((r) => setTimeout(r, 20));
      s = (JSON.parse((await call(`${server.url}/api/state`, { headers: { [TOKEN_HEADER]: server.token } })).text) as StateView).systems[0];
    }
    expect(s?.check?.result.listUpdated).toBe(true);
    expect(s?.lastRun?.log).toBeUndefined();
    expect(await readdir(p.logs).catch(() => [])).toEqual([]);
  });
  it('checks every system on its own right after the start and marks it as automatic (ADR 0026)', async () => {
    const checked: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      autoCheck: true,
      run: async (s, command, onLine) => {
        checked.push(`${(s as { id: string }).id} ${command}`);
        return fakeRun(s, command, onLine);
      },
    });
    try {
      const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
      for (let i = 0; i < 50 && (await state()).systems.some((x) => !x.check); i++) await new Promise((r) => setTimeout(r, 20));
      const systems = (await state()).systems;
      expect(checked.sort()).toEqual(systems.map((x) => `${x.id} pruefen`).sort());
      expect(systems.every((x) => x.check && x.lastRun?.auto)).toBe(true);
    } finally {
      await other.close();
    }
  });

  it('asks What’s Up Docker on a Docker VM only, per watcher, and never hands the page a token', async () => {
    const asked: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: fakeRun,
      wud: async (watcher) => {
        asked.push(watcher);
        return { services: { gitea: { kind: 'version', to: '1.25.2' } } };
      },
    });
    try {
      const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
      for (const system of ['pve', 'docker2']) {
        await call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body: { system, command: 'pruefen' } });
      }
      for (let i = 0; i < 50 && (await state()).systems.some((x) => !x.lastRun && x.id !== 'pbs' && x.id !== 'docker1'); i++) await new Promise((r) => setTimeout(r, 20));
      const systems = (await state()).systems;
      expect(asked).toEqual(['netz']);
      expect(systems.find((x) => x.id === 'pve')?.versions).toBeUndefined();
      expect(systems.find((x) => x.id === 'docker2')?.versions?.services).toEqual({ gitea: { kind: 'version', to: '1.25.2' } });
    } finally {
      await other.close();
    }
  });

  it('keeps accepted findings of Lynis per system in lynis.json, also after a restart', async () => {
    const key = "NETW-2705|Couldn't find 2 responsive nameservers|";
    const accept = (url: string, tok: string, body: unknown) =>
      call(`${url}/api/lynis/accept`, { method: 'POST', headers: { [TOKEN_HEADER]: tok, 'Content-Type': 'application/json' }, body });
    const accepted = async (url: string, tok: string) =>
      (JSON.parse((await call(`${url}/api/state`, { headers: { [TOKEN_HEADER]: tok } })).text) as StateView).systems[0].lynisAccepted;
    expect((await accept(server.url, server.token, { system: 'nas', key, accept: true })).status).toBe(404);
    expect((await accept(server.url, server.token, { system: 'pve', key: 'rm -rf', accept: true })).status).toBe(400);
    expect((await accept(server.url, server.token, { system: 'pve', key, accept: 'yes' })).status).toBe(400);
    expect((await accept(server.url, server.token, { system: 'pve', key, accept: true })).status).toBe(200);
    expect(Object.keys((await accepted(server.url, server.token)) ?? {})).toEqual([key]);
    const again = await startServer({ paths: p, config: CONFIG, readWudToken: noToken, port: 0, run: fakeRun });
    try {
      expect(Object.keys((await accepted(again.url, again.token)) ?? {})).toEqual([key]);
      expect((await accept(again.url, again.token, { system: 'pve', key, accept: false })).status).toBe(200);
      expect(await accepted(again.url, again.token)).toBeUndefined();
      expect(JSON.parse(await readFile(p.lynis, 'utf8'))).toEqual({ accepted: {} });
    } finally {
      await again.close();
    }
  });

  it('runs Lynis without a run log, then checks again', async () => {
    const requests: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output = request === 'pruefen' ? '== kernel ==\nlaufend=1\ninstalliert=1\n== lynis ==\ninstalliert=ja\nlaeuft=nein\nende=2026-12-18T12:00:00+01:00\nhardening_index=64' : '== sicherheit ==';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
    });
    try {
      const r = await call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body: { system: 'pve', command: 'sicherheit' } });
      expect(r.status).toBe(200);
      for (let i = 0; i < 50 && requests.length < 2; i++) await new Promise((res) => setTimeout(res, 20));
      let s: StateView['systems'][number] | undefined;
      for (let i = 0; i < 50 && (!s?.check || s.running); i++) {
        await new Promise((res) => setTimeout(res, 20));
        s = (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[0];
      }
      expect(requests).toEqual(['sicherheit', 'pruefen']);
      expect(s?.check?.result.lynis?.report?.index).toBe(64);
      expect(await readdir(p.logs).catch(() => [])).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('updates one service with the version from the last check, then checks again', async () => {
    const requests: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output = request === 'pruefen' ? '== kernel ==\nlaufend=1\ninstalliert=1\n== container ==\nspeedtest\timage\trunning\tUp' : '';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
      wud: async () => ({ services: { speedtest: { kind: 'version', to: 'v1.15.1-ls182' } } }),
    });
    const post = (path: string, body: unknown) =>
      call(`${other.url}${path}`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const idle = async () => {
      for (let i = 0; i < 50; i++) {
        const s = (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[2];
        if (s.lastRun && !s.running) return s;
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    try {
      // nothing known yet: no update
      expect((await post('/api/update', { system: 'docker1', service: 'speedtest' })).status).toBe(400);
      await post('/api/run', { system: 'docker1', command: 'pruefen' });
      await idle();
      expect((await post('/api/update', { system: 'pve', service: 'speedtest' })).status).toBe(404);
      expect((await post('/api/update', { system: 'docker1', service: 'gitea' })).status).toBe(400);
      expect((await post('/api/run', { system: 'docker1', command: 'aktualisieren' })).status).toBe(400);
      expect((await post('/api/update', { system: 'docker1', service: 'speedtest' })).status).toBe(200);
      for (let i = 0; i < 50 && requests.length < 3; i++) await new Promise((r) => setTimeout(r, 20));
      await idle();
      expect(requests).toEqual(['pruefen', 'aktualisieren speedtest v1.15.1-ls182', 'pruefen']);
      const logs = await readdir(p.logs);
      expect(await Promise.all(logs.map((l) => readFile(join(p.logs, l), 'utf8')))).toContainEqual(expect.stringContaining('# aktualisieren speedtest v1.15.1-ls182 on docker'));
    } finally {
      await other.close();
    }
  });

  it('keeps the output of a failed update: no check afterwards, result kept for the service', async () => {
    const requests: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output =
          request === 'pruefen'
            ? '== kernel ==\nlaufend=1\ninstalliert=1\n== container ==\nspeedtest\timage\trunning\tUp'
            : '== dienst ==\n== pull ==\nError response from daemon: timeout awaiting response headers\nalte docker-compose.yml wiederhergestellt';
        output.split('\n').forEach(onLine);
        return { code: request === 'pruefen' ? 0 : 1, output };
      },
      wud: async () => ({ services: { speedtest: { kind: 'version', to: 'v1.15.1-ls182' } } }),
    });
    const post = (path: string, body: unknown) =>
      call(`${other.url}${path}`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const docker = async () => (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[2];
    try {
      await post('/api/run', { system: 'docker1', command: 'pruefen' });
      for (let i = 0; i < 50 && !(await docker()).lastRun; i++) await new Promise((r) => setTimeout(r, 20));
      await post('/api/update', { system: 'docker1', service: 'speedtest' });
      for (let i = 0; i < 50 && (await docker()).lastRun?.command !== 'aktualisieren'; i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 100));
      const s = await docker();
      expect(requests).toEqual(['pruefen', 'aktualisieren speedtest v1.15.1-ls182']);
      expect(s.lastRun).toMatchObject({ command: 'aktualisieren', code: 1, service: 'speedtest', version: 'v1.15.1-ls182', problem: { kind: 'updatePull', timeout: true } });
      expect(s.updates.speedtest).toEqual(s.lastRun);
      expect(s.output).toContain('alte docker-compose.yml wiederhergestellt');
    } finally {
      await other.close();
    }
  });

  it('applies only after a fresh dry run, then checks again', async () => {
    const requests: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output =
          request === 'probe'
            ? '== probe ==\nInst a [1] (2 x [all])\n== zusammenfassung ==\ninstallieren=1\nentfernen=0\n== sperre ==\nabbruch=nein'
            : request === 'ausfuehren'
              ? '== ergebnis ==\napt-exit=0\n== konfiguration ==\n== nachher ==\nglances=laeuft\n== kernel ==\nneustart=ja'
              : '== pakete ==\na/stable 2 all [upgradable from: 1]\n== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein\n== systemupdate ==\nlaeuft=nein';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const pve = async () => (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[0];
    const settle = async (n: number) => {
      for (let i = 0; i < 100 && (requests.length < n || (await pve()).running); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      expect((await post({ system: 'pve', command: 'ausfuehren' })).status).toBe(409); // no check
      await post({ system: 'pve', command: 'pruefen' });
      await settle(1);
      expect((await post({ system: 'pve', command: 'ausfuehren' })).status).toBe(409); // no dry run
      await post({ system: 'pve', command: 'probe' });
      await settle(2);
      expect((await post({ system: 'pve', command: 'ausfuehren' })).status).toBe(200);
      await settle(4);
      expect(requests).toEqual(['pruefen', 'probe', 'ausfuehren', 'pruefen']);
      const s = await pve();
      expect(s.apply?.result).toMatchObject({ aptExit: 0, rebootPending: true, checks: { glances: 'laeuft' } });
      expect(s.probe).toBeUndefined();
      expect((await post({ system: 'pve', command: 'ausfuehren' })).status).toBe(409); // the old dry run is gone
    } finally {
      await other.close();
    }
  });

  it('loads the changelogs only after a dry run and keeps them', async () => {
    const requests: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output =
          request === 'probe'
            ? '== probe ==\nInst sudo [1] (2 x [all])\n== zusammenfassung ==\ninstallieren=1\nentfernen=0\n== sperre ==\nabbruch=nein'
            : request === 'aenderungen'
              ? '== aenderungen sudo ==\npakete=sudo\nalt=1\nneu=2\n| sudo (2) trixie; urgency=medium'
              : '== pakete ==\nsudo/stable 2 all [upgradable from: 1]\n== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const pve = async () => (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[0];
    const settle = async (n: number) => {
      for (let i = 0; i < 100 && (requests.length < n || (await pve()).running); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      expect((await post({ system: 'pve', command: 'aenderungen' })).status).toBe(409); // no check
      await post({ system: 'pve', command: 'pruefen' });
      await settle(1);
      const refused = await post({ system: 'pve', command: 'aenderungen' });
      expect(refused.status).toBe(409);
      expect(JSON.parse(refused.text)).toMatchObject({ code: 'noChanges', error: 'noProbe' });
      await post({ system: 'pve', command: 'probe' });
      await settle(2);
      expect((await post({ system: 'pve', command: 'aenderungen' })).status).toBe(200);
      await settle(3);
      expect(requests).toEqual(['pruefen', 'probe', 'aenderungen']);
      expect((await pve()).changes?.list).toEqual([{ source: 'sudo', packages: ['sudo'], from: '1', to: '2', lines: ['sudo (2) trixie; urgency=medium'], unavailable: false, truncated: false }]);
    } finally {
      await other.close();
    }
  });

  it('removes old kernels only when the check allows it, then checks again', async () => {
    const requests: string[] = [];
    let list = 'paket=libfoo1';
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output = request === 'pruefen' ? `== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein\n== autoremove ==\n${list}` : '== kernel-entfernen ==\n== ergebnis ==\napt-exit=0';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const pve = async () => (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[0];
    const settle = async (n: number) => {
      for (let i = 0; i < 100 && (requests.length < n || (await pve()).running); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      expect((await post({ system: 'pve', command: 'kernel-entfernen' })).status).toBe(409); // no check
      await post({ system: 'pve', command: 'pruefen' });
      await settle(1);
      const refused = await post({ system: 'pve', command: 'kernel-entfernen' }); // not only kernels
      expect(refused.status).toBe(409);
      expect(JSON.parse(refused.text)).toEqual({ error: 'other', code: 'noCleanup' });
      list = 'paket=proxmox-kernel-7.0.14-28-pve-signed';
      await post({ system: 'pve', command: 'pruefen' });
      await settle(2);
      expect((await post({ system: 'docker1', command: 'kernel-entfernen' })).status).toBe(409); // not checked yet
      expect((await post({ system: 'pve', command: 'kernel-entfernen' })).status).toBe(200);
      await settle(4);
      expect(requests).toEqual(['pruefen', 'pruefen', 'kernel-entfernen', 'pruefen']);
    } finally {
      await other.close();
    }
  });

  it('removes other packages only as the list the page confirmed, with its sum, then checks again', async () => {
    const requests: string[] = [];
    const list = ['gsasl-common', 'libgsasl18'];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (_s, request, onLine) => {
        requests.push(request);
        const output = request === 'pruefen' ? `== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein\n== autoremove ==\n${list.map((x) => `paket=${x}`).join('\n')}` : '== pakete-entfernen ==\n== ergebnis ==\napt-exit=0';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const pve = async () => (JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView).systems[0];
    const settle = async (n: number) => {
      for (let i = 0; i < 100 && (requests.length < n || (await pve()).running); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      await post({ system: 'pve', command: 'pruefen' });
      await settle(1);
      for (const packages of [undefined, ['gsasl-common'], [...list, 'libfoo1']]) {
        const refused = await post({ system: 'pve', command: 'pakete-entfernen', packages });
        expect(refused.status).toBe(409);
        expect(JSON.parse(refused.text)).toEqual({ error: 'changed', code: 'noPackageCleanup' });
      }
      expect((await post({ system: 'pve', command: 'pakete-entfernen', packages: list })).status).toBe(200);
      await settle(3);
      expect(requests).toEqual(['pruefen', `pakete-entfernen ${packageSum(list)}`, 'pruefen']);
      expect(packageSum(list)).toBe(createHash('sha256').update('gsasl-common\nlibgsasl18\n').digest('hex').slice(0, 16));
    } finally {
      await other.close();
    }
  });

  it('waits after a reboot of pve only for the VMs on it, and reboots a Docker VM only when systems.json allows it', async () => {
    const config = parseConfig(
      JSON.stringify({
        systems: [
          { id: 'pve', name: 'pve', type: 'pve', host: '192.0.2.21', user: 'root' },
          { id: 'pve2', name: 'pve2', type: 'pve', host: '192.0.2.31', user: 'root' },
          { id: 'onpve', name: 'on pve', type: 'docker', host: '192.0.2.23', user: 'anna', pve: 'pve', vmid: '101' },
          { id: 'onpve2', name: 'on pve2', type: 'docker', host: '192.0.2.33', user: 'anna', pve: 'pve2', vmid: '101', rebootable: true },
          { id: 'alone', name: 'alone', type: 'docker', host: '192.0.2.40', user: 'anna' },
        ],
      }),
    );
    const pending = '== kernel ==\nlaufend=1\ninstalliert=2\nneustart=ja';
    const waited: string[] = [];
    let gone: () => void = () => {};
    const gate = new Promise<void>((r) => (gone = r));
    const other = await startServer({
      paths: p,
      config,
      port: 0,
      run: async (_sys, request, onLine) => {
        const output = request === 'pruefen' ? pending : 'neustart=geplant';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
      waitForHost: async (host) => {
        waited.push(host);
        await gate;
        return !['192.0.2.23', '192.0.2.33'].includes(host); // both Docker VMs do not come back
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
    const until = async (ok: () => Promise<boolean>) => {
      for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      for (const system of ['pve', 'onpve', 'onpve2']) await post({ system, command: 'pruefen' });
      // the check shows before the run is over (its log is still written), so wait for both
      await until(async () => (await state()).systems.filter((s) => s.check && !s.running).length === 3);
      expect((await post({ system: 'onpve', command: 'neustart' })).status).toBe(409);
      expect((await post({ system: 'pve', command: 'neustart' })).status).toBe(200);
      await until(async () => !!(await state()).systems.find((s) => s.id === 'onpve')?.rebooting);
      expect((await state()).systems.filter((s) => s.rebooting).map((s) => s.id)).toEqual(['pve', 'onpve']);
      // the VM says which pve it reboots with, pve itself not
      expect((await state()).systems.filter((s) => s.rebootingWith).map((s) => [s.id, s.rebootingWith])).toEqual([['onpve', 'pve']]);
      expect((await post({ system: 'onpve2', command: 'neustart' })).status).toBe(200);
      gone();
      await until(async () => (await state()).systems.every((s) => !s.running && !s.rebooting));
      expect(waited.sort()).toEqual(['192.0.2.21', '192.0.2.23', '192.0.2.33']);
      // not back: the VM of the rebooted pve most likely did not start, the Docker VM rebooted on its own did not come back
      const problems = (await state()).systems.map((s) => [s.id, s.lastRun?.problem?.kind, s.rebootingWith]);
      expect(problems.filter(([id]) => id === 'onpve' || id === 'onpve2')).toEqual([
        ['onpve', 'vmNotBack', undefined],
        ['onpve2', 'rebootTimeout', undefined],
      ]);
    } finally {
      await other.close();
    }
  });

  it('tells when the helper script on a system differs from the app’s', async () => {
    const helperFile = join(dir, 'update-center');
    await writeFile(helperFile, '#!/bin/bash\n');
    const own = createHash('sha256').update('#!/bin/bash\n').digest('hex').slice(0, 16);
    let reported = own;
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      helperFile,
      knownHost: async () => true,
      run: async (_s, request, onLine) => {
        const output =
          request === 'einrichtung-pruefen'
            ? `== system ==\nhelper=${reported}\n== einrichtung ==\ncheck=sudo status=ok need=required fix=none msg=ok`
            : `== system ==\nhelper=${reported}\n== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein`;
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
    });
    const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
    const check = async () => {
      const before = (await state()).systems[0].lastRun?.at;
      await call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body: { system: 'pve', command: 'pruefen' } });
      for (let i = 0; i < 50 && (await state()).systems[0].lastRun?.at === before; i++) await new Promise((r) => setTimeout(r, 20));
      return (await state()).systems[0].helperOutdated;
    };
    try {
      expect(await check()).toBe(false);
      reported = 'ffffffffffffffff';
      expect(await check()).toBe(true);
      // the check in the assistant, once the helper script is installed again, clears the note on the overview
      reported = own;
      const pve = { id: 'pve', name: 'Proxmox VE', type: 'pve', host: '192.0.2.21', user: 'root' };
      await call(`${other.url}/api/setup/check`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body: { system: pve } });
      expect((await state()).systems[0].helperOutdated).toBe(false);
    } finally {
      await other.close();
    }
  });

  it('checks a system for the assistant: host key first, then the check list with the app key', async () => {
    const asked: string[] = [];
    const helperFile = join(dir, 'update-center');
    await writeFile(helperFile, '#!/bin/bash\n');
    let helperLine = '';
    const other = await startServer({
      paths: p,
      port: 0,
      helperFile,
      keyFile: join(dir, 'no-key'),
      knownHost: async (host) => host === '192.0.2.23',
      run: async (sys, request) => {
        asked.push(`${request} ${sys.user}@${sys.host}`);
        return { code: 1, output: helperLine + '== einrichtung ==\ncheck=docker-group status=fail need=required fix=auto msg=anna is not in the group docker\ncheck=login-shell status=ok need=required fix=auto msg=bash' };
      },
    });
    const post = (path: string, body: unknown) => call(`${other.url}${path}`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const docker = { id: 'docker1', name: 'docker1', type: 'docker', host: '192.0.2.23', user: 'anna' };
    try {
      const setup = JSON.parse((await call(`${other.url}/api/setup`, { headers: { [TOKEN_HEADER]: other.token } })).text) as SetupView;
      expect(setup.keyExists).toBe(false);
      expect(setup.config).toBeUndefined();
      expect(JSON.parse((await post('/api/setup/check', { system: { ...docker, host: '192.0.2.99' } })).text)).toEqual({ knownHost: false });
      const res = JSON.parse((await post('/api/setup/check', { system: docker })).text) as SetupCheckView;
      expect(res.checks?.map((c) => `${c.id} ${c.status}`)).toEqual(['docker-group fail', 'login-shell ok']);
      expect(asked).toEqual(['einrichtung-pruefen anna@192.0.2.23']);
      expect(res.helperOutdated).toBe(true); // an older helper script reports no hash
      helperLine = `== system ==\nhelper=${createHash('sha256').update('#!/bin/bash\n').digest('hex').slice(0, 16)}\n`;
      expect((JSON.parse((await post('/api/setup/check', { system: docker })).text) as SetupCheckView).helperOutdated).toBeUndefined();
      helperLine = '== system ==\nhelper=ffffffffffffffff\n';
      expect((JSON.parse((await post('/api/setup/check', { system: docker })).text) as SetupCheckView).helperOutdated).toBe(true);
      expect((await post('/api/setup/check', { system: { ...docker, host: '-oProxyCommand=x' } })).status).toBe(400);
      expect((await post('/api/setup/wud', { url: 'http://wud.example.org' })).status).toBe(400);
    } finally {
      await other.close();
    }
  });

  it('saves systems.json from the assistant with the one before as systems.json.bak and takes it at once, keeping what it knew about unchanged systems', async () => {
    const other = await startServer({ paths: p, config: CONFIG, readWudToken: noToken, port: 0, run: fakeRun });
    const post = (body: unknown) => call(`${other.url}/api/setup/save`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
    try {
      await call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body: { system: 'pve', command: 'pruefen' } });
      // the check shows before the run is over (its log is still written), and saving waits for no run
      for (let i = 0; i < 50 && !((s) => !!s.check && !s.running)((await state()).systems[0]!); i++) await new Promise((r) => setTimeout(r, 20));
      const bad = await post({ config: { systems: [{ ...CONFIG.systems[0], host: 'a b' }] } });
      expect(bad.status).toBe(400);
      expect(JSON.parse(bad.text).code).toBe('invalidConfig');
      await writeFile(p.config, '{ "systems": [ broken\n');
      const next = { systems: [CONFIG.systems[0], { id: 'nas', name: 'NAS', type: 'docker', host: '192.0.2.50', user: 'anna' }] };
      expect((await post({ config: next })).status).toBe(200);
      expect(JSON.parse(await readFile(p.config, 'utf8'))).toEqual(next);
      expect(await readFile(`${p.config}.bak`, 'utf8')).toBe('{ "systems": [ broken\n'); // the file before, as it was
      const after = await state();
      expect(after.systems.map((s) => s.id)).toEqual(['pve', 'nas']);
      expect(after.systems[0].check).toBeDefined(); // pve kept its check
      expect(after.config).toEqual({ file: p.config });
    } finally {
      await other.close();
    }
  });

  it('shows no systems and says why without systems.json', async () => {
    const other = await startServer({ paths: p, port: 0, run: fakeRun });
    try {
      const st = JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
      expect(st.systems).toEqual([]);
      expect(st.config).toEqual({ file: p.config, missing: true });
    } finally {
      await other.close();
    }
  });

  it('reboots pve only when a reboot is pending, then checks pve and its VMs once they answer again, and pve again after them', async () => {
    const requests: string[] = [];
    let pending = true;
    const waited: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (sys, request, onLine) => {
        requests.push(`${request} ${sys.id}`);
        const output =
          request === 'pruefen'
            ? `== kernel ==\nlaufend=1\ninstalliert=1\nneustart=${pending ? 'ja' : 'nein'}\n== vms ==\n100\thome-assistant\trunning`
            : '== neustart ==\nneustart=geplant';
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
      waitForHost: async (host) => {
        waited.push(host);
        await gate;
        return true;
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
    const until = async (ok: () => Promise<boolean>) => {
      for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      expect((await post({ system: 'docker1', command: 'neustart' })).status).toBe(409); // never the Docker VMs
      expect((await post({ system: 'pve', command: 'neustart' })).status).toBe(409); // not checked yet
      await post({ system: 'pve', command: 'pruefen' });
      await until(async () => ((s) => !!s.check && !s.running)((await state()).systems[0]!));
      expect((await state()).systems[0].check?.result.vms).toEqual([{ id: '100', name: 'home-assistant', status: 'running', oldQemu: false }]);
      expect((await post({ system: 'pve', command: 'neustart' })).status).toBe(200);
      await until(async () => !!(await state()).systems[0].rebooting);
      const during = await state();
      expect(during.systems.every((s) => s.rebooting)).toBe(true); // the VMs reboot with pve
      expect((await post({ system: 'pve', command: 'pruefen' })).status).toBe(409);
      pending = false;
      release();
      await until(async () => requests.length >= 7);
      await until(async () => (await state()).systems.every((s) => !s.running && !s.rebooting));
      expect(requests.slice(0, 3)).toEqual(['pruefen pve', 'neustart pve', 'pruefen pve']);
      expect(requests.slice(3, 6).sort()).toEqual(['pruefen docker1', 'pruefen docker2', 'pruefen pbs']);
      expect(requests[6]).toBe('pruefen pve'); // the VM list once all VMs are up
      expect(waited[0]).toBe('192.0.2.21');
      expect((await state()).systems[0].check?.result.kernel.rebootPending).toBe(false);
    } finally {
      await other.close();
    }
  });

  it('restarts the VMs with the old QEMU, then checks pve and the systems in them once they answer', async () => {
    const requests: string[] = [];
    let old = true;
    const waited: string[] = [];
    const other = await startServer({
      paths: p,
      config: CONFIG,
      readWudToken: noToken,
      port: 0,
      run: async (sys, request, onLine) => {
        requests.push(`${request} ${sys.id}`);
        const q = old ? 'alt' : 'ok';
        const output =
          request === 'pruefen'
            ? `== kernel ==\nlaufend=1\ninstalliert=1\nneustart=nein\n== vms ==\n100\thome-assistant\trunning\t${q}\n101\tdocker\trunning\t${q}\n104\ttest\tstopped\t-\n== vm-neustart ==\nlaeuft=nein`
            : '== vms-neustarten ==\nvms=100 101\n== ausfuehren ==\nvm-ok=100\nvm-ok=101\nvms-exit=0\n== ergebnis ==\nvms-exit=0';
        if (request.startsWith('vms-neustarten')) old = false;
        output.split('\n').forEach(onLine);
        return { code: 0, output };
      },
      waitForHost: async (host) => {
        waited.push(host);
        return true;
      },
    });
    const post = (body: unknown) => call(`${other.url}/api/run`, { method: 'POST', headers: { [TOKEN_HEADER]: other.token, 'Content-Type': 'application/json' }, body });
    const state = async () => JSON.parse((await call(`${other.url}/api/state`, { headers: { [TOKEN_HEADER]: other.token } })).text) as StateView;
    const until = async (ok: () => Promise<boolean>) => {
      for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      expect((await post({ system: 'pve', command: 'vms-neustarten' })).status).toBe(409); // not checked yet
      expect((await post({ system: 'pbs', command: 'vms-neustarten' })).status).toBe(409); // pve only
      await post({ system: 'pve', command: 'pruefen' });
      await until(async () => !!(await state()).systems[0].lastRun);
      expect((await post({ system: 'pve', command: 'vms-neustarten' })).status).toBe(200);
      await until(async () => requests.length >= 4);
      await until(async () => (await state()).systems.every((s) => !s.running && !s.rebooting));
      expect(requests.slice(0, 2)).toEqual(['pruefen pve', 'vms-neustarten pbs 103 nacht 0330-0430 pve']); // PBS VM and night from systems.json
      expect(requests.slice(2).sort()).toEqual(['pruefen docker1', 'pruefen pve']); // VM 101 is the Docker VM
      expect(waited).toEqual(['192.0.2.23']);
      expect((await state()).systems[0].check?.result.vms?.some((vm) => vm.oldQemu)).toBe(false);
    } finally {
      await other.close();
    }
  });

  it('reports a missing token on a Docker VM', async () => {
    await run({ system: 'docker1', command: 'pruefen' });
    let s: StateView['systems'][number] | undefined;
    for (let i = 0; i < 50 && !s?.lastRun; i++) {
      await new Promise((r) => setTimeout(r, 20));
      s = (JSON.parse((await call(`${server.url}/api/state`, { headers: { [TOKEN_HEADER]: server.token } })).text) as StateView).systems[2];
    }
    expect(s?.versions?.error).toBe('noToken');
  });
});

describe('logs', () => {
  it('opens the logs folder in the Finder', async () => {
    const res = await call(`${server.url}/api/open-logs`, { method: 'POST', headers: { [TOKEN_HEADER]: server.token } });
    expect(res.status).toBe(200);
    expect(opened).toEqual([p.logs]);
  });
});

describe('licenses', () => {
  it('serves the license list the build wrote, and says when it is missing', async () => {
    const headers = { [TOKEN_HEADER]: server.token };
    const missing = await call(`${server.url}/api/licenses`, { headers });
    expect(missing.status).toBe(404);
    expect(JSON.parse(missing.text).code).toBe('licensesMissing');

    const file = join(dir, 'THIRD_PARTY_LICENSES.txt');
    await writeFile(file, 'THIRD-PARTY SOFTWARE NOTICES\n');
    const other = await startServer({ paths: p, config: CONFIG,
      readWudToken: noToken, port: 0, run: fakeRun, licensesFile: file });
    try {
      const res = await call(`${other.url}/api/licenses`, { headers: { [TOKEN_HEADER]: other.token } });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.text)).toEqual({ text: 'THIRD-PARTY SOFTWARE NOTICES\n' });
    } finally {
      await other.close();
    }
  });
});
