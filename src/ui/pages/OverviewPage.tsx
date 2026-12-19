import { Button, Card } from '@heroui/react';
import type { StateView } from '../../server/api.ts';
import type { Page } from '../components/Sidebar.tsx';
import { NetworkBackground } from '../components/NetworkBackground.tsx';
import { OverviewSummary } from '../components/OverviewSummary.tsx';
import { SecurityChip, SecurityWarningChip, StatusChip } from '../components/StatusChip.tsx';
import { checkTimes, commandLabel, summary, type useRun } from '../run.ts';
import { containerUpdates, nextStep, securityUpdates, securityWarnings, summarize, systemStatus } from '../status.ts';
import { toneOf } from '../tone.ts';
import { usePrefs } from '../usePrefs.ts';

export function OverviewPage({ state, run, onOpen }: { state: StateView; run: ReturnType<typeof useRun>; onOpen: (page: Page) => void }) {
  const { t } = usePrefs();
  const idle = state.systems.filter((s) => !s.running && !s.rebooting);
  const { counts, lead } = summarize(state.systems);
  return (
    <>
      <NetworkBackground tone={toneOf[lead]} busy={counts.running > 0} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t.overview}</h1>
          <p className="text-muted">{t.overviewIntro}</p>
        </div>
        <Button variant="outline" isDisabled={idle.length === 0} onPress={() => idle.forEach((s) => run.start(s.id, 'pruefen'))}>
          {t.checkAll}
        </Button>
      </header>
      {(state.config.missing || state.config.error) && (
        <Card>
          <Card.Header>
            <Card.Title>{state.config.error ? t.badConfig : t.noConfig}</Card.Title>
            <Card.Description>{state.config.error ? t.badConfigText(state.config.file, state.config.error) : t.noConfigText}</Card.Description>
          </Card.Header>
          <Card.Footer>
            <Button onPress={() => onOpen('setup')}>{t.setup.start}</Button>
          </Card.Footer>
        </Card>
      )}
      {state.systems.length > 0 && <OverviewSummary systems={state.systems} />}
      <div className="grid gap-4 md:grid-cols-2">
        {state.systems.map((s) => {
          const status = systemStatus(s);
          const next = nextStep(s);
          // Prüfen and Probe only read and start right here; Ausführen, Neu starten, errors and container
          // updates need the system's page, where the dry run and the details are
          const direct = next === 'pruefen' || next === 'probe' ? next : undefined;
          const toPage = !direct && (next !== undefined || status === 'error' || containerUpdates(s) > 0);
          const security = status === 'updates' ? securityUpdates(s) : 0;
          const warnings = securityWarnings(s);
          return (
            <Card key={s.id}>
              <Card.Header className="flex flex-row items-start justify-between gap-3">
                <div className="flex flex-col">
                  <Card.Title>{s.name}</Card.Title>
                  <Card.Description className="font-mono text-xs">
                    {s.user}@{s.host}
                  </Card.Description>
                </div>
                <StatusChip status={status} rebooting={!!s.rebooting} />
              </Card.Header>
              <Card.Content className="flex flex-col gap-1 text-sm">
                <p>{summary(t, s)}</p>
                {(security > 0 || warnings > 0) && (
                  <div className="flex flex-wrap gap-2">
                    {security > 0 && <SecurityChip count={security} />}
                    {warnings > 0 && <SecurityWarningChip count={warnings} />}
                  </div>
                )}
                {next && !direct && <p className="text-muted">{t.nextStep(commandLabel(t)[next])}</p>}
                {s.helperOutdated && <p className="text-warning">{t.helperOutdated}</p>}
              </Card.Content>
              <Card.Footer className="flex flex-wrap items-center justify-between gap-3 border-t border-default/60 pt-3">
                <span className="text-xs text-muted">{checkTimes(t, s)}</span>
                <div className="flex gap-2">
                  {!toPage && (
                    <Button variant="outline" onPress={() => onOpen(s.id)}>
                      {t.open}
                    </Button>
                  )}
                  {direct ? (
                    <Button variant="primary" isDisabled={!!s.running || !!s.rebooting} onPress={() => run.start(s.id, direct)}>
                      {commandLabel(t)[direct]}
                    </Button>
                  ) : toPage ? (
                    <Button variant="primary" onPress={() => onOpen(s.id)}>
                      {t.open}
                    </Button>
                  ) : (
                    <Button variant="outline" isDisabled={!!s.running || !!s.rebooting} onPress={() => run.start(s.id, 'pruefen')}>
                      {t.check}
                    </Button>
                  )}
                </div>
              </Card.Footer>
            </Card>
          );
        })}
      </div>
    </>
  );
}
