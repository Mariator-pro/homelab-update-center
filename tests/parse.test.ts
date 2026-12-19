import { describe, expect, it } from 'vitest';
import { parseApply, parseCheck, parseProbe, problemOf, sections } from '../src/core/parse.ts';

// real outputs of the helper script from 2026-11-20 (shortened)
const PVE_CHECK = `== system ==
system=pve
hostname=pve
== paketliste ==
apt-get update: ok
== pakete ==
libproxmox-rs-perl/stable 0.4.3 all [upgradable from: 0.4.2]
pve-manager/stable 9.2.32 all [upgradable from: 9.2.28]
proxmox-kernel-7.0/stable 7.0.14-30 amd64 [upgradable from: 7.0.14-29]
== kernel ==
laufend=7.0.14-29-pve
installiert=7.0.14-29-pve
neustart=nein
== pveversion ==
pve-manager/9.2.28/310cfbc506c4490f (running kernel: 7.0.14-29-pve)`;

const DOCKER_CHECK = [
  '== system ==',
  'system=docker',
  'hostname=docker2',
  '== paketliste ==',
  'apt-get update: ok',
  '== pakete ==',
  '== kernel ==',
  'laufend=6.12.117+deb13-amd64',
  'installiert=6.12.117+deb13-amd64',
  'neustart=nein',
  '== container ==',
  'uptime-kuma\tlouislam/uptime-kuma:2\trunning\tUp 2 days (healthy)',
  'netalertx\tghcr.io/netalertx/netalertx:26.10.28\trunning\tUp 5 hours (healthy)',
].join('\n');

const PBS_PROBE = `== probe ==
Inst proxmox-backup-server [4.2.11-1] (4.2.14-1 Proxmox Backup System Debian Repository:stable [amd64])
Inst proxmox-kernel-7.0.14-30-pve-signed (7.0.14-30 Proxmox Backup System Debian Repository:stable [amd64])
== zusammenfassung ==
installieren=2
entfernen=0
kernel=ja
qemu=nein
== sperre ==
abbruch=nein`;

describe('sections', () => {
  it('splits the output by its headings and drops empty lines', () => {
    const s = sections('vorher\n== a ==\nx=1\n\n== b ==\n');
    expect([...s.keys()]).toEqual(['a', 'b']);
    expect(s.get('a')).toEqual(['x=1']);
    expect(s.get('b')).toEqual([]);
  });
});

describe('parseCheck', () => {
  it('reads packages, kernel and version on pve', () => {
    const r = parseCheck(PVE_CHECK);
    expect(r.listUpdated).toBe(true);
    expect(r.packages).toHaveLength(3);
    expect(r.packages[1]).toEqual({ name: 'pve-manager', from: '9.2.28', to: '9.2.32', suite: 'stable', security: false });
    expect(r.kernel).toEqual({ running: '7.0.14-29-pve', installed: '7.0.14-29-pve', rebootPending: false });
    expect(r.version).toMatch(/^pve-manager\/9\.2\.28/);
    expect(r.containers).toBeUndefined();
  });

  it('marks packages from a security suite, also when apt lists more than one suite', () => {
    const r = parseCheck(
      [
        '== pakete ==',
        'zstd/stable-security 1.5.7+dfsg-1+deb13u1 amd64 [upgradable from: 1.5.7+dfsg-1]',
        'openssl/trixie,trixie-security 3.5.1-1+deb13u1 amd64 [upgradable from: 3.5.1-1]',
        'docker-ce/trixie 5:29.1.3-1~debian.13~trixie amd64 [upgradable from: 5:29.1.2-1~debian.13~trixie]',
      ].join('\n'),
    );
    expect(r.packages.map((p) => [p.name, p.suite, p.security])).toEqual([
      ['zstd', 'stable-security', true],
      ['openssl', 'trixie-security', true],
      ['docker-ce', 'trixie', false],
    ]);
  });

  it('reads the checksum of the helper script, which older ones do not report', () => {
    expect(parseCheck(PVE_CHECK.replace('hostname=pve', 'hostname=pve\nhelper=0123456789abcdef')).helper).toBe('0123456789abcdef');
    expect(parseCheck(PVE_CHECK).helper).toBeUndefined();
  });

  it('reads the containers of a Docker VM', () => {
    const r = parseCheck(DOCKER_CHECK);
    expect(r.packages).toEqual([]);
    expect(r.containers).toEqual([
      { service: 'uptime-kuma', image: 'louislam/uptime-kuma:2', state: 'running', status: 'Up 2 days (healthy)' },
      { service: 'netalertx', image: 'ghcr.io/netalertx/netalertx:26.10.28', state: 'running', status: 'Up 5 hours (healthy)' },
    ]);
  });

  it('notices a pending reboot and a failed package list', () => {
    const r = parseCheck('== paketliste ==\napt-get update: fehler\n== kernel ==\nlaufend=1\ninstalliert=2\nneustart=ja');
    expect(r.listUpdated).toBe(false);
    expect(r.kernel.rebootPending).toBe(true);
  });
});

