import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noteRunning, running } from '../src/server/running.ts';

// the parent of the test process stands in for another program that runs
const OTHER = process.ppid;

describe('running', () => {
  it('tells the app from the browser interface, and takes a note without kind for the browser interface', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'uz-')), 'server.json');
    const server = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/`;
    await writeFile(file, JSON.stringify({ kind: 'app', url, pid: OTHER }));
    expect(await running(file)).toEqual({ kind: 'app', url, pid: OTHER });
    await writeFile(file, JSON.stringify({ url, pid: OTHER }));
    expect(await running(file)).toEqual({ kind: 'browser', url, pid: OTHER });
    await noteRunning(file, 'app', url);
    expect(await running(file)).toBeUndefined(); // this process
    await new Promise((r) => server.close(r));
    await writeFile(file, JSON.stringify({ kind: 'app', url, pid: OTHER }));
    expect(await running(file)).toBeUndefined();
  });
});
