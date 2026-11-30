// Reads and checks systems.json (ADR 0021); the types and rules that the page shares live in systems.ts.
import { readFile } from 'node:fs/promises';
import { SYSTEM_TYPES, type Config, type System, type SystemType } from './systems.ts';

export class ConfigError extends Error {}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
// a host never starts with "-", or ssh would take it as an option
const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]*$/; // no IPv6 address: setup-system and scp read its colons as a path
const USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const VMID = /^[1-9][0-9]{2,8}$/;
const WATCHER = /^[A-Za-z0-9._-]+$/;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// One system as systems.json holds it; at names it in messages. Links between systems are checked in parseConfig.
export function parseSystem(raw: unknown, at = 'system'): System {
  if (!isObject(raw)) throw new ConfigError(`${at} must be an object`);
  const known = ['id', 'name', 'short', 'type', 'host', 'user', 'pve', 'vmid', 'watcher', 'rebootable'];
  const unknown = Object.keys(raw).find((k) => !known.includes(k));
  if (unknown) throw new ConfigError(`${at}: unknown field "${unknown}"`);
  const str = (k: string, re?: RegExp, optional = false): string | undefined => {
    const v = raw[k];
    if (v === undefined && optional) return undefined;
    if (typeof v !== 'string' || !v.trim() || (re && !re.test(v))) throw new ConfigError(`${at}: "${k}" is missing or not valid`);
    return v;
  };
  const type = str('type') as SystemType;
  if (!SYSTEM_TYPES.includes(type)) throw new ConfigError(`${at}: "type" must be pve, pbs or docker`);
  const s: System = { id: str('id', ID)!, name: str('name')!, type, host: str('host', HOST)!, user: str('user', USER)! };
  const short = str('short', undefined, true);
  const pve = str('pve', ID, true);
  const vmid = str('vmid', VMID, true);
  const watcher = str('watcher', WATCHER, true);
  if (short) s.short = short;
  if (!!pve !== !!vmid) throw new ConfigError(`${at}: "pve" and "vmid" go together`);
  if (pve) Object.assign(s, { pve, vmid });
  if (watcher) {
    if (type !== 'docker') throw new ConfigError(`${at}: only a Docker VM has a "watcher"`);
    s.watcher = watcher;
  }
  if (raw.rebootable !== undefined) {
    if (type !== 'docker' || typeof raw.rebootable !== 'boolean') throw new ConfigError(`${at}: "rebootable" is true or false, Docker VMs only`);
    s.rebootable = raw.rebootable;
  }
  if (type === 'pve' && pve) throw new ConfigError(`${at}: a pve does not run on another pve`);
  return s;
}

// systems.json comes from outside the app: every field is checked, unknown ones are refused.
export function parseConfig(text: string): Config {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`not valid JSON: ${(e as Error).message}`);
  }
  if (!isObject(data)) throw new ConfigError('expected an object with "systems"');
  const extra = Object.keys(data).filter((k) => !['systems', 'wud', 'pbsNight'].includes(k));
  if (extra.length) throw new ConfigError(`unknown field "${extra[0]}"`);
  if (!Array.isArray(data.systems) || data.systems.length === 0) throw new ConfigError('"systems" must list at least one system');

  const systems = data.systems.map((raw, i) => parseSystem(raw, `systems[${i}]`));

  const ids = new Set<string>();
  for (const s of systems) {
    // the pages of the interface have these names
    if (s.id === 'overview' || s.id === 'settings' || s.id === 'setup') throw new ConfigError(`the id "${s.id}" is taken by the app`);
    if (ids.has(s.id)) throw new ConfigError(`the id "${s.id}" is there twice`);
    ids.add(s.id);
  }
  for (const s of systems) {
    if (s.pve && systems.find((x) => x.id === s.pve)?.type !== 'pve') throw new ConfigError(`${s.id}: "pve" must name a system of type pve`);
    if (s.pve && systems.some((x) => x !== s && x.pve === s.pve && x.vmid === s.vmid)) throw new ConfigError(`${s.id}: VM ${s.vmid} on ${s.pve} is there twice`);
  }
  for (const pve of systems.filter((s) => s.type === 'pve')) {
    if (systems.filter((s) => s.type === 'pbs' && s.pve === pve.id).length > 1) throw new ConfigError(`${pve.id}: at most one PBS VM per pve`);
  }

  const config: Config = { systems };
  if (data.wud !== undefined) {
    const url = isObject(data.wud) ? data.wud.url : undefined;
    if (typeof url !== 'string' || URL.parse(url)?.protocol !== 'https:') throw new ConfigError('"wud.url" must be an https address');
    config.wud = { url: url.replace(/\/+$/, '') };
  }
  if (systems.some((s) => s.watcher) && !config.wud) throw new ConfigError('a "watcher" needs "wud.url"');
  if (data.pbsNight !== undefined) {
    const n = data.pbsNight;
    if (!isObject(n) || typeof n.from !== 'string' || typeof n.to !== 'string' || !HHMM.test(n.from) || !HHMM.test(n.to) || n.from >= n.to) {
      throw new ConfigError('"pbsNight" needs "from" and "to" as HH:MM, from before to');
    }
    config.pbsNight = { from: n.from, to: n.to };
  }
  return config;
}

// For the server: the config, or why it could not be read; a missing file is neither.
export async function readConfig(file: string): Promise<{ config?: Config; configError?: string }> {
  try {
    const config = await loadConfig(file);
    return config ? { config } : {};
  } catch (e) {
    if (e instanceof ConfigError) return { configError: e.message };
    throw e;
  }
}

// Missing file: undefined, the app explains what to do. A file that is there but wrong: ConfigError.
export async function loadConfig(file: string): Promise<Config | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new ConfigError(`can't read ${file}: ${(e as Error).message}`);
  }
  return parseConfig(text);
}
