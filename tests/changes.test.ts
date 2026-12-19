// Changelogs of the open packages: parser, order, freshness, the release-notes link and when they may load.
import { describe, expect, it } from 'vitest';
import { parseChanges, type Changes, type CheckResult } from '../src/core/parse.ts';
import { changesBlocker, type SystemView } from '../src/server/api.ts';
import { freshChanges, majorOf, orderChanges, releaseNotes } from '../src/ui/changes.ts';

const OUTPUT = `== aenderungen pve-manager ==
pakete=pve-manager
alt=9.2.28
neu=9.2.32
| pve-manager (9.2.32) trixie; urgency=medium
|
|   * ui: fix == heading == in the summary
|   * key=value lines stay text
|
|  -- Proxmox Support Team <support@proxmox.com>  Tue, 25 Nov 2026 10:00:00 +0100
== aenderungen zfs-linux ==
pakete=libzfs6linux zfsutils-linux
alt=2.3.3-pve1
neu=2.3.4-pve1
gekuerzt=ja
| zfs-linux (2.3.4-pve1) trixie; urgency=medium
== aenderungen libzstd ==
pakete=zstd
alt=1.5.7+dfsg-1
neu=1.5.7+dfsg-1+deb13u1
fehler=nicht-abrufbar`;

const entry = (o: Partial<Changes>): Changes => ({ source: 'a', packages: ['a'], from: '1.0-1', to: '1.0-2', lines: ['x'], unavailable: false, truncated: false, ...o });

function check(o: Partial<CheckResult> = {}): CheckResult {
  return { listUpdated: true, packages: [], kernel: { running: '1', installed: '1', rebootPending: false }, applyRunning: false, vmRestartRunning: false, ...o };
}

function system(o: Partial<SystemView> = {}): SystemView {
  return { id: 'pve', name: 'Proxmox VE', type: 'pve', host: '192.0.2.21', user: 'root', rebootable: true, updates: {}, output: [], ...o };
}

describe('parseChanges', () => {
  it('reads one entry per source package, the text behind "| " only', () => {
    const [pve, zfs, zstd] = parseChanges(OUTPUT);
    expect(pve).toMatchObject({ source: 'pve-manager', packages: ['pve-manager'], from: '9.2.28', to: '9.2.32', unavailable: false, truncated: false });
    expect(pve.lines).toEqual([
      'pve-manager (9.2.32) trixie; urgency=medium',
      '',
      '  * ui: fix == heading == in the summary',
      '  * key=value lines stay text',
      '',
      ' -- Proxmox Support Team <support@proxmox.com>  Tue, 25 Nov 2026 10:00:00 +0100',
    ]);
    expect(zfs).toMatchObject({ source: 'zfs-linux', packages: ['libzfs6linux', 'zfsutils-linux'], truncated: true });
    expect(zstd).toMatchObject({ source: 'libzstd', packages: ['zstd'], unavailable: true, lines: [] });
  });

  it('is empty without open packages', () => {
    expect(parseChanges('')).toEqual([]);
  });
});

describe('majorOf', () => {
  it('leaves out epoch and Debian revision', () => {
    expect(majorOf('1:2.3.4-1')).toBe('2');
    expect(majorOf('7.0.14-30')).toBe('7');
    expect(majorOf('5:28.5.2-1~debian.13~trixie')).toBe('28');
    expect(majorOf('git20240101')).toBeUndefined();
  });
});

