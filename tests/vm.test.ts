// update.sh and the argument checks of the helper script, with a fake docker on the PATH; never a real Docker.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');

// The layout of a typical compose file.
const COMPOSE = `services:
  uptime-kuma:
    image: louislam/uptime-kuma:2
    restart: unless-stopped
  netalertx:
    container_name: netalertx
    image: ghcr.io/netalertx/netalertx:26.10.28
  dockerproxy:
    image: ghcr.io/tecnativa/docker-socket-proxy:v0.5.0
volumes:
  netalertx_data:
`;

// Logs every call; "compose pull" fails when FAIL_PULL is set, "compose up" when FAIL_UP is set, the container stops when STATE is set.
// "compose config SERVICE" answers with the image from the file "images" (service and image per line), as Docker
// would after filling in variables, after a service it depends on.
const FAKE_DOCKER = `#!/bin/bash
echo "$*" >> "$CALLS"
case "$*" in
  "compose config --services") awk '{ print $1 }' "$IMAGES" ;;
  "compose config "*) printf 'name: test\\nservices:\\n  aaa-dependency:\\n    image: other/dependency:1\\n  %s:\\n    image: %s\\n' "$3" "$(awk -v s="$3" '$1 == s { print $2 }' "$IMAGES")" ;;
  "compose pull "*) [ -z "\${FAIL_PULL-}" ] || { echo "manifest unknown"; exit 1; } ;;
  "compose up "*) [ -z "\${FAIL_UP-}" ] || { echo "Error response from daemon: port is already allocated"; exit 1; } ;;
  "compose ps "*"{{.State}}") echo "\${STATE:-running}" ;;
  "compose ps "*) printf '%s\\timage\\t%s\\tUp 1 second\\n' "$3" "\${STATE:-running}" ;;
  "compose logs "*) echo "last lines of $5" ;;
esac
`;
const IMAGES = 'uptime-kuma louislam/uptime-kuma:2\nnetalertx ghcr.io/netalertx/netalertx:26.10.28\ndockerproxy ghcr.io/tecnativa/docker-socket-proxy:v0.5.0\n';

let dir: string;
const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync('bash', [join(dir, 'docker', 'update.sh'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, CALLS: join(dir, 'calls'), IMAGES: join(dir, 'images'), UPDATE_SH_WAIT: '0', ...env },
  });
