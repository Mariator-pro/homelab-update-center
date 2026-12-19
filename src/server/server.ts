import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { ConfigError, parseConfig, parseSystem } from '../core/config.ts';
import { isFindingKey } from '../core/lynis.ts';
import { parseApply, parseChanges, parseCheck, parseProbe, parseSetupChecks, problemOf } from '../core/parse.ts';
import { ensureRoot, openOnComputer, SYSTEM32, type Paths } from '../core/paths.ts';
import { writeRunLog } from '../core/runlog.ts';
import { APP_KEY, runHelper, type RunResult } from '../core/ssh.ts';
import { readToken, wudClient, wudWatchers } from '../core/wud.ts';
import { COMMANDS, mayReboot, nightArg, pbsVmOf, type Command, type Config, type NightWindow, type System } from '../core/systems.ts';
import { MAX_LINES, TOKEN_HASH, TOKEN_HEADER, withPageData, changesBlocker, cleanupBlocker, packageCleanupBlocker, vmRestartBlocker, type AppUpdateView, type ErrorCode, type LicensesView, type PrefsView, type SetupCheckView, type SetupView, type StateView, type SystemView, type WudAnswer, type WudWatchersView, applyBlocker, autoCheckDue, rebootBlocker } from './api.ts';

export interface ServerOptions {
  paths: Paths;
  port: number;
  config?: Config; // systems.json; without it the page explains how to make one
  configError?: string; // why systems.json could not be read
  staticDir?: string; // built interface; without it only /api is served (Vite serves the page)
  run?: typeof runHelper; // replaced in tests
  openFolder?: (dir: string) => void; // replaced in tests
  wud?: (watcher: string) => Promise<WudAnswer>; // new container versions; replaced in tests, else from systems.json
  waitForHost?: (host: string, goesDown: boolean) => Promise<boolean>; // after a reboot; replaced in tests
  licensesFile?: string; // THIRD_PARTY_LICENSES.txt from the build, shown in the settings
  readWudToken?: () => Promise<string | undefined>; // token of What's Up Docker; replaced in tests
  knownHost?: (host: string) => Promise<boolean>; // host key in known_hosts; replaced in tests
  keyFile?: string; // the app key; replaced in tests
  tokenCommand?: string; // how to store the token of What's Up Docker from this app (Windows: the bundled script)
  helperFile?: string; // the app's own copy of the helper script, to tell an outdated one on a system
  setupCommand?: string; // how setup-system is started from this app, shown with the commands to set up a system
  appUpdates?: AppUpdates; // desktop app only
  autoCheck?: boolean; // check every system on start and once its last check is an hour old (ADR 0026); off in tests
}

// The desktop app's own updates: the newer release found, and installing it where the app can do that itself.
export interface AppUpdates {
  view: () => AppUpdateView | undefined;
  onChange: (fn: () => void) => void;
  install: () => Promise<void>;
}

const noWud = async (): Promise<WudAnswer> => ({ error: 'noToken' });

// what the page knows about a system and keeps when the assistant saves it unchanged
const KEPT = ['running', 'updating', 'rebooting', 'rebootingWith', 'updates', 'output', 'lastRun', 'check', 'probe', 'changes', 'apply', 'versions', 'helperOutdated'] as const;

const PLATFORM: SetupView['platform'] = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'other';
const KEY_COMMANDS: Record<SetupView['platform'], string[]> = {
  mac: ['ssh-keygen -t ed25519 -f ~/.ssh/update-center -C update-center', 'ssh-add --apple-use-keychain ~/.ssh/update-center'],
  // the ssh-agent service of Windows is off at first; only it keeps the passphrase for the app (ADR 0020)
  windows: [
    '# in PowerShell as administrator, once:',
    'Get-Service ssh-agent | Set-Service -StartupType Automatic; Start-Service ssh-agent',
    '# then as yourself:',
    'ssh-keygen -t ed25519 -f $HOME\\.ssh\\update-center -C update-center',
    'ssh-add $HOME\\.ssh\\update-center',
  ],
  other: ['ssh-keygen -t ed25519 -f ~/.ssh/update-center -C update-center', 'ssh-add ~/.ssh/update-center'],
};
// -w at the end: security asks for the token, so it is never on a command line (ADR 0009)
const TOKEN_COMMANDS: Record<SetupView['platform'], string> = {
  mac: 'security add-generic-password -U -s update-center-wud -a update-center -w',
  windows: 'npm run wud-token',
  other: 'npm run wud-token',
};

