// The systems the app manages come from systems.json in the data folder (ADR 0021).
// The id is also the <system> part of a run log's name (ADR 0010).
export const SYSTEM_TYPES = ['pve', 'pbs', 'docker'] as const;
export type SystemType = (typeof SYSTEM_TYPES)[number];
export type SystemId = string;

export interface System {
  id: SystemId;
  name: string;
  short?: string; // name in the collapsed sidebar, at most about 6 characters
  type: SystemType;
  host: string;
  user: string; // root on pve and PBS (ADR 0005), the Docker user with sudo on the Docker VMs (ADR 0007)
  pve?: SystemId; // the pve this system runs on as a VM, with vmid
  vmid?: string;
  watcher?: string; // the watcher of What's Up Docker for this VM, Docker VMs only
  rebootable?: boolean; // Docker VMs only: the app may reboot it (default: no, it reboots after unattended-upgrades)
}

// Backup and night jobs of PBS, "HH:MM"; no reboot of PBS and no restart of its VM in between.
export interface NightWindow {
  from: string;
  to: string;
}

export interface Config {
  systems: System[];
  wud?: { url: string };
  pbsNight?: NightWindow;
}

// The subcommands of the helper script the app may start so far; /api/run takes only COMMANDS,
// aktualisieren comes only through /api/update with service and version from the server's own state.
export const COMMANDS = ['pruefen', 'probe', 'aenderungen', 'ausfuehren', 'neustart', 'kernel-entfernen', 'pakete-entfernen', 'vms-neustarten', 'sicherheit'] as const;
export type Command = (typeof COMMANDS)[number] | 'aktualisieren';

// The app may reboot pve and PBS; Docker VMs only when systems.json allows it (spec/capabilities/reboot.md).
export const mayReboot = (s: Pick<System, 'type' | 'rebootable'>) => s.type !== 'docker' || !!s.rebootable;

// The PBS VM on this pve, if a PBS system names it as its host.
export const pbsVmOf = (systems: System[], pve: SystemId) => systems.find((s) => s.type === 'pbs' && s.pve === pve)?.vmid;

// "03:30"-"04:30" as the helper script takes it: 0330-0430
export const nightArg = (n: NightWindow) => `${n.from.replace(':', '')}-${n.to.replace(':', '')}`;
