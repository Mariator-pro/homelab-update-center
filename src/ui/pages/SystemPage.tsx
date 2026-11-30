import { Alert, Button, Card, Link } from '@heroui/react';
import { useState } from 'react';
import { freshProbe, oldQemuVms, rebootable, type NewVersion, type SystemView } from '../../server/api.ts';
import { freshChanges } from '../changes.ts';
import { ChangesDialog } from '../components/ChangesDialog.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StatusChip, ToneChip } from '../components/StatusChip.tsx';
import type { Tone } from '../tone.ts';
import { StepBar } from '../components/StepBar.tsx';
import { checkTimes, clock, commandLabel, failure, type useRun } from '../run.ts';
import { checkOk, containerStatus, systemStatus, type RowStatus, type Step } from '../status.ts';
import { usePrefs } from '../usePrefs.ts';

const th = 'px-3 py-2 text-left font-medium text-muted';
const td = 'px-3 py-2 align-middle';

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <Card.Header className="flex flex-row flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Card.Title>{title}</Card.Title>
        {aside && <span className="text-xs text-muted">{aside}</span>}
      </Card.Header>
      <Card.Content className="flex flex-col gap-3 text-sm">{children}</Card.Content>
    </Card>
  );
}

const rowTone: Record<RowStatus, Tone> = { error: 'error', stopped: 'error', updates: 'todo', ok: 'ok', unknown: 'none' };

// the new version of a service as What's Up Docker reports it, with its release notes
function NewVersionCell({ v }: { v?: NewVersion }) {
  const { t } = usePrefs();
  if (!v || v.kind === 'current') return <span className="text-muted">–</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-mono">{v.kind === 'version' ? v.to : t.newImage}</span>
      {v.link && (
        <Link href={v.link} target="_blank" rel="noreferrer">
          {t.releaseNotes}
          <Link.Icon />
        </Link>
      )}
    </span>
  );
}

// The command that installs the helper script on this system again (setup-system, ADR 0023).
const installCommand = (setup: string, s: SystemView) => `${setup} ${s.user}@${s.host} install ${s.type}`;

