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

- Shows one card per system listed in `systems.json` (Proxmox hosts, a Proxmox Backup Server, Docker VMs) with open packages, kernel state and, on the Docker VMs, new container versions from What's Up Docker, each with a link to its release notes (from the label `wud.link.changelog`, else derived from the image on GHCR or lscr.io, the release page What's Up Docker knows, or the tag list on Docker Hub).
- Updates system packages with `apt`, always showing a dry run first. Security updates (from Debian-Security) are marked on the card and listed first.
- Updates single containers one service at a time.
- Offers a reboot of the Proxmox host, the Backup Server, or a Docker VM marked `"rebootable": true`, when a new kernel is installed. After a reboot of the Proxmox host it waits for its VMs to answer again and checks them.
- Removes old kernels once the new one runs, on Proxmox and on the Docker VMs.
- Restarts the VMs that still run with the old QEMU after a Proxmox update.
- Shows what [Lynis](https://cisofy.com/lynis/) found in its weekly security check of each system (warnings, suggestions, hardening index), in the tab “Security”. Lynis runs on the system itself; the app only reads its report.
- Checks every system on its own when it starts and again every hour.
- Writes a Markdown log for every run that changes something.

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

When a new version also brings a new helper script, the card of each system says “The helper script on this system differs from the app’s”, and the system’s page shows the command to install it again.

## 🛠️ Set up

The first start opens the assistant. It walks you through the app key, your systems, setting up and checking each one and What's Up Docker, and saves nothing before “Done”. Later, open it with “Manage systems” in Settings.

Every step, what to run in the terminal (on the Mac and on Windows), what to do when a check fails and how to write `systems.json` by hand: [Setup guide](docs/setup-guide.md). “Guide” at the top right of the assistant opens it at the step you are on.

![The assistant: the systems the app looks after](docs/screenshots/setup.png)

## ✨ Usage

Open Homelab Update Center from Applications, Launchpad or Spotlight (on Windows from the Start menu).

1. The app checks every system on its own; select “Check” on a card for a fresh result. It shows open updates, the kernel and, on the Docker VMs, the containers.
2. Select “Dry run” to see what an update would install or remove, without changing anything. Then select “Changes” next to it to read the changelogs of the packages, important ones first.
3. Select “Apply” to install the updates; the app checks the system afterwards.
4. On a Docker VM, select “Update” next to a service to update that one container. For a new major version the app asks first and links to its release notes.
5. Select “Reboot” once a new kernel is installed.
6. After the reboot, select “Remove old kernels” to free the space of the kernels no longer needed. The running and the previous kernel stay.
7. On the Proxmox host, select “Restart VMs” when VMs still run with the old QEMU.
8. Open the tab “Security” on a system to see what Lynis found. Select “Check security” to run it now instead of waiting for Sunday. Select “Accept” on a finding you don't want to or can't change; it moves to “Hidden”, where “Show again” brings it back.

![A Proxmox host after the dry run: the packages it would install and the steps](docs/screenshots/system.png)

![A Docker VM: new container versions from What's Up Docker, each with its release notes](docs/screenshots/docker.png)

![The tab “Security”: what Lynis found in its weekly check, with the hardening index](docs/screenshots/security.png)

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

## 💾 Your data

Everything lives in `~/Library/Application Support/Homelab Update Center/` (on Windows in `%LOCALAPPDATA%\Homelab Update Center\`): `server.json` while the app runs, `systems.json` with your systems, `settings.json` with language, theme and the collapsed sidebar, `lynis.json` with the findings of Lynis you accepted, and one Markdown log per run in `logs/`. The app never deletes a log.

On macOS the desktop app keeps the cache of its built-in browser in the same folder, on Windows in `%APPDATA%\Homelab Update Center\`.

## 📖 More documentation

You do not need any of this to use the app. It is for those who want to go further:

- [Browser interface](docs/browser-interface.md): the same pages as the desktop app, in your web browser
- [Command line](docs/command-line.md): `setup-system` and the other commands in the terminal
- [Development](docs/development.md): running from source, building the app, making a release and how it works inside

## 📄 License

Released under the [MIT License](LICENSE). The app bundles open source packages under their own licenses, listed under Settings, About the app, “Show licenses” and in `THIRD_PARTY_LICENSES.txt` in the app's resources folder. Electron's own license files (`LICENSE.electron.txt`, `LICENSES.chromium.html`) are in the same folder on macOS and in the app folder on Windows.
