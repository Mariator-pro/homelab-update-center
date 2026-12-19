// Reads the output of the helper script: sections that start with "== name ==" (spec/architecture.md).
import { parseLynis, type LynisState } from './lynis.ts';

export type Sections = Map<string, string[]>;

export function sections(text: string): Sections {
  const out: Sections = new Map();
  let current: string[] | undefined;
  for (const line of text.split('\n')) {
    const head = /^== (.+) ==$/.exec(line);
    if (head) {
      current = [];
      out.set(head[1], current);
    } else if (current && line.trim() !== '') {
      current.push(line);
    }
  }
  return out;
}

// key=value lines of a section
function values(lines: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines) {
    const at = line.indexOf('=');
    if (at > 0) out[line.slice(0, at)] = line.slice(at + 1);
  }
  return out;
}

export interface Package {
  name: string;
  from: string;
  to: string;
  suite: string; // where apt takes the new version from, e.g. "stable" or "stable-security"
  security: boolean; // from a security suite (Debian-Security)
}

// a suite of the Debian security archive: "stable-security", "trixie-security"
const isSecuritySuite = (suite: string) => suite.endsWith('-security');

export interface Container {
  service: string;
  image: string;
  state: string;
  status: string;
}

export interface CheckResult {
  listUpdated: boolean; // apt-get update went through
  packages: Package[];
  kernel: { running: string; installed: string; rebootPending: boolean };
  helper?: string; // checksum of the helper script on the system (from 0.7)
  version?: string; // pveversion on pve, the package version on PBS
  containers?: Container[]; // Docker VMs only
  vms?: { id: string; name: string; status: string; oldQemu: boolean }[]; // pve only, from qm list; oldQemu: runs the replaced QEMU binary
  vmRestartRunning: boolean; // a restart of the VMs runs on pve
  autoremove?: { packages: string[]; failed: boolean }; // what apt-get autoremove would remove
  applyRunning: boolean; // a system update still runs on the system (e.g. after the SSH connection dropped)
  lastApply?: { log: string; exit?: string }; // log file on the system and exit code of apt-get
  lynis?: LynisState; // undefined from a helper script that does not know Lynis yet
}

// "pve-manager/stable 9.2.32 all [upgradable from: 9.2.28]"; one version may come from several suites,
// "openssl/stable-security,stable 3.5.1-1+deb13u1 amd64 [upgradable from: 3.5.1-1]"
const PACKAGE = /^([^/\s]+)\/(\S+) (\S+) \S+ \[upgradable from: ([^\]]+)\]/;

export function parseCheck(text: string): CheckResult {
  const s = sections(text);
  const kernel = values(s.get('kernel'));
  const helper = values(s.get('system')).helper;
  const version = s.get('pveversion')?.[0] ?? s.get('pbs-version')?.[0];
  const apply = values(s.get('systemupdate'));
  const autoremove = s.get('autoremove');
  const containers = s.get('container')?.map((line) => {
    const [service = '', image = '', state = '', status = ''] = line.split('\t');
    return { service, image, state, status };
  });
  return {
    listUpdated: s.get('paketliste')?.[0] === 'apt-get update: ok',
    packages: (s.get('pakete') ?? []).flatMap((line) => {
      const m = PACKAGE.exec(line);
      if (!m) return [];
      const suites = m[2].split(',');
      const security = suites.find(isSecuritySuite);
      return [{ name: m[1], to: m[3], from: m[4], suite: security ?? suites[0], security: !!security }];
    }),
    kernel: { running: kernel.laufend ?? '', installed: kernel.installiert ?? '', rebootPending: kernel.neustart === 'ja' },
    ...(helper && { helper }),
    ...(version !== undefined && { version }),
    ...(containers && { containers }),
    ...(s.has('vms') && {
      vms: (s.get('vms') ?? []).map((line) => {
        const [id = '', name = '', status = '', qemu = ''] = line.split('\t');
        return { id, name, status, oldQemu: qemu === 'alt' };
      }),
    }),
    ...(autoremove && {
      autoremove: {
        packages: autoremove.filter((l) => l.startsWith('paket=')).map((l) => l.slice('paket='.length)),
        failed: autoremove.includes('fehler=ja'),
      },
    }),
    ...(s.has('lynis') && { lynis: parseLynis(values(s.get('lynis')), s.get('lynis-befunde')) }),
    applyRunning: apply.laeuft === 'ja',
    vmRestartRunning: values(s.get('vm-neustart')).laeuft === 'ja',
    ...(apply.log && { lastApply: { log: apply.log, ...(apply.ergebnis && { exit: apply.ergebnis }) } }),
  };
}

export interface ApplyResult {
  aptExit?: number;
  log?: string; // the apt log on the system
  configFiles: string[]; // new .dpkg-dist and .ucf-dist files under /etc, to look at by hand
  checks: Record<string, string>; // key=value lines of the checks afterwards
  checkLines: string[]; // the other lines, e.g. the container table
  rebootPending: boolean;
}

