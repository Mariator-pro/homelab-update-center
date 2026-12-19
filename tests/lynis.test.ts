// Lynis: the sections of the helper script, and what the app leaves out per kind of system. The report is made up,
// in the shape of Lynis 3.1.4 on Debian 13.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findingKey, isFindingKey, lynisLink, parseLynis, shownFindings, sysctlKey, type LynisReport } from '../src/core/lynis.ts';
import { parseCheck } from '../src/core/parse.ts';

const ROOT = resolve(import.meta.dirname, '..');
const REPORT = join(import.meta.dirname, 'fixtures', 'lynis-report.dat');
const lines = readFileSync(REPORT, 'utf8').split('\n');
const findings = lines.filter((l) => /^(warning\[\]|suggestion\[\])=|^details\[\]=KRNL-6000\|/.test(l));

const OUTPUT = [
  '== system ==',
  'system=pve',
  '== lynis ==',
  'installiert=ja',
  'laeuft=nein',
  'naechster=2026-12-20T05:13:22+01:00',
  'ende=2026-12-13T05:12:40+01:00',
  'lynis_version=3.1.4',
  'lynis_tests_done=267',
  'hardening_index=64',
  '== lynis-befunde ==',
  ...findings,
].join('\n');

const report = (): LynisReport => parseCheck(OUTPUT).lynis!.report!;

describe('Lynis in the output of „Prüfen“', () => {
  it('reads the state, the report and the sysctl values', () => {
    const lynis = parseCheck(OUTPUT).lynis!;
    expect(lynis).toMatchObject({ installed: true, running: false, next: '2026-12-20T05:13:22+01:00' });
    const r = lynis.report!;
    expect(r).toMatchObject({ end: '2026-12-13T05:12:40+01:00', index: 64, tests: 267, version: '3.1.4' });
    expect(r.warnings).toHaveLength(4);
    expect(r.warnings[0]).toEqual({ id: 'NETW-2705', text: "Couldn't find 2 responsive nameservers", detail: '', solution: '' });
    expect(r.warnings[1]).toEqual({ id: 'NETW-3015', text: 'Found promiscuous interface', detail: 'tap100i0', solution: 'Determine if this mode is required or whitelist interface in profile' });
    expect(r.suggestions.map((f) => f.id)).toEqual(['LYNIS', 'SSH-7408', 'SSH-7408', 'KRNL-5788', 'KRNL-6000', 'FIRE-4513', 'PKGS-7410']);
    expect(r.suggestions[1].detail).toBe('MaxAuthTries (set 6 to 3)');
    expect(r.sysctl).toEqual([
      { key: 'net.ipv4.conf.all.forwarding', text: 'Disable IP source routing', value: '1', expected: '0' },
      { key: 'kernel.kptr_restrict', text: 'Restrict access to kernel symbols', value: '0', expected: '2' },
    ]);
  });

  it('knows a system without Lynis, without a report, and an older helper script', () => {
    expect(parseCheck('== system ==\nsystem=pve\n== lynis ==\ninstalliert=nein').lynis).toEqual({ installed: false, running: false });
    expect(parseCheck('== system ==\nsystem=pve\n== lynis ==\ninstalliert=ja\nlaeuft=ja').lynis).toEqual({ installed: true, running: true });
    expect(parseCheck('== system ==\nsystem=pve').lynis).toBeUndefined();
    expect(parseLynis(undefined)).toBeUndefined();
  });
});

