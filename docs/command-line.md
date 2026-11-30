# Command line

[Back to the README](../README.md)

Updates run only from the app, where you see the dry run before anything changes. The terminal is for opening the browser interface and for setting up systems.

## Commands

| Command | What it does |
| --- | --- |
| `npm run cli -- ui` | Opens the [browser interface](browser-interface.md), like `npm start` (from source, after `npm run build`) |
| `setup-system USER@HOST check docker [FOLDER]` | The check list of a Docker VM: what is missing, changes nothing (`check pve` or `check pbs` for Proxmox) |
| `setup-system USER@HOST fix POINT` | Fixes one point of the check list, asks first |
| `setup-system USER@HOST install docker [FOLDER]` | Puts the helper script and the app key on a Docker VM, as its Docker user; `FOLDER` holds the compose file |
| `setup-system root@HOST install pve` | The same on Proxmox VE (`pbs` for the Backup Server) |
| `setup-system USER@HOST uninstall docker\|pve\|pbs` | Takes helper script, app key and settings off the system |
| `npm run wud-token` | Windows only: stores the read-only token of What's Up Docker for your Windows user |

## Where setup-system is

The assistant in the app shows each command with the right path. Otherwise:

- macOS app: `bash "/Applications/Homelab Update Center.app/Contents/Resources/helper/setup-system"`
- Windows app: `powershell -NoProfile -ExecutionPolicy Bypass -File "<app folder>\resources\helper\setup-system.ps1"`
- From source: `npm run setup-system -- …` (on Windows `powershell -NoProfile -ExecutionPolicy Bypass -File src\helper\setup-system.ps1 …`)

`setup-system` needs only `ssh` and `scp`. Passwords, `sudo` and the question about the host key stay in the terminal; the app never sees them. Use the same address as in `systems.json`: the app never asks about a host key, so `ssh` has to learn it here. `install` stops while a required point of the check list is open. On a Docker VM it writes the Docker user and the folder to `/etc/update-center.conf`; later installs find the folder there. On Windows it may ask for the password twice, since Windows OpenSSH can't share one connection.

Examples:

```sh
setup-system anna@192.0.2.23 check docker ~/docker     # what is missing, changes nothing
setup-system anna@192.0.2.23 fix docker-group          # fixes one point, asks first
setup-system anna@192.0.2.23 install docker ~/docker   # a Docker VM, as its Docker user
setup-system root@192.0.2.21 install pve               # Proxmox VE (pbs for the Backup Server)
```