const calls = () => readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
const compose = () => readFileSync(join(dir, 'docker', 'docker-compose.yml'), 'utf8');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'update-sh-'));
  for (const d of ['docker', 'bin']) spawnSync('mkdir', ['-p', join(dir, d)]);
  copyFileSync(join(ROOT, 'src/vm/update.sh'), join(dir, 'docker', 'update.sh'));
  writeFileSync(join(dir, 'docker', 'docker-compose.yml'), COMPOSE);
  writeFileSync(join(dir, 'bin', 'docker'), FAKE_DOCKER);
  chmodSync(join(dir, 'bin', 'docker'), 0o755);
  writeFileSync(join(dir, 'calls'), '');
  writeFileSync(join(dir, 'images'), IMAGES);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('update.sh', () => {
  it('sets the version of one service only, then pull, up, prune and status for that service', () => {
    const r = run(['netalertx', '26.11.5']);
    expect(r.status).toBe(0);
    expect(compose()).toBe(COMPOSE.replace('netalertx:26.10.28', 'netalertx:26.11.5'));
    expect(existsSync(join(dir, 'docker', 'docker-compose.yml.bak'))).toBe(false); // the copy is gone after the run
    expect(r.stdout).toContain('alt=ghcr.io/netalertx/netalertx:26.10.28\nneu=ghcr.io/netalertx/netalertx:26.11.5');
    expect(calls()).toEqual([
      'compose config --services',
      'compose config netalertx',
      'compose pull netalertx',
      'compose up -d netalertx',
      'image prune -a -f',
      'compose ps netalertx --format {{.Service}}\\t{{.Image}}\\t{{.State}}\\t{{.Status}}', // docker reads \\t itself
      'compose ps netalertx --format {{.State}}',
    ]);
  });

  it('keeps v and build number as given', () => {
    expect(run(['dockerproxy', 'v0.6.0']).status).toBe(0);
    expect(compose()).toContain('    image: ghcr.io/tecnativa/docker-socket-proxy:v0.6.0\n');
  });

  it('leaves the file alone without a version (tag)', () => {
    expect(run(['uptime-kuma']).status).toBe(0);
    expect(compose()).toBe(COMPOSE);
    expect(calls()).toContain('compose pull uptime-kuma');
  });

  it('puts the old file back when pull fails', () => {
    const r = run(['netalertx', '99.0.0'], { FAIL_PULL: '1' });
    expect(r.status).toBe(1);
    expect(compose()).toBe(COMPOSE);
    expect(calls()).not.toContain('compose up -d netalertx');
    expect(existsSync(join(dir, 'docker', 'docker-compose.yml.bak'))).toBe(false);
  });

  it('finds the image line at any indentation, in compose.yaml, with quotes, past a volume of the same name', () => {
    const own = `name: test
services:
    netalertx:
        container_name: netalertx
        image: "ghcr.io/netalertx/netalertx:26.10.28"   # pinned
    uptime-kuma:
        image: louislam/uptime-kuma:2
volumes:
    netalertx:
`;
    rmSync(join(dir, 'docker', 'docker-compose.yml'));
    writeFileSync(join(dir, 'docker', 'compose.yaml'), own);
    expect(run(['netalertx', '26.11.5']).status).toBe(0);
    expect(readFileSync(join(dir, 'docker', 'compose.yaml'), 'utf8')).toBe(own.replace('netalertx:26.10.28"', 'netalertx:26.11.5"'));
  });

  it('keeps a registry port and drops a digest', () => {
    writeFileSync(join(dir, 'docker', 'docker-compose.yml'), 'services:\n  netalertx:\n    image: reg.example:5000/netalertx@sha256:abc\n');
    writeFileSync(join(dir, 'images'), 'netalertx reg.example:5000/netalertx@sha256:abc\n');
    expect(run(['netalertx', '2.0']).status).toBe(0);
    expect(compose()).toBe('services:\n  netalertx:\n    image: reg.example:5000/netalertx:2.0\n');
  });

  it('refuses a tag from a variable and leaves the file alone', () => {
    const own = COMPOSE.replace('netalertx:26.10.28', 'netalertx:${TAG}');
    writeFileSync(join(dir, 'docker', 'docker-compose.yml'), own);
    const r = run(['netalertx', '26.11.5']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('no single image: line');
    expect(compose()).toBe(own);
  });

  it('shows the last log lines when the container does not run after the wait', () => {
    const r = run(['uptime-kuma'], { STATE: 'exited' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('== logs ==\nlast lines of uptime-kuma');
  });

  it('keeps the copy as the way back when up -d fails after setting the version', () => {
    const r = run(['netalertx', '26.11.5'], { FAIL_UP: '1' });
    expect(r.status).toBe(1);
    expect(compose()).toContain('netalertx:26.11.5');
    expect(readFileSync(join(dir, 'docker', 'docker-compose.yml.bak'), 'utf8')).toBe(COMPOSE);
    expect(r.stdout).toContain('Note: the old docker-compose.yml stays as docker-compose.yml.bak');
    expect(calls()).not.toContain('image prune -a -f');
  });

  it('keeps the copy when the container does not run after setting the version', () => {
    const r = run(['netalertx', '26.11.5'], { STATE: 'exited' });
    expect(r.status).toBe(1);
    expect(readFileSync(join(dir, 'docker', 'docker-compose.yml.bak'), 'utf8')).toBe(COMPOSE);
    expect(r.stdout).toContain('stays as docker-compose.yml.bak');
  });

  it('refuses unknown services and odd characters before touching anything', () => {
    expect(run(['gitea', '1.0']).status).toBe(2);
    expect(run(['netalertx', '1.0;rm']).status).toBe(2);
    expect(run(['netalertx', '1.0', 'mehr']).status).toBe(2);
    expect(compose()).toBe(COMPOSE);
    expect(calls()).not.toContain('compose pull netalertx');
  });
});

describe('helper script, aktualisieren', () => {
  const helper = (arg: string) => spawnSync('bash', [join(ROOT, 'src/helper/update-center'), arg], { encoding: 'utf8' });

  it('checks the request before anything else', () => {
    expect(helper('aktualisieren').status).toBe(2);
    expect(helper('aktualisieren netalertx 1.0 mehr').status).toBe(2);
    expect(helper('aktualisieren netalertx 1.0;id').status).toBe(2);
    expect(helper('aktualisieren NetAlertX').status).toBe(2);
    expect(helper('ausfuehren jetzt').status).toBe(2);
    expect(helper('neustart sofort').status).toBe(2);
    expect(helper('kernel-entfernen 7.0.14-28').status).toBe(2);
    expect(helper('pakete-entfernen').status).toBe(2);
    expect(helper('pakete-entfernen 0123456789ABCDEF').status).toBe(2);
    expect(helper('pakete-entfernen 0123456789abcde').status).toBe(2);
    expect(helper('pakete-entfernen 0123456789abcdef mehr').status).toBe(2);
    expect(helper('vms-neustarten 100').status).toBe(2);
    expect(helper('aenderungen sudo').status).toBe(2);
    expect(helper('einrichtung-pruefen docker /tmp').status).toBe(2);
    expect(helper('sicherheit jetzt').status).toBe(2);
    // PBS night and PBS VM from systems.json: only in this form
    expect(helper('neustart nacht 0430-0330').status).toBe(2);
    expect(helper('neustart nacht 330-430').status).toBe(2);
    expect(helper('neustart nacht 2400-2430').status).toBe(2);
    expect(helper('vms-neustarten pbs 103').status).toBe(2);
    expect(helper('vms-neustarten pbs 0103 nacht 0330-0430').status).toBe(2);
    expect(helper('vms-neustarten nacht 0330-0430 pbs 103').status).toBe(2);
  });

  it('accepts a well-formed request and then needs root', () => {
    expect(helper('aktualisieren netalertx 26.11.5').status).toBe(3);
    expect(helper('aktualisieren uptime-kuma').status).toBe(3);
    expect(helper('ausfuehren').status).toBe(3);
    expect(helper('neustart').status).toBe(3);
    expect(helper('kernel-entfernen').status).toBe(3);
    expect(helper('pakete-entfernen 0123456789abcdef').status).toBe(3);
    expect(helper('vms-neustarten').status).toBe(3);
    expect(helper('aenderungen').status).toBe(3);
    expect(helper('sicherheit').status).toBe(3);
    expect(helper('einrichtung-pruefen').status).toBe(3);
    expect(helper('neustart nacht 0330-0430').status).toBe(3);
    expect(helper('vms-neustarten pbs 103 nacht 0330-0430').status).toBe(3);
  });
});

// aenderungen with fake apt, apt-get, dpkg-query, dpkg and timeout on the PATH; the function runs on its own, since
// the helper script sets its own PATH and needs root. Runs with the bash of the Mac too (3.2, no associative arrays).
describe('helper script, aenderungen', () => {
  const FAKES: Record<string, string> = {
    apt: `#!/bin/bash
echo "Listing..."
echo "pve-manager/stable 9.2.32 all [upgradable from: 9.2.28]"
echo "libzfs6linux/stable 2.3.4-pve1 amd64 [upgradable from: 2.3.3-pve1+b1]"
echo "zfsutils-linux/stable 2.3.4-pve1 amd64 [upgradable from: 2.3.3-pve1+b1]"
echo "zstd/stable-security 1.5.7+dfsg-1+deb13u1 amd64 [upgradable from: 1.5.7+dfsg-1]"
`,
    'dpkg-query': `#!/bin/bash
case "\${@: -1}" in
  libzfs6linux|zfsutils-linux) echo zfs-linux ;;
  zstd) echo "libzstd (1.5.7+dfsg-1)" ;;
  *) echo ;;
esac
`,
    'apt-get': `#!/bin/bash
echo "$*" >> "$CALLS"
case "\${@: -1}" in
  pve-manager) printf '%s\\n' "pve-manager (9.2.32) trixie; urgency=medium" "" "  * new" "" " -- Team  Tue, 25 Nov 2026" "" \\
    "pve-manager (9.2.30) trixie; urgency=medium" "" "  * older" "" " -- Team  Mon, 24 Nov 2026" "" \\
    "pve-manager (9.2.28) trixie; urgency=medium" "" "  * installed" ;;
  libzfs6linux) printf '%s\\n' "zfs-linux (2.3.4-pve1) trixie; urgency=medium" "  * zfs" "zfs-linux (2.3.3-pve1) trixie; urgency=medium" "  * installed" ;;
  *) echo "E: Failed to fetch changelog" >&2; exit 100 ;;
esac
`,
    // version order is enough for these versions
    dpkg: `#!/bin/bash
[ "$1" = --compare-versions ] && [ "$3" = le ] || exit 2
[ "$(printf '%s\\n%s\\n' "$2" "$4" | sort -V | head -n 1)" = "$2" ]
`,
    timeout: `#!/bin/bash
shift
exec "$@"
`,
  };

  const helperText = readFileSync(join(ROOT, 'src/helper/update-center'), 'utf8');
  const fn = (start: string, end: string) => {
    const a = helperText.indexOf(start);
    return helperText.slice(a, helperText.indexOf(end, a) + end.length);
  };
  const script = (maxLines = 200) =>
    ['set -u', fn('section() {', '\n}\n'), fn('CHANGES_MAX_LINES=', '\treturn 0\n}\n').replace('CHANGES_MAX_LINES=200', `CHANGES_MAX_LINES=${maxLines}`), 'cmd_aenderungen'].join('\n');

  let fakes: string;
  beforeEach(() => {
    fakes = mkdtempSync(join(tmpdir(), 'aenderungen-'));
    for (const [name, text] of Object.entries(FAKES)) {
      writeFileSync(join(fakes, name), text);
      chmodSync(join(fakes, name), 0o755);
    }
  });
  afterEach(() => rmSync(fakes, { recursive: true, force: true }));

  const changes = (maxLines?: number) => {
    // with a HOME, as the helper script always has one; without it the macOS runner of GitHub ends up in Homebrew
    const r = spawnSync('bash', ['-c', script(maxLines)], { encoding: 'utf8', env: { PATH: `${fakes}:/usr/bin:/bin`, HOME: fakes, CALLS: join(fakes, 'calls') } });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    return r.stdout;
  };

  it('prints one section per source package with the entries newer than the installed version', () => {
    expect(changes()).toBe(
      [
        '== aenderungen pve-manager ==',
        'pakete=pve-manager',
        'alt=9.2.28',
        'neu=9.2.32',
        '| pve-manager (9.2.32) trixie; urgency=medium',
        '| ',
        '|   * new',
        '| ',
        '|  -- Team  Tue, 25 Nov 2026',
        '| ',
        '| pve-manager (9.2.30) trixie; urgency=medium',
        '| ',
        '|   * older',
        '| ',
        '|  -- Team  Mon, 24 Nov 2026',
        '| ',
        // zfs-linux: heading of the source package, installed version with binNMU suffix
        '== aenderungen zfs-linux ==',
        'pakete=libzfs6linux zfsutils-linux',
        'alt=2.3.3-pve1+b1',
        'neu=2.3.4-pve1',
        '| zfs-linux (2.3.4-pve1) trixie; urgency=medium',
        '|   * zfs',
        '== aenderungen libzstd ==',
        'pakete=zstd',
        'alt=1.5.7+dfsg-1',
        'neu=1.5.7+dfsg-1+deb13u1',
        'fehler=nicht-abrufbar',
        '',
      ].join('\n'),
    );
    // one download per source package
    expect(readFileSync(join(fakes, 'calls'), 'utf8').trim().split('\n')).toEqual(['-qq changelog pve-manager', '-qq changelog libzfs6linux', '-qq changelog zstd']);
  });

  it('cuts a long changelog and says so', () => {
    const out = changes(3);
    expect(out).toContain('|   * new\ngekuerzt=ja\n== aenderungen zfs-linux ==');
  });
});

// the summary of a dry run: only a real kernel counts as new kernel, not proxmox-kernel-helper
describe('helper script, probe summary', () => {
  const helperText = readFileSync(join(ROOT, 'src/helper/update-center'), 'utf8');
  const fn = (start: string) => {
    const a = helperText.indexOf(start);
    return helperText.slice(a, helperText.indexOf('\n}\n', a) + 3);
  };
  const summary = (lines: string[]) => {
    const script = ['set -u', fn('section() {'), fn('important_package() {'), fn('analyse_simulation() {'), 'analyse_simulation pbs'].join('\n');
    const r = spawnSync('bash', ['-c', script], { input: lines.join('\n') + '\n', encoding: 'utf8' });
    expect(r.status).toBe(0);
    return r.stdout;
  };

  it('does not count proxmox-kernel-helper as a new kernel', () => {
    expect(summary(['Inst proxmox-kernel-helper [9.2.1] (9.2.2 Proxmox:trixie [all])'])).toContain('kernel=nein');
  });

  it('counts a new Proxmox or Debian kernel', () => {
    expect(summary(['Inst proxmox-kernel-7.0.14-31-pve-signed (7.0.14-31 Proxmox:trixie [amd64])'])).toContain('kernel=ja');
    expect(summary(['Inst linux-image-amd64 [6.12.57-1] (6.12.58-1 Debian:trixie [amd64])'])).toContain('kernel=ja');
  });
});

// kernel-entfernen never removes the running kernel or anything but kernels, pakete-entfernen only the confirmed list;
// fake systemctl, uname and apt-get on the PATH, the newest kernel and the apt run itself stubbed (no /boot on the Mac,
// never a real apt)
describe('helper script, kernel-entfernen and pakete-entfernen', () => {
  const helperText = readFileSync(join(ROOT, 'src/helper/update-center'), 'utf8');
  const fn = (start: string) => {
    const a = helperText.indexOf(start);
    return helperText.slice(a, helperText.indexOf('\n}\n', a) + 3);
  };
  const FAKES: Record<string, string> = {
    systemctl: '#!/bin/bash\nexit 3\n', // no unit active
    uname: '#!/bin/bash\necho "$RUNNING"\n',
    'apt-get': '#!/bin/bash\nfor p in $REMOVE; do echo "Remv $p [1]"; done\n',
  };
  let fakes: string;
  beforeEach(() => {
    fakes = mkdtempSync(join(tmpdir(), 'kernel-'));
    for (const [name, text] of Object.entries(FAKES)) {
      writeFileSync(join(fakes, name), text);
      chmodSync(join(fakes, name), 0o755);
    }
  });
  afterEach(() => rmSync(fakes, { recursive: true, force: true }));

  const cleanup = (remove: string[], system = 'pve', running = '7.0.14-31-pve', sum = '') => {
    const script = [
      'set -u',
      'APT_UNIT=update-center-apt VMS_UNIT=update-center-vms',
      ...['section() {', 'fail() {', 'vms_busy() {', 'apt_busy() {', 'autoremove_packages() {', 'is_kernel_package() {', 'important_package() {', 'packages_sum() {', 'cmd_kernel_entfernen() {'].map(fn),
      `newest_kernel() { echo ${running}; }`,
      'run_apt() { echo "run_apt $*"; }',
      'kernel_section() { :; }',
      'autoremove_section() { :; }',
      `cmd_kernel_entfernen ${system} ${sum}`,
    ].join('\n');
    return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: `${fakes}:/usr/bin:/bin:/usr/sbin:/sbin`, REMOVE: remove.join(' '), RUNNING: running } });
  };

  it('removes old kernel images and headers', () => {
    const r = cleanup(['proxmox-kernel-7.0.14-29-pve-signed', 'proxmox-headers-7.0.14-29-pve']);
    expect(r.stdout).toContain('abbruch=nein');
    expect(r.stdout).toContain('run_apt _autoremove autoremove');
    expect(r.status).toBe(0);
  });

  it('removes old Debian kernels on a Docker VM, but never the running one or the meta package', () => {
    const running = '6.12.118+deb13-amd64';
    const old = ['linux-image-6.12.116+deb13-amd64', 'linux-headers-6.12.116+deb13-amd64', 'linux-headers-6.12.116+deb13-common', 'linux-kbuild-6.12.116+deb13'];
    const r = cleanup(old, 'docker', running);
    expect(r.stdout).toContain('abbruch=nein');
    expect(r.stdout).toContain('run_apt _autoremove autoremove');
    for (const pkg of [`linux-image-${running}`, 'linux-image-amd64']) {
      const blocked = cleanup([...old, pkg], 'docker', running);
      expect(blocked.stdout).toContain('abbruch=ja');
      expect(blocked.stdout).not.toContain('run_apt');
    }
  });

  it('stops before apt when the running kernel or another package would go', () => {
    for (const pkg of ['proxmox-kernel-7.0.14-31-pve-signed', 'proxmox-headers-7.0.14-31-pve', 'libfoo1']) {
      const r = cleanup(['proxmox-kernel-7.0.14-29-pve-signed', pkg]);
      expect(r.stdout).toContain('abbruch=ja');
      expect(r.stdout).not.toContain('run_apt');
      expect(r.status).toBe(1);
    }
  });

  // the sum the app sends: the same as packageSum() in src/core/parse.ts
  const sumOf = (list: string[]) => createHash('sha256').update(list.map((p) => `${p}\n`).join('')).digest('hex').slice(0, 16);
  const libs = ['gsasl-common', 'libgsasl18', 'libntlm0'];

  it('removes other packages too, but only the confirmed list', () => {
    const r = cleanup(libs, 'docker', '6.12.118+deb13-amd64', sumOf(libs));
    expect(r.stdout).toContain('== pakete-entfernen ==');
    expect(r.stdout).toContain('abbruch=nein');
    expect(r.stdout).toContain('run_apt _autoremove autoremove');
    expect(r.status).toBe(0);
    const changed = cleanup([...libs, 'libfoo1'], 'docker', '6.12.118+deb13-amd64', sumOf(libs));
    expect(changed.stdout).toContain('list of packages has changed');
    expect(changed.stdout).not.toContain('run_apt');
    expect(changed.status).toBe(1);
  });

  it('never removes the important package or the running kernel, even when confirmed', () => {
    for (const [system, list] of [
      ['docker', [...libs, 'docker-ce']],
      ['docker', [...libs, 'linux-image-amd64']],
      ['pve', ['libfoo1', 'proxmox-ve']],
      ['pbs', ['libfoo1', 'proxmox-backup-server']],
      ['pve', ['libfoo1', 'proxmox-kernel-7.0.14-31-pve-signed']],
    ] as const) {
      const r = cleanup([...list], system, '7.0.14-31-pve', sumOf([...list]));
      expect(r.stdout).toContain('abbruch=ja');
      expect(r.stdout).not.toContain('run_apt');
      expect(r.status).toBe(1);
    }
  });
});

