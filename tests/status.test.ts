import { describe, expect, it } from 'vitest';
import type { CheckResult, ProbeResult } from '../src/core/parse.ts';
import type { SystemView } from '../src/server/api.ts';
import { containerStatus, nextStep, steps, systemStatus } from '../src/ui/status.ts';

const now = new Date();
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

function check(o: Partial<CheckResult> = {}): CheckResult {
  return { listUpdated: true, packages: [], kernel: { running: '7.0.14-30-pve', installed: '7.0.14-30-pve', rebootPending: false }, applyRunning: false, vmRestartRunning: false, ...o };
}

function probe(o: Partial<ProbeResult> = {}): ProbeResult {
  return { install: 1, remove: 0, kernel: false, qemu: false, blocked: false, lines: [], ...o };
}

function system(o: Partial<SystemView> = {}): SystemView {
  return { id: 'pve', name: 'Proxmox VE', type: 'pve', host: '192.0.2.21', user: 'root', rebootable: true, updates: {}, output: [], ...o };
}

const pkg = { name: 'pve-manager', from: '9.2.32', to: '9.2.33' };

describe('status of a system', () => {
  it('is not checked before the first check', () => {
    expect(systemStatus(system())).toBe('none');
    expect(nextStep(system())).toBe('pruefen');
  });

  it('is up to date without packages and pending reboot', () => {
    const s = system({ check: { at: ago(5), result: check() } });
    expect(systemStatus(s)).toBe('ok');
    expect(nextStep(s)).toBeUndefined();
  });

  it('leads from open packages to the dry run, then to Ausführen', () => {
    const open = system({ check: { at: ago(5), result: check({ packages: [pkg] }) } });
    expect(systemStatus(open)).toBe('updates');
    expect(nextStep(open)).toBe('probe');
    const probed = { ...open, probe: { at: ago(2), result: probe() } };
    expect(nextStep(probed)).toBe('ausfuehren');
  });

  it('asks for a new dry run when the last one is older than 30 minutes', () => {
    const s = system({ check: { at: ago(40), result: check({ packages: [pkg] }) }, probe: { at: ago(35), result: probe() } });
    expect(nextStep(s)).toBe('probe');
  });

  it('shows a pending reboot as something to do, not as an error', () => {
    const s = system({ check: { at: ago(5), result: check({ kernel: { running: 'a', installed: 'b', rebootPending: true } }) } });
    expect(systemStatus(s)).toBe('reboot');
    expect(nextStep(s)).toBe('neustart');
  });

  it('is an error when the last run failed or a dry run is blocked', () => {
    expect(systemStatus(system({ lastRun: { command: 'pruefen', at: ago(1), code: 255 } }))).toBe('error');
    const blocked = system({ check: { at: ago(5), result: check({ packages: [pkg] }) }, probe: { at: ago(2), result: probe({ blocked: true }) } });
    expect(systemStatus(blocked)).toBe('error');
    expect(nextStep(blocked)).toBeUndefined();
  });

  it('is an error while a VM on pve does not run', () => {
    const s = system({ check: { at: ago(5), result: check({ vms: [{ id: '100', name: 'home-assistant', status: 'stopped', oldQemu: false }] }) } });
    expect(systemStatus(s)).toBe('error');
  });

  it('is running while a run or a reboot is under way', () => {
    expect(systemStatus(system({ running: 'probe' }))).toBe('running');
    expect(systemStatus(system({ rebooting: ago(1) }))).toBe('running');
    expect(nextStep(system({ running: 'pruefen' }))).toBeUndefined();
  });
});

describe('step bar', () => {
  it('offers Neu starten on pve only when a reboot is pending or the dry run brings a new kernel', () => {
    const plain = system({ check: { at: ago(5), result: check({ packages: [pkg] }) }, probe: { at: ago(2), result: probe() } });
    expect(steps(plain).map((v) => v.step)).toEqual(['pruefen', 'probe', 'ausfuehren']);
    const kernel = { ...plain, probe: { at: ago(2), result: probe({ kernel: true }) } };
    expect(steps(kernel).at(-1)).toEqual({ step: 'neustart', state: 'off', reason: 'afterApply' });
  });

  it('never offers Neu starten on a Docker VM', () => {
    const s = system({ id: 'docker1', type: 'docker', rebootable: false, check: { at: ago(5), result: check({ kernel: { running: 'a', installed: 'b', rebootPending: true } }) } });
    expect(steps(s).map((v) => v.step)).not.toContain('neustart');
  });

  it('marks the due step and gives the reason for the others', () => {
    const s = system({ check: { at: ago(5), result: check({ packages: [pkg] }) } });
    expect(steps(s)).toEqual([
      { step: 'pruefen', state: 'done' },
      { step: 'probe', state: 'next' },
      { step: 'ausfuehren', state: 'off', reason: 'noProbe' },
    ]);
  });

  it('shows Ausführen as done after the update and the check that follows it', () => {
    const s = system({
      probe: { at: ago(10), result: probe() },
      apply: { at: ago(5), code: 0, result: { aptExit: 0, configFiles: [], checks: {}, checkLines: [], rebootPending: false } },
      check: { at: ago(4), result: check() },
    });
    expect(steps(s)).toEqual([
      { step: 'pruefen', state: 'done' },
      { step: 'probe', state: 'off', reason: 'nothing' },
      { step: 'ausfuehren', state: 'done' },
    ]);
  });
});

