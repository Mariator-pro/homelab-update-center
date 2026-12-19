// One status per system and per row, and the next step (spec/capabilities/status-and-steps.md). No texts here:
// the page maps the keys to texts.ts.
import { shownFindings } from '../core/lynis.ts';
import type { Container } from '../core/parse.ts';
import { applyBlocker, cleanupBlocker, freshProbe, isKernelPackage, packageCleanupBlocker, oldQemuVms, rebootable, rebootBlocker, vmRestartBlocker, type NewVersion, type SystemView } from '../server/api.ts';

// Colours: none grey, ok green, updates and reboot yellow, running blue, error red.
export type Status = 'none' | 'ok' | 'updates' | 'reboot' | 'running' | 'error';

export type Step = 'pruefen' | 'probe' | 'ausfuehren' | 'neustart' | 'vms-neustarten' | 'kernel-entfernen' | 'pakete-entfernen';

// Why a system shows „Fehler“, the first that applies.
export type ErrorReason = 'run' | 'update' | 'blocked' | 'container' | 'vm' | 'afterCheck' | 'lastApply';

// whether a check of the helper script passed (values as in context/spec/architecture.md, subcommand ausfuehren)
export const checkOk = (key: string, value: string) =>
  key === 'container' ? value === 'ok' : key === 'sperre-2375' || key === 'app-schluessel' ? value === '1' : value === 'laeuft';

const failed = (r?: { code: number | null }) => !!r && r.code !== 0;

// the last system update is newer than the last dry run, so its result is what counts
const applyDone = (s: SystemView) => !!s.apply && (!s.probe || s.apply.at >= s.probe.at);

export const containerUpdates = (s: SystemView) =>
  (s.check?.result.containers ?? []).filter((c) => {
    const v = s.versions?.services?.[c.service];
    return v && v.kind !== 'current';
  }).length;

// open packages from a security suite, after the last check
export const securityUpdates = (s: SystemView) => (s.check?.result.packages ?? []).filter((p) => p.security).length;

// the findings of Lynis the page shows, without those that never fit this kind of system or that the user accepted
export const lynisFindings = (s: SystemView) => {
  const report = s.check?.result.lynis?.report;
  return report && shownFindings(s.type, report, s.lynisAccepted);
};

// warnings of Lynis after the last check, for the chip on the card and the tab
export const securityWarnings = (s: SystemView) => lynisFindings(s)?.warnings.length ?? 0;

export function errorReason(s: SystemView): ErrorReason | undefined {
  if (failed(s.lastRun)) return 'run';
  if (Object.values(s.updates).some(failed)) return 'update';
  const check = s.check?.result;
  if (!check) return undefined;
  if (freshProbe(s) && s.probe?.result.blocked) return 'blocked';
  if (check.containers?.some((c) => c.state !== 'running')) return 'container';
  if (check.vms?.some((vm) => vm.status !== 'running')) return 'vm';
  if (s.apply && s.check && s.apply.at >= s.check.at && Object.entries(s.apply.result.checks).some(([k, v]) => !checkOk(k, v))) return 'afterCheck';
  if (!s.apply && check.lastApply?.exit !== undefined && check.lastApply.exit !== '0') return 'lastApply';
  return undefined;
}

export function systemStatus(s: SystemView): Status {
  if (s.running || s.rebooting || s.check?.result.applyRunning || s.check?.result.vmRestartRunning) return 'running';
  if (errorReason(s)) return 'error';
  if (!s.check) return 'none';
  if (s.check.result.packages.length || containerUpdates(s)) return 'updates';
  if (s.check.result.kernel.rebootPending || oldQemuVms(s).length) return 'reboot';
  return 'ok';
}

// The step the user most likely wants next; undefined when none is due (container updates are per row).
export function nextStep(s: SystemView): Step | undefined {
  if (s.running || s.rebooting) return undefined;
  if (!s.check) return 'pruefen';
  if (s.check.result.packages.length) {
    const b = applyBlocker(s);
    if (b === 'noProbe' || b === 'oldProbe') return 'probe';
    if (!b) return 'ausfuehren';
  }
  if (s.check.result.kernel.rebootPending && !rebootBlocker(s)) return 'neustart';
  if (!vmRestartBlocker(s)) return 'vms-neustarten';
  if (!cleanupBlocker(s)) return 'kernel-entfernen';
  return undefined;
}

// One entry per step of the step bar. done: went through for the current state, or with `reason` „nothing“ not needed
// since the check found no open package; next: the main button; ready: possible, not due; off: not possible now,
// `reason` says why (keys of texts.ts).
export interface StepView {
  step: Step;
  state: 'done' | 'next' | 'ready' | 'off';
  reason?: string;
}