// The PBS night comes as "nacht HHMM-HHMM" from the app; without it there is no lock.
describe('helper script, PBS night', () => {
  const helperText = readFileSync(join(ROOT, 'src/helper/update-center'), 'utf8');
  const a = helperText.indexOf('pbs_night() {');
  const fn = helperText.slice(a, helperText.indexOf('\n}\n', a) + 3);
  const inNight = (night: string, now: string) =>
    spawnSync('bash', ['-c', `NIGHT=${night}\ndate() { echo ${now}; }\n${fn}\npbs_night`]).status === 0;

  it('locks only inside the window, from inclusive, to exclusive', () => {
    expect(inNight('0330-0430', '0329')).toBe(false);
    expect(inNight('0330-0430', '0330')).toBe(true);
    expect(inNight('0330-0430', '0429')).toBe(true);
    expect(inNight('0330-0430', '0430')).toBe(false);
    expect(inNight('0800-0930', '0859')).toBe(true);
    expect(inNight('', '0345')).toBe(false);
  });
});

// /etc/update-center.conf: never sourced; only root's, not writable by others, only known keys with plain values.
// stat is a stand-in (the one of the Mac has other options), it prints owner and mode from STAT_OUT.
describe('helper script, /etc/update-center.conf', () => {
  const helperText = readFileSync(join(ROOT, 'src/helper/update-center'), 'utf8');
  const fn = (start: string) => {
    const a = helperText.indexOf(start);
    return helperText.slice(a, helperText.indexOf('\n}\n', a) + 3);
  };
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'conf-'));
    writeFileSync(join(tmp, 'stat'), '#!/bin/bash\necho "$STAT_OUT"\n');
    chmodSync(join(tmp, 'stat'), 0o755);
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  const read = (text: string | undefined, stat = '0 644') => {
    if (text !== undefined) writeFileSync(join(tmp, 'conf'), text);
    const script = [`CONF=${join(tmp, 'conf')}`, 'DOCKER_USER= DOCKER_DIR=', fn('fail() {'), fn('read_conf() {'), 'read_conf', 'echo "$DOCKER_USER $DOCKER_DIR"'].join('\n');
    return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: `${tmp}:/usr/bin:/bin`, STAT_OUT: stat } });
  };

  it('knows no user and folder without the file', () => {
    expect(read(undefined).stdout).toBe(' \n');
  });

  it('takes user and folder from the file', () => {
    expect(read('# written by update-center-setup\nDOCKER_USER=anna\nDOCKER_DIR=/srv/compose\n').stdout).toBe('anna /srv/compose\n');
    expect(read('DOCKER_USER=anna\nDOCKER_DIR=/srv/compose').stdout).toBe('anna /srv/compose\n'); // no line break at the end
  });

  it('refuses a file of another owner, one others may write, unknown keys and odd values', () => {
    expect(read('DOCKER_USER=anna\n', '1000 644').status).toBe(3);
    expect(read('DOCKER_USER=anna\n', '0 664').status).toBe(3);
    expect(read('DOCKER_USER=anna\n', '0 646').status).toBe(3);
    expect(read('PATH=/tmp\n').status).toBe(3);
    expect(read('DOCKER_USER=$(id)\n').status).toBe(3);
    expect(read('DOCKER_DIR=docker\n').status).toBe(3);
    expect(read('DOCKER_DIR=/srv/a b\n').status).toBe(3);
  });
});

