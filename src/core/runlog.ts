import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { Paths } from './paths.ts';
import type { System } from './systems.ts';

const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

// YYYY-MM-DD_HHMM_<system>.md in local time (ADR 0010)
export function logName(system: System, start: Date, n = 1): string {
  return `${day(start)}_${pad(start.getHours())}${pad(start.getMinutes())}_${system.id}${n > 1 ? `-${n}` : ''}.md`;
}

export interface RunRecord {
  system: System;
  command: string; // the whole request, e.g. "aktualisieren gitea 28.5.0"
  start: Date;
  end: Date;
  code: number | null;
  output: string;
}

export function logText(r: RunRecord): string {
  return [
    `# ${r.command} on ${r.system.id}`,
    '',
    `- System: ${r.system.name} (\`${r.system.user}@${r.system.host}\`)`,
    `- Start: ${day(r.start)} ${time(r.start)}`,
    `- End: ${day(r.end)} ${time(r.end)}`,
    `- Exit code: ${r.code ?? 'none (ssh did not start)'}`,
    '',
    '## Output',
    '',
    '```text',
    r.output,
    '```',
    '',
  ].join('\n');
}

// Writes the log of one run; never overwrites one, a second run in the same minute gets "-2" and so on.
// Returns the file name.
export async function writeRunLog(p: Paths, r: RunRecord): Promise<string> {
  for (let n = 1; ; n++) {
    const name = logName(r.system, r.start, n);
    const file = await open(join(p.logs, name), 'wx', 0o600).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'EEXIST') return undefined;
      throw e;
    });
    if (!file) continue;
    await file.writeFile(logText(r));
    await file.close();
    return name;
  }
}
