import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SYSTEM32 } from './paths.ts';
import type { System } from './systems.ts';

// The app key; its passphrase comes from the macOS keychain through the system ssh (ADR 0006), on Windows
// from the ssh-agent service, which only the OpenSSH of Windows uses, not the ssh of Git Bash (ADR 0020).
export const APP_KEY = join(homedir(), '.ssh', 'update-center');
export const SSH = process.platform === 'win32' ? join(SYSTEM32, 'OpenSSH', 'ssh.exe') : 'ssh';

export interface RunResult {
  code: number | null; // exit code of ssh: the helper script's own, or 255 when ssh itself failed
  output: string;
}

// Arguments for the system ssh: only the app key, never a prompt, and the request ("aktualisieren gitea 28.5.0")
// as the only command; the helper script checks it word by word. On the Mac ssh takes the passphrase from the
// keychain (ADR 0006) also without "UseKeychain yes" in the user's ~/.ssh/config; only the ssh of the Mac knows it.
export function sshArgs(system: System, request: string, key = APP_KEY, platform = process.platform): string[] {
  const keychain = platform === 'darwin' ? ['-o', 'UseKeychain=yes'] : [];
  return ['-i', key, '-o', 'IdentitiesOnly=yes', ...keychain, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', `${system.user}@${system.host}`, request];
}

// Starts the helper script on a system and hands every output line on as it comes (stdout and stderr).
export function runHelper(system: System, request: string, onLine: (line: string) => void, bin = SSH): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(bin, sshArgs(system, request), { stdio: ['ignore', 'pipe', 'pipe'] });
    const lines: string[] = [];
    const rest = { out: '', err: '' };
    const take = (line: string) => {
      lines.push(line);
      onLine(line);
    };
    const feed = (which: 'out' | 'err', chunk: Buffer) => {
      const parts = (rest[which] + chunk.toString('utf8')).split('\n');
      rest[which] = parts.pop() ?? '';
      parts.forEach(take);
    };
    child.stdout.on('data', (c: Buffer) => feed('out', c));
    child.stderr.on('data', (c: Buffer) => feed('err', c));
    child.on('error', (e) => {
      take(e.message);
      resolve({ code: null, output: lines.join('\n') });
    });
    child.on('close', (code) => {
      for (const which of ['out', 'err'] as const) if (rest[which]) take(rest[which]);
      resolve({ code, output: lines.join('\n') });
    });
  });
}
