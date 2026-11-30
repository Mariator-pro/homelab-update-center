// Steps of a flow in one row: each step is inactive, active or
// complete (data-status). All steps are equally wide, the title stands under its circle, and the line runs from
// circle to circle; the line behind a complete step is in the accent colour.
// - inactive: outlined circle with the number in the full text colour (not muted: it is not off, only not yet due)
// - active: circle and number in the accent colour, not filled
// - complete: filled accent circle, the tick draws itself
// A step can be selected when onStepChange is given and canGo allows it; hovering then tints an inactive circle like
// an outline button and brings the title to full colour.
import { Button } from '@heroui/react';

export type StepStatus = 'inactive' | 'active' | 'complete';

const statusOf = (n: number, current: number): StepStatus => (n < current ? 'complete' : n === current ? 'active' : 'inactive');

const INDICATOR: Record<StepStatus, string> = {
  inactive: 'border-border text-default-foreground group-data-[clickable=true]:group-hover:bg-default/60',
  active: 'border-accent text-accent',
  complete: 'border-transparent bg-accent text-accent-foreground',
};

export function Stepper({
  steps,
  current,
  canGo = () => false,
  onStepChange,
  label,
  doneLabel,
}: {
  steps: string[];
  current: number;
  canGo?: (n: number) => boolean;
  onStepChange?: (n: number) => void;
  label: string;
  doneLabel: string; // read out after the title of a complete step, e.g. "done"
}) {
  return (
    <ol aria-label={label} className="m-0 flex list-none items-start p-0">
      {steps.map((title, n) => {
        const status = statusOf(n, current);
        const clickable = !!onStepChange && n !== current && canGo(n);
        return (
          <li key={title} data-status={status} aria-current={status === 'active' ? 'step' : undefined} className="relative flex flex-1 justify-center">
            {/* a ghost button like the entries of the sidebar; the classes replace its own look */}
            <Button
              variant="ghost"
              isDisabled={!clickable}
              onPress={() => onStepChange?.(n)}
              data-clickable={clickable || undefined}
              className="group h-auto max-w-full min-w-0 flex-col items-center gap-2 rounded-lg p-0 font-normal hover:bg-transparent data-[disabled=true]:cursor-default data-[disabled=true]:opacity-100 data-[pressed=true]:scale-100"
            >
              <span
                className={`relative grid size-7 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums transition-colors duration-200 ease-out ${INDICATOR[status]}`}
              >
                {status === 'complete' ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-[60%]">
                    {/* draws itself: dash offset from the full length (23) to 0 */}
                    <path d="M4 12.5 9 17.5 20 6.5" className="[stroke-dasharray:23] motion-safe:animate-[stepper-tick_150ms_linear_15ms_backwards]" />
                  </svg>
                ) : (
                  n + 1
                )}
              </span>
              <span
                className={`text-center text-sm font-medium whitespace-normal transition-colors duration-200 ease-out ${
                  status === 'inactive' ? 'text-muted group-data-[clickable=true]:group-hover:text-foreground' : 'text-foreground'
                }`}
              >
                {title}
                {status === 'complete' && <span className="sr-only"> ({doneLabel})</span>}
              </span>
            </Button>
            {n < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute top-[13px] right-[calc(-50%+14px)] left-[calc(50%+14px)] h-0.5 rounded-full transition-colors duration-200 ${status === 'complete' ? 'bg-accent' : 'bg-separator'}`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
