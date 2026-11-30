// What the popup „Änderungen“ shows (spec/capabilities/system-update.md): the changelogs of the open packages in
// order of importance and, for a new Proxmox release, the link to its release notes. No texts here: the page maps the
// keys to texts.ts.
import type { Changes } from '../core/parse.ts';
import type { SystemView } from '../server/api.ts';

// First number of the upstream version: epoch ("1:") and Debian revision (after the last "-") left out.
export function majorOf(version: string): string | undefined {
  const upstream = version.replace(/^\d+:/, '').replace(/-[^-]*$/, '');
  return /^\d+/.exec(upstream)?.[0];
}

// "9.2" of "9.2.32" or "4.1.0-1"
const releaseOf = (version: string) => /^(?:\d+:)?(\d+\.\d+)/.exec(version)?.[1];

// Packages whose changes the user should read first: kernel, QEMU and the main packages of each system. A kernel is
// proxmox-kernel-<version> or linux-image-…, not proxmox-kernel-helper.
const KEY_PACKAGES = ['proxmox-ve', 'pve-manager', 'qemu-server', 'pve-qemu-kvm', 'proxmox-backup-server', 'docker-ce', 'containerd.io'];
const isKey = (name: string) => KEY_PACKAGES.includes(name) || /^(proxmox-kernel-\d|linux-image-)/.test(name);

export interface ChangesEntry extends Changes {
  major: boolean; // the first number of the version changes
  key: boolean; // kernel, QEMU or a main package
}

// Important first (new major version, then kernel, QEMU and main packages), then the rest, those without a changelog
// last; by name within each group.
export function orderChanges(list: Changes[]): ChangesEntry[] {
  const rank = (c: ChangesEntry) => (c.unavailable ? 3 : c.major ? 0 : c.key ? 1 : 2);
  return list
    .map((c) => {
      const a = majorOf(c.from);
      const b = majorOf(c.to);
      return { ...c, major: a !== undefined && b !== undefined && a !== b, key: [c.source, ...c.packages].some(isKey) };
    })
    .sort((x, y) => rank(x) - rank(y) || x.source.localeCompare(y.source));
}

// The changelogs belong to the current check: loaded after it (a check refreshes the package list).
export const freshChanges = (s: SystemView) => !!s.changes && !!s.check && s.changes.at >= s.check.at;

// A new Proxmox release (first two numbers of pve-manager or proxmox-backup-server change): its release notes.
export interface ReleaseNotes {
  product: 'pve' | 'pbs';
  version: string;
  url: string;
}

const RELEASE_NOTES = {
  pve: { pkg: 'pve-manager', url: 'https://pve.proxmox.com/wiki/Roadmap' },
  pbs: { pkg: 'proxmox-backup-server', url: 'https://pbs.proxmox.com/wiki/Roadmap' },
} as const;

export function releaseNotes(s: SystemView): ReleaseNotes | undefined {
  if (s.type === 'docker') return undefined;
  const { pkg, url } = RELEASE_NOTES[s.type];
  const p = s.check?.result.packages.find((x) => x.name === pkg);
  if (!p) return undefined;
  const from = releaseOf(p.from);
  const to = releaseOf(p.to);
  if (!from || !to || from === to) return undefined;
  return { product: s.type, version: to, url };
}