// The host key of this host is in known_hosts (also hashed); the app never asks about one (BatchMode=yes).
const isKnownHost = (host: string) =>
  new Promise<boolean>((resolve) =>
    execFile(process.platform === 'win32' ? join(SYSTEM32, 'OpenSSH', 'ssh-keygen.exe') : 'ssh-keygen', ['-F', host], (err) => resolve(!err)),
  );

// a config from the page: its error is a 400 with the reason
function asConfig<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof ConfigError) throw new HttpError(400, 'invalidConfig', e.message);
    throw e;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const sshOpen = (host: string) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host, port: 22, timeout: 3000 });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });

// true once the host is back after a reboot, for at most 15 minutes. With goesDown it first waits until port 22 is
// closed: while shutting down (pve stops its VMs for a minute or more) sshd still answers (seen on 2026-11-20).
export async function waitForSsh(host: string, goesDown: boolean): Promise<boolean> {
  const end = Date.now() + 15 * 60_000;
  if (goesDown) {
    while (await sshOpen(host)) {
      if (Date.now() > end) return false;
      await sleep(3000);
    }
  }
  while (!(await sshOpen(host))) {
    if (Date.now() > end) return false;
    await sleep(5000);
  }
  // sshd answers a moment before logins work
  await sleep(5000);
  return true;
}

export interface RunningServer {
  url: string;
  token: string;
  open: string; // the address to open the interface at, with the key behind # (never sent to the server)
  page: (html: string) => string; // the page with this start's key and the stored choices, for Vite in development only
  busy: () => string[]; // names of the systems with a run going; quitting waits for them
  close: () => Promise<void>;
}

class HttpError extends Error {
  status: number;
  code: ErrorCode;
  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

const MAX_BODY = 1024 * 1024;

// The rule that may turn a step down, per command, and the error code for it; the page shows its own text for the reason.
const BLOCKERS: Partial<Record<Command, [(v: SystemView) => string | undefined, ErrorCode]>> = {
  neustart: [rebootBlocker, 'noReboot'],
  'vms-neustarten': [vmRestartBlocker, 'noVmRestart'],
  'kernel-entfernen': [cleanupBlocker, 'noCleanup'],
  'pakete-entfernen': [packageCleanupBlocker, 'noPackageCleanup'],
  aenderungen: [changesBlocker, 'noChanges'],
  ausfuehren: [applyBlocker, 'notReady'],
};

// first 16 hex digits of SHA-256 over the package names, one per line, as packages_sum in the helper script
export const packageSum = (packages: string[]) =>
  createHash('sha256')
    .update(packages.map((p) => `${p}\n`).join(''))
    .digest('hex')
    .slice(0, 16);

// ADR 0001: the page loads only its own files, no other site may show it in a frame.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');
export const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// The names this computer's browser reaches the server by, on any port (Vite forwards from its own).
const LOCAL_NAMES = ['localhost', '127.0.0.1'];

function hostName(host: string | undefined): string {
  try {
    return host ? new URL(`http://${host}`).hostname : '';
  } catch {
    return '';
  }
}

async function body<T>(req: IncomingMessage): Promise<Partial<T>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'invalidRequest', 'Request too large.');
    chunks.push(c as Buffer);
  }
  try {
    const data: unknown = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Partial<T>;
  } catch {
    // answered below
  }
  throw new HttpError(400, 'invalidRequest', 'Not a JSON object.');
}

function json(res: ServerResponse, data: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data ?? null));
}

