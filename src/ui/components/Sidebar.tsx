import { Button, Spinner, Tooltip } from '@heroui/react';
import type { StateView, SystemView } from '../../server/api.ts';
import { useSidebarCollapsed } from '../sidebar.ts';
import { systemStatus } from '../status.ts';
import { usePrefs } from '../usePrefs.ts';
import { dotClass, toneOf } from '../tone.ts';
import { AppUpdateIcon, BoxIcon, GridIcon, ServerIcon, SettingsIcon } from './icons.tsx';
import { sidebarClass } from '../sidebarLayout.ts';
import { NavGroup, NavItem, SidebarHeader, ThemeSwitch } from './SidebarParts.tsx';

export type Page = 'overview' | 'settings' | 'setup' | SystemView['id'];

const isDocker = (s: SystemView) => s.type === 'docker';

// The status of the system as a dot in its colour; none while it is fine or not checked, so the names have room.
export function StatusMark({ s, className = '' }: { s: SystemView; className?: string }) {
  const { t } = usePrefs();
  const status = systemStatus(s);
  if (status === 'ok' || status === 'none') return null;
  return <span className={`size-2 shrink-0 rounded-full ${dotClass[toneOf[status]]} ${className}`} title={t.status[status]} />;
}

export function Sidebar({ state, page, onNavigate, onAppUpdate }: { state?: StateView; page: Page; onNavigate: (page: Page) => void; onAppUpdate: () => void }) {
  const { t, theme, setTheme } = usePrefs();
  const [collapsed, toggle] = useSidebarCollapsed();
  const systems = state?.systems ?? [];
  const appUpdate = state?.appUpdate;
  const updatingApp = appUpdate?.percent !== undefined || !!appUpdate?.restarting;
  // the restart would cut off a run or the wait for a reboot
  const busy = systems.some((s) => s.running || s.rebooting);
  const appUpdateText = appUpdate
    ? appUpdate.restarting
      ? t.appRestarting
      : appUpdate.percent !== undefined
        ? t.appDownloading(appUpdate.percent)
        : t.appUpdateAvailable(appUpdate.version)
    : '';
  const groups = [
    { label: t.groupProxmox, Icon: ServerIcon, systems: systems.filter((s) => !isDocker(s)) },
    { label: t.groupDocker, Icon: BoxIcon, systems: systems.filter(isDocker) },
  ];
  return (
    <nav aria-label={t.nav} className={sidebarClass(collapsed)}>
      <SidebarHeader
        collapsed={collapsed}
        onToggle={toggle}
        name={t.title}
        version={__APP_VERSION__}
        texts={{ collapse: t.collapseSidebar, expand: t.expandSidebar, ctrl: t.ctrlKey }}
      />

      {appUpdate &&
        (collapsed ? (
          <div className="flex justify-center">
            <Tooltip delay={300} closeDelay={0}>
              {appUpdate.installable ? (
                <Button variant="primary" isIconOnly aria-label={appUpdateText} isDisabled={updatingApp || busy} onPress={onAppUpdate}>
                  {updatingApp ? <Spinner size="sm" color="current" /> : <AppUpdateIcon />}
                </Button>
              ) : (
                // a button, as the tooltip needs a trigger that handles presses
                <Button variant="ghost" isIconOnly aria-label={`${appUpdateText}: ${t.appUpdateDownload}`} className="text-accent" onPress={() => window.open(appUpdate.url, '_blank', 'noreferrer')}>
                  <AppUpdateIcon />
                </Button>
              )}
              <Tooltip.Content placement="right" offset={14}>
                <span className="flex max-w-60 flex-col">
                  <span>{appUpdateText}</span>
                  {!updatingApp && <span className="text-xs text-muted">{appUpdate.installable ? t.appUpdateClick : t.appUpdateLink}</span>}
                </span>
              </Tooltip.Content>
            </Tooltip>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-xl bg-zinc-800 p-3">
            <span className="text-xs text-zinc-300">{appUpdateText}</span>
            {appUpdate.installable ? (
              <Button variant="primary" isDisabled={updatingApp || busy} onPress={onAppUpdate}>
                {updatingApp && <Spinner size="sm" color="current" />}
                {t.appUpdateInstall}
              </Button>
            ) : (
              <a href={appUpdate.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent no-underline hover:underline">
                {t.appUpdateDownload}
              </a>
            )}
          </div>
        ))}

      <NavItem collapsed={collapsed} active={page === 'overview'} icon={<GridIcon />} label={t.overview} short={t.sidebarShort.overview} onPress={() => onNavigate('overview')} />

      {groups.map(
        (g) =>
          g.systems.length > 0 && (
            <NavGroup key={g.label} collapsed={collapsed} label={g.label}>
              {g.systems.map((s) => {
                const status = systemStatus(s);
                return (
                  <NavItem
                    key={s.id}
                    collapsed={collapsed}
                    active={page === s.id}
                    icon={<g.Icon />}
                    label={s.name}
                    short={s.short ?? s.name}
                    mark={(className) => <StatusMark s={s} className={className} />}
                    note={status === 'ok' || status === 'none' ? undefined : s.rebooting ? t.rebootingShort : t.status[status]}
                    onPress={() => onNavigate(s.id)}
                  />
                );
              })}
            </NavGroup>
          ),
      )}

      <div className="mt-auto flex flex-col gap-3">
        <NavItem collapsed={collapsed} active={page === 'settings'} icon={<SettingsIcon />} label={t.settings} short={t.sidebarShort.settings} onPress={() => onNavigate('settings')} />
        <ThemeSwitch
          collapsed={collapsed}
          theme={theme}
          onChange={setTheme}
          texts={{ theme: t.theme, light: t.light, dark: t.dark, system: t.systemTheme, switchTo: t.switchTheme }}
        />
      </div>
    </nav>
  );
}
