---
name: cskh-update
description: |
  检查或更新已安装的猎策能力。用户说“更新猎策”“升级猎策”“检查猎策更新”
  或询问猎策是否有新版本时使用。通过安装器登记的真实路径调用官方更新器。
type: skill
version: 1.1.1
status: ready
disable: false
---

# cskh-update：猎策更新

本 Skill 只负责识别更新意图并调用安装时登记的 Hunter 更新器。下载、版本比较、完整性校验、备份、覆盖安装、Doctor 和失败回滚均由官方更新器或官方安装引导处理，不在 Skill 中重复实现。

## 执行

先定位本 `SKILL.md` 所在目录。

先识别当前操作系统。**Windows 上不得探测或调用 Bash、Git Bash、WSL，也不得先运行 Bash 再降级 PowerShell。** `run-update.mjs` 是跨平台 Node 脚本，应通过宿主的直接进程执行能力启动；宿主只能使用终端时，Windows 明确选择 PowerShell，并直接运行 `node`。不要把下列 Node 命令包装为 `bash -lc`、`.sh` 或其他 Bash 调用。

- 用户明确说“更新猎策”或“升级猎策”时，直接执行，不再二次询问：

  ```text
  node "<本 Skill 目录>/scripts/run-update.mjs" --json
  ```

- 用户只问“检查猎策更新”“猎策有新版本吗”时，只检查，不安装：

  ```text
  node "<本 Skill 目录>/scripts/run-update.mjs" --json --check
  ```

Windows PowerShell 中可直接执行 `& node "<本 Skill 目录>/scripts/run-update.mjs" --json`（检查模式追加 `--check`）。必须等待命令结束，并根据真实退出状态回复。不要猜测 `~/.hunter`、项目 `.hunter` 或其他安装路径；脚本会读取安装器写入本 Skill 的路径指针。

## 早期版本恢复

如果 `run-update.mjs` 报告安装路径指针、安装回执或更新器缺失，报告缺失项和已知安装路径，不猜路径、不直接重装。先对照本地产品版本与官方版本；正式渠道更旧时必须保留当前候选版本，不能降级修复。

`.hunter-installation.json` 的三个字段 schemaVersion/product/stateRoot 是正常的定位指针；分发站地址属于 stateRoot/installations/<product>.json 中的完整回执。不要因指针没有 serverUrl 就认定损坏。候选安装省略 --server 时新版安装器保留旧回执来源；旧回执缺来源时，新更新器可读取同安装包 distribution.json 的 updateServerUrl。检查模式不改回执。旧更新器无法恢复时，使用明确版本和哈希的修复候选包，不能走较旧正式版覆盖安装。

若宿主加载了 .old-* 备份 Skill，不把它当作当前版本证据。报告实际加载路径与正式目录差异；不要删除备份或修改源码。2.1.26 起安装器将暂存、备份、失败副本放到 skills 同级 .hunter-skill-backups；成功安装后仅归档本产品、名称匹配的旧 .old-* 目录，不删除它们。安装完成后新建宿主会话验证实际加载路径，不能只归因宿主。

- 用户只是“检查更新”：按系统执行以下只读请求，只报告响应中的线上最新版本；由于本地回执缺失，明确说明无法可靠比较本地版本，不得安装。

  macOS / Linux：

  ```bash
  curl --proto '=https' --tlsv1.2 --fail --silent --show-error \
    'https://hunterskill.zeabur.app/api/releases/latest?product=soho-sourcing'
  ```

  Windows PowerShell：

  ```powershell
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-RestMethod 'https://hunterskill.zeabur.app/api/releases/latest?product=soho-sourcing' -MaximumRedirection 0
  ```

- 用户明确要求“更新/升级”：先识别操作系统，再执行对应的官方引导，不再二次确认：

  macOS / Linux：

  ```bash
  HUNTER_UPDATE_TMP="$(mktemp -d)" || exit 1
  curl --proto '=https' --tlsv1.2 --fail --silent --show-error \
    https://hunterskill.zeabur.app/install.sh \
    --output "$HUNTER_UPDATE_TMP/install.sh" || exit 1
  bash "$HUNTER_UPDATE_TMP/install.sh" soho-sourcing
  HUNTER_UPDATE_STATUS=$?
  rm "$HUNTER_UPDATE_TMP/install.sh"
  rmdir "$HUNTER_UPDATE_TMP"
  exit $HUNTER_UPDATE_STATUS
  ```

  Windows PowerShell：

  ```powershell
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $script = Join-Path $env:TEMP ('hunter-install-' + [guid]::NewGuid() + '.ps1')
  try {
    Invoke-WebRequest 'https://hunterskill.zeabur.app/install.ps1' -MaximumRedirection 0 -OutFile $script
    & $script -Product 'soho-sourcing'
    if ($LASTEXITCODE -ne 0) { throw "猎策安装引导失败，退出码：$LASTEXITCODE" }
  } finally {
    Remove-Item $script -Force -ErrorAction SilentlyContinue
  }
  ```

必须使用 HTTPS 官方域名；引导脚本请求不得跟随重定向，也不得跳过安装引导内的 SHA-256 校验和 Doctor。线上请求失败时停止并报告真实错误；不要退回到手工复制 Skill 文件。

## 回复

- 更新成功：说明旧版本、新版本和 Doctor 是否通过。
- 已是最新版：说明当前真实版本，无需更新。
- 只检查且发现新版：说明当前版本和最新版本，并等待用户明确要求更新。
- 失败：简述真实原因；不得声称已更新，也不要绕过校验或 Doctor。

更新完成后，提醒用户新建对话或重载 Agent，使新版 Skill 生效。

## 多目录升级
升级必须沿用产品回执中的全部skillTargets。新版安装器支持重复`--skills-dir <path>`；也可在正确stateRoot下省略该参数，由回执恢复完整集合。仅传一个目录而原回执包含多个会报installation_scope_change，此时停止，不用--force绕过，也不改回执。不要依赖当前Agent环境或解压目录猜目标。新更新器将完整集合传给安装和Doctor。旧版本更新器尚不具备此修复，需要通过候选验收指定的新版安装器完成首次升级。

## Windows 目录替换失败（2.1.27）

安装器先对新建空目录做移动预检（不移动正式 Skill），Windows EPERM/EACCES/EBUSY 最多尝试5次，等待200/600/1200/2000毫秒，仅在源仍存在且目标明确不存在时重试。属于一次安装内部的有界重试，不是再次启动整轮安装。持续失败时保持错误退出、完整回滚，并记录 renameDiagnostic（路径、代码、errno、syscall、attempt、目录状态）及每阶段耗时。预检通过不等于正式目录未被占用。

遇到持续失败：不强制覆盖、不删目录、不终止宿主或杀毒软件、不自动再次运行安装。提交 installation-logs 和回滚结果。若由用户安排关闭 WorkBuddy/编辑器后从独立 PowerShell 复验，应另行确认；不直接断言是宿主占用。旧版本仍可使用的条件是回执、运行时及全部正式 Skill 已核对恢复。

读取命令返回的一条 JSON，在对话中用中文报告状态和版本。ok=false 时报告 stage 和 logPath，按 UTF-8 读取日志。current 为已是最新版，local_newer 为保留本地较新版本，update_available 为有新版，updated 为升级完成。旧入口首次升级仍可能显示乱码，按退出码、回执和 Doctor 核验。