export function parseApply(text: string): ApplyResult {
  const s = sections(text);
  const result = values(s.get('ergebnis'));
  const after = s.get('nachher') ?? [];
  const run = values(s.get('ausfuehren'));
  return {
    ...(result['apt-exit'] !== undefined && { aptExit: Number(result['apt-exit']) }),
    ...(run.log && { log: run.log }),
    configFiles: s.get('konfiguration') ?? [],
    checks: values(after.filter((l) => /^[a-z0-9-]+=/.test(l))),
    checkLines: after.filter((l) => !/^[a-z0-9-]+=/.test(l)),
    rebootPending: values(s.get('kernel')).neustart === 'ja',
  };
}

export interface ProbeResult {
  install: number;
  remove: number;
  kernel: boolean;
  qemu: boolean;
  security: number; // packages the dry run installs from a security suite
  blocked: boolean; // the important package of the system would be removed
  reason?: string;
  lines: string[]; // the Inst and Remv lines
}

// "Inst zstd [1.5.7+dfsg-1] (1.5.7+dfsg-1+deb13u1 Debian-Security:13/stable-security [amd64])": each source is
// "Label:Version/Suite" or "Label:Suite", several separated by ", ", the architecture last
const SECURITY_INST = /[:/][^\s,:/]+-security(, | \[)/;

export function parseProbe(text: string): ProbeResult {
  const s = sections(text);
  const sum = values(s.get('zusammenfassung'));
  const lock = values(s.get('sperre'));
  return {
    install: Number(sum.installieren ?? 0),
    remove: Number(sum.entfernen ?? 0),
    kernel: sum.kernel === 'ja',
    qemu: sum.qemu === 'ja',
    security: (s.get('probe') ?? []).filter((l) => l.startsWith('Inst ') && SECURITY_INST.test(l)).length,
    blocked: lock.abbruch === 'ja',
    ...(lock.grund && { reason: lock.grund }),
    lines: s.get('probe') ?? [],
  };
}

// Why a run failed, for the popup; the texts live in the UI (src/ui/texts.ts).
export type ProblemKind =
  | 'notStarted' // ssh did not start
  | 'unreachable' // exit 255: system down or app key refused
  | 'refused' // exit 2: the helper script refused the request (old version, unknown service)
  | 'notRoot' // exit 3
  | 'listFailed' // apt-get update failed in pruefen, the list of updates may be old
  | 'stepFailed' // exit 1 of pruefen or probe
  | 'updatePrepare' // update.sh stopped before pull, nothing changed
  | 'updatePull' // pull failed, old compose file put back
  | 'updateStart' // up -d failed
  | 'updateNotRunning' // done, but the container does not run
  | 'applyBlocked' // the dry run would remove the important package, nothing installed
  | 'applyBusy' // a system update already runs on the system
  | 'applyFailed' // apt-get failed
  | 'applyCheck' // apt-get went through, a check afterwards failed
  | 'cleanupBlocked' // autoremove would remove more than old kernels, or the running one; nothing removed
  | 'cleanupNotYet' // the newest kernel does not run yet
  | 'cleanupFailed' // apt-get autoremove failed
  | 'packagesBlocked' // pakete-entfernen: the important package or the running kernel would go; nothing removed
  | 'packagesChanged' // pakete-entfernen: the list differs from the confirmed one; nothing removed
  | 'packagesFailed' // pakete-entfernen: apt-get autoremove failed
  | 'vmsBusy' // the VMs of pve are being restarted
  | 'vmRestartFailed' // a VM did not shut down or did not start again
  | 'vmRestartRefused' // the helper script did not start the restart (update running, night jobs of PBS)
  | 'rebootRefused' // the helper script did not plan the reboot (update running, night jobs of PBS)
  | 'rebootTimeout' // the system did not come back over SSH in time
  | 'vmNotBack' // a VM did not answer after its pve rebooted, most likely it did not start
  | 'other';

// One point of the check list of update-center-setup (einrichtung-pruefen): "check=ID status=… need=… fix=… msg=…".
export interface SetupCheck {
  id: string;
  status: 'ok' | 'fail' | 'warn' | 'info';
  need: 'required' | 'recommended' | 'info';
  fix: 'auto' | 'manual' | 'none';
  msg: string; // English, from the system
}

const CHECK_LINE = /^check=([a-z0-9-]+) status=(ok|fail|warn|info) need=(required|recommended|info) fix=(auto|manual|none) msg=(.*)$/;

export function parseSetupChecks(text: string): SetupCheck[] {
  return text.split('\n').flatMap((line) => {
    const m = CHECK_LINE.exec(line);
    return m ? [{ id: m[1]!, status: m[2] as SetupCheck['status'], need: m[3] as SetupCheck['need'], fix: m[4] as SetupCheck['fix'], msg: m[5]! }] : [];
  });
}

export interface Problem {
  kind: ProblemKind;
  detail?: string; // the error line from the output
  timeout?: boolean; // the registry or the network did not answer in time
}

// the lines that say what went wrong: "Error: …" of the scripts, "E: …" of apt, an error of Docker;
// all "E:" lines of apt (one per broken source), else the last matching line
function errorLine(lines: string[]): string | undefined {
  const apt = lines.filter((l) => l.startsWith('E: '));
  if (apt.length) return apt.join('\n').slice(0, 600);
  const hit = [...lines].reverse().find((l) => /^Error: |Error response from daemon: |\berror\b/i.test(l));
  return hit?.replace(/^Error response from daemon: /, '').trim().slice(0, 300);
}

export function problemOf(command: string, code: number | null, output: string): Problem | undefined {
  if (code === 0) return undefined;
  const lines = output.split('\n');
  const detail = errorLine(lines);
  const base = { ...(detail && { detail }), ...(/timeout|timed out|deadline exceeded/i.test(output) && { timeout: true }) };
  if (code === null) return { kind: 'notStarted', ...base };
  if (code === 255) return { kind: 'unreachable', ...base };
  if (code === 2) return { kind: 'refused', ...base };
  if (code === 3) return { kind: 'notRoot', ...base };
  if (code !== 1) return { kind: 'other', ...base };
  if (output.includes('VMs are being restarted')) return { kind: 'vmsBusy', ...base };
  if (command === 'vms-neustarten') return { kind: output.includes('Error: VM ') ? 'vmRestartFailed' : 'vmRestartRefused', ...base };
  if (command === 'ausfuehren') {
    if (lines.includes('abbruch=ja')) return { kind: 'applyBlocked', ...base };
    if (output.includes('system update is already running')) return { kind: 'applyBusy', ...base };
    const exit = lines.find((l) => l.startsWith('apt-exit='));
    if (!exit || exit !== 'apt-exit=0') return { kind: 'applyFailed', ...base };
    return { kind: 'applyCheck', ...base };
  }
  if (command === 'kernel-entfernen') {
    if (lines.includes('abbruch=ja')) return { kind: 'cleanupBlocked', ...base };
    if (output.includes('system update is still running')) return { kind: 'applyBusy', ...base };
    if (output.includes('is not running yet')) return { kind: 'cleanupNotYet', ...base };
    return { kind: 'cleanupFailed', ...base };
  }
  if (command === 'pakete-entfernen') {
    if (lines.includes('abbruch=ja')) return { kind: 'packagesBlocked', ...base };
    if (output.includes('list of packages has changed')) return { kind: 'packagesChanged', ...base };
    if (output.includes('system update is still running')) return { kind: 'applyBusy', ...base };
    if (output.includes('is not running yet')) return { kind: 'cleanupNotYet', ...base };
    return { kind: 'packagesFailed', ...base };
  }
  if (command === 'neustart') return { kind: 'rebootRefused', ...base };
  if (command === 'pruefen' && lines.includes('apt-get update: fehler')) return { kind: 'listFailed', ...base };
  if (command !== 'aktualisieren') return { kind: 'stepFailed', ...base };
  const has = (name: string) => lines.includes(`== ${name} ==`);
  if (!has('pull')) return { kind: 'updatePrepare', ...base };
  if (!has('start')) return { kind: 'updatePull', ...base };
  if (!has('aufraeumen')) return { kind: 'updateStart', ...base };
  return { kind: 'updateNotRunning', ...base };
}

// Changelogs from the subcommand aenderungen: one section "aenderungen <source package>" per source package
// (spec/architecture.md). Text lines come behind "| ", so nothing in a changelog reads as a key or a section.
export interface Changes {
  source: string; // the source package; its binary packages share one changelog
  packages: string[];
  from: string; // installed version of the first package
  to: string;
  lines: string[]; // the entries newer than the installed version, newest first
  unavailable: boolean; // apt-get changelog failed or timed out, or the package source has no changelog address
  truncated: boolean; // cut after the line limit of the helper script
}

export function parseChanges(text: string): Changes[] {
  const out: Changes[] = [];
  for (const [key, lines] of sections(text)) {
    const m = /^aenderungen (\S+)$/.exec(key);
    if (!m) continue;
    const v = values(lines.filter((l) => !l.startsWith('|')));
    out.push({
      source: m[1],
      packages: (v.pakete ?? '').split(' ').filter(Boolean),
      from: v.alt ?? '',
      to: v.neu ?? '',
      lines: lines.filter((l) => l.startsWith('|')).map((l) => l.replace(/^\| ?/, '')),
      unavailable: v.fehler !== undefined,
      truncated: v.gekuerzt === 'ja',
    });
  }
  return out;
}