describe('parseProbe', () => {
  it('reads the summary on PBS', () => {
    const r = parseProbe(PBS_PROBE);
    expect(r).toMatchObject({ install: 2, remove: 0, kernel: true, qemu: false, security: 0, blocked: false });
    expect(r.lines).toHaveLength(2);
    expect(r.reason).toBeUndefined();
  });

  it('counts the packages it installs from a security suite, not those whose label only says Security', () => {
    const r = parseProbe(
      [
        '== probe ==',
        'Inst zstd [1.5.7+dfsg-1] (1.5.7+dfsg-1+deb13u1 Debian-Security:13/stable-security [amd64])',
        'Inst openssl [3.5.1-1] (3.5.1-1+deb13u1 Debian:13.2/stable, Debian-Security:13/stable-security [amd64])',
        'Inst libssl3t64 [3.5.1-1] (3.5.1-1+deb13u1 Debian-Security:trixie-security [amd64])',
        'Inst pve-manager [9.2.28] (9.2.32 Proxmox Debian Repository:stable [all])',
        'Inst my-tool [1] (2 Security-Tools:stable [all])',
        'Remv old-security-thing [1]',
      ].join('\n'),
    );
    expect(r.security).toBe(3);
  });

  it('reads a blocked update with its reason', () => {
    const r = parseProbe('== probe ==\nRemv proxmox-ve [9.1.0]\n== zusammenfassung ==\ninstallieren=0\nentfernen=1\nkernel=nein\nqemu=nein\n== sperre ==\nabbruch=ja\ngrund=proxmox-ve would be removed');
    expect(r.blocked).toBe(true);
    expect(r.reason).toBe('proxmox-ve would be removed');
  });
});

describe('problemOf', () => {
  // a failed update, shortened
  const pullTimeout = [
    '== dienst ==',
    'dienst=speedtest',
    '== pull ==',
    'Error response from daemon: failed to resolve reference "lscr.io/linuxserver/speedtest-tracker:v1.15.1-ls182": net/http: timeout awaiting response headers',
    'alte docker-compose.yml wiederhergestellt',
  ].join('\n');

  it('finds the step of a failed update and the error line', () => {
    expect(problemOf('aktualisieren', 1, pullTimeout)).toEqual({
      kind: 'updatePull',
      detail: 'failed to resolve reference "lscr.io/linuxserver/speedtest-tracker:v1.15.1-ls182": net/http: timeout awaiting response headers',
      timeout: true,
    });
    expect(problemOf('aktualisieren', 1, '== dienst ==\nError: no image: line for the service x')?.kind).toBe('updatePrepare');
    expect(problemOf('aktualisieren', 1, '== pull ==\n== start ==\nError: port in use')?.kind).toBe('updateStart');
    expect(problemOf('aktualisieren', 1, '== pull ==\n== start ==\n== aufraeumen ==\n== status ==')?.kind).toBe('updateNotRunning');
  });

  it('tells the exit codes of ssh and the helper script apart', () => {
    expect(problemOf('pruefen', 0, '')).toBeUndefined();
    expect(problemOf('pruefen', 255, 'ssh: connect to host 192.0.2.23 port 22: Operation timed out')).toMatchObject({ kind: 'unreachable', timeout: true });
    expect(problemOf('aktualisieren', 2, 'Error: unknown subcommand: aktualisieren')).toEqual({ kind: 'refused', detail: 'Error: unknown subcommand: aktualisieren' });
    expect(problemOf('probe', 3, '')?.kind).toBe('notRoot');
    expect(problemOf('pruefen', 1, '== container ==\nCannot connect to the Docker daemon')?.kind).toBe('stepFailed');
    expect(problemOf('pruefen', null, 'spawn ssh ENOENT')?.kind).toBe('notStarted');
  });
});

