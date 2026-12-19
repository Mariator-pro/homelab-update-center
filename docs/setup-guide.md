# Setup guide

[Back to the README](../README.md)

The assistant opens on the first start of the app (see [Set up](../README.md#-set-up)). The first six sections below follow its six steps; troubleshooting and writing `systems.json` by hand come after them.

![The assistant: the systems the app looks after](screenshots/setup.png)

## Before you start

You need:

- A terminal on this computer. You run a few commands there; passwords and `sudo` stay in the terminal, the app never sees them.
- SSH access to each system, with a password or a key of your own, once for the setup.
- Proxmox VE or the Proxmox Backup Server, and Debian VMs with Docker Compose, whichever you want the app to look after.
- What's Up Docker, if you want to see new container versions (optional).

On the Mac, the app needs access to the local network, see [Install](../README.md#-install).

Setting up takes about ten minutes.

## App key

The app reaches every system with an SSH key of its own, which may start nothing but the helper script there. Make it once, with a passphrase, and let the computer keep the passphrase, so the app never asks for it. The assistant shows the same commands.

On the Mac, in Terminal (the keychain keeps the passphrase):

```
ssh-keygen -t ed25519 -f ~/.ssh/update-center -C update-center
ssh-add --apple-use-keychain ~/.ssh/update-center
```

On Windows, in PowerShell:

1. Once, as administrator, turn on the `ssh-agent` service of Windows:

   ```
   Get-Service ssh-agent | Set-Service -StartupType Automatic; Start-Service ssh-agent
   ```

2. Then as your own user, make the key and load it with its passphrase. The agent keeps it across restarts.

   ```
   ssh-keygen -t ed25519 -f $HOME\.ssh\update-center -C update-center
   C:\Windows\System32\OpenSSH\ssh-add.exe $HOME\.ssh\update-center
   ```

Windows OpenSSH refuses a key that other users may read. A key copied from another computer may need `icacls $HOME\.ssh\update-center /inheritance:r /grant:r "${env:USERNAME}:F"` first. The `ssh` of Git Bash does not use this agent; the app always calls the one in `C:\Windows\System32\OpenSSH`.

Then select “Check again” in the assistant.

## Systems

Add every system the app should look after. Each one gets a card in the overview.

| Field | What to enter |
| --- | --- |
| Type | Proxmox VE, Backup Server or Docker VM |
| Name | The name on its card |
| Short name | For the collapsed sidebar, e.g. `VM 101` (optional) |
| Address | IP address or host name on your network. Use the same address you use with `ssh`. |
| User | On a Docker VM your user there, with `sudo`. Proxmox always uses `root`. |
| Compose folder | Docker VM only: the folder that holds the compose file. Empty keeps the one from the last setup, else `~/docker`. |
| Runs on, VM ID | Not for Proxmox VE itself: for a system that runs as a VM on one of your Proxmox hosts. After a reboot of that host the app waits until this VM is back. |
| The app may reboot this VM | Docker VM only. Leave it off when `unattended-upgrades` reboots the VM by itself. |

**PBS night:** while backups and night jobs run, the app neither reboots the Backup Server nor restarts its VM. Enter the window as `HH:MM`, or leave both times empty if there is none.

## Set up and check

Every system needs the helper script, which is the only thing the app key may start there. The assistant shows the `setup-system` command for each system:

1. Copy the command and run it in a terminal. `ssh` asks for the password and, the first time, to confirm the host key. Confirm it there: the app itself never asks about a host key.
2. `setup-system` first lists what the system still needs and stops while a required point is open. Fix such a point with `setup-system USER@HOST fix POINT` (it asks first), then run the command from step 1 again.
3. Back in the assistant, select “Check”. With its own key, the app looks at what is still missing and shows the command for each open point. A system is ready when no required point is open; recommended points are notes you may leave.

The recommended point “Weekly security check” installs Lynis from Debian with `setup-system USER@HOST fix lynis` and lets it check the system every Sunday at 05:00. It only reads, and the app shows its findings in the tab “Security” of the system.

When you manage your systems later, a saved system whose address, user and type stay the same needs no new check.

All options of `setup-system` are in [Command line](command-line.md).

## What's Up Docker

If What's Up Docker runs in your network, the app shows new container versions with a link to their release notes. Everything else works without it, so you can select “Skip”.

1. Enter the address of What's Up Docker.
2. Store its read-only token with the command the assistant shows, in a terminal. It asks for the token there, so the token never shows up in the app. On the Mac it goes to the keychain, on Windows encrypted for your Windows user to `%LOCALAPPDATA%\Homelab Update Center\wud-token.dpapi`.
3. Select “Test connection”, then pick the watcher of each Docker VM. The test reads the stored token anew, so the app need not be started again.

## Done

Select “Done” to save. The overview then shows a card for each system, without restarting the app. The previous `systems.json` stays as `systems.json.bak`.

When you remove a system, the helper script and the app key stay on it. The last step shows the `setup-system … uninstall` command that takes them off.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| “No app key yet” | Make the key as in [App key](#app-key), then “Check again”. |
| The app doesn't know the host key | Run the system's command in the terminal first and confirm the host key there. |
| The command works in the terminal, but the check can't reach the system (Mac) | Allow the app on the local network, see [Install](../README.md#-install). |
| The check can't log in, although the command works in the terminal | The app never asks for the passphrase: load the key into the keychain or `ssh-agent` again, as in [App key](#app-key). |
| The helper script is too old for this check | Run the command shown for the system again, then “Check again”. |
| What's Up Docker rejects the token | Store a new token with the command and test again. |

## Writing systems.json by hand

The assistant writes `systems.json` in the data folder (see [Your data](../README.md#-your-data)). You can also write it by hand and start the app again. Example:

```json
{
  "wud": { "url": "https://wud.example.org" },
  "pbsNight": { "from": "03:30", "to": "04:30" },
  "systems": [
    { "id": "pve", "name": "Proxmox VE", "short": "PVE", "type": "pve", "host": "192.0.2.21", "user": "root" },
    { "id": "pbs", "name": "Proxmox PBS", "short": "PBS", "type": "pbs", "host": "192.0.2.25", "user": "root", "pve": "pve", "vmid": "103" },
    { "id": "docker1", "name": "VM 101 docker1", "short": "VM 101", "type": "docker", "host": "192.0.2.23", "user": "anna", "pve": "pve", "vmid": "101", "watcher": "local" }
  ]
}
```

- `id` is unique, in lowercase letters, digits and `-`; the run logs carry it, so keep it when you rename a system.
- `type` is `pve`, `pbs` or `docker`. `user` is `root` on Proxmox and the Docker user on a Docker VM.
- A system that runs as a VM names its host in `pve` and its `vmid`. After a reboot of a pve the app waits only for these.
- `watcher` is the watcher of What's Up Docker for a Docker VM; it needs `wud.url`. Without `wud` the app shows no new container versions.
- `pbsNight` is when the backup and night jobs run: no reboot of PBS and no restart of its VM in between. Leave it out for no lock.
- `"rebootable": true` lets the app reboot a Docker VM; without it the VM is expected to reboot on its own after `unattended-upgrades`.
