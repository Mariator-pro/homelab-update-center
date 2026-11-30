# Homelab Update Center _(homelab-update-center)_

![Homelab Update Center: updates for Proxmox, the Backup Server and Docker in one place](docs/banner.png)

Keep the Proxmox hosts, the Proxmox Backup Server and the Docker VMs of your home lab up to date from one window. The app checks every system over SSH, shows what an update would install before anything changes, updates containers one service at a time and reboots a host once a new kernel is in.

Desktop app for macOS and Windows, in English and German (English by default, German under Settings, Language). A [browser interface](docs/browser-interface.md) is available when running from source.

![The overview: one card per system with its open updates](docs/screenshots/overview.png)

## 📚 Table of Contents

- [What it does](#-what-it-does)
- [Install](#-install)
- [Set up](#-set-up)
- [Usage](#-usage)
- [Known limitations](#️-known-limitations)
- [Your data](#-your-data)
- [More documentation](#-more-documentation)
- [License](#-license)

## 🎯 What it does

- Shows one card per system listed in `systems.json` (Proxmox hosts, a Proxmox Backup Server, Docker VMs) with open packages, kernel state and, on the Docker VMs, new container versions from What's Up Docker, each with a link to its release notes (from the label `wud.link.changelog`, else derived from the image on GHCR, lscr.io or Docker Hub).
- Updates system packages with `apt`, always showing a dry run first.
- Updates single containers one service at a time.
- Offers a reboot of the Proxmox host or the Backup Server when a new kernel is installed.
- Writes a Markdown log for every run.

It runs only on your own Mac or Windows PC, bound to `localhost`, and reaches the systems over SSH with a key of its own that may start nothing but the helper script there.

## 📥 Install

Download the app from the [Releases](https://github.com/Mariator-pro/homelab-update-center/releases) page:

- **macOS**: `homelab-update-center-macos-arm64-v<version>.zip` for Apple Silicon (M1 and newer) or `homelab-update-center-macos-x64-v<version>.zip` for Intel Macs. Unzip it, open the `.dmg` inside and drag the app into Applications.
- **Windows**: `homelab-update-center-win64-v<version>.zip`. Unzip it and run the installer inside.
- **Windows, portable**: `homelab-update-center-win64-portable-v<version>.zip`, no installation. Unzip it into a folder of its own and start `Homelab Update Center.exe`. Your systems, logs and settings go to the same folder as with the installed app.

The app is not signed with an Apple or Microsoft certificate, so the system warns on first start:

- **macOS**: the first start shows "Apple could not verify ... is free of malware". Click "Done" (not "Move to Trash"), open System Settings, Privacy & Security, scroll down and click "Open Anyway" next to the blocked app, confirm with your password or Touch ID, then start the app again and choose "Open". Later starts need nothing.
- **Windows**: if a SmartScreen window appears, click "More info" and then "Run anyway".

On first start macOS asks whether Homelab Update Center may find devices on the local network. Allow it, since the app reaches the systems over SSH; if you said no, turn it on in System Settings, Privacy & Security, Local Network.

### Updating the app

On start the app looks for a newer release and shows it at the top left:

- **Windows (installed)**: "Update" downloads the new version, installs it in place and starts it again. Your systems and settings stay. Not while a run is going on.
- **Windows (portable)**: "Download" opens the release page; unzip the new version and delete the old folder.
- **macOS**: "Download" opens the release page. Install the new version like the first one, including "Open Anyway" in System Settings; the app replaces the old one in Applications. macOS accepts an in-place update only for apps signed with an Apple certificate, which this one is not.

## 🛠️ Set up

The first start opens the assistant. It walks you through the app key, your systems, setting up and checking each one and What's Up Docker, and saves nothing before “Done”. Later, open it with “Manage systems” in Settings.

![The assistant: the systems the app looks after](docs/screenshots/setup.png)

### App key

The app reaches every system with a key of its own. Make it once, with a passphrase, and let the computer keep the passphrase:

```
ssh-keygen -t ed25519 -f ~/.ssh/update-center
ssh-add --apple-use-keychain ~/.ssh/update-center      # Mac; on Windows see below
```

### Each system

Every system needs the helper script, which is the only thing the app key may start there. The assistant shows the `setup-system` command for each system; run it in the terminal. It copies the helper script and the app key over `ssh` and `scp`; passwords, `sudo` and the question about the host key stay in the terminal. It first lists what the system still needs and stops while a required point is open. All commands: [command line](docs/command-line.md).

When a system shows that its helper script differs from the app's, its page shows the command to install it again.

### On Windows

Before setting up the first system, once:

1. Turn on the `ssh-agent` service of Windows, in PowerShell as administrator: `Get-Service ssh-agent | Set-Service -StartupType Automatic; Start-Service ssh-agent`
2. Load the app key with its passphrase, as your own user: `C:\Windows\System32\OpenSSH\ssh-add.exe $HOME\.ssh\update-center`. Windows OpenSSH refuses a key that other users may read; a key copied from another computer may need `icacls $HOME\.ssh\update-center /inheritance:r /grant:r "${env:USERNAME}:F"` first. The agent keeps it across restarts. The `ssh` of Git Bash does not use this agent; the app always calls the one in `C:\Windows\System32\OpenSSH`.
3. Store the read-only token for What's Up Docker with the command the assistant shows (`npm run wud-token` in the repo). It goes encrypted for your Windows user to `%LOCALAPPDATA%\Homelab Update Center\wud-token.dpapi`.

### By hand

The assistant writes `systems.json` in the data folder (see [Your data](#-your-data)). You can also write it by hand and start the app again. Example:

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

- `type` is `pve`, `pbs` or `docker`. `user` is `root` on Proxmox and the Docker user on a Docker VM.
- A system that runs as a VM names its host in `pve` and its `vmid`. After a reboot of a pve the app waits only for these.
- `watcher` is the watcher of What's Up Docker for a Docker VM; it needs `wud.url`. Without `wud` the app shows no new container versions.
- `pbsNight` is when the backup and night jobs run: no reboot of PBS and no restart of its VM in between. Leave it out for no lock.
- `"rebootable": true` lets the app reboot a Docker VM; without it the VM is expected to reboot on its own after `unattended-upgrades`.

## ✨ Usage

Open Homelab Update Center from Applications, Launchpad or Spotlight (on Windows from the Start menu).

1. Select “Check” on a card to see open updates, the kernel and, on the Docker VMs, the containers.
2. Select “Dry run” to see what an update would install or remove, without changing anything. Then select “Changes” next to it to read the changelogs of the packages, important ones first.
3. Select “Apply” to install the updates; the app checks the system afterwards.
4. On a Docker VM, select “Update” next to a service to update that one container.
5. On the Proxmox host or the Backup Server, select “Reboot” once a new kernel is installed.

![A Proxmox host after the dry run: the packages it would install and the steps](docs/screenshots/system.png)

![A Docker VM: new container versions from What's Up Docker, each with its release notes](docs/screenshots/docker.png)

Closing the window quits the app. If a run is still going, the app asks first and quits once the run is done and its log is written.

The switch at the bottom of the sidebar sets the theme: light, dark or system. System follows the computer and is the default. The button next to the app name (or Cmd+B, Ctrl+B on Windows) collapses the sidebar to its icons; the names and the status of each system then show when you point at an icon. The app keeps both for the next start.

## ⚠️ Known limitations

- No Proxmox cluster. Several single Proxmox hosts work; in a cluster VMs can move between nodes, so the app's link from VM to host would be wrong.
- At most one Proxmox Backup Server VM per Proxmox host.
- No IPv6 addresses in `systems.json`: `setup-system` and `scp` would read the colons as a path.
- The PBS night can't run past midnight (`"from"` must be before `"to"`).
- The compose folder may hold only letters, digits, `.`, `_`, `-` and `/`, with `~` only at the start.
- What's Up Docker only with a read-only token; no login with user and password.
- macOS and Windows (x64) only, no Linux.
- The app is not signed with an Apple or Microsoft certificate: macOS and Windows warn on first start, and on macOS the app can't update itself.
- The check list of a system comes in English from the system; the app translates only the names of its points.

## 💾 Your data

Everything lives in `~/Library/Application Support/Homelab Update Center/` (on Windows in `%LOCALAPPDATA%\Homelab Update Center\`): `server.json` while the app runs, `systems.json` with your systems, `settings.json` with language, theme and the collapsed sidebar, and one Markdown log per run in `logs/`. The app never deletes a log.

On macOS the desktop app keeps the cache of its built-in browser in the same folder, on Windows in `%APPDATA%\Homelab Update Center\`.

## 📖 More documentation

You do not need any of this to use the app. It is for those who want to go further:

- [Browser interface](docs/browser-interface.md): the same pages as the desktop app, in your web browser
- [Command line](docs/command-line.md): `setup-system` and the other commands in the terminal
- [Development](docs/development.md): running from source, building the app, making a release and how it works inside

## 📄 License

Released under the [MIT License](LICENSE). The app bundles open source packages under their own licenses, listed under Settings, About the app, “Show licenses” and in `THIRD_PARTY_LICENSES.txt` in the app's resources folder. Electron's own license files (`LICENSE.electron.txt`, `LICENSES.chromium.html`) are in the same folder on macOS and in the app folder on Windows.