describe('system update (ausfuehren)', () => {
  const ok = [
    '== probe ==',
    'Inst docker-ce [5:28.5.1-1~debian.13~trixie] (5:28.5.2-1~debian.13~trixie Docker CE:trixie [amd64])',
    '== zusammenfassung ==',
    'installieren=1',
    'entfernen=0',
    'kernel=nein',
    'qemu=nein',
    '== sperre ==',
    'abbruch=nein',
    '== ausfuehren ==',
    'log=/var/log/update-center/2026-11-20_181500.log',
    'Setting up docker-ce (5:28.5.2-1~debian.13~trixie) ...',
    'apt-exit=0',
    '== ergebnis ==',
    'apt-exit=0',
    '== konfiguration ==',
    '/etc/ssh/sshd_config.dpkg-dist',
    '== nachher ==',
    'netalertx\trunning\tUp 3 seconds',
    'container=ok',
    'sperre-2375=1',
    '== kernel ==',
    'laufend=6.12.117+deb13-amd64',
    'installiert=6.12.117+deb13-amd64',
    'neustart=nein',
  ].join('\n');

  it('reads exit code, config files and checks', () => {
    expect(parseApply(ok)).toEqual({
      aptExit: 0,
      log: '/var/log/update-center/2026-11-20_181500.log',
      configFiles: ['/etc/ssh/sshd_config.dpkg-dist'],
      checks: { container: 'ok', 'sperre-2375': '1' },
      checkLines: ['netalertx\trunning\tUp 3 seconds'],
      rebootPending: false,
    });
    expect(problemOf('ausfuehren', 0, ok)).toBeUndefined();
  });

  it('tells blocked, busy, apt failure and failed checks apart', () => {
    expect(problemOf('ausfuehren', 1, '== sperre ==\nabbruch=ja\ngrund=proxmox-ve would be removed\nError: stopped, nothing installed')?.kind).toBe('applyBlocked');
    expect(problemOf('ausfuehren', 1, '== ausfuehren ==\nError: a system update is already running on this system')?.kind).toBe('applyBusy');
    expect(problemOf('ausfuehren', 1, '== ergebnis ==\napt-exit=100')?.kind).toBe('applyFailed');
    expect(problemOf('ausfuehren', 1, ok.replace('sperre-2375=1', 'sperre-2375=2'))?.kind).toBe('applyCheck');
  });

  it('sees a system update that still runs, and the last one', () => {
    const r = parseCheck('== kernel ==\nneustart=nein\n== systemupdate ==\nlaeuft=ja\nlog=/var/log/update-center/a.log\nergebnis=0');
    expect(r.applyRunning).toBe(true);
    expect(r.lastApply).toEqual({ log: '/var/log/update-center/a.log', exit: '0' });
  });
});

describe('problemOf, package list', () => {
  it('names a failed apt-get update and all E: lines of apt', () => {
    // pve on 2026-11-20 18:26
    const out = [
      '== paketliste ==',
      'apt-get update: fehler',
      "E: The repository 'http://download.proxmox.com/debian/ceph-tentacle trixie Release' no longer has a Release file.",
      "E: The repository 'http://download.proxmox.com/debian/pve trixie Release' no longer has a Release file.",
      '== pakete ==',
    ].join('\n');
    expect(problemOf('pruefen', 1, out)).toEqual({
      kind: 'listFailed',
      detail:
        "E: The repository 'http://download.proxmox.com/debian/ceph-tentacle trixie Release' no longer has a Release file.\nE: The repository 'http://download.proxmox.com/debian/pve trixie Release' no longer has a Release file.",
    });
  });
});