// update-center-setup: its checks run before the first change; the line of the app key replaces only older lines of
// the helper script. sudo, install and the rest are stand-ins that only log.
describe('update-center-setup', () => {
  const SETUP = join(ROOT, 'src/helper/update-center-setup');
  const text = readFileSync(SETUP, 'utf8');
  const fn = (start: string) => {
    const a = text.indexOf(start);
    return text.slice(a, text.indexOf('\n}\n', a) + 3);
  };
  const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExampleExample';
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'setup-'));
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('refuses unknown calls', () => {
    for (const args of [[], ['install'], ['install', 'nas'], ['uninstall', 'nas'], ['uninstall', 'pve', 'extra'], ['install', 'pve', 'extra'], ['install', 'docker', 'a', 'b']]) {
      expect(spawnSync('bash', [SETUP, ...args]).status).toBe(2);
    }
  });

  it('changes nothing on a Docker VM when a check fails', () => {
    const bin = join(tmp, 'bin');
    spawnSync('mkdir', ['-p', bin, join(tmp, 'compose')]);
    writeFileSync(join(tmp, 'compose', 'compose.yaml'), 'services: {}\n');
    const fakes: Record<string, string> = {
      id: '#!/bin/bash\ncase "$*" in -un) echo anna ;; -u) echo 1000 ;; *) echo anna ;; esac\n', // not in the group docker
      getent: '#!/bin/bash\necho "anna:x:1000:1000::/home/anna:/bin/bash"\n',
      sudo: '#!/bin/bash\necho "sudo $*" >> "$CALLS"\n',
      install: '#!/bin/bash\necho "install $*" >> "$CALLS"\n',
    };
    for (const [name, body] of Object.entries(fakes)) {
      writeFileSync(join(bin, name), body);
      chmodSync(join(bin, name), 0o755);
    }
    writeFileSync(join(tmp, 'calls'), '');
    const r = spawnSync('bash', [SETUP, 'install', 'docker', join(tmp, 'compose')], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: tmp, CALLS: join(tmp, 'calls') } });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('check=docker-group status=fail need=required fix=auto msg=anna isn\'t in the group docker, so the app can\'t control the containers.');
    expect(r.stderr).toContain('a required point is open');
    expect(readFileSync(join(tmp, 'calls'), 'utf8')).toBe('');
  });

  // the check list with stand-ins for the commands it asks
  const check = (args: string[], fakes: Record<string, string>, files: Record<string, string> = {}) => {
    const bin = join(tmp, 'bin');
    spawnSync('mkdir', ['-p', bin, join(tmp, 'compose')]);
    for (const [name, body] of Object.entries(fakes)) {
      writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    for (const [name, body] of Object.entries(files)) writeFileSync(join(tmp, 'compose', name), body);
    const r = spawnSync('bash', [SETUP, 'check', ...args], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: tmp } });
    const points: Record<string, string> = Object.fromEntries(r.stdout.trim().split('\n').map((l) => [/^check=(\S+)/.exec(l)?.[1] ?? '', l]));
    return { status: r.status, points };
  };
  const dockerUser = {
    getent: `echo "anna:x:1000:1000::${'$'}{HOME}:/bin/bash"`,
    id: 'case "$*" in -un) echo anna ;; -u) echo 1000 ;; *) echo anna sudo docker ;; esac',
    sudo: 'exit 0',
    docker: 'exit 0',
    'dpkg-query': 'case "$4" in docker-ce|unattended-upgrades) echo "install ok installed" ;; esac',
    'apt-config': `echo 'APT::Periodic::Unattended-Upgrade "1";'; echo 'Unattended-Upgrade::Automatic-Reboot "true";'`,
  };

  it('passes a Docker VM that has everything, and names the lines with a variable in the tag', () => {
    spawnSync('mkdir', ['-p', join(tmp, '.ssh')]);
    writeFileSync(join(tmp, '.ssh', 'authorized_keys'), '');
    const ok = check(['docker', join(tmp, 'compose'), 'anna'], dockerUser, { 'compose.yaml': COMPOSE });
    expect(ok.status).toBe(0);
    // Lynis is only recommended, and its weekly setting lies outside the test folder
    expect(ok.points.lynis).toContain('status=warn need=recommended fix=auto');
    expect(Object.entries(ok.points).every(([k, l]) => k === 'lynis' || l.includes('status=ok'))).toBe(true);
    const bad = check(['docker', join(tmp, 'compose'), 'anna'], dockerUser, { 'compose.yaml': COMPOSE.replace('uptime-kuma:2', 'uptime-kuma:${TAG}') });
    expect(bad.status).toBe(1);
    expect(bad.points['image-tags']).toContain('status=fail need=required fix=manual msg=In compose.yaml, line 3 takes the image from a variable.');
  });

  // a docker on the real PATH (/usr/bin) would hide the missing one
  it.skipIf(existsSync('/usr/bin/docker') || existsSync('/bin/docker'))('requires Docker, and lets another source than docker-ce pass with a note', () => {
    const { docker, ...noDocker } = dockerUser;
    const none = check(['docker', join(tmp, 'compose'), 'anna'], noDocker, { 'compose.yaml': COMPOSE });
    expect(none.status).toBe(1);
    expect(none.points.docker).toContain('status=fail need=required');
    expect(none.points['docker-ce']).toBeUndefined();
    const other = check(['docker', join(tmp, 'compose'), 'anna'], { ...dockerUser, docker, 'dpkg-query': 'case "$4" in unattended-upgrades) echo "install ok installed" ;; esac' }, { 'compose.yaml': COMPOSE });
    expect(other.points.docker).toContain('status=ok');
    expect(other.points['docker-ce']).toContain('status=warn need=recommended');
  });

  it('refuses two compose files, an override file and include', () => {
    const at = (files: Record<string, string>) => check(['docker', join(tmp, 'compose'), 'anna'], dockerUser, files).points['compose-file'];
    expect(at({ 'compose.yaml': COMPOSE, 'docker-compose.yml': COMPOSE })).toContain('more than one compose file');
    rmSync(join(tmp, 'compose'), { recursive: true });
    expect(at({ 'compose.yaml': COMPOSE, 'compose.override.yaml': 'services: {}' })).toContain('override file');
    rmSync(join(tmp, 'compose'), { recursive: true });
    expect(at({ 'compose.yaml': `include:\n  - other.yaml\n${COMPOSE}` })).toContain('uses include');
  });

  it('finds the enterprise repository and a missing no-subscription one on pve', () => {
    const pve = (sources: string) =>
      check(['pve'], { pveversion: 'exit 0', sshd: 'echo "permitrootlogin prohibit-password"', 'apt-get': `printf '${sources}'`, systemctl: 'exit 1' }).points;
    expect(pve('https://enterprise.proxmox.com/debian/pve pve-enterprise\\nhttp://deb.debian.org/debian main\\n').repositories).toContain('status=fail');
    expect(pve('http://deb.debian.org/debian main\\n').repositories).toContain('pve-no-subscription is missing.');
    const good = pve('http://download.proxmox.com/debian/pve pve-no-subscription\\n');
    expect(good.repositories).toContain('status=ok');
    expect(good['root-login']).toContain('status=ok');
  });

  it('wants Lynis installed and weekly, the same on every kind of system', () => {
    const vars = text.slice(text.indexOf('LYNIS_DROPIN='), text.indexOf("Persistent=true'\n") + "Persistent=true'\n".length);
    const bin = join(tmp, 'bin');
    const dropin = join(tmp, 'weekly.conf');
    spawnSync('mkdir', ['-p', bin]);
    const lynis = (installed: boolean) => {
      writeFileSync(join(bin, 'dpkg-query'), `#!/bin/bash\n${installed ? 'echo "install ok installed"' : 'exit 0'}\n`);
      chmodSync(join(bin, 'dpkg-query'), 0o755);
      const script = `${vars}\nLYNIS_DROPIN=${dropin}\n${fn('emit() {')}\n${fn('installed() {')}\n${fn('check_lynis() {')}\ncheck_lynis`;
      return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } }).stdout;
    };
    expect(lynis(false)).toContain("check=lynis status=warn need=recommended fix=auto msg=Lynis isn't installed.");
    expect(lynis(true)).toContain("msg=Lynis doesn't run weekly.");
    // the file as fix lynis writes it
    writeFileSync(dropin, '[Timer]\nOnCalendar=\nOnCalendar=Sun *-*-* 05:00:00\nPersistent=true\n');
    expect(lynis(true)).toContain('check=lynis status=ok');
  });

  it('takes only a public SSH key from app-key.pub', () => {
    const key = (content: string) => {
      writeFileSync(join(tmp, 'app-key.pub'), content);
      return spawnSync('bash', ['-c', `HERE=${tmp}\n${fn('fail() {')}\n${fn('app_key() {')}\napp_key`], { encoding: 'utf8' });
    };
    expect(key(`${KEY} me@mac\n`).stdout).toBe(`${KEY}\n`);
    expect(key('-----BEGIN OPENSSH PRIVATE KEY-----\n').status).toBe(1);
    expect(key('ssh-ed25519 AAAA";id\n').status).toBe(1);
  });

  it('takes only the lines of the app key out on uninstall', () => {
    const ak = join(tmp, 'authorized_keys');
    writeFileSync(ak, `ssh-ed25519 AAAAother me@laptop\ncommand="sudo -n /usr/local/sbin/update-center \\"$SSH_ORIGINAL_COMMAND\\"",restrict ssh-ed25519 AAAAold update-center\n`);
    const r = spawnSync('bash', ['-c', `HELPER=/usr/local/sbin/update-center\n${fn('drop_key_lines() {')}\ndrop_key_lines "$1"`, 'x', ak], { encoding: 'utf8' });
    expect(r.stdout).toContain('removed');
    expect(readFileSync(ak, 'utf8')).toBe('ssh-ed25519 AAAAother me@laptop\n');
  });

  it('replaces an older line of the app key, keeps other keys, and does it once', () => {
    const ak = join(tmp, 'authorized_keys');
    writeFileSync(ak, `ssh-ed25519 AAAAother me@laptop\ncommand="/usr/local/sbin/update-center \\"$SSH_ORIGINAL_COMMAND\\"",restrict ssh-ed25519 AAAAold update-center\n`);
    const line = `command="/usr/local/sbin/update-center \\"$SSH_ORIGINAL_COMMAND\\"",restrict ${KEY} update-center`;
    const put = () =>
      spawnSync('bash', ['-c', `HELPER=/usr/local/sbin/update-center\n${fn('put_key_line() {')}\nput_key_line "$1" "$2"`, 'x', ak, line], { encoding: 'utf8' });
    expect(put().stdout).toContain('added');
    expect(put().stdout).toContain('already');
    expect(readFileSync(ak, 'utf8')).toBe(`ssh-ed25519 AAAAother me@laptop\n${line}\n`);
  });
});

