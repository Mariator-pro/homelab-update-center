// The desktop app: the same server and interface as `npm start`, in a window of its own instead of a browser tab.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, screen, session, shell } from 'electron';
import { ensureRoot, paths } from '../core/paths.ts';
import { readConfig } from '../core/config.ts';
import { INTRO_PARAM } from '../server/api.ts';
import { noteRunning, running } from '../server/running.ts';
import { startServer, type RunningServer } from '../server/server.ts';
import { appUpdates } from './update.ts';
import { LANGUAGES, TEXTS, type Texts } from '../ui/texts.ts';
import { isOwnPage, isWebLink } from './links.ts';
import { setAppMenu } from './menu.ts';

// Space kept free around the window when it opens, in points.
const WINDOW_MARGIN = 24;

const p = paths();
let server: RunningServer | undefined;
let forgetNote: (() => Promise<void>) | undefined;
let quitting = false;

// Texts of the system dialogs, in the language chosen in the settings (settings.json), else English.
function texts(): Texts {
  let lang: unknown;
  try {
    lang = (JSON.parse(readFileSync(p.settings, 'utf8')) as { ui?: { lang?: unknown } }).ui?.lang;
  } catch {
    // no choice yet
  }
  return TEXTS[LANGUAGES.find((l) => l.id === lang)?.id ?? 'en'];
}

// No page in the window gets a permission (camera, microphone, location, notifications ...) apart from
// writing to the clipboard.
function limitPermissions(): void {
  const ses = session.defaultSession;
  const allowed = (permission: string) => permission === 'clipboard-sanitized-write';
  ses.setPermissionCheckHandler((_wc, permission) => allowed(permission));
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed(permission)));
}

// url: the server's own address; open: the address the window opens at, with the key
function openWindow(url: string, open: string): BrowserWindow {
  // At most 1280 × 860, but always inside the free screen area (no menu bar or dock) with a margin, centred there.
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(1280, area.width - 2 * WINDOW_MARGIN);
  const height = Math.min(860, area.height - 2 * WINDOW_MARGIN);
  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    minWidth: 900,
    minHeight: 600,
    title: texts().title,
    show: false,
  });
  // Electron's default menu has nothing the app needs on Windows (and offers reload and developer tools)
  if (process.platform !== 'darwin') win.removeMenu();
  // macOS menu bar without reload and developer tools, "Settings…" opens the settings page
  setAppMenu(() => win, true);
  // links (changelogs of new container versions) open in the browser, not in the app; other schemes not at all
  win.webContents.setWindowOpenHandler(({ url: to }) => {
    if (isWebLink(to)) void shell.openExternal(to);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, to) => {
    if (isOwnPage(to, url)) return;
    e.preventDefault();
    if (isWebLink(to)) void shell.openExternal(to);
  });
  // closing the window quits the app, the same way as Cmd+Q
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    app.quit();
  });
  const address = new URL(open);
  address.searchParams.set(INTRO_PARAM, '1');
  // shown once the page is there, else an empty light window flashes before the dark start animation
  void win.loadURL(address.href).finally(() => {
    if (!win.isDestroyed()) win.show();
  });
  return win;
}

async function start(): Promise<void> {
  limitPermissions();
  await ensureRoot(p);
  // Two servers would run on the same systems side by side, and the browser's page could be of an older
  // build: the app asks to quit the browser interface first. A second app only brings this window forward.
  const other = await running(p.server);
  if (other) {
    const t = texts();
    await dialog.showMessageBox({ type: 'info', message: t.desktop.alreadyRunning, detail: t.desktop.alreadyRunningText, buttons: [t.desktop.ok] });
    quitting = true;
    app.quit();
    return;
  }
  const { config, configError } = await readConfig(p.config);
  if (configError) console.error(`systems.json: ${configError}`);
  // setup-system and the files it copies: in the app's resources, or in the repo
  const helperDir = app.isPackaged ? join(process.resourcesPath, 'helper') : join(app.getAppPath(), 'src', 'helper');
  // only the installed app updates itself, not a start from the repo
  const updates = app.isPackaged ? appUpdates('https://github.com/Mariator-pro/homelab-update-center/releases') : undefined;
  server = await startServer({
    paths: p,
    port: 0,
    staticDir: join(app.getAppPath(), 'dist', 'ui'),
    config,
    configError,
    ...(process.platform === 'win32' && { tokenCommand: `powershell -NoProfile -ExecutionPolicy Bypass -File "${join(helperDir, 'setup-wud-token.ps1')}"` }),
    autoCheck: true,
    helperFile: join(helperDir, 'update-center'),
    setupCommand:
      process.platform === 'win32'
        ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${join(helperDir, 'setup-system.ps1')}"`
        : `bash "${join(helperDir, 'setup-system')}"`,
    licensesFile: app.isPackaged ? join(process.resourcesPath, 'THIRD_PARTY_LICENSES.txt') : join(app.getAppPath(), 'dist', 'THIRD_PARTY_LICENSES.txt'),
    appUpdates: updates,
  });
  // npm start finds this server through the note and opens it in the browser
  forgetNote = await noteRunning(p.server, 'app', server.open);
  openWindow(server.url, server.open);
  updates?.check().catch((e: unknown) => console.error('Update check failed:', e));
}

// Quitting with a run going would cut its SSH connection (a container update would stop half way, and no
// log would be written): the app offers to quit once the runs are done, like Ctrl + C on npm start.
async function mayQuit(): Promise<boolean> {
  const names = server?.busy() ?? [];
  const win = BrowserWindow.getAllWindows()[0];
  if (!names.length || !win) return true;
  const t = texts();
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: t.desktop.quitBusy(names),
    detail: t.desktop.quitBusyText,
    buttons: [t.desktop.quitAfter, t.desktop.cancel],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return false;
  win.hide();
  return true;
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win?.isMinimized()) win.restore();
    win?.show();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  // asks while a run goes, then waits for the runs and removes the server's note
  let asking = false;
  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (asking) return;
    asking = true;
    void mayQuit()
      .then(async (ok) => {
        if (!ok) return;
        await Promise.all([forgetNote?.(), server?.close()]).catch((err: unknown) => console.error(err));
        quitting = true;
        app.quit();
      })
      .finally(() => {
        asking = false;
      });
  });
  app.whenReady().then(start).catch((e: Error) => {
    console.error(e);
    quitting = true;
    app.quit();
  });
}
