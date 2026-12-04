#!/usr/bin/env node
// The terminal command: "ui" starts the Update Center and opens it in the browser; a second start opens the running one.
// npm start, or npm run cli -- ui
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ensureRoot, openOnComputer, paths } from '../core/paths.ts';
import { noteRunning, running } from '../server/running.ts';
import { readConfig } from '../core/config.ts';
import { startServer } from '../server/server.ts';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

const openBrowser = openOnComputer;

if (process.argv[2] !== 'ui') {
  console.error('Usage: homelab-update-center ui   Opens the Update Center in the browser (like npm start).');
  process.exit(2);
}

const p = paths();
await ensureRoot(p);

const other = await running(p.server);
if (other) {
  console.log(
    other.kind === 'app'
      ? 'The Update Center is already running as an app and opens in the browser as well.'
      : 'The Update Center is already running and opens in the browser.',
  );
  openBrowser(other.url);
  process.exit(0);
}

const staticDir = join(REPO_ROOT, 'dist', 'ui');
if (!existsSync(join(staticDir, 'index.html'))) {
  console.error('The interface is missing. Start the app with “npm start”, which builds it first.');
  process.exit(1);
}

const { config, configError } = await readConfig(p.config);
if (configError) console.error(`systems.json: ${configError}`);
const licensesFile = join(REPO_ROOT, 'dist', 'THIRD_PARTY_LICENSES.txt');
const server = await startServer({
  paths: p,
  port: 0,
  staticDir,
  config,
  configError,
  licensesFile,
  autoCheck: true,
  helperFile: join(REPO_ROOT, 'src', 'helper', 'update-center'),
  setupCommand:
    process.platform === 'win32'
      ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${join(REPO_ROOT, 'src', 'helper', 'setup-system.ps1')}"`
      : `bash "${join(REPO_ROOT, 'src', 'helper', 'setup-system')}"`,
  // with the full path, so it works from any folder, like setup-system
  ...(process.platform === 'win32' && {
    tokenCommand: `powershell -NoProfile -ExecutionPolicy Bypass -File "${join(REPO_ROOT, 'src', 'helper', 'setup-wud-token.ps1')}"`,
  }),
});
const forget = await noteRunning(p.server, 'browser', server.open);
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('\nQuitting the Update Center, runs in progress finish first …');
  await forget();
  await server.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

console.log(`The Update Center is running at ${server.open}`);
console.log('Quit with Ctrl + C.');
openBrowser(server.open);