// setup-system with stand-ins for ssh and scp that only log; nothing reaches a network.
describe('setup-system', () => {
  const SYSTEM = join(ROOT, 'src/helper/setup-system');
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'setup-system-'));
    spawnSync('mkdir', ['-p', join(tmp, 'bin'), join(tmp, '.ssh')]);
    writeFileSync(join(tmp, '.ssh', 'update-center.pub'), 'ssh-ed25519 AAAAexample me@mac\n');
    writeFileSync(join(tmp, 'bin', 'ssh'), '#!/bin/bash\necho "ssh $*" >> "$CALLS"\ncase "$*" in *"mktemp -d") echo /tmp/tmp.abc123 ;; esac\n');
    writeFileSync(join(tmp, 'bin', 'scp'), '#!/bin/bash\nfor a in "$@"; do case $a in -*|*=*) ;; *) echo "scp $(basename "$a")" >> "$CALLS" ;; esac; done\n');
    chmodSync(join(tmp, 'bin', 'ssh'), 0o755);
    chmodSync(join(tmp, 'bin', 'scp'), 0o755);
    writeFileSync(join(tmp, 'calls'), '');
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  const run = (...args: string[]) => {
    const r = spawnSync('bash', [SYSTEM, ...args], { encoding: 'utf8', env: { PATH: `${join(tmp, 'bin')}:/usr/bin:/bin`, HOME: tmp, CALLS: join(tmp, 'calls') } });
    const calls = readFileSync(join(tmp, 'calls'), 'utf8').trim().split('\n').filter(Boolean);
    return { status: r.status, stderr: r.stderr, calls };
  };

  it('copies the files with the app key, runs the install in a terminal and removes the folder', () => {
    const r = run('anna@192.0.2.23', 'install', 'docker', join(tmp, 'docker'));
    expect(r.status).toBe(0);
    expect(r.calls[0]).toMatch(/^ssh -fN -o ControlMaster=yes -o ControlPath=.*\/cm anna@192\.0\.2\.23$/);
    const runCall = r.calls.find((c) => c.startsWith('ssh -t'));
    expect(runCall).toContain('anna@192.0.2.23 bash /tmp/tmp.abc123/update-center-setup install docker ~/docker ; rc=$? ; rm -rf /tmp/tmp.abc123 ; exit $rc');
    expect(r.calls.filter((c) => c.startsWith('scp ')).sort()).toEqual(['scp app-key.pub', 'scp tmp.abc123', 'scp update-center', 'scp update-center-setup', 'scp update.sh']);
  });

  it('copies only update-center-setup for a check, and no app key', () => {
    const r = run('root@192.0.2.21', 'check', 'pve');
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('scp ')).sort()).toEqual(['scp tmp.abc123', 'scp update-center-setup']);
  });

  it('refuses odd targets, folders and points, and the wrong user, before any connection', () => {
    for (const args of [
      ['-oProxyCommand=x@h', 'check', 'pve'],
      ['root@h;id', 'check', 'pve'],
      ['anna@h', 'install', 'docker', '/srv/a b'],
      ['anna@h', 'install', 'docker', '$(id)'],
      ['anna@h', 'install', 'pve'],
      ['root@h', 'install', 'docker'],
      ['anna@h', 'fix', 'Docker;id'],
      ['anna@h', 'uninstall', 'nas'],
      ['root@h', 'uninstall', 'docker'],
    ]) {
      const r = run(...args);
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.calls).toEqual([]);
    }
  });

  it('asks for the app key before connecting', () => {
    rmSync(join(tmp, '.ssh', 'update-center.pub'));
    const r = run('root@192.0.2.21', 'install', 'pve');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ssh-keygen');
    expect(r.calls).toEqual([]);
  });
});

