[Русский](README.md) · [English](README.en.md) · [简体中文](README.zh-CN.md)

# dsh-portable

**DeepSeek Harness（`@deepseek-ai/dsh`）非官方便携版构建器**，采用 **MIT 开源协议**。

用于构建可直接从 U 盘（`exFAT`）或本地目录运行的多平台便携包，支持 **Windows (`win-x64`)**、**Linux (`linux-x64`)** 与 **macOS (`mac-arm64`)**，目标电脑无需预装 Node.js 或任何全局依赖。

> **免责声明：** 本项目为社区维护的**非官方**便携打包工具，与 DeepSeek 官方无从属关系；构建器直接从 npm 官方源下载 `@deepseek-ai/dsh` 并从 `nodejs.org` 下载官方 Node.js 运行时，全程校验 SHA-256 与 SRI SHA-512。

---

## 目录

1. [构建环境要求](#构建环境要求)
2. [安装与本地构建](#安装与本地构建)
3. [将成品压缩包安装到 U 盘或本地目录](#将成品压缩包安装到-u-盘或本地目录)
4. [启动与运行模式](#启动与运行模式)
5. [通过命令行传递 API Key（不在 U 盘保存密钥）](#通过命令行传递-api-key不在-u-盘保存密钥)
6. [数据存储、缓存与会话迁移](#数据存储缓存与会话迁移)
7. [已知问题、限制与解决方法](#已知问题限制与解决方法)
8. [构建器 CLI 参数与测试](#构建器-cli-参数与测试)
9. [许可证](#许可证)

---

## 构建环境要求

- **`Node.js >= 22`** 与 **`npm`**（需在 `PATH` 中）
- **`tar`**（Windows 10/11、Linux 与 macOS 均内置）
- **`unzip`**（在 Linux/macOS 主机上构建 `win-x64` 目标时需要，用于解压 Windows 版 Node.js `.zip`）
- 构建过程需联网访问 `registry.npmjs.org` 与 `nodejs.org`

---

## 安装与本地构建

### 1. 从源码构建

```sh
git clone https://github.com/borodatWSL/dsh-portable.git
cd dsh-portable

# 构建跨平台共享布局便携包（win-x64 + linux-x64 + mac-arm64）并打包为 .tar.gz
node src/cli.mjs --dest ./dist/dsh-portable --smoke
```

生成产物：
- `./dist/dsh-portable/` — 可直接复制到 U 盘的完整目录（零符号链接、零大小写路径冲突）；
- `./dist/dsh-portable-<version>.tar.gz` — 已规范化 POSIX 可执行权限的压缩包（即使在 Windows 下打包也会为脚本和二进制补全 `0755`）；
- `./dist/dsh-portable-<version>.tar.gz.sha256` — 压缩包 SHA-256 校验文件。

### 2. 常用构建方式

```sh
# 仅构建目录不打包
node src/cli.mjs --dest ./dist/dsh-portable --no-pack --smoke

# 指定 @deepseek-ai/dsh 版本并移除 <plat>/node 中的 npm/npx（可节省约 36 MiB）
node src/cli.mjs --dest ./dist/dsh-portable --dsh-version 0.2.2-rc.5 --no-npm

# 仅构建 Windows 独立布局 ZIP 包
node src/cli.mjs --dest ./dist/win --targets win-x64 --layout isolated --out ./dist/dsh-portable-win-x64.zip
```

### 3. GitHub Actions 自动构建与发布

- `.github/workflows/ci.yml`：在 `ubuntu-latest`、`macos-latest` 与 `windows-latest` 上运行 `node --test tests/*.test.mjs`。
- `.github/workflows/release.yml`：推送 `v*` 标签或手动触发 `workflow_dispatch` 时自动构建多平台包，在三端真实环境验证启动器，并发布附带 SHA-256 的 GitHub Release。

---

## 将成品压缩包安装到 U 盘或本地目录

### U 盘容量与速度要求

完整的多平台便携包（`win-x64` + `linux-x64` + `mac-arm64` + `app/`）解压后约占 **1.2 GiB**（`1214 MiB`，共 `19,754` 个小文件），压缩包约 **423 MiB**。此外 `dsh-doctor` 会检查至少 **512 MiB** 可用空间并测试同步持久化写入（`fsync`）吞吐。

- **建议容量：** 最低 **4 GB**，推荐 **8–32 GB 及以上**，以便容纳压缩会话（`sessions/`）、索引缓存（`storages/`）与闪存磨损余量。
- **文件系统：** 建议格式化为 **exFAT**，以便 Windows、Linux 与 macOS 共同读写。
- **读写速度：**
  - **必须使用 USB 3.0 / 3.1 / 3.2 高速 U 盘**（或便携 USB SSD）。老旧/廉价 USB 2.0 U 盘（`0.4–2 MB/s`）复制近两万个小文件可能耗时数小时且极易在途中掉盘或损坏。
  - **写入门槛：** 当 `1 MiB` 持久化写入（`fsync`）耗时超过 `250 ms`（低于约 **4 MB/s**）时 `dsh-doctor` 会发出警告。实际使用建议持续顺序写入至少 **15–20 MB/s**（推荐写入 **40–50+ MB/s**、读取 **100+ MB/s**，或使用便携 SSD）。

### 校验压缩包哈希

```sh
# Linux / macOS（macOS 可使用 shasum -a 256 -c）
sha256sum -c dsh-portable-<version>.tar.gz.sha256
```
```powershell
# Windows PowerShell
(Get-FileHash .\dsh-portable-<version>.tar.gz -Algorithm SHA256).Hash.ToLower()
```

### 解压并拷贝到 U 盘

**Linux / macOS：**
```sh
mkdir -p /path/to/usb/dsh-portable
tar -xzf dsh-portable-<version>.tar.gz -C /path/to/usb/dsh-portable
```

**Windows 10/11：**
请先解压到本地高速 SSD 并运行 `dsh-doctor.cmd` 确认正常，再用**单线程 `robocopy`（不要加 `/MT:8`）**复制到 U 盘，并将完整日志保存到文件：
```bat
mkdir C:\Temp\dsh-portable
tar -xzf dsh-portable-<version>.tar.gz -C C:\Temp\dsh-portable
robocopy C:\Temp\dsh-portable E:\dsh-portable /E /R:2 /W:2 /NP /LOG:C:\Temp\dsh-copy.log
```
*（将 `E:` 替换为你的 U 盘盘符；`robocopy` 返回码 `0–7` 均表示成功。普通 U 盘请勿使用 `/MT:8`——8 线程并发写入容易压垮低端主控并破坏 `exFAT` 引发 `ERROR 1392`；仅在外置 USB SSD 上才建议使用多线程参数。）*

### 首次运行前自检

```bat
:: Windows
E:\dsh-portable\dsh-doctor.cmd --deep --cloud
```
```sh
# Linux / macOS
./dsh-doctor.sh --deep --cloud      # macOS 也可运行 ./dsh-doctor.command --deep --cloud
```

---

## 启动与运行模式

目标机器无需安装 Node.js——启动脚本会直接使用便携目录 `<plat>/node` 内置的运行时。

| 系统 | Web UI（默认） | 单次命令行任务（`headless`） | 环境自检 |
|---|---|---|---|
| **Windows (x64)** | 双击 `dsh.cmd` 或 `dsh.cmd web` | `dsh.cmd headless "任务内容"` | `dsh-doctor.cmd --deep --cloud` |
| **macOS (arm64)** | 双击 `dsh.command` 或 `./dsh.command web` | `./dsh.command headless "任务内容"` | `./dsh-doctor.command --deep --cloud` |
| **Linux (x64)** | `./dsh.sh web` | `./dsh.sh headless "任务内容"` | `./dsh-doctor.sh --deep --cloud` |

常用示例：
```sh
./dsh.sh web --no-open                    # 仅启动本地服务，不自动打开浏览器
./dsh.sh headless "分析 error.log 并修复"  # 命令行执行单次任务后退出
./dsh.sh --version                        # 查看内置 @deepseek-ai/dsh 版本
```

> 建议在浏览器的**无痕 / 隐私窗口**中打开输出的 Web UI 地址（`http://127.0.0.1:<port>/?token=...`），避免访问记录留在宿主浏览器历史中。

---

## 通过命令行传递 API Key（不在 U 盘保存密钥）

若通过 Web UI 的 `Settings → Models` 填写密钥，系统会以**明文**形式写入 U 盘上的 `$DSH_HOME/.credentials.yaml`。在公共/他人电脑上使用或随身携带 U 盘时，更安全的做法是**完全不在 U 盘存储密钥**，而是在终端通过环境变量 `DEEPSEEK_API_KEY` 仅在内存中传入。

### 关键优先级规则

`@deepseek-ai/dsh-credentials-local` 按以下顺序读取凭据：
1. **`$DSH_HOME/.credentials.yaml`** *（最高优先级）*
2. 进程环境变量（`DEEPSEEK_API_KEY`）
3. 当前目录 `.env` / `$DSH_HOME/.env`

**一旦 `.credentials.yaml` 中已保存过密钥，终端传入的 `DEEPSEEK_API_KEY` 将被覆盖忽略。** 使用纯命令行传参前，请确保 `win-x64/data/`、`linux-x64/data/`、`mac-arm64/data/` 及 `data/` 目录下不存在 `.credentials.yaml`。

此外，通过环境变量传参还能直接避开 Linux/macOS 在 `exFAT` 上对 `.credentials.yaml` 校验 `0600` 权限失败的问题。

### 各系统终端命令

#### Linux / macOS（`bash` / `zsh`）— 单次运行（推荐）
环境变量仅作用于当前 `dsh` 子进程，不会残留到当前 Shell 中：
```sh
# 若开启 HISTCONTROL=ignorespace / HIST_IGNORE_SPACE，命令前加一个空格可避免密钥写入命令历史
 DEEPSEEK_API_KEY="sk-your-key" ./dsh.sh web
```
或运行单次命令行任务：
```sh
 DEEPSEEK_API_KEY="sk-your-key" ./dsh.sh headless "检查并修复 script.sh"
```
会话级设置（结束后务必清除）：
```sh
export DEEPSEEK_API_KEY="sk-your-key"
./dsh.sh web
unset DEEPSEEK_API_KEY
```

#### Windows PowerShell — 隔离进程或当前会话
独立子进程（退出后不保留在当前 PowerShell 窗口中）：
```powershell
powershell -NoProfile -Command '$env:DEEPSEEK_API_KEY="sk-your-key"; & "E:\dsh-portable\dsh.cmd" web'
```
或在当前会话设置并在使用后清理：
```powershell
$env:DEEPSEEK_API_KEY = "sk-your-key"
E:\dsh-portable\dsh.cmd web
Remove-Item Env:DEEPSEEK_API_KEY
```

#### Windows CMD
通过 `cmd /c` 隔离传递（任务结束后环境变量自动销毁）：
```bat
cmd /c "set DEEPSEEK_API_KEY=sk-your-key&& E:\dsh-portable\dsh.cmd web"
```
或在当前窗口设置并在完成后清空：
```bat
set "DEEPSEEK_API_KEY=sk-your-key"
E:\dsh-portable\dsh.cmd headless "检查日志文件"
set "DEEPSEEK_API_KEY="
```

---

## 数据存储、缓存与会话迁移

- **按系统隔离 vs 跨系统共享：** 默认各系统分别保存在 `<plat>/data`；若需在 Windows / macOS / Linux 之间共用同一套聊天记录，可在启动前设置 `DSH_SHARED_DATA=1`（数据统一保存在 `<U盘根目录>/data`）。
- **各类文件落盘位置：**
  - U 盘载体（`$DSH_HOME`）：压缩会话日志（`sessions/.../session.v4.jsonl.zstd`，约每 200 ms 批量落盘）、投影缓存（`storages/`，每 5 秒或 200 个事件刷新）、`logs/` 以及（若通过 UI 保存）.credentials.yaml。
  - 宿主本地缓存（`DSH_CACHE_HOME`，默认 `~/.cache/dsh-portable` 或 `%LOCALAPPDATA%\dsh-portable\cache`）：临时启动补丁 `carrier.patch.yml`（及载体只读时的备用日志）。
  - 宿主系统临时目录（`TMPDIR` / `%TEMP%`）：超过 `12 500` tokens 的超大工具输出溢出文件（`dsh-spill-*`）与 Windows 沙箱临时目录。
- **盘符或挂载路径变化（如 `E:` → `F:`）：** 启动器会自动执行 `tools/relink.mjs`，将**位于 U 盘内部项目**的历史会话自动迁移到新盘符或挂载点下（设置 `DSH_NO_RELINK=1` 可禁用）。

---

## 已知问题、限制与解决方法

### 1. Linux 下无法启动 `node`（`Permission denied` / `noexec`）
**原因：** 多数 Linux 发行版默认以 `noexec` 参数挂载 `exFAT` U 盘。

**解决：** 查看挂载点并重新挂载开启 `exec`：
```sh
mount | grep -F "$(pwd)"
sudo mount -o remount,exec /挂载点路径
```

### 2. Linux / macOS 报错 `.credentials.yaml is readable beyond its owner`
**原因：** `@deepseek-ai/dsh-credentials-local` 强制要求 `.credentials.yaml` 仅限所有者读写（`0600`），而 `exFAT` 不保存 POSIX 权限位（表现为 `0755`/`0777`），触发安全拒绝。

**解决：** 删除 U 盘上的 `.credentials.yaml`，改用上文终端环境变量 `DEEPSEEK_API_KEY` 传入（或在 Linux 挂载 exFAT 时指定 `fmask=0077,dmask=0077`）。

### 3. 命令行传入的 `DEEPSEEK_API_KEY` 不生效
**原因：** 便携目录 `$DSH_HOME/.credentials.yaml` 已存在旧密钥并覆盖环境变量。

**解决：** 删除对应 `<plat>/data/.credentials.yaml` 或 `data/.credentials.yaml`。

### 4. macOS Gatekeeper 拦截未签名 `node` 二进制
**原因：** 浏览器下载的压缩包会带有 `com.apple.quarantine` 隔离属性。

**解决：** 递归移除隔离标记：
```sh
xattr -dr com.apple.quarantine /path/to/dsh-portable
```

### 5. Linux 报错 `SANDBOX_UNAVAILABLE`
**原因：** 终端工具在无沙箱保护时默认拒绝执行。便携包内置 `landlock-run`（需要 Linux 内核 `>= 5.13`）并支持 `bubblewrap`（`bwrap`）；旧内核（`< 5.13`）或禁用 Landlock 且未安装 `bwrap` 的容器会阻断命令执行。

**解决：** 安装 `bubblewrap`（`bwrap`）或在启用 Landlock 的 `>= 5.13` 内核环境下运行。

### 6. Windows 在 exFAT 盘工作目录中触发 `SANDBOX_PREPARATION_FAILED`
**原因：** Windows 沙箱（`windows-acl`）依赖 NTFS 访问控制列表（ACL）授予受限令牌写权限，而 `exFAT` 不支持 NTFS ACL。

**解决：** 便携套件本身可放在 `exFAT` U 盘上，但需要代理修改的项目工作目录请打开宿主机本地 **NTFS** 磁盘（如 `C:\...`、`D:\...`）。

### 7. 更换盘符（`E:` → `F:`）后 Web UI 中未匹配到子目录会话
**原因：** `tools/relink.mjs` 启动时按当前工作目录（`cwd`）匹配 U 盘项目；直接双击 `dsh.cmd` 时 `cwd` 为 U 盘根目录，因此对 `E:\projects\demo` 这类子目录内新建的 Web 会话不会自动重链接。

**解决：** 从对应 U 盘子目录中启动 `dsh.cmd`/`dsh.sh`，或手动执行一次：
```sh
node tools/relink.mjs --sessions win-x64/data/sessions --cwd "F:\projects\demo" --carrier "F:"
```
*（原本保存在另一台电脑本地磁盘路径下的项目会话无法跨电脑自动映射。）*

### 8. 报错 `profile "tui" does not exist`
**原因：** 当前 `@deepseek-ai/dsh` 发行版内置配置模板包含 `web`、`headless`、`acp`、`sdk`、`sdk-minimal`，不含 `tui`。

**解决：** 使用 `web` 或 `headless "任务内容"`。

### 9. `robocopy` 报错 `ERROR 1392`、`node.exe is not compatible`（错误 216）、卡顿或会话损坏
**原因：**
- 当使用 `/MT:8` 向低速/劣质 U 盘（USB 2.0 或扩容盘）长时间并发写入导致主控掉盘、`exFAT` 损坏（或源盘本身存在坏道）时，`robocopy` 会报 `ERROR 1392 (0x00000570) — The file or directory is corrupted and unreadable`。随后损坏的 `win-x64\node\node.exe` 会触发 Windows 提示 `This version of ...\node.exe is not compatible with the version of Windows you're running`。
- 此外，若在 **32 位（`x86`）Windows 10** 或 **Windows 10 ARM64**（仅 Windows 11 支持 x64 模拟）上运行 64 位 `win-x64\node\node.exe`，同样会直接触发错误 216。
- `exFAT` 没有文件系统日志，写入中途直接拔盘会损坏 `sessions/` 会话记录。

**解决：**
1. 先直接在本地 SSD 解压目录测试（`C:\Temp\dsh-portable\win-x64\node\node.exe -v` 与 `dsh-doctor.cmd --deep`）。
2. 确认当前系统为 64 位 x64（PowerShell 中 `[Environment]::Is64BitOperatingSystem` 为 `True`）。
3. 运行 `chkdsk E: /f` 修复，或更换持续写入 `>= 15–20 MB/s` 的可靠 USB 3.0+ U 盘，直连电脑主板 USB 口并**去掉 `/MT:8`** 单线程复制（`/E /R:2 /W:2 /NP /LOG:C:\Temp\dsh-copy.log`）。
4. 拔盘前**务必**使用系统「安全弹出」，并可用 `dsh-doctor --deep` 测试实际持久化写入速度。

---

## 构建器 CLI 参数与测试

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--dest <dir>` | — | 输出目录 *（必填）* |
| `--out <path>` | `<dest>/../dsh-portable-<ver>.tar.gz` | 打包输出路径（`.tar.gz` 或 `.zip`） |
| `--dsh-version <ver>` | `latest` | `@deepseek-ai/dsh` 版本号或 npm tag |
| `--node-version <ver>` | 按 `engines.node` 解析 | 指定 Node.js 版本（如 `26.13.1`） |
| `--targets <list>` | `all`（`win-x64,linux-x64,mac-arm64`） | 逗号分隔目标平台（另支持 `mac-x64`、`linux-arm64`、`win-arm64`） |
| `--layout <mode>` | `shared` | `shared`（共用 `app/`）或 `isolated`（`<plat>/app/` 独立副本） |
| `--no-npm` | `false` | 从 `<plat>/node` 移除 `npm`/`npx`（节省约 36 MiB；默认保留） |
| `--no-pack` | `false` | 仅生成目录，不打包压缩 |
| `--smoke` | `false` | 运行 `dsh --version`、`dsh web --dump-config` 与 `portable-doctor --deep` 冒烟校验 |
| `--cache <dir>` | `~/.cache/dsh-portable-builder` | Node 安装包与 npm tarball 本地缓存目录 |

运行单元测试与启动器测试：
```sh
npm test
```

---

## 许可证

采用 [MIT License](LICENSE) 开源。

本仓库为 **DeepSeek Harness 便携版的非官方构建工具**。
