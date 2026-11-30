import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// The running server notes its address (with the start key) and process ID in server.json, so a second
// start opens it instead of starting another one (ADR 0001), and whether the desktop app or the browser
// interface (npm start) runs it.

export type Kind = 'app' | 'browser';

interface Note {
  kind: Kind;
  url: string;
  pid: number;
}

async function readNote(file: string): Promise<Note | undefined> {
  try {
    const note = JSON.parse(await readFile(file, 'utf8')) as Partial<Note>;
    // a note from before the desktop app has no kind: the browser interface
    const kind = note.kind === 'app' ? 'app' : 'browser';
    return typeof note.pid === 'number' && typeof note.url === 'string' ? { kind, url: note.url, pid: note.pid } : undefined;
  } catch {
    return undefined;
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: the process exists, it just isn't ours to signal
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

// The server running now; a note left by a killed process, or one whose process ID went to another
// program, does not count.
export async function running(file: string): Promise<Note | undefined> {
  const note = await readNote(file);
  if (!note || note.pid === process.pid || !alive(note.pid)) return undefined;
  const res = await fetch(note.url, { signal: AbortSignal.timeout(2000) }).catch(() => undefined);
  return res?.ok ? note : undefined;
}

// Notes this server; the returned function removes the note again, unless another one wrote it since.
export async function noteRunning(file: string, kind: Kind, url: string): Promise<() => Promise<void>> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, `${JSON.stringify({ kind, url, pid: process.pid } satisfies Note)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
  return async () => {
    if ((await readNote(file))?.pid === process.pid) await rm(file, { force: true });
  };
}
