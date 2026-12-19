import type { Command } from '../core/systems.ts';
import { freshProbe, oldQemuVms, rebootable, type ErrorCode, type LastRun, type SystemView } from '../server/api.ts';
import { ApiError, post } from './api.ts';
import { containerUpdates, errorReason, systemStatus } from './status.ts';
import type { Texts } from './texts.ts';
import { usePrefs } from './usePrefs.ts';
import { time } from './dates.ts';

// Time of day in the one format of all apps (src/ui/dates.ts), in the interface language.
export const clock = (t: Texts, iso: string) => time(iso, t.locale);

// When the system was checked and, if it belongs to that check, when the dry run ran.
export const checkTimes = (t: Texts, s: SystemView) =>
  [s.check && t.checkedAt(clock(t, s.check.at)), freshProbe(s) && s.probe && t.probeAt(clock(t, s.probe.at))].filter(Boolean).join(' · ');
export const commandLabel = (t: Texts): Record<Command, string> => ({
  pruefen: t.check,
  probe: t.probe,
  aenderungen: t.changes,
  ausfuehren: t.apply,
  neustart: t.reboot,
  'kernel-entfernen': t.cleanup,
  'pakete-entfernen': t.packageCleanup,
  'vms-neustarten': t.vmRestart,
  sicherheit: t.securityCheck,
  aktualisieren: t.update,
});

// What the running run does, for the spinner.
export function runningText(t: Texts, s: SystemView): string {
  if (s.rebooting) return s.rebootingWith ? t.rebootingWith(s.rebootingWith) : t.rebooting;
  const texts: Partial<Record<Command, string>> = {
    aktualisieren: t.updating(s.updating),
    ausfuehren: t.applying,
    'kernel-entfernen': t.cleaning,
    'pakete-entfernen': t.packageCleaning,
    'vms-neustarten': t.vmRestarting,
    probe: t.probing,
    aenderungen: t.loadingChanges,
    sicherheit: t.securityChecking,
  };
  return (s.running && texts[s.running]) || t.checking;
}

// What went wrong in a run, for the popup and the notice; undefined when it went through.
export interface Failure {
  title: string;
  text: string;
  detail?: string;
  log?: string;
}

export function describe(t: Texts, s: SystemView, r: LastRun | undefined): Failure | undefined {
  if (!r || r.code === 0) return undefined;
  const kind = r.problem?.kind ?? 'other';
  const hint = r.problem?.timeout ? t.timeoutHint : kind === 'updatePull' ? t.pullHint : undefined;
  return {
    title: r.command === 'aktualisieren' && r.service ? t.updateFailedTitle(r.service) : t.failedTitle(commandLabel(t)[r.command], s.name),
    text: [t.problem[kind] ?? t.problem.other, hint].filter(Boolean).join(' '),
    ...(r.problem?.detail && { detail: r.problem.detail }),
    ...(r.log && { log: r.log }),
  };
}

export const failure = (t: Texts, s: SystemView) => (s.running ? undefined : describe(t, s, s.lastRun));

// One sentence to the status of a system, for its card on the overview.
export function summary(t: Texts, s: SystemView): string {
  const status = systemStatus(s);
  const check = s.check?.result;
  if (status === 'running') return s.running || s.rebooting ? runningText(t, s) : t.applying;
  if (status === 'error') {
    const reason = errorReason(s);
    if (reason === 'run') return `${describe(t, s, s.lastRun)?.title}.`;
    if (reason === 'update') {
      const service = Object.keys(s.updates).find((k) => s.updates[k].code !== 0) ?? '';
      return `${t.updateFailedTitle(service)}.`;
    }
    if (reason === 'container') return t.containerDown(check?.containers?.find((c) => c.state !== 'running')?.service ?? '');
    if (reason === 'vm') return t.vmDown(check?.vms?.find((vm) => vm.status !== 'running')?.name ?? '');
    return t.errorReason[reason ?? ''] ?? t.problem.other;
  }
  if (!check) return t.summaryNone;
  if (status === 'updates') return t.summaryUpdates(check.packages.length, containerUpdates(s));
  if (status === 'reboot') {
    if (!check.kernel.rebootPending) return t.summaryOldQemu(oldQemuVms(s).length);
    return rebootSummary(t, s);
  }
  return t.summaryOk(!!check.containers);
}

// Why a reboot is pending: a newer kernel, or only /run/reboot-required (e.g. after an update of libc), where the
// running kernel is already the newest.
export function rebootSummary(t: Texts, s: SystemView): string {
  const k = s.check?.result.kernel;
  const newKernel = !!k && k.installed !== '' && k.installed !== k.running;
  if (rebootable(s)) return newKernel ? t.summaryReboot : t.summaryRebootOther;
  return newKernel ? t.summaryRebootSelf : t.summaryRebootOtherSelf;
}

// Starts runs; a click the server turns down goes to onError (the popup).
export function useRun(onError: (f: Failure) => void) {
  const { t } = usePrefs();
  // codes with an own text; for a blocker the server sends its reason as the message
  const own: Partial<Record<ErrorCode, string>> = { busy: t.busy, noUpdate: t.noUpdate };
  const reasons: Partial<Record<ErrorCode, Record<string, string>>> = {
    notReady: t.applyBlocker,
    noReboot: t.rebootBlocker,
    noCleanup: t.cleanupBlocker,
    noPackageCleanup: t.packageCleanupBlocker,
    noVmRestart: t.vmRestartBlocker,
    noChanges: t.changesBlocker,
  };
  const send = (path: string, body: unknown) => {
    post(path, body).catch((e: unknown) => {
      if (!(e instanceof ApiError)) return onError({ title: t.actionFailed, text: t.appUnreachable, ...(e instanceof Error && { detail: e.message }) });
      const text = e.code && (own[e.code] ?? reasons[e.code]?.[e.message]);
      // the raw message only where no own text explains it
      const explained = !!e.code && (!!own[e.code] || !!reasons[e.code]);
      onError({ title: t.actionFailed, text: text || t.actionRefused, ...(!explained && { detail: e.message }) });
    });
  };
  // packages: for pakete-entfernen the list the question showed; the server refuses when its list differs
  const start = (system: string, command: Command, packages?: string[]) => send('/api/run', { system, command, ...(packages && { packages }) });
  const update = (system: string, service: string) => send('/api/update', { system, service });
  // accept a finding of Lynis (it moves to „Ausgeblendet“) or show it again
  const accept = (system: string, key: string, accept: boolean) => send('/api/lynis/accept', { system, key, accept });
  return { start, update, accept };
}