// The server of the interface: runs the helper script on the systems, tells the page about every change over
// one live connection (ADR 0011) and takes its clicks. Only on 127.0.0.1, with a key per start (ADR 0001).
export async function startServer(o: ServerOptions): Promise<RunningServer> {
  const run = o.run ?? runHelper;
  const waitForHost = o.waitForHost ?? waitForSsh;
  const openFolder = o.openFolder ?? openOnComputer;
  const token = randomBytes(24).toString('base64url');
  // settings.json, the interface's choices under "ui"; missing or unreadable: English and the computer's theme
  let prefs: PrefsView = await readFile(o.paths.settings, 'utf8')
    .then((s) => (JSON.parse(s) as { ui?: PrefsView }).ui ?? {})
    .catch(() => ({}));
  // lynis.json: the findings of Lynis accepted per system, key and time; missing or unreadable: none
  let accepted: Record<string, Record<string, string>> = await readFile(o.paths.lynis, 'utf8')
    .then((s) => (JSON.parse(s) as { accepted?: Record<string, Record<string, string>> }).accepted ?? {})
    .catch(() => ({}));
  const clients = new Set<ServerResponse>();
  // first 16 hex digits of SHA-256, as the helper script reports itself
  const helperHash = o.helperFile ? await readFile(o.helperFile).then((b) => createHash('sha256').update(b).digest('hex').slice(0, 16), () => undefined) : undefined;
  const readWudToken = o.readWudToken ?? readToken;
  const knownHost = o.knownHost ?? isKnownHost;
  let config: Config | undefined;
  let SYSTEMS: System[] = [];
  let night: NightWindow | undefined;
  let views = new Map<string, SystemView>();
  let configView: StateView['config'] = { file: o.paths.config };
  let wud: (watcher: string) => Promise<WudAnswer> = noWud;

  // Takes a config (at start, or saved by the assistant): one view per system; a system that keeps its address, user
  // and type keeps what the page knows about it.
  const apply = async (c: Config | undefined, error?: string) => {
    const old = views;
    config = c;
    SYSTEMS = c?.systems ?? [];
    night = c?.pbsNight;
    views = new Map(
      SYSTEMS.map((s) => {
        const pbsVmid = s.type === 'pve' ? pbsVmOf(SYSTEMS, s.id) : undefined;
        const v: SystemView = { id: s.id, name: s.name, type: s.type, host: s.host, user: s.user, rebootable: mayReboot(s), output: [], updates: {} };
        const prev = old.get(s.id);
        if (prev && prev.host === s.host && prev.user === s.user && prev.type === s.type) {
          for (const k of KEPT) if (prev[k] !== undefined) Object.assign(v, { [k]: prev[k] });
        }
        if (s.short) v.short = s.short;
        if (pbsVmid) v.pbsVmid = pbsVmid;
        if (night && (s.type === 'pbs' || pbsVmid)) v.pbsNight = night;
        return [s.id, v];
      }),
    );
    configView = { file: o.paths.config, ...(error ? { error } : !c && { missing: true }) };
    wud = o.wud ?? (c?.wud ? wudClient(await readWudToken(), c.wud.url) : noWud);
  };
  await apply(o.config, o.configError);

  const state = (): StateView => ({ systems: [...views.values()].map((v) => (accepted[v.id] ? { ...v, lynisAccepted: accepted[v.id] } : v)), logs: o.paths.logs, config: configView, ...(o.setupCommand && { setup: o.setupCommand }), appUpdate: o.appUpdates?.view() });

  // Arguments the helper script needs from systems.json: the PBS night for a reboot of PBS, and the PBS VM with the
  // night for restarting the VMs of a pve. The helper script checks them again.
  const argsFor = (s: System, command: Command): string[] => {
    const v = views.get(s.id)!;
    if (!night) return [];
    if (command === 'neustart' && s.type === 'pbs') return ['nacht', nightArg(night)];
    if (command === 'vms-neustarten' && v.pbsVmid) return ['pbs', v.pbsVmid, 'nacht', nightArg(night)];
    return [];
  };

  // output comes line by line, the page gets it in batches
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  const pushState = () => {
    pushTimer ??= setTimeout(() => {
      pushTimer = undefined;
      const data = `event: state\ndata: ${JSON.stringify(state())}\n\n`;
      for (const c of clients) c.write(data);
    }, 50);
  };
  o.appUpdates?.onChange(pushState);

  const runs = new Set<Promise<void>>();

  // A system back after a reboot (goesDown: first wait until it is down): check it; else say it did not come back.
  // A VM that rebooted with its pve and does not answer most likely did not start again (start at boot off).
  const back = async (s: System, goesDown: boolean) => {
    const ok = await waitForHost(s.host, goesDown);
    const sv = views.get(s.id)!;
    const withPve = !!sv.rebootingWith;
    delete sv.rebooting;
    delete sv.rebootingWith;
    if (ok) await startRun(s, 'pruefen');
    else {
      sv.lastRun = { command: 'neustart', at: new Date().toISOString(), code: null, problem: { kind: withPve ? 'vmNotBack' : 'rebootTimeout' } };
      pushState();
    }
    return ok;
  };

  // One run of the helper script: output live to the page, result parsed, every run logged (also failed ones) but
  // „Prüfen“ and „Sicherheit prüfen“, which change nothing (ADR 0026). auto: started by the automatic check, not by a click.
  const startRun = (system: System, command: Command, args: string[] = [], auto = false) => {
    const v = views.get(system.id)!;
    const request = [command, ...args].join(' ');
    v.running = command;
    if (command === 'aktualisieren') v.updating = args[0];
    v.output = [];
    pushState();
    const start = new Date();
    const job = (async () => {
      let res: RunResult;
      try {
        res = await run(system, request, (line) => {
          v.output.push(line);
          if (v.output.length > MAX_LINES) v.output.shift();
          pushState();
        });
      } catch (e) {
        res = { code: null, output: e instanceof Error ? e.message : String(e) };
      }
      const at = start.toISOString();
      // 0: done, 1: done but a step failed; the sections are there in both cases
      if (res.code === 0 || res.code === 1) {
        if (command === 'pruefen') {
          v.check = { at, result: parseCheck(res.output) };
          v.helperOutdated = !!helperHash && v.check.result.helper !== helperHash;
        }
        else if (command === 'probe') v.probe = { at, result: parseProbe(res.output) };
        else if (command === 'aenderungen') v.changes = { at, list: parseChanges(res.output) };
      }
      if (command === 'ausfuehren') {
        v.apply = { at, code: res.code, result: parseApply(res.output) };
        delete v.probe; // shows the state before the update
      }
      if (command === 'pruefen' && system.watcher) v.versions = { at, ...(await wud(system.watcher)) };
      const log =
        command === 'pruefen' || command === 'sicherheit'
          ? undefined
          : await writeRunLog(o.paths, { system, command: request, start, end: new Date(), code: res.code, output: res.output }).catch((e) => {
              console.error(e);
              return undefined;
            });
      const problem = problemOf(command, res.code, res.output);
      v.lastRun = {
        command,
        at,
        code: res.code,
        ...(log && { log }),
        ...(command === 'aktualisieren' && { service: args[0], ...(args[1] && { version: args[1] }) }),
        ...(problem && { problem }),
        ...(auto && { auto }),
      };
      if (command === 'aktualisieren') v.updates[args[0]] = v.lastRun;
      delete v.running;
      delete v.updating;
      pushState();
      // a fresh check after a container update, a system update, a kernel removal or a run of Lynis (its report comes
      // with „Prüfen“) that went through; after a failed one its output stays on the page
      if (['aktualisieren', 'ausfuehren', 'kernel-entfernen', 'pakete-entfernen', 'vms-neustarten', 'sicherheit'].includes(command) && res.code === 0) startRun(system, 'pruefen');
      if (command === 'neustart' && res.code === 0) {
        // back after the reboot: check it; after pve also the VMs, which reboot with it
        const others = system.type === 'pve' ? SYSTEMS.filter((s) => s.pve === system.id) : [];
        for (const s of [system, ...others]) views.get(s.id)!.rebooting = at;
        for (const s of others) views.get(s.id)!.rebootingWith = system.name;
        pushState();
        // not in runs: stopping the app must not wait up to 15 minutes for a system to come back
        // the VMs of pve may already be up again when pve answers, so for them only wait until they answer
        void back(system, true).then(async (up) => {
          await Promise.all(others.map((s) => back(s, false)));
          // pve starts its VMs one after another, so its first check may show some as stopped (seen on 2026-11-29)
          if (up && others.length && !views.get(system.id)!.running) startRun(system, 'pruefen');
        });
      }
      if (command === 'vms-neustarten') {
        // the systems in the VMs that started again (also before an error): check them once they answer
        const restarted = res.output.split('\n').flatMap((l) => (l.startsWith('vm-ok=') ? [l.slice('vm-ok='.length)] : []));
        const others = SYSTEMS.filter((s) => s.pve === system.id && s.vmid && restarted.includes(s.vmid));
        for (const s of others) views.get(s.id)!.rebooting = at;
        pushState();
        void Promise.all(others.map((s) => back(s, false)));
      }
    })();
    runs.add(job);
    void job.finally(() => runs.delete(job));
    return job;
  };

  // Automatic check (ADR 0026): right after the start, then each minute every system that is due. A tick much later
  // than planned means the computer slept; its network may not be back yet, so that tick only notes the time. Only
  // one tick in a row waits, so timers the system slows down (App Nap) can't stop the checks.
  const TICK_MS = 60_000;
  let lastTick = Date.now();
  let waited = false;
  const autoCheck = () => {
    const now = Date.now();
    const slept = now - lastTick > 3 * TICK_MS;
    lastTick = now;
    if (slept && !waited) {
      waited = true;
      return;
    }
    waited = false;
    for (const s of SYSTEMS) if (autoCheckDue(views.get(s.id)!, now)) void startRun(s, 'pruefen', [], true);
  };
  const ticker = o.autoCheck ? setInterval(autoCheck, TICK_MS) : undefined;
  if (o.autoCheck) autoCheck();

  const routes: Record<string, (req: IncomingMessage) => Promise<unknown>> = {
    'GET /api/state': async () => state(),
    // shows the run logs in the Finder or Explorer
    'POST /api/open-logs': async () => {
      openFolder(o.paths.logs);
    },
    // the setup assistant (ADR 0024): nothing changes until it saves
    'GET /api/setup': async (): Promise<SetupView> => {
      const keyFile = o.keyFile ?? APP_KEY;
      return {
        platform: PLATFORM,
        keyFile,
        keyExists: existsSync(keyFile) && existsSync(`${keyFile}.pub`),
        keyCommands: KEY_COMMANDS[PLATFORM],
        tokenCommand: o.tokenCommand ?? TOKEN_COMMANDS[PLATFORM],
        ...(config && { config }),
      };
    },
    // one system before it is saved: host key known, then the check list of einrichtung-pruefen with the app key
    'POST /api/setup/check': async (req): Promise<SetupCheckView> => {
      const b = await body<{ system: unknown }>(req);
      const system = asConfig(() => parseSystem(b.system));
      if (!(await knownHost(system.host))) return { knownHost: false };
      const res = await run(system, 'einrichtung-pruefen', () => {}).catch((e: unknown) => ({ code: null, output: String(e) }));
      const checks = parseSetupChecks(res.output);
      const reported = /^helper=(\S+)$/m.exec(res.output)?.[1];
      const outdated = !!helperHash && reported !== helperHash;
      // the same system as on the overview (same address, user and type): its note follows this newer check
      const v = views.get(system.id);
      if (checks.length && v && v.host === system.host && v.user === system.user && v.type === system.type && v.helperOutdated !== outdated) {
        v.helperOutdated = outdated;
        pushState();
      }
      if (checks.length) return { knownHost: true, checks, ...(outdated && { helperOutdated: true }) };
      return { knownHost: true, problem: problemOf('einrichtung-pruefen', res.code, res.output) ?? { kind: 'other' } };
    },
    // the watchers of What's Up Docker at this address, with the token stored on this computer
    'POST /api/setup/wud': async (req): Promise<WudWatchersView> => {
      const b = await body<{ url: string }>(req);
      if (typeof b.url !== 'string' || URL.parse(b.url)?.protocol !== 'https:') throw new HttpError(400, 'invalidConfig', 'The address must start with https://.');
      return wudWatchers(await readWudToken(), b.url.replace(/\/+$/, ''));
    },
    // writes systems.json and takes it at once, the one before kept as systems.json.bak; not while a run or a reboot goes on
    'POST /api/setup/save': async (req) => {
      const b = await body<{ config: unknown }>(req);
      const next = asConfig(() => parseConfig(JSON.stringify(b.config ?? null)));
      if ([...views.values()].some((v) => v.running || v.rebooting)) throw new HttpError(409, 'busy', 'A run is going on, save once it is done.');
      await ensureRoot(o.paths);
      await copyFile(o.paths.config, `${o.paths.config}.bak`).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
      });
      await writeFile(`${o.paths.config}.new`, JSON.stringify(next, null, 2) + '\n');
      await rename(`${o.paths.config}.new`, o.paths.config);
      await apply(next);
      pushState();
    },
    // downloads the new release and restarts into it; not while a run or a reboot goes on, the restart would cut it off
    'POST /api/app-update': async () => {
      const u = o.appUpdates;
      if (!u?.view()?.installable) throw new HttpError(400, 'invalidRequest', 'No update to install.');
      if ([...views.values()].some((v) => v.running || v.rebooting)) throw new HttpError(409, 'busy', 'A run is going on, update once it is done.');
      try {
        await u.install();
      } catch (e) {
        console.error(e);
        throw new HttpError(502, 'appUpdateFailed', 'The app update could not be downloaded.');
      }
    },
    'GET /api/licenses': async (): Promise<LicensesView> => {
      const text = o.licensesFile ? await readFile(o.licensesFile, 'utf8').catch(() => undefined) : undefined;
      if (text === undefined) throw new HttpError(404, 'licensesMissing', 'The list of open source licenses is missing. Build the app first with "npm run build".');
      return { text };
    },
    'POST /api/run': async (req) => {
      const b = await body<{ system: string; command: string; packages: string[] }>(req);
      const system = SYSTEMS.find((s) => s.id === b.system);
      if (!system) throw new HttpError(404, 'unknownSystem', 'No such system.');
      if (!(COMMANDS as readonly string[]).includes(b.command ?? '')) throw new HttpError(400, 'invalidRequest', 'Unknown command.');
      const v = views.get(system.id)!;
      if (v.running || v.rebooting) throw new HttpError(409, 'busy', 'A run is already going on this system.');
      const command = b.command as Command;
      const [blocker, code] = BLOCKERS[command] ?? [];
      const reason = blocker?.(v);
      if (reason && code) throw new HttpError(409, code, reason);
      // other packages than kernels go only as the list the page showed in its question; the helper script compares
      // the sum with a fresh dry run again
      if (command === 'pakete-entfernen') {
        const list = v.check!.result.autoremove!.packages;
        if (!Array.isArray(b.packages) || b.packages.join('\n') !== list.join('\n')) throw new HttpError(409, 'noPackageCleanup', 'changed');
        startRun(system, command, [packageSum(list)]);
      } else startRun(system, command, argsFor(system, command));
    },
    // container update of one service; the version comes from the last check, never from the page
    'POST /api/update': async (req) => {
      const b = await body<{ system: string; service: string }>(req);
      const system = SYSTEMS.find((s) => s.id === b.system && s.watcher);
      if (!system) throw new HttpError(404, 'unknownSystem', 'No such Docker VM.');
      const v = views.get(system.id)!;
      if (v.running || v.rebooting) throw new HttpError(409, 'busy', 'A run is already going on this system.');
      const service = v.check?.result.containers?.find((c) => c.service === b.service)?.service;
      const next = service ? v.versions?.services?.[service] : undefined;
      if (!service || !next || next.kind === 'current') throw new HttpError(400, 'noUpdate', 'No known update for this service.');
      const args = next.kind === 'version' ? [service, next.to] : [service];
      if (!args.every((a) => /^[a-z0-9._-]+$/.test(a))) throw new HttpError(400, 'invalidRequest', 'Odd characters in service or version.');
      startRun(system, 'aktualisieren', args);
    },
    // accept a finding of Lynis on one system, or show it again; only noted here, the system stays as it is
    'POST /api/lynis/accept': async (req) => {
      const b = await body<{ system?: string; key?: unknown; accept?: unknown }>(req);
      if (!SYSTEMS.some((s) => s.id === b.system)) throw new HttpError(404, 'unknownSystem', 'No such system.');
      if (!isFindingKey(b.key) || typeof b.accept !== 'boolean') throw new HttpError(400, 'invalidRequest', 'Unknown finding.');
      const id = b.system!;
      const mine = { ...accepted[id] };
      if (b.accept) mine[b.key] = new Date().toISOString();
      else delete mine[b.key];
      accepted = { ...accepted, [id]: mine };
      if (!Object.keys(mine).length) delete accepted[id];
      await writeFile(o.paths.lynis, JSON.stringify({ accepted }, null, 2) + '\n');
      pushState();
    },
    // language, light or dark and the collapsed sidebar, kept for the next start; each choice on its own
    'POST /api/prefs': async (req) => {
      const b = await body<PrefsView>(req);
      if (b.lang === undefined && b.theme === undefined && b.sidebarCollapsed === undefined) throw new HttpError(400, 'invalidRequest', 'Nothing to keep.');
      if (b.lang !== undefined && (typeof b.lang !== 'string' || !/^[a-z]{2}$/.test(b.lang))) throw new HttpError(400, 'invalidRequest', 'Unknown language.');
      if (b.theme !== undefined && b.theme !== 'system' && b.theme !== 'light' && b.theme !== 'dark') throw new HttpError(400, 'invalidRequest', 'Unknown theme.');
      if (b.sidebarCollapsed !== undefined && typeof b.sidebarCollapsed !== 'boolean') throw new HttpError(400, 'invalidRequest', 'Unknown sidebar state.');
      prefs = { ...prefs, ...(b.lang && { lang: b.lang }), ...(b.theme && { theme: b.theme }), ...(b.sidebarCollapsed !== undefined && { sidebarCollapsed: b.sidebarCollapsed }) };
      await writeFile(o.paths.settings, JSON.stringify({ ui: prefs }, null, 2) + '\n');
    },
  };

  const serveStatic = async (res: ServerResponse, urlPath: string) => {
    const root = o.staticDir!;
    let file = normalize(join(root, decodeURIComponent(urlPath)));
    if (!file.startsWith(root + sep) && file !== root) throw new HttpError(404, 'invalidRequest', 'Not found.');
    if (!(await stat(file).catch(() => undefined))?.isFile()) file = join(root, 'index.html');
    // the page never carries the key (any program on this computer can fetch it) and is never cached
    const headers: Record<string, string> = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' };
    if (extname(file) === '.html') headers['Cache-Control'] = 'no-store';
    res.writeHead(200, headers);
    res.end(extname(file) === '.html' ? withPageData(await readFile(file, 'utf8'), prefs) : await readFile(file));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      // only under its own name: a site whose name was pointed at this computer (DNS rebinding) would count
      // as the same site to the browser
      if (!LOCAL_NAMES.includes(hostName(req.headers.host))) throw new HttpError(403, 'invalidRequest', 'Wrong host.');
      if (url.pathname.startsWith('/api/') && (req.headers[TOKEN_HEADER] ?? url.searchParams.get('token')) !== token) {
        throw new HttpError(403, 'invalidRequest', 'Wrong key.');
      }
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        clients.add(res);
        req.on('close', () => clients.delete(res));
        res.write(`event: state\ndata: ${JSON.stringify(state())}\n\n`);
        return;
      }
      const route = routes[`${req.method} ${url.pathname}`];
      if (route) return json(res, (await route(req)) ?? { ok: true });
      if (url.pathname.startsWith('/api/') || !o.staticDir) throw new HttpError(404, 'invalidRequest', 'Not found.');
      await serveStatic(res, url.pathname);
    } catch (e) {
      if (e instanceof HttpError) return json(res, { error: e.message, code: e.code }, e.status);
      console.error(e);
      json(res, { error: e instanceof Error ? e.message : String(e) }, 500);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '127.0.0.1', resolve);
  });
  const address = server.address();
  const url = `http://localhost:${typeof address === 'object' && address ? address.port : o.port}`;
  return {
    url,
    token,
    open: `${url}/#${TOKEN_HASH}=${token}`,
    page: (html) => withPageData(html, prefs, token),
    // „Prüfen“ only reads and writes no log, so it doesn't hold up quitting
    busy: () => [...views.values()].filter((v) => v.running && v.running !== 'pruefen').map((v) => v.name),
    close: async () => {
      clearInterval(ticker);
      for (const c of clients) c.end();
      server.close();
      await Promise.all(runs);
    },
  };
}
