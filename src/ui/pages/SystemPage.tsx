import { Alert, Button, Card, Chip, Link, Spinner, Tabs } from '@heroui/react';
import { useState } from 'react';
import { freshProbe, isKernelPackage, oldQemuVms, rebootable, type NewVersion, type SystemView } from '../../server/api.ts';
import { freshChanges } from '../changes.ts';
import { ChangesDialog } from '../components/ChangesDialog.tsx';
import { CommandLine } from '../components/CommandLine.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { SecurityTab } from '../components/SecurityTab.tsx';
import { SecurityChip, StatusChip, ToneChip } from '../components/StatusChip.tsx';
import type { Tone } from '../tone.ts';
import { StepBar } from '../components/StepBar.tsx';
import { CheckIcon, CopyIcon, ShieldIcon } from '../components/icons.tsx';
import { dateTime } from '../dates.ts';
import { checkTimes, clock, commandLabel, failure, rebootSummary, type useRun } from '../run.ts';
import { checkOk, containerStatus, containerUpdates, imageTag, majorUpdate, securityWarnings, steps, systemStatus, type RowStatus, type Step } from '../status.ts';
import { dotClass } from '../tone.ts';
import { useCopy } from '../useCopy.ts';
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

// the new version of a service as What's Up Docker reports it, as a link to its release notes when there is one
function NewVersionCell({ v }: { v?: NewVersion }) {
  const { t } = usePrefs();
  if (!v || v.kind === 'current') return <span className="text-muted">–</span>;
  return <VersionLink label={v.kind === 'version' ? v.to : t.newImage} href={v.link} />;
}

// a version as a link with arrow to its release notes, like the packages in the Radio Manager; plain text without one
function VersionLink({ label, href }: { label: string; href?: string }) {
  const { t } = usePrefs();
  if (!href) return <span className="font-mono">{label}</span>;
  return (
    <Link className="font-mono text-xs" href={href} target="_blank" rel="noreferrer" aria-label={`${label}, ${t.releaseNotes}`}>
      {label}
      <Link.Icon />
    </Link>
  );
}

// The version without what pveversion adds: "pve-manager/9.3.1/4cbab… (running kernel: …)" → "9.3.1"; the package
// version of PBS stays as it is.
const shortVersion = (v: string) => /^[\w.-]+\/([^/\s]+)/.exec(v)?.[1] ?? v;

// The time of a system update from its log name on the system ("…/2026-12-03_204809.log"). The name holds the local
// time of the system without a zone; read and shown as local time here, the page shows it as it stands in the name.
function logTime(log: string): string | undefined {
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})\.log$/.exec(log);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString() : undefined;
}

// Nothing to do with the packages: no update open, no reboot (also where the VM reboots on its own and the step bar
// has no „Neu starten“), no VMs or kernels left. Then one quiet line with
// „Prüfen“ stands in place of the step bar.
const quiet = (s: SystemView) =>
  !!s.check &&
  s.check.result.packages.length === 0 &&
  !s.check.result.kernel.rebootPending &&
  steps(s).every((v) => v.step === 'pruefen' || (v.step === 'probe' && v.reason === 'nothing') || (v.step === 'ausfuehren' && (v.state === 'done' || v.reason === 'nothing')));

// A path on the system with a button that copies it.
function CopyPath({ path }: { path: string }) {
  const { t } = usePrefs();
  const [copied, copy] = useCopy();
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate font-mono text-xs" title={path}>
        {path}
      </span>
      <Button isIconOnly size="sm" variant="ghost" aria-label={copied ? t.copied : t.copyPath} onPress={() => copy(path)}>
        {copied ? <CheckIcon size={16} className="text-success" /> : <CopyIcon size={16} />}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied ? t.copied : ''}
      </span>
    </span>
  );
}

// label and value in the key-value lists of the page
const dt = 'text-muted';
const kv = 'grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-4 gap-y-2';
// one label and value of the „System“ list: part of the kv grid, stacked in the sidebar
const pair = 'contents @4xl:flex @4xl:flex-col';

// The command that installs the helper script on this system again (setup-system, ADR 0023).
const installCommand = (setup: string, s: SystemView) => `${setup} ${s.user}@${s.host} install ${s.type}`;

