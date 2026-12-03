[Русский](README.md) · [English](README.en.md) · [简体中文](README.zh-CN.md)

# dsh-portable

**Unofficial portable bundle builder for DeepSeek Harness** (`@deepseek-ai/dsh`) licensed under the **MIT License**.

Builds a self-contained portable package ready to run from a USB flash drive (`exFAT`) or local disk across **Windows (`win-x64`)**, **Linux (`linux-x64`)**, and **macOS (`mac-arm64`)** without installing Node.js or global dependencies on the host machine.

> **Disclaimer:** This is an **unofficial** community builder for the portable edition of DeepSeek Harness. It is not affiliated with or endorsed by DeepSeek; the builder fetches the official `@deepseek-ai/dsh` package from npm and official Node.js binaries with SHA-256 and SRI SHA-512 verification.

---

## Contents

1. [Build Requirements](#build-requirements)
2. [Installation & Building from Source](#installation--building-from-source)
3. [Installing a Built Archive onto USB or Local Disk](#installing-a-built-archive-onto-usb-or-local-disk)
4. [Launching & Run Modes](#launching--run-modes)
5. [Passing Your API Key via CLI (Without Saving It to USB)](#passing-your-api-key-via-cli-without-saving-it-to-usb)
6. [Data Storage, Cache & Session Portability](#data-storage-cache--session-portability)
7. [Known Bugs, Limitations & Fixes](#known-bugs-limitations--fixes)
8. [Builder CLI Flags & Tests](#builder-cli-flags--tests)
9. [License](#license)

---

## Build Requirements

- **Node.js `>= 22`** and **`npm`** in `PATH`
- **`tar`** (built into Windows 10/11, Linux, and macOS)
- **`unzip`** (required on Linux/macOS build hosts when extracting the `win-x64` Node.js archive)
- **Internet access** to `registry.npmjs.org` and `nodejs.org` during build

---

## Installation & Building from Source

### 1. Build locally

```sh
git clone https://github.com/borodatWSL/dsh-portable.git
cd dsh-portable

# Build a multi-OS shared bundle (win-x64 + linux-x64 + mac-arm64) and pack as .tar.gz
node src/cli.mjs --dest ./dist/dsh-portable --smoke
```

Outputs created:
- `./dist/dsh-portable/` — ready-to-copy portable directory tree (zero symlinks, zero case collisions);
- `./dist/dsh-portable-<version>.tar.gz` — archive with normalized POSIX executable permissions (`0755` even when built on Windows);
- `./dist/dsh-portable-<version>.tar.gz.sha256` — SHA-256 checksum file.

### 2. Common build options

```sh
# Build portable directory without archiving
node src/cli.mjs --dest ./dist/dsh-portable --no-pack --smoke

# Pin a specific @deepseek-ai/dsh version and strip npm/npx from <plat>/node (~36 MiB smaller)
node src/cli.mjs --dest ./dist/dsh-portable --dsh-version 0.2.2-rc.5 --no-npm

# Build a standalone Windows ZIP with isolated per-platform app/
node src/cli.mjs --dest ./dist/win --targets win-x64 --layout isolated --out ./dist/dsh-portable-win-x64.zip
```

### 3. Automated GitHub Actions builds

- `.github/workflows/ci.yml` — runs `node --test tests/*.test.mjs` on `ubuntu-latest`, `macos-latest`, and `windows-latest`.
- `.github/workflows/release.yml` — builds the multi-OS bundle on `v*` tags or manual `workflow_dispatch`, verifies live launcher execution across all three OS runners, and publishes GitHub Releases with SHA-256 checksums.

---

## Installing a Built Archive onto USB or Local Disk

### USB Drive Requirements (Capacity & Speed)

The extracted multi-OS bundle (`win-x64` + `linux-x64` + `mac-arm64` + `app/`) takes **~1.2 GiB** (`1214 MiB`, `19,754` small files); the compressed archive is **~423 MiB**. `dsh-doctor` also checks for at least `512 MiB` free space and benchmarks durable (`fsync`) write speed.

- **Capacity:** **4 GB minimum**, **8–32 GB+ recommended** for compressed chat sessions (`sessions/`), projection caches (`storages/`), and wear headroom.
- **Filesystem:** **exFAT** for seamless read/write compatibility across Windows, Linux, and macOS.
- **Speed:**
  - **USB 3.0 / 3.1 / 3.2 required** (or an external USB SSD). Old/cheap USB 2.0 sticks (`0.4–2 MB/s`) can take hours to copy ~20k small files and frequently fail mid-copy.
  - **Write threshold:** `dsh-doctor` warns when a durable `1 MiB` `fsync` write exceeds `250 ms` (**`< ~4 MB/s`**). For practical responsiveness, use a flash drive with **15–20+ MB/s** sustained sequential write (ideally **40–50+ MB/s** write and **100+ MB/s** read, or a pocket USB SSD).

### Verify checksum

```sh
# Linux / macOS (use shasum -a 256 -c on macOS)
sha256sum -c dsh-portable-<version>.tar.gz.sha256
```
```powershell
# Windows PowerShell
(Get-FileHash .\dsh-portable-<version>.tar.gz -Algorithm SHA256).Hash.ToLower()
```

### Extract & copy to USB

**Linux / macOS:**
```sh
mkdir -p /path/to/usb/dsh-portable
tar -xzf dsh-portable-<version>.tar.gz -C /path/to/usb/dsh-portable
```

**Windows 10/11:**
Extract to a fast local SSD first, verify `dsh-doctor.cmd` there, then copy to USB using single-threaded `robocopy` (without `/MT:8`) and save the full log to a file:
```bat
mkdir C:\Temp\dsh-portable
tar -xzf dsh-portable-<version>.tar.gz -C C:\Temp\dsh-portable
robocopy C:\Temp\dsh-portable E:\dsh-portable /E /R:2 /W:2 /NP /LOG:C:\Temp\dsh-copy.log
```
*(Replace `E:` with your USB drive letter; `robocopy` exit codes `0–7` indicate success. Avoid `/MT:8` on ordinary USB flash drives — 8 concurrent write threads can overload budget flash controllers on `exFAT` and trigger `ERROR 1392`; `/MT` should only be used on fast external SSDs.)*

### Pre-flight self-check

```bat
:: Windows
E:\dsh-portable\dsh-doctor.cmd --deep --cloud
```
```sh
# Linux / macOS
./dsh-doctor.sh --deep --cloud      # macOS also supports ./dsh-doctor.command --deep --cloud
```

---

## Launching & Run Modes

No system Node.js installation is required — launchers invoke the bundled `<plat>/node` runtime directly.

| OS | Web UI (default) | One-shot console task (`headless`) | Diagnostics |
|---|---|---|---|
| **Windows (x64)** | Double-click `dsh.cmd` or `dsh.cmd web` | `dsh.cmd headless "task"` | `dsh-doctor.cmd --deep --cloud` |
| **macOS (arm64)** | Double-click `dsh.command` or `./dsh.command web` | `./dsh.command headless "task"` | `./dsh-doctor.command --deep --cloud` |
| **Linux (x64)** | `./dsh.sh web` | `./dsh.sh headless "task"` | `./dsh-doctor.sh --deep --cloud` |

Useful flags:
```sh
./dsh.sh web --no-open                    # start local HTTP server without opening a browser tab
./dsh.sh headless "inspect error.log"     # run one task from terminal and exit
./dsh.sh --version                        # print bundled @deepseek-ai/dsh version
```

> Tip: Open the printed Web UI URL (`http://127.0.0.1:<port>/?token=...`) in an **Incognito / Private** browser window so the URL is not stored in host browser history.

---

## Passing Your API Key via CLI (Without Saving It to USB)

When you enter an API key in Web UI (`Settings → Models`), it is written **in plaintext** to `$DSH_HOME/.credentials.yaml` on the flash drive. On shared machines or portable USB drives you carry around, pass `DEEPSEEK_API_KEY` through the console environment instead so **no API key is ever written to the flash drive**.

### Critical precedence rule

`@deepseek-ai/dsh-credentials-local` resolves credentials in this order:
1. **`$DSH_HOME/.credentials.yaml`** *(highest priority)*
2. Process environment variable (`DEEPSEEK_API_KEY`)
3. Working directory `.env` / `$DSH_HOME/.env`

**If `.credentials.yaml` already contains a key, `DEEPSEEK_API_KEY` from the console is ignored.** Delete `.credentials.yaml` from `win-x64/data/`, `linux-x64/data/`, `mac-arm64/data/`, and `data/` before relying on console-only injection.

Passing the key via environment variable also avoids the POSIX `0600` ownership rejection triggered by `.credentials.yaml` on `exFAT` under Linux and macOS.

### Shell commands

#### Linux / macOS (`bash` / `zsh`) — single invocation (recommended)
The variable exists only for that `dsh` process and is never stored in your shell environment:
```sh
# Leading space prevents saving the line to shell history when HISTCONTROL=ignorespace / HIST_IGNORE_SPACE is enabled
 DEEPSEEK_API_KEY="sk-your-key" ./dsh.sh web
```
Or for a one-shot task:
```sh
 DEEPSEEK_API_KEY="sk-your-key" ./dsh.sh headless "check nginx.conf and fix syntax"
```
Session-scoped (clear afterward):
```sh
export DEEPSEEK_API_KEY="sk-your-key"
./dsh.sh web
unset DEEPSEEK_API_KEY
```

#### Windows PowerShell — isolated or session-scoped
Isolated subshell (nothing stays in your active PowerShell session):
```powershell
powershell -NoProfile -Command '$env:DEEPSEEK_API_KEY="sk-your-key"; & "E:\dsh-portable\dsh.cmd" web'
```
Or inside the current session with cleanup:
```powershell
$env:DEEPSEEK_API_KEY = "sk-your-key"
E:\dsh-portable\dsh.cmd web
Remove-Item Env:DEEPSEEK_API_KEY
```

#### Windows CMD
Isolated `cmd /c` (clears immediately when `dsh.cmd` exits):
```bat
cmd /c "set DEEPSEEK_API_KEY=sk-your-key&& E:\dsh-portable\dsh.cmd web"
```
Or inside the current CMD window followed by clearing:
```bat
set "DEEPSEEK_API_KEY=sk-your-key"
E:\dsh-portable\dsh.cmd headless "inspect build.log"
set "DEEPSEEK_API_KEY="
```

---

## Data Storage, Cache & Session Portability

- **Per-OS vs shared data:** By default each OS uses its own data folder (`win-x64/data`, `linux-x64/data`, `mac-arm64/data`). Set `DSH_SHARED_DATA=1` before launching to share one `<carrier>/data` directory across Windows, macOS, and Linux.
- **Where files go:**
  - On the carrier (`$DSH_HOME`): compressed chat logs (`sessions/.../session.v4.jsonl.zstd`, batched every ~200 ms), projection caches (`storages/`, flushed every 5 s / 200 events), `logs/`, and `.credentials.yaml` if configured via UI.
  - On the host local cache (`DSH_CACHE_HOME`, defaulting to `~/.cache/dsh-portable` or `%LOCALAPPDATA%\dsh-portable\cache`): temporary `carrier.patch.yml` (and fallback logs if the carrier is read-only).
  - On the host system temp (`TMPDIR` / `%TEMP%`): oversized tool output spills (`dsh-spill-*`, >12,500 tokens) and Windows ACL temporary directories.
- **Drive-letter / mountpoint changes (`E:` → `F:`):** Launchers run `tools/relink.mjs` at startup to automatically relocate sessions belonging to projects stored on the carrier itself (`DSH_NO_RELINK=1` disables this).

---

## Known Bugs, Limitations & Fixes

### 1. Linux refuses to run `node` (`Permission denied` / `noexec`)
**Cause:** Linux distros frequently mount `exFAT` USB drives with `noexec`.

**Fix:** Inspect the mount point and remount with `exec`:
```sh
mount | grep -F "$(pwd)"
sudo mount -o remount,exec /mount/point
```

### 2. `.credentials.yaml is readable beyond its owner` on Linux / macOS
**Cause:** `@deepseek-ai/dsh-credentials-local` enforces `0600` owner-only permissions. Because `exFAT` does not store POSIX mode bits, the file appears with `0755`/`0777` and is rejected.

**Fix:** Delete `.credentials.yaml` from the USB drive and pass `DEEPSEEK_API_KEY` through your terminal instead (or mount `exFAT` with `fmask=0077,dmask=0077` on Linux).

### 3. `DEEPSEEK_API_KEY` set in console is ignored
**Cause:** A previously saved `$DSH_HOME/.credentials.yaml` file exists and overrides environment variables.

**Fix:** Delete `.credentials.yaml` from `<plat>/data/` or `data/`.

### 4. macOS Gatekeeper blocks unsigned `node` binaries
**Cause:** Browsers attach `com.apple.quarantine` to downloaded archives.

**Fix:** Clear the quarantine attribute recursively:
```sh
xattr -dr com.apple.quarantine /path/to/dsh-portable
```

### 5. Linux `SANDBOX_UNAVAILABLE`
**Cause:** Shell execution fails closed unless confined. The bundle includes `landlock-run` (requires Linux kernel `>= 5.13`) and supports `bubblewrap` (`bwrap`). Older kernels (`< 5.13`) or locked-down containers without Landlock/`bwrap` block shell tools.

**Fix:** Install `bubblewrap` (`bwrap`) or run on kernel `>= 5.13` with Landlock enabled.

### 6. Windows `SANDBOX_PREPARATION_FAILED` when opening workspace folders on exFAT
**Cause:** `windows-acl` confinement uses NTFS ACL grants, which `exFAT` does not support.

**Fix:** Keep the portable `dsh-portable` bundle on your `exFAT` USB drive, and open target coding workspaces on a local **NTFS** volume (`C:\...`, `D:\...`).

### 7. Web UI session not automatically relinked after drive letter change (`E:` → `F:`)
**Cause:** `tools/relink.mjs` matches projects on the carrier against the launcher's current working directory (`cwd`). Double-clicking `dsh.cmd` sets `cwd` to the carrier root, so sessions anchored in a subdirectory like `E:\projects\demo` are not matched unless started from that subdirectory.

**Fix:** Start `dsh.cmd`/`dsh.sh` from your target subdirectory on the USB drive, or run `relink.mjs` manually:
```sh
node tools/relink.mjs --sessions win-x64/data/sessions --cwd "F:\projects\demo" --carrier "F:"
```
*(Sessions pointing to another host's local disk drive stay tied to that host.)*

### 8. `Error: dsh: profile "tui" does not exist`
**Cause:** No `tui` profile template is shipped in current `@deepseek-ai/dsh` builds (`web`, `headless`, `acp`, `sdk`, `sdk-minimal` are available).

**Fix:** Launch `web` or `headless "<task>"`.

### 9. `robocopy` `ERROR 1392`, `node.exe is not compatible` (Error 216), slow USB, or corrupted sessions
**Cause:**
- `robocopy` reports `ERROR 1392 (0x00000570) — The file or directory is corrupted and unreadable` when a slow/failing USB controller drops out under long multi-threaded writes (especially `/MT:8` on USB 2.0 or counterfeit-capacity sticks), corrupting `exFAT`, or when the source drive itself has errors. A corrupted `win-x64\node\node.exe` then fails with `This version of ...\node.exe is not compatible with the version of Windows you're running`.
- Error 216 (`ERROR_EXE_MACHINE_TYPE_MISMATCH`) also occurs if you try to launch 64-bit `win-x64\node\node.exe` on **32-bit (`x86`) Windows 10** or **Windows 10 ARM64** (Windows x64 emulation requires Windows 11).
- Because `exFAT` is un-journaled, unplugging mid-write can corrupt active `sessions/` logs.

**Fix:**
1. Test the extracted folder directly on your local SSD first (`C:\Temp\dsh-portable\win-x64\node\node.exe -v` and `dsh-doctor.cmd --deep`).
2. Confirm your OS is 64-bit x64 (`[Environment]::Is64BitOperatingSystem` in PowerShell).
3. Run `chkdsk E: /f` or replace the drive with a reliable USB 3.0+ stick (`>= 15–20 MB/s` sustained write), plug directly into the PC/motherboard port, and copy **without `/MT:8`** (`/E /R:2 /W:2 /NP /LOG:C:\Temp\dsh-copy.log`).
4. **Always** Safely Eject before unplugging, and check durable write speed with `dsh-doctor --deep`.

---

## Builder CLI Flags & Tests

| Flag | Default | Description |
|---|---|---|
| `--dest <dir>` | — | Output directory *(required)* |
| `--out <path>` | `<dest>/../dsh-portable-<ver>.tar.gz` | Output `.tar.gz` or `.zip` path |
| `--dsh-version <ver>` | `latest` | `@deepseek-ai/dsh` version or npm dist-tag |
| `--node-version <ver>` | resolved from `engines.node` | Explicit Node.js version (e.g., `26.13.1`) |
| `--targets <list>` | `all` (`win-x64,linux-x64,mac-arm64`) | Comma-separated OS targets (`mac-x64`, `linux-arm64`, `win-arm64` also supported) |
| `--layout <mode>` | `shared` | `shared` (single `app/`) or `isolated` (`<plat>/app/`) |
| `--no-npm` | `false` | Strip `npm`/`npx` from `<plat>/node` (saves ~36 MiB; kept by default) |
| `--no-pack` | `false` | Build directory without packing an archive |
| `--smoke` | `false` | Run `dsh --version`, `dsh web --dump-config`, and `portable-doctor --deep` |
| `--cache <dir>` | `~/.cache/dsh-portable-builder` | Local cache for Node archives and npm tarballs |

Run builder unit & launcher tests:
```sh
npm test
```

---

## License

Released under the [MIT License](LICENSE).

This repository is an **unofficial** community portable builder for DeepSeek Harness.
