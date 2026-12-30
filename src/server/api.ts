// What server and page share: the start key's names and the state the page shows.
import type { ApplyResult, Changes, CheckResult, ProbeResult, Problem, SetupCheck } from '../core/parse.ts';
import type { Command, Config, NightWindow, SystemId, SystemType } from '../core/systems.ts';

export const TOKEN_HEADER = 'x-update-center-token';
export const TOKEN_HASH = 'token';
export const TOKEN_META = 'update-center-token';
export const PREFS_META = 'update-center-prefs';
// In the address the desktop app opens its window at: the page plays the start animation.
export const INTRO_PARAM = 'intro';

// Choices made in the interface. The server keeps them: the port changes with every start, and the browser keeps
// what a page stores per port.
export type Theme = 'system' | 'light' | 'dark';
export interface PrefsView {
  lang?: string; // language of the interface, e.g. "de"
  theme?: Theme;
  sidebarCollapsed?: boolean; // the sidebar shows only its icons
}

// Output lines of a run kept for the page; the run log keeps all of them.
export const MAX_LINES = 2000;

export interface LastRun {
  command: Command;
  at: string;
  code: number | null;
  log?: string; // file name in the logs folder
  service?: string; // container update only
  version?: string; // container update with a fixed version only
  problem?: Problem; // why it failed
  auto?: boolean; // started by the app itself (automatic check), not by a click
}

// What the page shows per service; a service missing from the list is unknown to What's Up Docker.
export type NewVersion = (
  | { kind: 'version'; to: string; link?: string } // new tag, fixed version
  | { kind: 'image'; link?: string } // same tag, new digest (Uptime Kuma on 2)
  | { kind: 'current' }
) & { installedLink?: string }; // release notes of the running tag

export type WudError = 'noToken' | 'unreachable' | 'refused';

export type WudAnswer = { services: Record<string, NewVersion> } | { error: WudError };

export interface SystemView {
  id: SystemId;
  name: string;
  short?: string; // name in the collapsed sidebar
  type: SystemType;
  host: string;
  user: string;
  rebootable: boolean; // the app may reboot it: pve, PBS, and Docker VMs that systems.json allows
  pbsVmid?: string; // pve only: the VM PBS runs in, not restarted during the PBS night
  pbsNight?: NightWindow; // PBS and a pve with a PBS VM: when the backup and night jobs run
  helperOutdated?: boolean; // the last check found another helper script than the app's own
  running?: Command;
  updating?: string; // the service of the running container update
  rebooting?: string; // since when the system reboots; until it answers over SSH again
  rebootingWith?: string; // a VM: the name of the pve it reboots with
  updates: Record<string, LastRun>; // last container update per service, kept across checks
  output: string[]; // of the running or last run
  lastRun?: LastRun;
  check?: { at: string; result: CheckResult };
  probe?: { at: string; result: ProbeResult };
  changes?: { at: string; list: Changes[] }; // changelogs of the open packages, from the last „Änderungen“
  apply?: { at: string; code: number | null; result: ApplyResult }; // last system update
  versions?: { at: string; services?: Record<string, NewVersion>; error?: WudError }; // from What's Up Docker, Docker VMs only
  lynisAccepted?: Record<string, string>; // findings of Lynis the user accepted: key and when (lynis.json)
}

export interface StateView {
  systems: SystemView[];
  logs: string; // folder of the run logs, to tell the user where they are
  config: { file: string; error?: string; missing?: boolean }; // systems.json; without it no systems
  setup?: string; // the start of the setup-system command for this app, e.g. npm run setup-system --
  appUpdate?: AppUpdateView; // a newer release of the app, desktop app only
}

export interface AppUpdateView {
  version: string; // without "v"
  url: string; // its release page
  installable: boolean; // the app installs it itself (Windows); macOS only links to the download
  percent?: number; // while it is downloaded
  restarting?: boolean; // downloaded, the app is about to restart into it
}

// What the setup assistant needs from this computer (ADR 0024).
export interface SetupView {
  platform: 'mac' | 'windows' | 'other';
  keyFile: string; // the app key, ~/.ssh/update-center
  keyExists: boolean; // the key and its .pub are there
  keyCommands: string[]; // make the key and keep its passphrase in the keychain or the ssh-agent
  tokenCommand: string; // store the token of What's Up Docker, in a terminal
  config?: Config; // systems.json as it is now, to change it
}

