import type { Status } from './status.ts';

// The one colour per kind of state, for systems, containers, VMs and checks alike: green fine, yellow
// something to do, blue running, red error, grey unknown.
export type Tone = 'ok' | 'todo' | 'running' | 'error' | 'none';

export const color = { ok: 'success', todo: 'warning', running: 'accent', error: 'danger', none: 'default' } as const;

export const toneOf: Record<Status, Tone> = { none: 'none', ok: 'ok', updates: 'todo', reboot: 'todo', running: 'running', error: 'error' };

// the dot of the sidebar, in the same colours
export const dotClass: Record<Tone, string> = { ok: 'bg-success', todo: 'bg-warning', running: 'bg-accent', error: 'bg-danger', none: 'bg-zinc-500' };