export function SystemPage({ s, run, setup }: { s: SystemView; run: ReturnType<typeof useRun>; setup?: string }) {
  const { t } = usePrefs();
  const check = s.check?.result;
  const probe = s.probe?.result;
  const probeFresh = freshProbe(s);
  const problem = failure(t, s);
  const busy = !!s.running || !!s.rebooting;
  const warnings = securityWarnings(s);
  const [ask, setAsk] = useState<'ausfuehren' | 'neustart' | 'vms-neustarten' | 'kernel-entfernen' | 'pakete-entfernen'>();
  // the list the question for „Nicht benötigte Pakete entfernen“ shows, kept while it is open: the server removes only
  // this list, also when an automatic check comes in meanwhile
  const [asked, setAsked] = useState<string[]>([]);
  const [showChanges, setShowChanges] = useState(false);
  // the update to a new major version that waits for „Aktualisieren“ in the question; kept after closing, so the
  // dialog keeps its text while it fades out
  const [major, setMajor] = useState<{ service: string; from: string; to: string; link?: string }>();
  const [majorOpen, setMajorOpen] = useState(false);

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
  const onStep = (step: Step) => {
    if (step === 'pruefen' || step === 'probe') return run.start(s.id, step);
    if (step === 'pakete-entfernen') setAsked(check?.autoremove?.packages ?? []);
    setAsk(step);
  };

  const times = checkTimes(t, s);
  const runningVms = check?.vms?.filter((vm) => vm.status === 'running').length ?? 0;
  const lastApplyAt = check?.lastApply && logTime(check.lastApply.log);
  // open container updates: the packages are done, but the system is not, so the tick is yellow like its status „Updates offen“
  const openContainers = containerUpdates(s);
  // the reboot notice: which kernel is installed and which runs only when they differ (not for /run/reboot-required alone)
  const newKernel = !!check && check.kernel.installed !== '' && check.kernel.installed !== check.kernel.running;
  const vmsToo = s.type === 'pve' && runningVms > 0;

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{s.name}</h1>
          {/* no spinner: the step bar or the line „Alle Pakete sind aktuell“ shows the step that runs */}
          <StatusChip status={systemStatus(s)} rebooting={!!s.rebooting} spinner={false} />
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
              <Alert.Description className="flex flex-col gap-2">
                <span>{t.helperOutdatedText}</span>
                <CommandLine text={installCommand(setup, s)} />
              </Alert.Description>
            )}
          </Alert.Content>
        </Alert>
      )}

      {check?.kernel.rebootPending && !s.rebooting && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{rebootSummary(t, s)}</Alert.Title>
            {(newKernel || vmsToo) && (
              <Alert.Description>
                {[newKernel && t.kernelPending(check.kernel.installed, check.kernel.running), vmsToo && t.vmsRestartToo(runningVms)].filter(Boolean).join(' ')}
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
      <ConfirmDialog
        open={ask === 'pakete-entfernen'}
        title={t.packageCleanupConfirmTitle(s.name)}
        text={t.packageCleanupConfirmText(asked)}
        confirm={t.packageCleanup}
        onConfirm={() => run.start(s.id, 'pakete-entfernen', asked)}
        onClose={() => setAsk(undefined)}
      />
      {major && (
        <ConfirmDialog
          open={majorOpen}
          title={t.majorConfirmTitle(major.service, major.to)}
          text={t.majorConfirmText(major.from, major.to)}
          confirm={t.update}
          onConfirm={() => run.update(s.id, major.service)}
          onClose={() => setMajorOpen(false)}
        >
          {major.link && (
            <Link className="text-sm" href={major.link} target="_blank" rel="noreferrer">
              {t.majorReleaseNotes(major.to)}
              <Link.Icon />
            </Link>
          )}
        </ConfirmDialog>
      )}
      <ConfirmDialog open={ask === 'neustart'} title={t.rebootConfirmTitle(s.name)} confirm={t.reboot} onConfirm={() => run.start(s.id, 'neustart')} onClose={() => setAsk(undefined)} />

      {/* two tabs: Updates as before, Sicherheit with the findings of Lynis (spec/capabilities/security-check.md) */}
      <Tabs defaultSelectedKey="updates">
        <Tabs.ListContainer className="w-fit">
          <Tabs.List aria-label={s.name}>
            <Tabs.Tab id="updates">
              {t.tabUpdates}
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="security">
              <span className="flex items-center gap-1.5">
                {t.tabSecurity}
                {warnings > 0 && (
                  <>
                    <Chip size="sm" variant="soft" color="warning" aria-hidden>
                      {warnings}
                    </Chip>
                    <span className="sr-only">{t.securityWarnings(warnings)}</span>
                  </>
                )}
              </span>
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
        <Tabs.Panel id="updates" className="pt-4">
          {/* one column: steps, System, the rest; from 56rem the steps over the full width, System beside the rest (FR-31) */}
          <div className={`grid grid-cols-1 items-start gap-6 ${check ? '@4xl:grid-cols-[minmax(0,1fr)_18rem]' : ''}`}>
            <div className={`min-w-0 ${check ? '@4xl:col-span-2' : ''}`}>
              {quiet(s) ? (
                <Card>
                  <Card.Content className="flex flex-row flex-wrap items-center gap-4">
                    {/* while „Prüfen“ runs, a spinner in place of the tick, as in the step bar */}
                    <span
                      className={`flex size-10 shrink-0 items-center justify-center rounded-full ${s.running === 'pruefen' ? 'bg-accent/15' : openContainers ? 'bg-warning/15 text-warning' : 'bg-success/15 text-success'}`}
                    >
                      {s.running === 'pruefen' ? <Spinner size="sm" aria-label={t.status.running} /> : <CheckIcon size={20} />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-semibold" aria-live="polite">
                        {s.running === 'pruefen' ? t.checking : t.allUpToDate}
                      </span>
                      <span className="text-sm text-muted">{openContainers ? t.containersOpenHint(openContainers) : t.allUpToDateHint}</span>
                    </span>
                    <Button variant="outline" isDisabled={busy} onPress={() => onStep('pruefen')}>
                      {commandLabel(t).pruefen}
                    </Button>
                  </Card.Content>
                </Card>
              ) : (
                <StepBar s={s} busy={busy} onStep={onStep} onChanges={onChanges} />
              )}
            </div>
            {check && (
              <aside className="flex min-w-0 flex-col gap-6 @4xl:col-start-2 @4xl:row-start-2">
                <Section title={t.systemTitle}>
                  {/* side by side like the other lists; in the narrow sidebar (@4xl) label above value, so long kernel versions stay on one line */}
                  <dl className={`${kv} @4xl:flex @4xl:flex-col @4xl:items-stretch @4xl:gap-3`}>
                    {check.version && (
                      <div className={pair}>
                        <dt className={dt}>{t.version[s.type]}</dt>
                        <dd title={check.version}>{shortVersion(check.version)}</dd>
                      </div>
                    )}
                    <div className={pair}>
                      <dt className={dt}>{t.kernel}</dt>
                      <dd className="font-mono">{check.kernel.running}</dd>
                    </div>
                    {check.kernel.installed !== check.kernel.running && (
                      <div className={pair}>
                        <dt className={dt}>{t.kernelInstalled}</dt>
                        <dd className="font-mono text-warning">{check.kernel.installed}</dd>
                      </div>
                    )}
                    <div className={pair}>
                      <dt className={dt}>{t.rebootLabel}</dt>
                      <dd className={check.kernel.rebootPending ? 'text-warning' : ''}>{check.kernel.rebootPending ? t.rebootPendingShort : t.rebootNotNeeded}</dd>
                    </div>
                  </dl>
                  {check.autoremove && check.autoremove.packages.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <span className="text-muted">{check.autoremove.packages.every(isKernelPackage) ? t.cleanupList : t.packageCleanupList}</span>
                      <pre className="font-mono text-xs">{check.autoremove.packages.join('\n')}</pre>
                    </div>
                  )}
                  {check.vms && (
                    <div className="flex flex-col gap-2 border-t border-separator pt-3">
                      <span className="text-muted">{t.vms}</span>
                      <ul className="flex flex-col gap-2">
                        {check.vms.map((vm) => (
                          <li key={vm.id} className="flex items-center gap-2.5">
                            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dotClass[vm.status !== 'running' ? 'error' : vm.oldQemu ? 'todo' : 'ok']}`} />
                            <span className="font-mono text-muted">{vm.id}</span>
                            <span className="min-w-0 truncate">{vm.name}</span>
                            {vm.status !== 'running' && <span className="text-danger">{t.vmState[vm.status] ?? vm.status}</span>}
                            {vm.status === 'running' && vm.oldQemu && <span className="text-warning">{t.oldQemu}</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Section>
              </aside>
            )}
            <div className="flex min-w-0 flex-col gap-6 @4xl:col-start-1 @4xl:row-start-2">
              {!check && !s.running && (
                <Section title={t.neverChecked}>
                  <p className="text-muted">{t.neverCheckedText}</p>
                </Section>
              )}

              {check && (check.packages.length > 0 || !check.listUpdated || (probeFresh && probe)) && (
                <Section title={t.packagesTitle} aside={t.updates(check.packages.length)}>
                  {!check.listUpdated && <p className="text-warning">{t.listOld}</p>}
                  {probeFresh && probe && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{t.probeSummary(probe.install, probe.remove)}</span>
                      {probe.security > 0 && <SecurityChip count={probe.security} />}
                      {probe.kernel && <ToneChip tone="todo">{t.newKernel}</ToneChip>}
                      {probe.qemu && <ToneChip tone="todo">{t.newQemu}</ToneChip>}
                      {probe.blocked && <ToneChip tone="error">{t.blocked(probe.reason)}</ToneChip>}
                    </div>
                  )}
                  {probeFresh && probe?.kernel && <p className="text-muted">{rebootable(s) ? t.rebootAfter : t.rebootAfterSelf}</p>}
                  {probeFresh && probe?.qemu && <p className="text-muted">{t.qemuAfter}</p>}
                  {/* with the line „Alle Pakete sind aktuell“ above, the sentence would stand twice */}
                  {check.packages.length === 0 ? (
                    !quiet(s) && <p className="text-muted">{t.noUpdates}</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b border-default">
                            <th className={th}>{t.pkg}</th>
                            <th className={th}>{t.installed}</th>
                            <th className={th}>{t.available}</th>
                            <th className={th}>{t.suite}</th>
                          </tr>
                        </thead>
                        <tbody className="font-mono text-xs">
                          {/* security updates first, each group in the order of apt */}
                          {[...check.packages.filter((p) => p.security), ...check.packages.filter((p) => !p.security)].map((p) => (
                            <tr key={p.name} className="border-b border-default/50 last:border-0">
                              <td className={td}>
                                <span className="flex items-center gap-1.5">
                                  {p.security && (
                                    <span className="text-danger" role="img" aria-label={t.securityUpdate} title={t.securityUpdate}>
                                      <ShieldIcon size={14} />
                                    </span>
                                  )}
                                  {p.name}
                                </span>
                              </td>
                              <td className={td}>{p.from}</td>
                              <td className={td}>{p.to}</td>
                              <td className={`${td} font-sans ${p.security ? 'text-danger' : 'text-muted'}`}>{p.suite}</td>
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
                          const isMajor = majorUpdate(c.image, v);
                          const label =
                            row === 'error' && last
                              ? t.updateFailedAt(clock(t, last.at))
                              : row === 'updates'
                                ? v?.kind === 'image'
                                  ? t.newImage
                                  : isMajor
                                    ? t.newMajor
                                    : t.newVersionLabel
                                : t.rowStatus[row];
                          const canUpdate = !!v && v.kind !== 'current';
                          return (
                            <tr key={c.service} className="border-b border-default/50 last:border-0">
                              <td className={`${td} font-mono`}>{c.service}</td>
                              <td className={`${td} font-mono`}>
                                <VersionLink label={c.image.split(':').pop() ?? c.image} href={v?.installedLink} />
                              </td>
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
                                  // the service being updated: a spinner in its button (pending, not greyed out like the others)
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    isPending={s.updating === c.service}
                                    isDisabled={busy && s.updating !== c.service}
                                    // a new major version asks first, with the link to its release notes
                                    onPress={() => {
                                      if (!isMajor || v?.kind !== 'version') return run.update(s.id, c.service);
                                      setMajor({ service: c.service, from: imageTag(c.image) ?? '', to: v.to, ...(v.link && { link: v.link }) });
                                      setMajorOpen(true);
                                    }}
                                  >
                                    {s.updating === c.service && <Spinner size="sm" color="current" aria-label={t.status.running} />}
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

              {(s.apply || check?.lastApply) && (
                <Section title={t.applyTitle}>
                  {s.apply ? (
                    <>
                      <dl className={kv}>
                        <dt className={dt}>{t.result}</dt>
                        <dd className={s.apply.result.aptExit === 0 ? 'text-success' : 'text-danger'}>{s.apply.result.aptExit === 0 ? t.applyOk : t.applyFailedShort}</dd>
                        <dt className={dt}>{t.when}</dt>
                        <dd>{dateTime(s.apply.at, t.locale)}</dd>
                        {s.apply.result.log && (
                          <>
                            <dt className={dt}>{t.aptLogLabel}</dt>
                            <dd className="min-w-0">
                              <CopyPath path={s.apply.result.log} />
                            </dd>
                          </>
                        )}
                      </dl>
                      <div className="flex flex-wrap gap-2">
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
                    </>
                  ) : (
                    check?.lastApply && (
                      <dl className={kv}>
                        <dt className={dt}>{t.result}</dt>
                        <dd className={check.lastApply.exit === '0' ? 'text-success' : check.lastApply.exit ? 'text-danger' : 'text-warning'}>{t.lastApplyResult(check.lastApply.exit)}</dd>
                        {lastApplyAt && (
                          <>
                            <dt className={dt}>{t.when}</dt>
                            <dd>{dateTime(lastApplyAt, t.locale)}</dd>
                          </>
                        )}
                        <dt className={dt}>{t.aptLogLabel}</dt>
                        <dd className="min-w-0">
                          <CopyPath path={check.lastApply.log} />
                        </dd>
                      </dl>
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
            </div>
          </div>
        </Tabs.Panel>
        <Tabs.Panel id="security" className="pt-4">
          <SecurityTab s={s} busy={busy} setup={setup} onCheck={() => run.start(s.id, 'sicherheit')} onAccept={(key, yes) => run.accept(s.id, key, yes)} />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}
