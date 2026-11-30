import { Button, Card } from '@heroui/react';
import { changesBlocker, oldQemuVms, type SystemView } from '../../server/api.ts';
import { clock, commandLabel } from '../run.ts';
import { steps, type Step, type StepView } from '../status.ts';
import type { Texts } from '../texts.ts';
import { usePrefs } from '../usePrefs.ts';

// The line under a step: what came out when it went through, why it cannot run, or what it does.
function line(t: Texts, s: SystemView, v: StepView): string {
  if (v.state === 'off' && v.reason === 'pbsNight' && s.pbsNight) {
    return (v.step === 'neustart' ? t.pbsNightReboot : t.pbsNightVms)(s.pbsNight.from, s.pbsNight.to);
  }
  if (v.state === 'off' && v.reason) {
    const texts = v.step === 'probe' ? t.probeBlocker : v.step === 'neustart' ? t.rebootBlocker : v.step === 'kernel-entfernen' ? t.cleanupBlocker : v.step === 'vms-neustarten' ? t.vmRestartBlocker : t.applyBlocker;
    return texts[v.reason] ?? '';
  }
  if (v.state === 'done') {
    if (v.step === 'pruefen' && s.check) return t.checkDone(clock(t, s.check.at), s.check.result.packages.length);
    if (v.step === 'probe' && s.probe) return t.probeDone(clock(t, s.probe.at), s.probe.result.install, s.probe.result.remove);
    if (v.step === 'ausfuehren' && s.apply) return t.applyDone(clock(t, s.apply.at), s.apply.result.aptExit === 0);
  }
  if (v.step === 'neustart' && s.type === 'pve') return t.rebootHintPve;
  if (v.step === 'vms-neustarten') return t.vmRestartHint(oldQemuVms(s).length);
  if (v.step === 'kernel-entfernen' && s.check?.result.autoremove) return t.cleanupHint(s.check.result.autoremove.packages.length);
  return t.stepHint[v.step];
}

const mark = { done: '✓', next: '', ready: '', off: '' };

// Prüfen → Probe → Ausführen → Neu starten → VMs neu starten → Alte Kernel entfernen in one place; the step that is due is the main button.
// „Änderungen“ stands next to „Probe“ and is never the main button: it only reads (spec/capabilities/system-update.md).
export function StepBar({ s, busy, onStep, onChanges }: { s: SystemView; busy: boolean; onStep: (step: Step) => void; onChanges: () => void }) {
  const { t } = usePrefs();
  const list = steps(s);
  return (
    <Card aria-label={t.steps}>
      <Card.Content>
        <ol className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3">
          {list.map((v, i) => (
            <li
              key={v.step}
              className={`flex flex-col gap-2.5 rounded-xl border p-3.5 ${v.state === 'next' ? 'border-accent ring-1 ring-accent' : 'border-default'} ${v.state === 'off' ? 'bg-default/40' : ''}`}
            >
              <span className="flex items-center gap-2 font-semibold">
                <span
                  className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs ${
                    v.state === 'done' ? 'bg-success/15 text-success' : v.state === 'next' ? 'bg-accent text-white' : 'bg-default text-muted'
                  }`}
                  aria-hidden="true"
                >
                  {mark[v.state] || i + 1}
                </span>
                {commandLabel(t)[v.step]}
              </span>
              <span className="flex-1 text-xs text-muted">{line(t, s, v)}</span>
              <span className="flex flex-wrap gap-2">
                <Button
                  variant={v.state === 'next' ? 'primary' : 'outline'}
                  isDisabled={busy || v.state === 'off'}
                  onPress={() => onStep(v.step)}
                >
                  {commandLabel(t)[v.step]}
                </Button>
                {v.step === 'probe' && v.state !== 'off' && (
                  <Button variant="outline" isDisabled={(busy && s.running !== 'aenderungen') || !!changesBlocker(s)} onPress={onChanges}>
                    {t.changes}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ol>
      </Card.Content>
    </Card>
  );
}