export function SystemPage({ s, run, setup }: { s: SystemView; run: ReturnType<typeof useRun>; setup?: string }) {
  const { t } = usePrefs();
  const check = s.check?.result;
  const probe = s.probe?.result;
  const probeFresh = freshProbe(s);
  const problem = failure(t, s);
  const busy = !!s.running || !!s.rebooting;
  const [ask, setAsk] = useState<'ausfuehren' | 'neustart' | 'vms-neustarten' | 'kernel-entfernen'>();
  const [showChanges, setShowChanges] = useState(false);

  // changelogs already loaded for this check open at once; otherwise they load and the popup shows the spinner
  const onChanges = () => {
    if (!freshChanges(s) && s.running !== 'aenderungen') run.start(s.id, 'aenderungen');
    setShowChanges(true);
  };
  // a failed load gets the error popup of the app, so this one closes
  const changesFailed = !s.running && s.lastRun?.command === 'aenderungen' && s.lastRun.code !== 0;
  const failedAt = changesFailed ? s.lastRun?.at : undefined;
  const [closedFor, setClosedFor] = useState(failedAt);
  if (failedAt !== closedFor) {
    setClosedFor(failedAt);
    if (failedAt) setShowChanges(false);
  }

  // Ausführen, Neu starten, VMs neu starten and Alte Kernel entfernen ask first, Prüfen and Probe only read
  const onStep = (step: Step) => (step === 'pruefen' || step === 'probe' ? run.start(s.id, step) : setAsk(step));

  const times = checkTimes(t, s);

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{s.name}</h1>
          <StatusChip status={systemStatus(s)} />
        </div>
        <p className="text-sm text-muted">
          <span className="font-mono">
            {s.user}@{s.host}
          </span>
          {times && ` · ${times}`}
        </p>
      </header>

      {problem && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{problem.title}</Alert.Title>
            <Alert.Description>{problem.text}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {s.helperOutdated && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t.helperOutdated}</Alert.Title>
            {setup && (
              <Alert.Description>
                {t.helperOutdatedText} <code className="font-mono select-all">{installCommand(setup, s)}</code>
              </Alert.Description>
            )}
          </Alert.Content>
        </Alert>
      )}

      {check?.applyRunning && !s.running && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t.stillRunning}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      <StepBar s={s} busy={busy} onStep={onStep} onChanges={onChanges} />
      <ChangesDialog s={s} open={showChanges} onClose={() => setShowChanges(false)} />
      <ConfirmDialog
        open={ask === 'ausfuehren'}
        title={t.applyConfirmTitle(s.name)}
        text={probe && t.applyConfirmText(probe.install, probe.remove)}
        confirm={t.apply}
        onConfirm={() => run.start(s.id, 'ausfuehren')}
        onClose={() => setAsk(undefined)}
      />
      <ConfirmDialog
        open={ask === 'vms-neustarten'}
        title={t.vmRestartConfirmTitle}
        text={t.vmRestartConfirmText(oldQemuVms(s).map((vm) => `${vm.id} ${vm.name}`))}
        confirm={t.vmRestart}
        onConfirm={() => run.start(s.id, 'vms-neustarten')}
        onClose={() => setAsk(undefined)}
      />
      <ConfirmDialog
        open={ask === 'kernel-entfernen'}
        title={t.cleanupConfirmTitle(s.name)}
        text={check?.autoremove && t.cleanupConfirmText(check.autoremove.packages)}
        confirm={t.cleanup}
        onConfirm={() => run.start(s.id, 'kernel-entfernen')}
        onClose={() => setAsk(undefined)}
      />
      <ConfirmDialog open={ask === 'neustart'} title={t.rebootConfirmTitle(s.name)} confirm={t.reboot} onConfirm={() => run.start(s.id, 'neustart')} onClose={() => setAsk(undefined)} />

      {!check && !s.running && (
        <Section title={t.neverChecked}>
          <p className="text-muted">{t.neverCheckedText}</p>
        </Section>
      )}

      {check && (
        <Section title={t.packagesTitle} aside={t.updates(check.packages.length)}>
          {!check.listUpdated && <p className="text-warning">{t.listOld}</p>}
          {probeFresh && probe && (
            <div className="flex flex-wrap items-center gap-2">
              <span>{t.probeSummary(probe.install, probe.remove)}</span>
              {probe.kernel && <ToneChip tone="todo">{t.newKernel}</ToneChip>}
              {probe.qemu && <ToneChip tone="todo">{t.newQemu}</ToneChip>}
              {probe.blocked && <ToneChip tone="error">{t.blocked(probe.reason)}</ToneChip>}
            </div>
          )}
          {probeFresh && probe?.kernel && <p className="text-muted">{rebootable(s) ? t.rebootAfter : t.rebootAfterSelf}</p>}
          {probeFresh && probe?.qemu && <p className="text-muted">{t.qemuAfter}</p>}
          {check.packages.length === 0 ? (
            <p className="text-muted">{t.noUpdates}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-default">
                    <th className={th}>{t.pkg}</th>
                    <th className={th}>{t.installed}</th>
                    <th className={th}>{t.available}</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-xs">
                  {check.packages.map((p) => (
                    <tr key={p.name} className="border-b border-default/50 last:border-0">
                      <td className={td}>{p.name}</td>
                      <td className={td}>{p.from}</td>
                      <td className={td}>{p.to}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {probeFresh && probe && probe.lines.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted">{t.probeLines}</summary>
              <pre className="mt-2 overflow-x-auto rounded bg-default p-3 font-mono text-xs">{probe.lines.join('\n')}</pre>
            </details>
          )}
        </Section>
      )}

      {check?.containers && (
        <Section title={t.containers} aside={s.versions && !s.versions.error && t.versionsAt(clock(t, s.versions.at))}>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-default">
                  <th className={th}>{t.service}</th>
                  <th className={th}>{t.image}</th>
                  <th className={th}>{t.newVersion}</th>
                  <th className={th}>{t.containerState}</th>
                  <th className={th}>
                    <span className="sr-only">{t.action}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="text-xs">
                {check.containers.map((c) => {
                  const v = s.versions?.services?.[c.service];
                  const row = containerStatus(s, c);
                  const last = s.updates[c.service];
                  const label =
                    row === 'error' && last ? t.updateFailedAt(clock(t, last.at)) : row === 'updates' ? (v?.kind === 'image' ? t.newImage : t.newVersionLabel) : t.rowStatus[row];
                  const canUpdate = !!v && v.kind !== 'current';
                  return (
                    <tr key={c.service} className="border-b border-default/50 last:border-0">
                      <td className={`${td} font-mono`}>{c.service}</td>
                      <td className={`${td} font-mono`}>{c.image.split(':').pop()}</td>
                      <td className={td}>
                        <NewVersionCell v={v} />
                      </td>
                      <td className={td}>
                        <span className="flex flex-col items-start gap-1">
                          <ToneChip tone={rowTone[row]}>{label}</ToneChip>
                          {row === 'stopped' && <span className="text-muted">{c.status}</span>}
                          {last?.code === 0 && <span className="text-muted">{t.updatedAt(clock(t, last.at))}</span>}
                        </span>
                      </td>
                      <td className={`${td} w-px text-right whitespace-nowrap`}>
                        {canUpdate && (
                          <Button size="sm" variant="primary" isDisabled={busy} onPress={() => run.update(s.id, c.service)}>
                            {t.update}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {s.versions?.error && <p className="text-xs text-warning">{t.wudError[s.versions.error]}</p>}
        </Section>
      )}

      {check && (
        <Section title={t.systemTitle}>
          <div className="flex flex-wrap gap-2">
            <ToneChip tone={check.kernel.rebootPending ? 'todo' : 'ok'}>{check.kernel.rebootPending ? t.rebootPending : t.noReboot}</ToneChip>
          </div>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">{t.kernel}</dt>
            <dd className="font-mono">{check.kernel.running}</dd>
            {check.kernel.installed !== check.kernel.running && (
              <>
                <dt className="text-muted">{t.kernelInstalled}</dt>
                <dd className="font-mono">{check.kernel.installed}</dd>
              </>
            )}
            {check.version && (
              <>
                <dt className="text-muted">{t.version[s.type]}</dt>
                <dd className="font-mono">{check.version}</dd>
              </>
            )}
          </dl>
          {check.autoremove && check.autoremove.packages.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-muted">{t.cleanupList}</span>
              <pre className="font-mono text-xs">{check.autoremove.packages.join('\n')}</pre>
            </div>
          )}
          {check.vms && (
            <div className="flex flex-col gap-2">
              <span className="text-muted">{t.vms}</span>
              <div className="flex flex-wrap gap-2">
                {check.vms.map((vm) => (
                  <ToneChip key={vm.id} tone={vm.status !== 'running' ? 'error' : vm.oldQemu ? 'todo' : 'ok'}>
                    {vm.id} {vm.name}
                    {vm.status !== 'running' && `: ${vm.status}`}
                    {vm.status === 'running' && vm.oldQemu && `: ${t.oldQemu}`}
                  </ToneChip>
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {(s.apply || check?.lastApply) && (
        <Section title={t.applyTitle} aside={s.apply && t.applyAt(clock(t, s.apply.at))}>
          {s.apply ? (
            <>
              <div className="flex flex-wrap gap-2">
                <ToneChip tone={s.apply.result.aptExit === 0 ? 'ok' : 'error'}>{s.apply.result.aptExit === 0 ? t.applyOk : t.applyFailedShort}</ToneChip>
                {Object.entries(s.apply.result.checks).map(([key, value]) => {
                  const ok = checkOk(key, value);
                  const [good, bad] = t.afterCheck[key] ?? [`${key}: ${value}`, `${key}: ${value}`];
                  return (
                    <ToneChip key={key} tone={ok ? 'ok' : 'error'}>
                      {ok ? '✓' : '✗'} {ok ? good : bad}
                    </ToneChip>
                  );
                })}
              </div>
              <div>
                <p className="text-muted">{s.apply.result.configFiles.length ? t.configFiles : t.noConfigFiles}</p>
                {s.apply.result.configFiles.length > 0 && <pre className="font-mono text-xs">{s.apply.result.configFiles.join('\n')}</pre>}
              </div>
              {s.apply.result.checkLines.length > 0 && <pre className="overflow-x-auto font-mono text-xs">{s.apply.result.checkLines.join('\n')}</pre>}
              {s.apply.result.log && <p className="text-xs text-muted">{t.aptLog(s.apply.result.log)}</p>}
            </>
          ) : (
            check?.lastApply && (
              <p className="text-muted">
                {t.lastApplyOnSystem(check.lastApply.exit)} {t.aptLog(check.lastApply.log)}
              </p>
            )
          )}
        </Section>
      )}

      <Card>
        <Card.Content className="text-sm">
          <details open={busy || undefined}>
            <summary className="cursor-pointer font-semibold">
              {t.output}
              {s.lastRun && !s.running && (
                <span className="font-normal text-muted">
                  {' · '}
                  {t.lastRun(commandLabel(t)[s.lastRun.command], clock(t, s.lastRun.at))}
                  {s.lastRun.log && (
                    <>
                      , {t.log} <span className="font-mono">{s.lastRun.log}</span>
                    </>
                  )}
                </span>
              )}
            </summary>
            {s.output.length === 0 && !s.running ? (
              <p className="mt-2 text-muted">{t.noOutput}</p>
            ) : (
              <pre className="mt-2 max-h-96 overflow-auto rounded bg-default p-3 font-mono text-xs whitespace-pre-wrap">{s.output.join('\n')}</pre>
            )}
          </details>
        </Card.Content>
      </Card>
    </>
  );
}
