# Development

[Back to the README](../README.md)

## Running from source

Needs Node.js 22.18 or newer (TypeScript runs directly, without a build step for the server and the command line).

```sh
git clone https://github.com/Mariator-pro/homelab-update-center.git
cd homelab-update-center
npm install
npm run build   # builds the interface into dist/ui, the desktop main process into dist/desktop and THIRD_PARTY_LICENSES.txt
```

This is also what the [browser interface](browser-interface.md) and the [command line](command-line.md) need.

## Desktop app

```sh
npm run desktop   # builds everything and starts the app
npm run dist      # builds the installers for your own system into release/
```

The app starts the server itself (on a free port) and shows the interface in its own window; links open in the browser. It looks for app updates only when installed, not when started from source. The helper scripts and `setup-system` go into the app's resources folder under `helper/`.

A new release is made with a tag `v<version>`. The GitHub workflow `.github/workflows/release.yml` builds the app for macOS (arm64 and x64) and Windows and attaches the files to the release: one zip per download, and for the app's own update on Windows the bare installer and `latest.yml`.

## Development workflow

```sh
npm run dev        # Vite with API server, interface with hot reload
npm test           # Vitest
npm run typecheck  # TypeScript for core and interface
npm run lint       # oxlint
```

The tests of the helper scripts run them with bash and stand-ins for `ssh`, `scp`, `docker` and other system commands, so nothing reaches a system; those of `setup-system.ps1` run where `pwsh` is installed. On Windows the bash tests are left out.

## How it works

- **Systems**: `systems.json` in the data folder lists them; the assistant writes it, or you do by hand.
- **SSH**: the app calls the system `ssh` with its own key (`~/.ssh/update-center`), never asks for a password or host key (`BatchMode=yes`). On each system that key may start only the helper script (`command=` in `authorized_keys`), which knows a fixed list of requests and refuses everything else.
- **Helper script** (`src/helper/update-center`, installed as `/usr/local/sbin/update-center`): checks packages, kernel and containers, runs the dry run and the update. `apt` runs as a transient systemd service, so a dropped SSH connection does not stop it. Its output comes in sections (`== name ==`) that `src/core/parse.ts` reads.
- **Containers**: new versions come from What's Up Docker with a read-only token (macOS keychain, on Windows a DPAPI file); `src/vm/update.sh` on the Docker VM updates one service.
- **Logs**: every run except a check writes a Markdown log to `logs/` in the data folder.

## Structure

- `src/core/`: logic (systems and `systems.json`, SSH, reading the helper's output, logs, What's Up Docker)
- `src/server/`: HTTP API and server-sent events for the state
- `src/ui/`: React interface (HeroUI, Tailwind)
- `src/cli/`: command line (`ui`)
- `src/desktop/`: Electron main process, starts the server and shows the interface in its own window; app updates
- `src/helper/`: the helper script, `update-center-setup` (check list and install, runs on the system) and `setup-system` (bash and PowerShell, runs on your computer)
- `src/vm/update.sh`: updates one container on a Docker VM
- `scripts/licenses.ts`: collects the license texts of all bundled packages during the build
- `docs/`: this documentation, `docs/screenshots/` holds the screenshots in the README