// setup-system.ps1, the Windows twin of setup-system (kept in step, CLAUDE.md); runs where pwsh is installed.
const PWSH = spawnSync('pwsh', ['-v']).status === 0;
// every call starts PowerShell, which takes about a second on the runners of GitHub
describe.skipIf(!PWSH || process.platform === 'win32')('setup-system.ps1', { timeout: 30_000 }, () => {
  const SYSTEM = join(ROOT, 'src/helper/setup-system.ps1');
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'setup-system-ps1-'));
    spawnSync('mkdir', ['-p', join(tmp, 'bin'), join(tmp, '.ssh')]);
    writeFileSync(join(tmp, '.ssh', 'update-center.pub'), 'ssh-ed25519 AAAAexample me@mac\n');
    writeFileSync(join(tmp, 'bin', 'ssh'), '#!/bin/bash\necho "ssh $*" >> "$CALLS"\n');
    // the copied folder is gone afterwards, so scp notes what is in it
    writeFileSync(join(tmp, 'bin', 'scp'), '#!/bin/bash\nfor a in "$@"; do [ -d "$a" ] && ls "$a" | sed "s/^/scp /" >> "$CALLS"; done; echo "scp ${*: -1}" >> "$CALLS"\n');
    chmodSync(join(tmp, 'bin', 'ssh'), 0o755);
    chmodSync(join(tmp, 'bin', 'scp'), 0o755);
    writeFileSync(join(tmp, 'calls'), '');
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  const run = (...args: string[]) => {
    const r = spawnSync('pwsh', ['-NoProfile', '-File', SYSTEM, ...args], {
      encoding: 'utf8',
      env: { PATH: `${join(tmp, 'bin')}:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin`, HOME: tmp, CALLS: join(tmp, 'calls') },
    });
    const calls = readFileSync(join(tmp, 'calls'), 'utf8').trim().split('\n').filter(Boolean);
    return { status: r.status, stderr: r.stderr, calls };
  };

  it('copies one folder with the app key to the home folder, runs the install in a terminal and removes the folder', () => {
    const r = run('anna@192.0.2.23', 'install', 'docker', '~/docker');
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('scp ') && !c.includes('@')).sort()).toEqual(['scp app-key.pub', 'scp update-center', 'scp update-center-setup', 'scp update.sh']);
    expect(r.calls).toContain('scp anna@192.0.2.23:');
    expect(r.calls.at(-1)).toMatch(
      /^ssh -t anna@192\.0\.2\.23 bash ~\/(update-center-setup\.[0-9a-f]{12})\/update-center-setup install docker ~\/docker ; rc=\$\? ; rm -rf ~\/\1 ; exit \$rc$/,
    );
  });

  it('copies only update-center-setup for a check', () => {
    const r = run('root@192.0.2.21', 'check', 'pve');
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('scp ') && !c.includes('@'))).toEqual(['scp update-center-setup']);
  });

  it('refuses the same odd arguments as setup-system, before any connection', () => {
    for (const args of [
      ['-oProxyCommand=x@h', 'check', 'pve'],
      ['root@h;id', 'check', 'pve'],
      ['anna@h', 'install', 'docker', '/srv/a b'],
      ['anna@h', 'install', 'docker', '$(id)'],
      ['anna@h', 'install', 'pve'],
      ['root@h', 'install', 'docker'],
      ['anna@h', 'fix', 'Docker;id'],
      ['anna@h', 'uninstall', 'nas'],
      ['root@h', 'uninstall', 'docker'],
      ['root@h', 'INSTALL', 'pve'],
    ]) {
      const r = run(...args);
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.calls).toEqual([]);
    }
  });

  it('asks for the app key before connecting', () => {
    rmSync(join(tmp, '.ssh', 'update-center.pub'));
    const r = run('root@192.0.2.21', 'install', 'pve');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ssh-keygen');
    expect(r.calls).toEqual([]);
  });
});
