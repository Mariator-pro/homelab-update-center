import { Button, Card } from '@heroui/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { changesBlocker, oldQemuVms, type SystemView } from '../../server/api.ts';
import { clock, commandLabel } from '../run.ts';
import { steps, type Step, type StepView } from '../status.ts';
import type { Texts } from '../texts.ts';
import { usePrefs } from '../usePrefs.ts';
import { StepIndicator, type StepStatus } from './Stepper.tsx';

// The line under a step: what came out when it went through, why it cannot run, or what it does.
function line(t: Texts, s: SystemView, v: StepView): string {
  if (v.state === 'off' && v.reason === 'pbsNight' && s.pbsNight) {
    return (v.step === 'neustart' ? t.pbsNightReboot : t.pbsNightVms)(s.pbsNight.from, s.pbsNight.to);
  }
  if ((v.state === 'off' || v.state === 'done') && v.reason) {
    const texts = v.step === 'probe' ? t.probeBlocker : v.step === 'neustart' ? t.rebootBlocker : v.step === 'kernel-entfernen' ? t.cleanupBlocker : v.step === 'pakete-entfernen' ? t.packageCleanupBlocker : v.step === 'vms-neustarten' ? t.vmRestartBlocker : t.applyBlocker;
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
  if (v.step === 'pakete-entfernen' && s.check?.result.autoremove) return t.packageCleanupHint(s.check.result.autoremove.packages.length);
  return t.stepHint[v.step];
}

// the look of the steps of the setup (Stepper.tsx), but left-aligned, the line from circle to circle: done filled with a tick, the due step as a ring, the rest grey
const statusOf: Record<StepView['state'], StepStatus> = { done: 'complete', next: 'active', ready: 'inactive', off: 'inactive' };

// a step with a button: not possible ones have none, nor „Probe“ and „Ausführen“ with nothing left to install
const actionable = (v: StepView) => v.state !== 'off' && !(v.state === 'done' && v.reason === 'nothing') && !(v.step === 'ausfuehren' && v.state === 'done');

// Prüfen → Probe → Ausführen → Neu starten → VMs neu starten → Alte Kernel entfernen in one place: the steps in one
// row (one below the other when the row is too narrow), each with its line and, when possible, its button; the step
// that is due is the main button.
// „Änderungen“ stands next to „Probe“ and is never the main button: it only reads (spec/capabilities/system-update.md).
// Below this width per step (and the gap between steps) a button like „Alte Kernel entfernen“ no longer fits, so the
// steps stand one below the other.
const STEP_MIN = 190;
const STEP_GAP = 24;

// the width of an element, renewed when it changes; measured before the first paint, so the steps don't jump from
// side by side to one below the other in a narrow window
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export function StepBar({ s, busy, onStep, onChanges }: { s: SystemView; busy: boolean; onStep: (step: Step) => void; onChanges: () => void }) {
  const { t } = usePrefs();
  const list = steps(s);
  // the step that runs now; the steps after it start over, so they show grey until it is done
  const isRunning = (v: StepView) => s.running === v.step || (v.step === 'neustart' && !!s.rebooting);
  const runIndex = list.findIndex(isRunning);
  const [ref, width] = useWidth<HTMLOListElement>();
  // side by side while every step has room, else one below the other with the line running down
  const row = width === 0 || width >= list.length * STEP_MIN + (list.length - 1) * STEP_GAP;
  return (
    <Card aria-label={t.steps}>
      <Card.Content>
        <ol
          ref={ref}
          className={`m-0 list-none p-0 ${row ? 'grid items-start gap-x-6' : 'flex flex-col gap-4'}`}
          style={row ? { gridTemplateColumns: `repeat(${list.length}, minmax(0, 1fr))` } : undefined}
        >
          {list.map((v, i) => {
            // the step that runs now stays the blue ring, with a spinner in place of its number
            const running = i === runIndex;
            const status = running ? 'active' : runIndex >= 0 && i > runIndex ? 'inactive' : statusOf[v.state];
            const buttons = actionable(v) && (
              <>
                <Button variant={v.state === 'next' ? 'primary' : 'outline'} isDisabled={busy} onPress={() => onStep(v.step)}>
                  {commandLabel(t)[v.step]}
                </Button>
                {v.step === 'probe' && (
                  <Button variant="outline" isDisabled={(busy && s.running !== 'aenderungen') || !!changesBlocker(s)} onPress={onChanges}>
                    {t.changes}
                  </Button>
                )}
              </>
            );
            const title = (
              <span className={`text-sm font-medium ${status === 'inactive' ? 'text-muted' : 'text-foreground'}`}>
                {commandLabel(t)[v.step]}
                {status === 'complete' && <span className="sr-only"> ({t.setup.stepDone})</span>}
              </span>
            );
            const lineColor = status === 'complete' ? 'bg-accent' : 'bg-separator';
            return row ? (
              <li key={v.step} data-status={status} aria-current={status === 'active' ? 'step' : undefined} className="relative flex min-w-0 flex-col items-start gap-2">
                <StepIndicator status={status} n={i + 1} running={running} />
                {title}
                {/* always three lines and the row of buttons, so the bar keeps its height when a step changes */}
                <span className="line-clamp-3 min-h-[3lh] text-xs text-muted" title={line(t, s, v)}>
                  {line(t, s, v)}
                </span>
                <span className="flex min-h-11 flex-wrap gap-2 pt-1">{buttons}</span>
                {i < list.length - 1 && (
                  <span aria-hidden="true" className={`absolute top-[13px] -right-6 left-7 h-0.5 rounded-full transition-colors duration-200 ${lineColor}`} />
                )}
              </li>
            ) : (
              <li key={v.step} data-status={status} aria-current={status === 'active' ? 'step' : undefined} className="relative flex min-w-0 gap-3">
                <StepIndicator status={status} n={i + 1} running={running} />
                <span className="flex min-w-0 flex-1 flex-col gap-1 pt-1">
                  {title}
                  <span className="text-xs text-muted">{line(t, s, v)}</span>
                  {buttons && <span className="flex flex-wrap gap-2 pt-1">{buttons}</span>}
                </span>
                {i < list.length - 1 && (
                  <span aria-hidden="true" className={`absolute top-7 -bottom-4 left-[13px] w-0.5 rounded-full transition-colors duration-200 ${lineColor}`} />
                )}
              </li>
            );
          })}
        </ol>
      </Card.Content>
    </Card>
  );
}
