import { Accordion, Button, Card, Link, Meter } from '@heroui/react';
import { findingKey, lynisLink, sysctlKey, type LynisFinding, type LynisSysctl } from '../../core/lynis.ts';
import type { SystemView } from '../../server/api.ts';
import { date, dateTime } from '../dates.ts';
import { lynisFindings } from '../status.ts';
import { usePrefs } from '../usePrefs.ts';
import { CommandLine } from './CommandLine.tsx';
import { AlertIcon } from './icons.tsx';

// The tab „Sicherheit“ of a system page: what Lynis found in its last run (spec/capabilities/security-check.md).
// The findings stay in English as Lynis writes them (ADR 0027); the app only leaves out what never fits the system.

const kv = 'grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2';
const dt = 'text-muted';

type Accept = (key: string, accept: boolean) => void;

// one finding with its explanation and „Akzeptieren“; KRNL-6000 lists its sysctl values, each to accept on its own
function Finding({ f, sysctl = [], onAccept }: { f: LynisFinding; sysctl?: LynisSysctl[]; onAccept: Accept }) {
  const { t } = usePrefs();
  const values = f.id === 'KRNL-6000' && sysctl.length > 0;
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
      <span className="w-24 shrink-0 font-mono text-xs leading-5 text-muted">{f.id}</span>
      <span className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <span>{f.text}</span>
        {f.detail && <span className="font-mono text-xs text-muted">{f.detail}</span>}
        {values && (
          <ul className="m-0 flex list-none flex-col p-0 text-xs text-muted">
            {sysctl.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center justify-between gap-x-3">
                <span>
                  <span className="font-mono">{s.key}</span> {t.lynis.sysctl(s.value, s.expected)}
                </span>
                <Button size="sm" variant="ghost" aria-label={`${t.lynis.accept} ${s.key}`} onPress={() => onAccept(sysctlKey(s), true)}>
                  {t.lynis.accept}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </span>
      {/* -my-1.5: the small buttons are taller than a line of text, so they stay level with it */}
      <span className="-my-1.5 flex items-center gap-1">
        {/* LYNIS is no test of its own, so it has no page */}
        {f.id !== 'LYNIS' && (
          <Link className="text-xs" href={lynisLink(f.id)} target="_blank" rel="noreferrer" aria-label={`${t.lynis.explain} ${f.id}`}>
            {t.lynis.explain}
            <Link.Icon />
          </Link>
        )}
        {!values && (
          <Button size="sm" variant="ghost" aria-label={`${t.lynis.accept} ${f.id}`} onPress={() => onAccept(findingKey(f), true)}>
            {t.lynis.accept}
          </Button>
        )}
      </span>
    </li>
  );
}

const list = 'm-0 list-none divide-y divide-separator p-0';

export function SecurityTab({ s, busy, setup, onCheck, onAccept }: { s: SystemView; busy: boolean; setup?: string; onCheck: () => void; onAccept: Accept }) {
  const { t } = usePrefs();
  const lynis = s.check?.result.lynis;
  const report = lynis?.report;
  const found = lynisFindings(s);
  const running = s.running === 'sicherheit' || !!lynis?.running;
  const checkButton = (
    <Button variant={report ? 'outline' : 'primary'} isDisabled={busy || running} onPress={onCheck}>
      {t.securityCheck}
    </Button>
  );

  // no check yet, an older helper script, Lynis missing, or no report yet: one card that says what to do
  const empty = (title: string | undefined, text: string, more?: React.ReactNode) => (
    <Card>
      <Card.Content className="flex flex-col items-start gap-3 text-sm">
        {title && <h2 className="m-0 font-semibold">{title}</h2>}
        <p className="m-0 text-muted">{text}</p>
        {more}
      </Card.Content>
    </Card>
  );
  if (!s.check) return empty(undefined, t.lynis.noCheck);
  if (!lynis) return empty(undefined, t.lynis.oldHelper);
  if (!lynis.installed) return empty(t.lynis.missingTitle, t.lynis.missingText, setup && <CommandLine text={`${setup} ${s.user}@${s.host} fix lynis`} />);
  if (!report || !found) return empty(t.lynis.notRunTitle, running ? t.lynis.running : t.lynis.notRunText, checkButton);

  // suggestions by area, in the order Lynis found them
  const groups = new Map<string, LynisFinding[]>();
  for (const f of found.suggestions) {
    const area = f.id.split('-')[0];
    groups.set(area, [...(groups.get(area) ?? []), f]);
  }
  const hiddenCount = found.hidden.reduce((n, h) => n + h.count, 0) + found.accepted.length;
  const index = report.index;

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex min-w-0 flex-col gap-6">
        <Card>
          <Card.Header className="flex flex-row items-center gap-2">
            {found.warnings.length > 0 && <AlertIcon size={18} className="text-warning" />}
            <Card.Title>{t.lynis.warnings}</Card.Title>
          </Card.Header>
          <Card.Content className="text-sm">
            {found.warnings.length ? (
              <ul className={list}>
                {found.warnings.map((f, i) => (
                  <Finding key={i} f={f} onAccept={onAccept} />
                ))}
              </ul>
            ) : (
              <p className="m-0 text-muted">{t.lynis.noWarnings}</p>
            )}
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <Card.Title>{t.lynis.suggestions}</Card.Title>
          </Card.Header>
          <Card.Content className="text-sm">
            {groups.size ? (
              <Accordion allowsMultipleExpanded className="rounded-xl border border-separator">
                {[...groups].map(([area, fs]) => (
                  <Accordion.Item key={area} id={area}>
                    <Accordion.Heading>
                      <Accordion.Trigger className="gap-3 px-3">
                        <span className="min-w-0 flex-1 text-left text-sm font-medium">{t.lynis.areas[area] ?? area}</span>
                        <span className="text-xs text-muted">{fs.length}</span>
                        <Accordion.Indicator />
                      </Accordion.Trigger>
                    </Accordion.Heading>
                    <Accordion.Panel>
                      <Accordion.Body className="px-3 pt-0">
                        <ul className={list}>
                          {fs.map((f, i) => (
                            <Finding key={i} f={f} sysctl={found.sysctl} onAccept={onAccept} />
                          ))}
                        </ul>
                      </Accordion.Body>
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            ) : (
              <p className="m-0 text-muted">{t.lynis.noSuggestions}</p>
            )}
          </Card.Content>
        </Card>

        {hiddenCount > 0 && (
          <Card>
            <Card.Content className="text-sm">
              <Accordion>
                <Accordion.Item id="hidden">
                  <Accordion.Heading>
                    <Accordion.Trigger className="gap-3 px-0">
                      <span className="min-w-0 flex-1 text-left font-semibold">{t.lynis.hidden}</span>
                      <span className="text-xs text-muted">{hiddenCount}</span>
                      <Accordion.Indicator />
                    </Accordion.Trigger>
                  </Accordion.Heading>
                  <Accordion.Panel>
                    <Accordion.Body className="flex flex-col gap-4 px-0 pt-0">
                      {found.accepted.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <h3 className="m-0 text-sm font-semibold">{t.lynis.acceptedTitle}</h3>
                          <p className="m-0 text-muted">{t.lynis.acceptedText}</p>
                          <ul className={list}>
                            {found.accepted.map((a) => (
                              <li key={a.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
                                <span className="w-24 shrink-0 font-mono text-xs leading-5 text-muted">{a.id}</span>
                                <span className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                                  <span className={a.id === 'KRNL-6000' ? 'font-mono text-xs' : undefined}>{a.text}</span>
                                  {a.detail && <span className="font-mono text-xs text-muted">{a.detail}</span>}
                                  <span className="text-xs text-muted">{t.lynis.acceptedAt(date(a.at, t.locale))}</span>
                                </span>
                                <Button size="sm" variant="ghost" aria-label={`${t.lynis.showAgain} ${a.id === 'KRNL-6000' ? a.text : a.id}`} onPress={() => onAccept(a.key, false)}>
                                  {t.lynis.showAgain}
                                </Button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {found.hidden.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <h3 className="m-0 text-sm font-semibold">{t.lynis.neverFitsTitle}</h3>
                          <p className="m-0 text-muted">{t.lynis.hiddenText}</p>
                          <ul className={list}>
                            {found.hidden.map((h) => (
                              <li key={h.id} className="flex flex-wrap gap-x-3 gap-y-1 py-2.5">
                                <span className="w-24 shrink-0 font-mono text-xs leading-5 text-muted">{h.reason === 'forwarding' ? 'KRNL-6000' : h.id}</span>
                                <span className="min-w-0 flex-1 basis-64">
                                  {h.reason === 'forwarding' && <span className="font-mono text-xs">{h.id} </span>}
                                  {t.lynis.reason[h.reason]}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </Accordion.Body>
                  </Accordion.Panel>
                </Accordion.Item>
              </Accordion>
            </Card.Content>
          </Card>
        )}
      </div>

      <aside className="min-w-0">
        <Card>
          <Card.Header>
            <Card.Title>Lynis</Card.Title>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4 text-sm">
            {index !== undefined && (
              <div className="flex flex-col gap-1.5">
                <span className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-semibold tabular-nums">{index}</span>
                  <span className="text-muted">{t.lynis.of100}</span>
                </span>
                <Meter aria-label={t.lynis.index} value={index} size="sm" color="accent">
                  <Meter.Track>
                    <Meter.Fill />
                  </Meter.Track>
                </Meter>
                <span className="text-xs text-muted">{t.lynis.index}</span>
              </div>
            )}
            <dl className={`${kv} m-0`}>
              <dt className={dt}>{t.lynis.checked}</dt>
              <dd className="m-0">{dateTime(report.end, t.locale)}</dd>
              {lynis.next && (
                <>
                  <dt className={dt}>{t.lynis.next}</dt>
                  <dd className="m-0">{dateTime(lynis.next, t.locale)}</dd>
                </>
              )}
              {report.tests !== undefined && (
                <>
                  <dt className={dt}>{t.lynis.tests}</dt>
                  <dd className="m-0">{t.lynis.testsText(report.tests, hiddenCount)}</dd>
                </>
              )}
              {report.version && (
                <>
                  <dt className={dt}>{t.lynis.version}</dt>
                  <dd className="m-0 font-mono">{report.version}</dd>
                </>
              )}
            </dl>
            {running && <p className="m-0 text-muted">{t.lynis.running}</p>}
            <div>{checkButton}</div>
          </Card.Content>
        </Card>
      </aside>
    </div>
  );
}
