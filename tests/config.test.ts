import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/core/config.ts';
import { mayReboot, nightArg, pbsVmOf } from '../src/core/systems.ts';

const FIXTURE = readFileSync(join(import.meta.dirname, 'fixtures', 'systems.json'), 'utf8');
const base = { id: 'pve', name: 'Proxmox VE', type: 'pve', host: '192.0.2.21', user: 'root' };
const parse = (data: unknown) => parseConfig(JSON.stringify(data));
const refused = (data: unknown) => expect(() => parse(data)).toThrow(ConfigError);

describe('systems.json', () => {
  it('reads the test config', () => {
    const c = parseConfig(FIXTURE);
    expect(c.systems.map((s) => s.id)).toEqual(['pve', 'pbs', 'docker1', 'docker2']);
    expect(c.wud?.url).toBe('https://wud.example.org');
    expect(pbsVmOf(c.systems, 'pve')).toBe('103');
    expect(nightArg(c.pbsNight!)).toBe('0330-0430');
    expect(c.systems.map(mayReboot)).toEqual([true, true, false, false]);
  });

  it('needs no What’s Up Docker and no PBS night', () => {
    expect(parse({ systems: [base] })).toEqual({ systems: [base] });
  });

  it('lets a Docker VM be rebootable', () => {
    const c = parse({ systems: [{ ...base, id: 'd', type: 'docker', user: 'anna', rebootable: true }] });
    expect(mayReboot(c.systems[0]!)).toBe(true);
  });

  it('refuses what it does not know or cannot use', () => {
    refused('nope');
    refused({ systems: [] });
    refused({ systems: [base], extra: 1 });
    refused({ systems: [{ ...base, port: 22 }] });
    refused({ systems: [{ ...base, type: 'nas' }] });
    refused({ systems: [{ ...base, id: 'Big' }] });
    refused({ systems: [{ ...base, id: 'settings' }] }); // a page of the app
    refused({ systems: [base, base] });
    refused({ systems: [{ ...base, host: '-oProxyCommand=x' }] }); // ssh would take it as an option
    refused({ systems: [{ ...base, user: 'root;id' }] });
    refused({ systems: [{ ...base, rebootable: true }] }); // Docker VMs only
    refused({ systems: [{ ...base, id: 'd', type: 'docker', watcher: 'local' }] }); // no wud.url
    refused({ wud: { url: 'http://wud.example.org' }, systems: [base] });
    refused({ pbsNight: { from: '04:30', to: '03:30' }, systems: [base] });
    refused({ pbsNight: { from: '3:30', to: '04:30' }, systems: [base] });
  });

  it('checks that VMs name an existing pve, once per VM ID, with at most one PBS per pve', () => {
    const vm = (id: string, o: object) => ({ ...base, id, type: 'docker', user: 'anna', ...o });
    refused({ systems: [base, vm('d', { pve: 'pve2', vmid: '101' })] });
    refused({ systems: [base, vm('d', { pve: 'pve' })] });
    refused({ systems: [base, vm('d', { pve: 'pve', vmid: '101' }), vm('e', { pve: 'pve', vmid: '101' })] });
    refused({ systems: [base, vm('b1', { type: 'pbs', user: 'root', pve: 'pve', vmid: '103' }), vm('b2', { type: 'pbs', user: 'root', pve: 'pve', vmid: '104' })] });
    expect(parse({ systems: [base, { ...base, id: 'pve2' }, vm('d', { pve: 'pve2', vmid: '101' })] }).systems).toHaveLength(3);
  });
});