// The check of one system in the assistant: the host key must be known first (the app never asks, BatchMode=yes).
export interface SetupCheckView {
  knownHost: boolean;
  checks?: SetupCheck[];
  problem?: Problem;
  helperOutdated?: boolean; // the helper script on the system differs from the app's; an older one reports no hash
}

export type WudWatchersView = { watchers: string[] } | { error: WudError };

export type ErrorCode = 'invalidRequest' | 'unknownSystem' | 'busy' | 'noUpdate' | 'notReady' | 'noReboot' | 'noCleanup' | 'noPackageCleanup' | 'noVmRestart' | 'noChanges' | 'licensesMissing' | 'invalidConfig' | 'appUpdateFailed';

// The open source licenses of the bundled packages, as the build wrote them.
export interface LicensesView {
  text: string;
}

// pve, PBS, and Docker VMs that systems.json allows; the others reboot by themselves after unattended-upgrades.
export const rebootable = (v: SystemView) => v.rebootable;

// The dry run belongs to the current check (a check refreshes the package list).
export const freshProbe = (v: SystemView) => !!v.probe && !!v.check && v.probe.at >= v.check.at;

// Why „Neu starten“ is not possible now; undefined when it is. Server and page use the same rule.
// PBS: not during backup and night jobs from systems.json, on the clock of this computer (same time zone as PBS).
export function rebootBlocker(v: SystemView, now = new Date()): 'notRebootable' | 'noCheck' | 'notPending' | 'pbsNight' | undefined {
  if (!rebootable(v)) return 'notRebootable';
  if (!v.check) return 'noCheck';
  if (!v.check.result.kernel.rebootPending) return 'notPending';
  if (v.type === 'pbs' && inNight(v.pbsNight, now)) return 'pbsNight';
  return undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const inNight = (n: NightWindow | undefined, now: Date) => {
  if (!n) return false;
  const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return hhmm >= n.from && hhmm < n.to;
};

// The running VMs of pve that still use the old QEMU binary.
export const oldQemuVms = (v: SystemView) => (v.check?.result.vms ?? []).filter((vm) => vm.status === 'running' && vm.oldQemu);

// Why „VMs neu starten“ is not possible now; undefined when it is. Server and page use the same rule
// (spec/capabilities/vm-restart.md). A pending reboot of pve restarts the VMs anyway.
export function vmRestartBlocker(v: SystemView, now = new Date()): 'notHere' | 'noCheck' | 'running' | 'hostReboot' | 'nothing' | 'pbsNight' | undefined {
  if (v.type !== 'pve') return 'notHere';
  const check = v.check?.result;
  if (!check) return 'noCheck';
  if (check.applyRunning || check.vmRestartRunning) return 'running';
  if (check.kernel.rebootPending) return 'hostReboot';
  const vms = oldQemuVms(v);
  if (vms.length === 0) return 'nothing';
  if (vms.some((vm) => vm.id === v.pbsVmid) && inNight(v.pbsNight, now)) return 'pbsNight';
  return undefined;
}

// Kernel images and headers; the same rule as is_kernel_package in the helper script, which checks again.
export const isKernelPackage = (name: string) => /^(proxmox|pve)-(kernel|headers)-[0-9]|^linux-(image|headers|kbuild)-[0-9]/.test(name);

// Why „Alte Kernel entfernen“ is not possible now; undefined when it is. Server and page use the same rule
// (spec/capabilities/kernel-cleanup.md).
export function cleanupBlocker(v: SystemView): 'noCheck' | 'running' | 'afterReboot' | 'listFailed' | 'nothing' | 'other' | undefined {
  const check = v.check?.result;
  if (!check) return 'noCheck';
  if (check.applyRunning || check.vmRestartRunning) return 'running';
  if (check.kernel.rebootPending) return 'afterReboot';
  if (check.autoremove?.failed) return 'listFailed';
  if (!check.autoremove?.packages.length) return 'nothing';
  if (!check.autoremove.packages.every(isKernelPackage)) return 'other';
  return undefined;
}

// The package apt must never remove on each kind of system; the same as important_package in the helper script.
export const IMPORTANT_PACKAGE: Record<SystemView['type'], string> = { pve: 'proxmox-ve', pbs: 'proxmox-backup-server', docker: 'docker-ce' };

// Packages that must stay with any cleanup: the important one, the running kernel and the meta packages that bring new
// kernels (linux-image-amd64, proxmox-default-kernel); the same rules as cmd_kernel_entfernen in the helper script.
const mustStay = (v: SystemView, p: string) => {
  const running = v.check?.result.kernel.running;
  return (
    p === IMPORTANT_PACKAGE[v.type] ||
    /^linux-image-[a-z]/.test(p) ||
    p === 'proxmox-default-kernel' ||
    (!!running && (p.endsWith(`-${running}`) || p.endsWith(`-${running}-signed`)))
  );
};

// Why „Nicht benötigte Pakete entfernen“ is not possible now; undefined when it is. Only for a list with more than
// kernels; a list of kernels alone goes with „Alte Kernel entfernen“ (spec/capabilities/kernel-cleanup.md).
export function packageCleanupBlocker(v: SystemView): 'noCheck' | 'running' | 'afterReboot' | 'listFailed' | 'nothing' | 'onlyKernels' | 'important' | undefined {
  const check = v.check?.result;
  if (!check) return 'noCheck';
  if (check.applyRunning || check.vmRestartRunning) return 'running';
  if (check.kernel.rebootPending) return 'afterReboot';
  if (check.autoremove?.failed) return 'listFailed';
  if (!check.autoremove?.packages.length) return 'nothing';
  if (check.autoremove.packages.every(isKernelPackage)) return 'onlyKernels';
  if (check.autoremove.packages.some((p) => mustStay(v, p))) return 'important';
  return undefined;
}

// A dry run at most this old allows „Ausführen“ (spec/capabilities/system-update.md).
export const PROBE_MAX_AGE_MS = 30 * 60 * 1000;

// Automatic check (ADR 0026): a system is checked again once its last check, done or failed, is an hour old.
export const CHECK_EVERY_MS = 60 * 60 * 1000;

// Whether the app should check this system now on its own: not while something runs on it, not while a dry run
// still counts, since a newer check would make it old and „Ausführen“ would ask for a new one, and not after a failed
// run other than „Prüfen“, whose error and output stay on the page until the user acts.
export function autoCheckDue(v: SystemView, now = Date.now()): boolean {
  if (v.running || v.rebooting) return false;
  if (v.lastRun && v.lastRun.command !== 'pruefen' && v.lastRun.code !== 0) return false;
  if (freshProbe(v) && now - Date.parse(v.probe!.at) <= PROBE_MAX_AGE_MS) return false;
  const tried = [v.check?.at, v.lastRun?.command === 'pruefen' ? v.lastRun.at : undefined].filter((x) => x !== undefined);
  const last = tried.length ? Math.max(...tried.map((x) => Date.parse(x))) : undefined;
  return last === undefined || now - last >= CHECK_EVERY_MS;
}

// Why „Ausführen“ is not possible now; undefined when it is. Server and page use the same rule.
export function applyBlocker(v: SystemView, now = Date.now()): 'noCheck' | 'noProbe' | 'oldProbe' | 'blocked' | 'nothing' | 'running' | undefined {
  if (!v.check) return 'noCheck';
  if (v.check.result.applyRunning) return 'running';
  // nothing open: a dry run would not change that
  if (v.check.result.packages.length === 0) return 'nothing';
  if (!v.probe || !freshProbe(v)) return 'noProbe';
  if (now - Date.parse(v.probe.at) > PROBE_MAX_AGE_MS) return 'oldProbe';
  if (v.probe.result.blocked) return 'blocked';
  if (v.probe.result.install + v.probe.result.remove === 0) return 'nothing';
  return undefined;
}

// Why „Änderungen“ cannot load now; undefined when it can. Server and page use the same rule
// (spec/capabilities/system-update.md): after a dry run that belongs to the current check, with packages to install.
export function changesBlocker(v: SystemView): 'noCheck' | 'nothing' | 'noProbe' | undefined {
  if (!v.check) return 'noCheck';
  if (v.check.result.packages.length === 0) return 'nothing';
  if (!freshProbe(v)) return 'noProbe';
  return undefined;
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// The page gets the stored choices, so it starts with them, and in development from Vite the key, where there is
// no # in the address.
export const withPageData = (html: string, prefs: PrefsView, token?: string) =>
  html.replace(
    '</head>',
    `${token ? `<meta name="${TOKEN_META}" content="${token}" />\n` : ''}<meta name="${PREFS_META}" content="${attr(JSON.stringify(prefs))}" />\n</head>`,
  );
