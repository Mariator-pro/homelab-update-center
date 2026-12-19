import { execFile } from 'node:child_process';
import { chmod, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

// All runtime data lives in the data folder: Application Support on the Mac, %LOCALAPPDATA% on Windows (ADR 0010, ADR 0020).
export interface Paths {
  root: string;
  server: string; // address with start key and process ID of the running server
  logs: string; // one Markdown log per run
  settings: string; // settings.json: choices made in the interface under "ui" (language, light or dark, collapsed sidebar)
  lynis: string; // lynis.json: the findings of Lynis accepted per system
  config: string; // systems.json: the systems, What's Up Docker and the PBS night (ADR 0021)
  wudToken: string; // What's Up Docker token, encrypted for this user with DPAPI (Windows only)
}

const NAME = 'Homelab Update Center';
const DATA_ROOT =
  process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), NAME)
    : join(homedir(), 'Library', 'Application Support', NAME);

export function paths(root = DATA_ROOT): Paths {
  return {
    root,
    server: join(root, 'server.json'),
    logs: join(root, 'logs'),
    settings: join(root, 'settings.json'),
    lynis: join(root, 'lynis.json'),
    config: join(root, 'systems.json'),
    wudToken: join(root, 'wud-token.dpapi'),
  };
}

// Programs of Windows by their full path: a bare name is looked up in the current folder first.
export const WINDOWS = process.env.SystemRoot ?? 'C:\\Windows';
export const SYSTEM32 = join(WINDOWS, 'System32');

// Opens a folder or web address with the computer's own program (Finder or Explorer, the browser).
// On Windows a web address goes through rundll32, which keeps the key behind #; rundll32 gets a folder with
// spaces ("Homelab Update Center") in quotes, so folders go to Explorer.
export function openOnComputer(target: string): void {
  if (process.platform !== 'win32') execFile('open', [target], () => {});
  else if (/^https?:/.test(target)) execFile(join(SYSTEM32, 'rundll32.exe'), ['url.dll,FileProtocolHandler', target], () => {});
  else execFile(join(WINDOWS, 'explorer.exe'), [target], () => {});
}

// The folder holds server.json with the start key, so only this user may open it.
export async function ensureRoot(p: Paths): Promise<void> {
  await mkdir(p.logs, { recursive: true, mode: 0o700 });
  await chmod(p.root, 0o700);
}