export function steps(s: SystemView): StepView[] {
  const next = nextStep(s);
  const check = s.check?.result;
  const mark = (step: Step, done: boolean): StepView => ({ step, state: next === step ? 'next' : done ? 'done' : 'ready' });

  const out: StepView[] = [mark('pruefen', !!check)];

  if (!check) out.push({ step: 'probe', state: 'off', reason: 'noCheck' });
  // nothing open with a fresh package list: nothing to do here, so the step counts as done and the line runs on to the
  // step that is due; with an old list it may only look like nothing, so it stays grey
  else if (check.packages.length === 0) out.push({ step: 'probe', state: check.listUpdated ? 'done' : 'off', reason: 'nothing' });
  else out.push(mark('probe', freshProbe(s)));

  const blocker = applyBlocker(s);
  if (applyDone(s) && (!check || check.packages.length === 0)) out.push({ step: 'ausfuehren', state: 'done' });
  else if (check && check.packages.length === 0) out.push({ step: 'ausfuehren', state: check.listUpdated ? 'done' : 'off', reason: 'nothing' });
  else if (blocker) out.push({ step: 'ausfuehren', state: 'off', reason: blocker });
  else out.push(mark('ausfuehren', false));

  // a reboot only where it can be needed: pending, or the dry run brings a new kernel
  if (rebootable(s) && check && (check.kernel.rebootPending || (freshProbe(s) && s.probe?.result.kernel))) {
    const rb = rebootBlocker(s);
    if (rb) out.push({ step: 'neustart', state: 'off', reason: rb === 'notPending' ? 'afterApply' : rb });
    else out.push(mark('neustart', false));
  }

  // VMs with the old QEMU (pve); with a pending reboot of pve it says the reboot does it
  if (s.type === 'pve' && oldQemuVms(s).length) {
    const vb = vmRestartBlocker(s);
    if (vb) out.push({ step: 'vms-neustarten', state: 'off', reason: vb });
    else out.push(mark('vms-neustarten', false));
  }

  // old kernels only where apt would remove some; before the reboot it says why it has to wait. With more than kernels
  // in the list „Nicht benötigte Pakete entfernen“ instead, never the main button
  if (check?.autoremove?.packages.length) {
    if (check.autoremove.packages.every(isKernelPackage)) {
      const cb = cleanupBlocker(s);
      if (cb) out.push({ step: 'kernel-entfernen', state: 'off', reason: cb });
      else out.push(mark('kernel-entfernen', false));
    } else {
      const pb = packageCleanupBlocker(s);
      out.push(pb ? { step: 'pakete-entfernen', state: 'off', reason: pb } : { step: 'pakete-entfernen', state: 'ready' });
    }
  }
  return out;
}

// The first number of a version tag ("18.7", "v2.1.0", "26.10.28" → 18, 2, 26); none for "latest", "2" or "alpine".
const major = (tag: string) => /^v?(\d+)[.\-_]/.exec(tag)?.[1];

// The tag of an image ("docker.io/library/postgres:18.7" → "18.7"); none without one, also past a registry port.
export const imageTag = (image: string) => {
  const last = (image.split('/').pop() ?? image).split('@')[0];
  return last.includes(':') ? last.slice(last.lastIndexOf(':') + 1) : undefined;
};

// A new fixed version whose first number differs from the running one (18.7 → 19.0): it may need changes before the
// update, like a database, so the page asks first (spec/capabilities/container-update.md). A tag like "2" or "latest"
// has no number to compare and never counts.
export function majorUpdate(image: string, v?: NewVersion): boolean {
  if (v?.kind !== 'version') return false;
  const from = imageTag(image);
  const a = from && major(from);
  const b = major(v.to);
  return !!a && !!b && a !== b;
}

// The state of one container row: a failed update stays until the next update of that service.
export type RowStatus = 'error' | 'stopped' | 'updates' | 'ok' | 'unknown';

export function containerStatus(s: SystemView, c: Container): RowStatus {
  if (failed(s.updates[c.service])) return 'error';
  if (c.state !== 'running') return 'stopped';
  const v = s.versions?.services?.[c.service];
  if (!v) return 'unknown';
  return v.kind === 'current' ? 'ok' : 'updates';
}

// The summary at the top of the overview: how many systems are in each status, the one that leads the headline
// (error, then running, then something to do, then not checked, else up to date) and the span of the checks.
export interface Summary {
  counts: Record<Status, number>;
  lead: Status;
  firstCheck?: string;
  lastCheck?: string;
}

const LEAD: Status[] = ['error', 'running', 'updates', 'reboot', 'none', 'ok'];

export function summarize(systems: SystemView[]): Summary {
  const counts: Record<Status, number> = { none: 0, ok: 0, updates: 0, reboot: 0, running: 0, error: 0 };
  for (const s of systems) counts[systemStatus(s)]++;
  const checks = systems.flatMap((s) => (s.check ? [s.check.at] : [])).sort();
  return { counts, lead: LEAD.find((st) => counts[st] > 0) ?? 'none', firstCheck: checks[0], lastCheck: checks.at(-1) };
}
