import { Card, Spinner } from '@heroui/react';
import type { SystemView } from '../../server/api.ts';
import { clock } from '../run.ts';
import { summarize, type Status } from '../status.ts';
import { toneOf, type Tone } from '../tone.ts';
import { usePrefs } from '../usePrefs.ts';
import { AlertIcon, CheckIcon, DownloadIcon, RebootIcon, SearchIcon } from './icons.tsx';

const circle: Record<Tone, string> = {
  ok: 'bg-success-soft text-success',
  todo: 'bg-warning-soft text-warning',
  running: 'bg-accent-soft text-accent',
  error: 'bg-danger-soft text-danger',
  none: 'bg-default text-muted',
};
const number: Record<Tone, string> = { ok: 'text-success', todo: 'text-warning', running: 'text-accent', error: 'text-danger', none: 'text-foreground' };

// Counters always shown; „Nicht geprüft“ and „Läuft gerade“ only while a system is in them.
const COUNTERS: Status[] = ['none', 'ok', 'updates', 'reboot', 'running', 'error'];
const ALWAYS: Status[] = ['ok', 'updates', 'reboot', 'error'];

// The box at the top of the overview: the most pressing status in one line, the rest as counters.
export function OverviewSummary({ systems }: { systems: SystemView[] }) {
  const { t } = usePrefs();
  const { counts, lead, firstCheck, lastCheck } = summarize(systems);
  const todo = counts.updates + counts.reboot;
  const head =
    lead === 'updates' && counts.reboot ? t.summaryHead.todo(todo) : lead === 'ok' ? t.summaryHead.ok() : t.summaryHead[lead](counts[lead]);
  const leadCount = lead === 'updates' || lead === 'reboot' ? todo : counts[lead];
  const others = systems.length - leadCount;

  const line: string[] = [];
  if (lead === 'none') line.push(t.summaryNoneHint);
  else {
    if (lead !== 'ok' && others > 0 && counts.ok === others) line.push(t.summaryOthersOk(others));
    if (counts.none) line.push(t.summaryUnchecked(counts.none));
    else if (firstCheck && lastCheck) {
      const from = clock(t, firstCheck);
      const to = clock(t, lastCheck);
      line.push(from === to ? t.summaryCheckedAt(systems.length, to) : t.summaryCheckedBetween(from, to));
    }
  }

  const tone = toneOf[lead];
  const Icon = { ok: CheckIcon, updates: DownloadIcon, reboot: RebootIcon, error: AlertIcon, none: SearchIcon, running: SearchIcon }[lead];

  return (
    <Card>
      <Card.Content className="flex flex-col gap-5">
        <div className="flex items-center gap-4">
          <div className={`flex size-12 shrink-0 items-center justify-center rounded-full ${circle[tone]}`}>
            {lead === 'running' ? <Spinner size="sm" /> : <Icon size={22} />}
          </div>
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{head}</h2>
            {line.length > 0 && <p className="text-sm text-muted">{line.join(' ')}</p>}
          </div>
        </div>
        <ul className="flex flex-wrap gap-2">
          {COUNTERS.filter((st) => ALWAYS.includes(st) || counts[st] > 0).map((st) => (
            <li key={st} className="min-w-28 rounded-xl bg-default/40 px-4 py-2.5">
              <div className={`text-xl font-semibold ${counts[st] ? number[toneOf[st]] : 'text-muted'}`}>{counts[st]}</div>
              <div className="text-xs text-muted">{t.status[st]}</div>
            </li>
          ))}
        </ul>
      </Card.Content>
    </Card>
  );
}
