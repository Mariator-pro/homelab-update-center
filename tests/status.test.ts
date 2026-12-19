import { describe, expect, it } from 'vitest';
import type { CheckResult, ProbeResult } from '../src/core/parse.ts';
import { autoCheckDue, type SystemView } from '../src/server/api.ts';
import { containerStatus, imageTag, majorUpdate, nextStep, securityUpdates, steps, summarize, systemStatus } from '../src/ui/status.ts';

const now = new Date();
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

function check(o: Partial<CheckResult> = {}): CheckResult {
  return { listUpdated: true, packages: [], kernel: { running: '7.0.14-30-pve', installed: '7.0.14-30-pve', rebootPending: false }, applyRunning: false, vmRestartRunning: false, ...o };
}

function probe(o: Partial<ProbeResult> = {}): ProbeResult {
  return { install: 1, remove: 0, kernel: false, qemu: false, security: 0, blocked: false, lines: [], ...o };
}

function system(o: Partial<SystemView> = {}): SystemView {
  return { id: 'pve', name: 'Proxmox VE', type: 'pve', host: '192.0.2.21', user: 'root', rebootable: true, updates: {}, output: [], ...o };
}

const pkg = { name: 'pve-manager', from: '9.2.32', to: '9.2.33', suite: 'stable', security: false };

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
      { step: 'probe', state: 'done', reason: 'nothing' },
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

  it('stays possible while packages are open, but the update is the main button', () => {
    const s = at({ packages: [{ name: 'sudo', from: '1', to: '2', suite: 'stable', security: false }], autoremove: { packages: old, failed: false } });
    expect(nextStep(s)).toBe('probe');
    expect(steps(s).at(-1)).toEqual({ step: 'kernel-entfernen', state: 'ready' });
  });

  it('offers „Pakete entfernen“ instead when apt would remove more than kernels, never as the main button', () => {
    const s = at({ autoremove: { packages: [...old, 'libfoo1'], failed: false } });
    expect(nextStep(s)).toBeUndefined();
    expect(steps(s).at(-1)).toEqual({ step: 'pakete-entfernen', state: 'ready' });
    expect(steps(s).map((v) => v.step)).not.toContain('kernel-entfernen');
    const before = at({ autoremove: { packages: ['libfoo1'], failed: false }, kernel: { running: '1', installed: '2', rebootPending: true } });
    expect(steps(before).at(-1)).toEqual({ step: 'pakete-entfernen', state: 'off', reason: 'afterReboot' });
  });

  it('blocks „Pakete entfernen“ when the important package, the running kernel or a kernel meta package would go', () => {
    const lists: [SystemView['type'], string[]][] = [
      ['pve', ['libfoo1', 'proxmox-ve']],
      ['pve', ['libfoo1', 'proxmox-default-kernel']],
      ['pve', ['libfoo1', 'proxmox-kernel-7.0.14-29-pve-signed']],
      ['docker', ['libfoo1', 'docker-ce']],
      ['docker', ['libfoo1', 'linux-image-amd64']],
    ];
    for (const [type, packages] of lists) {
      const s = at({ autoremove: { packages, failed: false }, kernel: { running: '7.0.14-29-pve', installed: '7.0.14-29-pve', rebootPending: false } }, type);
      expect(steps(s).at(-1)).toEqual({ step: 'pakete-entfernen', state: 'off', reason: 'important' });
    }
  });

  it('is not shown without old kernels', () => {
    const s = at({ autoremove: { packages: [], failed: false } });
    expect(nextStep(s)).toBeUndefined();
    expect(steps(s).map((v) => v.step)).not.toContain('kernel-entfernen');
  });

  it('is the next step on a Docker VM with Debian kernels, never the meta package', () => {
    const debian = ['linux-image-6.12.116+deb13-amd64', 'linux-headers-6.12.116+deb13-amd64', 'linux-headers-6.12.116+deb13-common', 'linux-kbuild-6.12.116+deb13'];
    const s = at({ autoremove: { packages: debian, failed: false } }, 'docker');
    expect(nextStep(s)).toBe('kernel-entfernen');
    expect(steps(s).at(-1)).toEqual({ step: 'kernel-entfernen', state: 'next' });
    const meta = at({ autoremove: { packages: [...debian, 'linux-image-amd64'], failed: false } }, 'docker');
    expect(steps(meta).at(-1)).toEqual({ step: 'pakete-entfernen', state: 'off', reason: 'important' });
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
  it('counts Probe and Ausführen as done with nothing to install, not as a missing dry run', () => {
    const s = system({ check: { at: ago(5), result: check() } });
    expect(steps(s).slice(1, 3)).toEqual([
      { step: 'probe', state: 'done', reason: 'nothing' },
      { step: 'ausfuehren', state: 'done', reason: 'nothing' },
    ]);
    // an old package list may only look like nothing: grey as before, no tick
    const old = system({ check: { at: ago(5), result: check({ listUpdated: false }) } });
    expect(steps(old).slice(1, 3).map((v) => v.state)).toEqual(['off', 'off']);
  });
});