describe('VMs with the old QEMU', () => {
  const vms = (oldQemu: boolean) => [
    { id: '100', name: 'home-assistant', status: 'running', oldQemu },
    { id: '103', name: 'pbs', status: 'running', oldQemu },
  ];

  it('shows the reboot status and makes „VMs neu starten“ the next step', () => {
    const s = system({ check: { at: ago(5), result: check({ vms: vms(true) }) } });
    expect(systemStatus(s)).toBe('reboot');
    expect(nextStep(s)).toBe('vms-neustarten');
    expect(steps(s).at(-1)).toEqual({ step: 'vms-neustarten', state: 'next' });
  });

  it('leaves it to the reboot of pve when a new kernel waits too', () => {
    const s = system({ check: { at: ago(5), result: check({ vms: vms(true), kernel: { running: 'a', installed: 'b', rebootPending: true } }) } });
    expect(nextStep(s)).toBe('neustart');
    expect(steps(s).at(-1)).toEqual({ step: 'vms-neustarten', state: 'off', reason: 'hostReboot' });
  });

  it('is not shown while all VMs run the current QEMU', () => {
    const s = system({ check: { at: ago(5), result: check({ vms: vms(false) }) } });
    expect(systemStatus(s)).toBe('ok');
    expect(steps(s).map((v) => v.step)).not.toContain('vms-neustarten');
  });
});

describe('old kernels', () => {
  const old = ['proxmox-kernel-7.0.14-28-pve-signed', 'proxmox-headers-7.0.14-28-pve'];
  const at = (o: Partial<CheckResult>, type: SystemView['type'] = 'pve') => system({ type, rebootable: type !== 'docker', check: { at: ago(5), result: check(o) } });

  it('is the next step on pve once the new kernel runs, the system stays up to date', () => {
    const s = at({ autoremove: { packages: old, failed: false } });
    expect(systemStatus(s)).toBe('ok');
    expect(nextStep(s)).toBe('kernel-entfernen');
    expect(steps(s).at(-1)).toEqual({ step: 'kernel-entfernen', state: 'next' });
  });

  it('waits for the reboot first', () => {
    const s = at({ autoremove: { packages: old, failed: false }, kernel: { running: '7.0.14-29-pve', installed: '7.0.14-30-pve', rebootPending: true } });
    expect(nextStep(s)).toBe('neustart');
    expect(steps(s).at(-1)).toEqual({ step: 'kernel-entfernen', state: 'off', reason: 'afterReboot' });
  });

  it('is blocked when apt would remove more than kernels', () => {
    const s = at({ autoremove: { packages: [...old, 'libfoo1'], failed: false } });
    expect(nextStep(s)).toBeUndefined();
    expect(steps(s).at(-1)).toEqual({ step: 'kernel-entfernen', state: 'off', reason: 'other' });
  });

  it('is not shown without old kernels or on a Docker VM', () => {
    for (const s of [at({ autoremove: { packages: [], failed: false } }), at({ autoremove: { packages: old, failed: false } }, 'docker')]) {
      expect(nextStep(s)).toBeUndefined();
      expect(steps(s).map((v) => v.step)).not.toContain('kernel-entfernen');
    }
  });
});

describe('status of a container row', () => {
  const c = { service: 'uptime-kuma', image: 'louislam/uptime-kuma:2', state: 'running', status: 'Up 3 hours' };
  const vm = (o: Partial<SystemView> = {}) => system({ id: 'docker2', type: 'docker', rebootable: false, check: { at: ago(5), result: check({ containers: [c] }) }, ...o });

  it('follows What’s Up Docker while the container runs', () => {
    expect(containerStatus(vm(), c)).toBe('unknown');
    expect(containerStatus(vm({ versions: { at: ago(5), services: { 'uptime-kuma': { kind: 'image' } } } }), c)).toBe('updates');
    expect(containerStatus(vm({ versions: { at: ago(5), services: { 'uptime-kuma': { kind: 'current' } } } }), c)).toBe('ok');
  });

  it('keeps a failed update until the next update of that service', () => {
    const s = vm({ updates: { 'uptime-kuma': { command: 'aktualisieren', at: ago(3), code: 1, service: 'uptime-kuma' } } });
    expect(containerStatus(s, c)).toBe('error');
    expect(systemStatus(s)).toBe('error');
  });

  it('is an error when the container does not run', () => {
    expect(containerStatus(vm(), { ...c, state: 'exited' })).toBe('stopped');
  });
});

describe('Ausführen without open packages', () => {
  it('says there is nothing to install, not that a dry run is missing', () => {
    const s = system({ check: { at: ago(5), result: check() } });
    expect(steps(s)[2]).toEqual({ step: 'ausfuehren', state: 'off', reason: 'nothing' });
  });
});