describe('orderChanges', () => {
  it('puts new major versions, then key packages first and those without a changelog last', () => {
    const list = orderChanges([
      entry({ source: 'zstd', packages: ['zstd'], unavailable: true, lines: [] }),
      entry({ source: 'rsync', packages: ['rsync'] }),
      entry({ source: 'proxmox-kernel-7.0', packages: ['proxmox-kernel-7.0'] }),
      entry({ source: 'sudo', packages: ['sudo'] }),
      entry({ source: 'docker-ce', packages: ['docker-ce', 'docker-ce-cli'], from: '5:28.5.2-1', to: '5:29.0.0-1' }),
      entry({ source: 'pve-manager', packages: ['pve-manager'] }),
    ]);
    expect(list.map((c) => c.source)).toEqual(['docker-ce', 'proxmox-kernel-7.0', 'pve-manager', 'rsync', 'sudo', 'zstd']);
    expect(list[0]).toMatchObject({ major: true, key: true });
    expect(list[3]).toMatchObject({ major: false, key: false });
  });

  it('does not count proxmox-kernel-helper as a kernel', () => {
    expect(orderChanges([entry({ source: 'proxmox-kernel-helper', packages: ['proxmox-kernel-helper'] })])[0].key).toBe(false);
    expect(orderChanges([entry({ source: 'linux-signed-amd64', packages: ['linux-image-amd64'] })])[0].key).toBe(true);
  });

  it('counts a key binary package of another source', () => {
    expect(orderChanges([entry({ source: 'pve-qemu', packages: ['pve-qemu-kvm'] })])[0].key).toBe(true);
  });
});

describe('freshChanges', () => {
  it('holds only for changelogs loaded after the last check', () => {
    const at = '2026-11-27T10:00:00.000Z';
    expect(freshChanges(system({ check: { at, result: check() }, changes: { at: '2026-11-27T10:05:00.000Z', list: [] } }))).toBe(true);
    expect(freshChanges(system({ check: { at, result: check() }, changes: { at: '2026-11-27T09:55:00.000Z', list: [] } }))).toBe(false);
    expect(freshChanges(system({ changes: { at, list: [] } }))).toBe(false);
  });
});

describe('releaseNotes', () => {
  const pkg = (name: string, from: string, to: string) => ({ at: '2026-11-27T10:00:00.000Z', result: check({ packages: [{ name, from, to, suite: 'stable', security: false }] }) });

  it('links the release notes when the first two numbers of the main package change', () => {
    expect(releaseNotes(system({ check: pkg('pve-manager', '9.1.4', '9.2.1') }))).toEqual({ product: 'pve', version: '9.2', url: 'https://pve.proxmox.com/wiki/Roadmap' });
    expect(releaseNotes(system({ id: 'pbs', type: 'pbs', check: pkg('proxmox-backup-server', '4.0.19-1', '4.1.0-1') }))?.url).toBe('https://pbs.proxmox.com/wiki/Roadmap');
  });

  it('stays away for a bug-fix version and on other systems', () => {
    expect(releaseNotes(system({ check: pkg('pve-manager', '9.2.28', '9.2.32') }))).toBeUndefined();
    expect(releaseNotes(system({ id: 'docker1', type: 'docker', rebootable: false, check: pkg('pve-manager', '9.1.4', '9.2.1') }))).toBeUndefined();
    expect(releaseNotes(system())).toBeUndefined();
  });
});

describe('changesBlocker', () => {
  const at = '2026-11-27T10:00:00.000Z';
  const open = check({ packages: [{ name: 'sudo', from: '1', to: '2', suite: 'stable', security: false }] });

  it('needs a check with open packages and a dry run after it', () => {
    expect(changesBlocker(system())).toBe('noCheck');
    expect(changesBlocker(system({ check: { at, result: check() } }))).toBe('nothing');
    expect(changesBlocker(system({ check: { at, result: open } }))).toBe('noProbe');
    const probe = { install: 1, remove: 0, kernel: false, qemu: false, security: 0, blocked: false, lines: [] };
    expect(changesBlocker(system({ check: { at, result: open }, probe: { at: '2026-11-27T09:00:00.000Z', result: probe } }))).toBe('noProbe');
    expect(changesBlocker(system({ check: { at, result: open }, probe: { at: '2026-11-27T10:01:00.000Z', result: probe } }))).toBeUndefined();
  });
});