describe('summary of the overview', () => {
  const ok = (min: number) => system({ check: { at: ago(min), result: check() } });
  const open = system({ check: { at: ago(1), result: check({ packages: [pkg] }) } });
  const reboot = system({ check: { at: ago(2), result: check({ kernel: { running: 'a', installed: 'b', rebootPending: true } }) } });

  it('counts each status and spans the checks', () => {
    const s = summarize([ok(5), ok(3), open]);
    expect(s.counts).toEqual({ none: 0, ok: 2, updates: 1, reboot: 0, running: 0, error: 0 });
    expect(s.lead).toBe('updates');
    expect(s.firstCheck).toBe(ago(5));
    expect(s.lastCheck).toBe(ago(1));
  });

  it('leads with an error, then a running system, then something to do, then not checked', () => {
    const failed = system({ lastRun: { command: 'pruefen', at: ago(1), code: 255 } });
    expect(summarize([ok(1), open, reboot, system(), system({ running: 'probe' }), failed]).lead).toBe('error');
    expect(summarize([ok(1), open, system(), system({ running: 'probe' })]).lead).toBe('running');
    expect(summarize([ok(1), reboot, system()]).lead).toBe('reboot');
    expect(summarize([ok(1), system()]).lead).toBe('none');
    expect(summarize([ok(1)]).lead).toBe('ok');
  });
});

describe('automatic check', () => {
  it('is due without a check and once the last one is an hour old', () => {
    expect(autoCheckDue(system())).toBe(true);
    expect(autoCheckDue(system({ check: { at: ago(59), result: check() } }))).toBe(false);
    expect(autoCheckDue(system({ check: { at: ago(61), result: check() } }))).toBe(true);
  });

  it('counts a failed check as tried, so an unreachable system is tried once an hour', () => {
    const failed = system({ lastRun: { command: 'pruefen', at: ago(10), code: 255 } });
    expect(autoCheckDue(failed)).toBe(false);
    expect(autoCheckDue({ ...failed, lastRun: { command: 'pruefen', at: ago(61), code: 255 } })).toBe(true);
  });

  it('leaves a failed run other than a check on the page until the user acts', () => {
    const old = { at: ago(90), result: check() };
    expect(autoCheckDue(system({ check: old, lastRun: { command: 'ausfuehren', at: ago(80), code: 100 } }))).toBe(false);
    expect(autoCheckDue(system({ check: old, lastRun: { command: 'ausfuehren', at: ago(80), code: 0 } }))).toBe(true);
  });

  it('waits while something runs and while a dry run still counts', () => {
    const old = { at: ago(90), result: check({ packages: [pkg] }) };
    expect(autoCheckDue(system({ check: old, running: 'probe' }))).toBe(false);
    expect(autoCheckDue(system({ check: old, rebooting: ago(1) }))).toBe(false);
    expect(autoCheckDue(system({ check: old, probe: { at: ago(10), result: probe() } }))).toBe(false);
    expect(autoCheckDue(system({ check: old, probe: { at: ago(40), result: probe() } }))).toBe(true);
  });
});

describe('new major version', () => {
  const to = (v: string) => ({ kind: 'version' as const, to: v });

  it('counts only when the first number of a fixed version changes', () => {
    expect(majorUpdate('docker.io/library/postgres:18.7', to('19.0'))).toBe(true);
    expect(majorUpdate('ghcr.io/tecnativa/docker-socket-proxy:v0.5.0', to('v1.0.0'))).toBe(true);
    expect(majorUpdate('docker.io/library/postgres:18.7', to('18.8'))).toBe(false);
    expect(majorUpdate('ghcr.io/netalertx/netalertx:26.10.28', to('26.11.5'))).toBe(false);
    expect(majorUpdate('lscr.io/linuxserver/speedtest-tracker:1.6.5-ls95', to('1.6.6-ls96'))).toBe(false);
  });

  it('never counts for a tag, a new image or without a number', () => {
    expect(majorUpdate('louislam/uptime-kuma:2', to('3'))).toBe(false);
    expect(majorUpdate('louislam/uptime-kuma:2', { kind: 'image' })).toBe(false);
    expect(majorUpdate('nginx:latest', to('1.27.3'))).toBe(false);
    expect(majorUpdate('reg.example:5000/app', to('2.0'))).toBe(false);
  });

  it('reads the tag past a registry port and a digest', () => {
    expect(imageTag('reg.example:5000/app:1.2')).toBe('1.2');
    expect(imageTag('reg.example:5000/app')).toBeUndefined();
    expect(imageTag('postgres:18.7@sha256:abc')).toBe('18.7');
  });
});

describe('security updates', () => {
  it('counts the open packages from a security suite', () => {
    expect(securityUpdates(system())).toBe(0);
    const zstd = { name: 'zstd', from: '1', to: '2', suite: 'stable-security', security: true };
    expect(securityUpdates(system({ check: { at: ago(5), result: check({ packages: [pkg, zstd] }) } }))).toBe(1);
  });
});
