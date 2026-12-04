import { Alert, Spinner, Toast } from '@heroui/react';
import { useEffect, useRef, useState } from 'react';
import type { StateView } from '../server/api.ts';
import { ApiError, post, useServer } from './api.ts';
import { notify } from './notify.ts';
import { ErrorDialog } from './components/ErrorDialog.tsx';
import { Sidebar, type Page } from './components/Sidebar.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SetupPage } from './pages/SetupPage.tsx';
import { SystemPage } from './pages/SystemPage.tsx';
import { OPEN_SETTINGS } from './menu.ts';
import { describe, useRun, type Failure } from './run.ts';
import { usePrefs } from './usePrefs.ts';

// the page last open, for this tab
function storedPage(): Page {
  try {
    return (sessionStorage.getItem('page') as Page | null) ?? 'overview';
  } catch {
    return 'overview';
  }
}

export function App() {
  const { t } = usePrefs();
  const [failures, setFailures] = useState<Failure[]>([]);
  const report = (f: Failure) => setFailures((all) => [...all, f]);
  const run = useRun(report);
  // a run that ends with an error while the page is open gets a popup; runs from before the page was opened and
  // automatic checks don't (their error shows on the card)
  const seen = useRef<Map<string, string>>(undefined);
  const watchRuns = (next: StateView) => {
    const key = (r?: { at: string; command: string }) => (r ? `${r.command}@${r.at}` : '');
    if (!seen.current) {
      seen.current = new Map(next.systems.map((s) => [s.id, key(s.lastRun)]));
      return;
    }
    for (const s of next.systems) {
      if (s.running || key(s.lastRun) === seen.current.get(s.id)) continue;
      seen.current.set(s.id, key(s.lastRun));
      const f = !s.lastRun?.auto && describe(t, s, s.lastRun);
      if (f) report(f);
    }
  };
  const { state, connected } = useServer(watchRuns);

  const [page, setPage] = useState<Page>(storedPage);
  const navigate = (p: Page) => {
    setPage(p);
    try {
      sessionStorage.setItem('page', p);
    } catch {
      // no storage: the choice lasts until the next reload
    }
  };
  // "Settings…" (Cmd+,) in the macOS menu
  useEffect(() => {
    const open = () => navigate('settings');
    addEventListener(OPEN_SETTINGS, open);
    return () => removeEventListener(OPEN_SETTINGS, open);
  });
  const system = state?.systems.find((s) => s.id === page);
  const updateApp = () =>
    post('/api/app-update').catch((e: unknown) =>
      notify({ status: 'danger', title: t.appUpdateFailed, text: e instanceof ApiError && e.code === 'busy' ? t.appUpdateBusy : t.appUpdateFailedText }),
    );

  return (
    <div className="flex min-h-screen flex-wrap">
      <Toast.Provider />
      <Sidebar state={state} page={page} onNavigate={navigate} onAppUpdate={() => void updateApp()} />
      <main className="@container box-border flex min-w-0 flex-[999_1_640px] flex-col gap-6 p-7 [&>*]:max-w-6xl">
        {!connected && state && (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t.offline}</Alert.Title>
              <Alert.Description>{t.offlineText}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}
        {!state ? (
          <Spinner />
        ) : page === 'setup' ? (
          <SetupPage setupCommand={state.setup} configFile={state.config.file} configError={state.config.error} onDone={() => navigate('overview')} />
        ) : page === 'settings' ? (
          <SettingsPage state={state} onSetup={() => navigate('setup')} />
        ) : system ? (
          <SystemPage s={system} run={run} setup={state.setup} />
        ) : (
          <OverviewPage state={state} run={run} onOpen={navigate} />
        )}
      </main>
      <ErrorDialog failure={failures[0]} onClose={() => setFailures((all) => all.slice(1))} />
    </div>
  );
}
