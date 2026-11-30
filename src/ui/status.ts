// One status per system and per row, and the next step (spec/capabilities/status-and-steps.md). No texts here:
// the page maps the keys to texts.ts.
import type { Container } from '../core/parse.ts';
import { applyBlocker, cleanupBlocker, freshProbe, oldQemuVms, rebootable, rebootBlocker, vmRestartBlocker, type SystemView } from '../server/api.ts';

// Colours: none grey, ok green, updates and reboot yellow, running blue, error red.
export type Status = 'none' | 'ok' | 'updates' | 'reboot' | 'running' | 'error';

export type Step = 'pruefen' | 'probe' | 'ausfuehren' | 'neustart' | 'vms-neustarten' | 'kernel-entfernen';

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

// One entry per step of the step bar. done: went through for the current state; next: the main button;
// ready: possible, not due; off: not possible now, `reason` says why (keys of texts.ts).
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
  else if (check.packages.length === 0) out.push({ step: 'probe', state: 'off', reason: 'nothing' });
  else out.push(mark('probe', freshProbe(s)));

  const blocker = applyBlocker(s);
  if (applyDone(s) && (!check || check.packages.length === 0)) out.push({ step: 'ausfuehren', state: 'done' });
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

  // old kernels only where apt would remove some (pve and PBS); before the reboot it says why it has to wait
  if (s.type !== 'docker' && check?.autoremove?.packages.length) {
    const cb = cleanupBlocker(s);
    if (cb) out.push({ step: 'kernel-entfernen', state: 'off', reason: cb });
    else out.push(mark('kernel-entfernen', false));
  }
  return out;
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