describe('VMs with the old QEMU (vms-neustarten)', () => {
  it('reads the QEMU state per VM and a restart under way', () => {
    const r = parseCheck('== vms ==\n100\thome-assistant\trunning\talt\n103\tpbs\trunning\tok\n104\ttest\tstopped\t-\n== vm-neustart ==\nlaeuft=ja');
    expect(r.vms).toEqual([
      { id: '100', name: 'home-assistant', status: 'running', oldQemu: true },
      { id: '103', name: 'pbs', status: 'running', oldQemu: false },
      { id: '104', name: 'test', status: 'stopped', oldQemu: false },
    ]);
    expect(r.vmRestartRunning).toBe(true);
    expect(parseCheck('== vms ==\n100\thome-assistant\trunning').vms?.[0].oldQemu).toBe(false); // old helper script
  });

  it('tells a failed VM, a refusal and a restart under way apart', () => {
    expect(problemOf('vms-neustarten', 1, 'vm=101 shut down\nError: VM 101 still runs after the shutdown, with the old QEMU')).toEqual({
      kind: 'vmRestartFailed',
      detail: 'Error: VM 101 still runs after the shutdown, with the old QEMU',
    });
    expect(problemOf('vms-neustarten', 1, 'Error: backups and nightly jobs run on VM 103 between 03:30 and 04:30')?.kind).toBe('vmRestartRefused');
    expect(problemOf('ausfuehren', 1, 'Error: VMs are being restarted on this system')?.kind).toBe('vmsBusy');
  });
});

describe('old kernels (kernel-entfernen)', () => {
  it('reads what apt-get autoremove would remove, only where the section is', () => {
    const r = parseCheck('== kernel ==\nneustart=nein\n== autoremove ==\npaket=proxmox-kernel-7.0.14-28-pve-signed\npaket=proxmox-headers-7.0.14-28-pve');
    expect(r.autoremove).toEqual({ packages: ['proxmox-kernel-7.0.14-28-pve-signed', 'proxmox-headers-7.0.14-28-pve'], failed: false });
    expect(parseCheck('== autoremove ==\nfehler=ja').autoremove).toEqual({ packages: [], failed: true });
    expect(parseCheck('== kernel ==\nneustart=nein').autoremove).toBeUndefined();
  });

  it('tells blocked, busy, not yet rebooted and apt failure apart', () => {
    expect(problemOf('kernel-entfernen', 0, '== kernel-entfernen ==\nentfernen=0\n== sperre ==\nabbruch=nein')).toBeUndefined();
    expect(problemOf('kernel-entfernen', 1, '== sperre ==\nabbruch=ja\nError: stopped, nothing removed')?.kind).toBe('cleanupBlocked');
    expect(problemOf('kernel-entfernen', 1, 'Error: a system update is still running on this system')?.kind).toBe('applyBusy');
    expect(problemOf('kernel-entfernen', 1, 'Error: the newest kernel 7.0.14-31-pve is not running yet, reboot first')?.kind).toBe('cleanupNotYet');
    expect(problemOf('kernel-entfernen', 1, '== ergebnis ==\napt-exit=100')?.kind).toBe('cleanupFailed');
    expect(problemOf('pakete-entfernen', 1, '== sperre ==\nabbruch=ja\nError: stopped, nothing removed')?.kind).toBe('packagesBlocked');
    expect(problemOf('pakete-entfernen', 1, 'Error: the list of packages has changed since the check, nothing removed; check again')?.kind).toBe('packagesChanged');
    expect(problemOf('pakete-entfernen', 1, 'Error: a system update is still running on this system')?.kind).toBe('applyBusy');
    expect(problemOf('pakete-entfernen', 1, '== ergebnis ==\napt-exit=100')?.kind).toBe('packagesFailed');
  });
});