describe('findings that never fit a kind of system', () => {
  it('leaves out the bridge, the firewall, the kernel link, forwarding and the Lynis version on pve', () => {
    const shown = shownFindings('pve', report());
    expect(shown.warnings.map((f) => f.id)).toEqual(['NETW-2705', 'MAIL-8818']);
    expect(shown.suggestions.map((f) => f.id)).toEqual(['SSH-7408', 'SSH-7408', 'KRNL-6000', 'PKGS-7410']);
    expect(shown.sysctl.map((s) => s.key)).toEqual(['kernel.kptr_restrict']);
    expect(shown.hidden).toEqual([
      { id: 'net.ipv4.conf.all.forwarding', reason: 'forwarding', count: 1 },
      { id: 'NETW-3015', reason: 'bridge', count: 2 },
      { id: 'LYNIS', reason: 'lynisVersion', count: 1 },
      { id: 'KRNL-5788', reason: 'proxmoxKernel', count: 1 },
      { id: 'FIRE-4513', reason: 'pveFirewall', count: 1 },
    ]);
  });

  it('keeps the bridge warning and forwarding on PBS, which has no VMs', () => {
    const shown = shownFindings('pbs', report());
    expect(shown.warnings.map((f) => f.id)).toContain('NETW-3015');
    expect(shown.suggestions.map((f) => f.id)).toContain('FIRE-4513');
    expect(shown.sysctl).toHaveLength(2);
    expect(shown.hidden.map((h) => h.id).sort()).toEqual(['KRNL-5788', 'LYNIS']);
  });

  it('leaves out the rules of Docker and forwarding on a Docker VM', () => {
    const shown = shownFindings('docker', report());
    expect(shown.suggestions.map((f) => f.id)).toEqual(['SSH-7408', 'SSH-7408', 'KRNL-5788', 'KRNL-6000', 'PKGS-7410']);
    expect(shown.hidden.map((h) => h.id).sort()).toEqual(['FIRE-4513', 'LYNIS', 'net.ipv4.conf.all.forwarding']);
  });

  it('drops KRNL-6000 once none of its values is left', () => {
    const r = { ...report(), sysctl: report().sysctl.slice(0, 1) };
    expect(shownFindings('pve', r).suggestions.map((f) => f.id)).not.toContain('KRNL-6000');
    expect(shownFindings('pbs', r).suggestions.map((f) => f.id)).toContain('KRNL-6000');
  });

  it('moves what the user accepted to its own list, a finding or one sysctl value at a time', () => {
    const r = report();
    const at = '2026-12-18T13:00:00.000Z';
    const accepted = { [findingKey(r.warnings[0])]: at, [findingKey(r.suggestions[2])]: at, [sysctlKey(r.sysctl[1])]: at };
    const shown = shownFindings('pve', r, accepted);
    expect(shown.warnings.map((f) => f.id)).toEqual(['MAIL-8818']);
    expect(shown.suggestions.map((f) => f.detail)).toEqual(['MaxAuthTries (set 6 to 3)', '7 kernels']);
    expect(shown.accepted).toEqual([
      { key: 'KRNL-6000|kernel.kptr_restrict', id: 'KRNL-6000', text: 'kernel.kptr_restrict', detail: '', at },
      { key: "NETW-2705|Couldn't find 2 responsive nameservers|", id: 'NETW-2705', text: "Couldn't find 2 responsive nameservers", detail: '', at },
      { key: 'SSH-7408|Consider hardening SSH configuration|X11Forwarding (set YES to NO)', id: 'SSH-7408', text: 'Consider hardening SSH configuration', detail: 'X11Forwarding (set YES to NO)', at },
    ]);
    // KRNL-6000 has no own key: with its last value accepted it goes
    expect(shownFindings('pve', r, accepted).suggestions.map((f) => f.id)).not.toContain('KRNL-6000');
    // the same option with another value is a new finding
    expect(shownFindings('pve', r, { 'SSH-7408|Consider hardening SSH configuration|X11Forwarding (set NO to NO)': at }).accepted).toEqual([]);
  });

  it('takes only keys that start with a test ID', () => {
    expect(isFindingKey('SSH-7408|Consider hardening SSH configuration|MaxAuthTries (set 6 to 3)')).toBe(true);
    expect(isFindingKey('KRNL-6000|kernel.kptr_restrict')).toBe(true);
    expect(isFindingKey('LYNIS|This release is more than 4 months old.|')).toBe(true);
    expect(isFindingKey('ssh-7408|x')).toBe(false);
    expect(isFindingKey('SSH-7408')).toBe(false);
    expect(isFindingKey('SSH-7408|a\nb')).toBe(false);
    expect(isFindingKey(`SSH-7408|${'x'.repeat(500)}`)).toBe(false);
    expect(isFindingKey(42)).toBe(false);
  });

  it('links each test to its page', () => {
    expect(lynisLink('SSH-7408')).toBe('https://cisofy.com/lynis/controls/SSH-7408/');
  });
});

// runs the bash helper script, like tests/vm.test.ts, which vitest.config.ts leaves out on Windows
describe.skipIf(process.platform === 'win32')('helper script, Lynis', () => {
  const text = readFileSync(join(ROOT, 'src/helper/update-center'), 'utf8');
  const fn = (start: string) => {
    const a = text.indexOf(start);
    return text.slice(a, text.indexOf('\n}\n', a) + 3);
  };
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'lynis-'));
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  // lynis_section with stand-ins for lynis, systemctl and GNU date
  const section = (fakes: Record<string, string>, report?: string) => {
    for (const [name, body] of Object.entries(fakes)) {
      writeFileSync(join(tmp, name), `#!/bin/bash\n${body}\n`);
      chmodSync(join(tmp, name), 0o755);
    }
    const script = `set -eu\nLYNIS_REPORT=${report ?? join(tmp, 'none')}\n${fn('section() {')}\n${fn('lynis_section() {')}\nlynis_section`;
    return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: `${tmp}:/usr/bin:/bin` } });
  };
  const date = 'case "$2" in "Sun 2026-12-20 05:13:22 CET") echo 2026-12-20T05:13:22+01:00 ;; "2026-12-13 05:12:40") echo 2026-12-13T05:12:40+01:00 ;; *) exit 1 ;; esac';
  const systemctl = 'case "$1" in is-active) exit 3 ;; show) echo "Sun 2026-12-20 05:13:22 CET" ;; esac';

  it('reads the report into the sections lynis and lynis-befunde', () => {
    const r = section({ lynis: 'exit 0', systemctl, date }, REPORT);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${OUTPUT.split('\n').slice(2).join('\n')}\n`);
  });

  it('says so when Lynis is missing or has no report yet', () => {
    expect(section({ systemctl, date }).stdout).toBe('== lynis ==\ninstalliert=nein\n');
    expect(section({ lynis: 'exit 0', systemctl: 'case "$1" in is-active) exit 0 ;; show) echo n/a ;; esac', date }).stdout).toBe('== lynis ==\ninstalliert=ja\nlaeuft=ja\n');
  });
});
