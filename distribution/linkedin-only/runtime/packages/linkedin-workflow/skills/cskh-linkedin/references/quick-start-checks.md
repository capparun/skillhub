# 第一次使用猎策 LinkedIn

Windows 固定入口自动复用已有桥接；缺服务时在当前命令内启动普通子进程，命令结束清理自己启动的桥接。无需 MCP、计划任务或外部窗口。多组任务的子命令复用本任务桥接。账号仍须实时核对；宿主拒绝立即停止，不换工具或调整安全策略。

默认按[验证入口](../../cskh-linkedin-verify/SKILL.md)运行一次固定自检。默认不访问平台。用户明确要求实测本人资料才使用 --live，不重复运行默认检查。搜索、联系渠道演练与 Sales Navigator 权限核验均为独立专项。

## Agent 执行要点

- 第 1 项从本 Skill 目录运行 `node scripts/opencli.mjs hunter-linkedin capability-catalog --command "linkedin profile-read" -f json`。核对成功回执中的命令名和 `profile-url` 参数。若入口或安装回执缺失，报告具体错误并转安装诊断。
- 第 2 项用 [本地模拟输入](quick-start-contact.json)。从本 Skill 目录调用 `node scripts/opencli.mjs hunter-linkedin outreach-plan references/quick-start-contact.json --output "<本次工作区的新文件绝对路径>" -f json`。将占位符替换为真实的新文件路径。核对输出文件中的 `primaryChannel=linkedin_message` 和 `executionAllowed=false`。样例链接仅用作本地标识。
- 第 3、4 项走普通 LinkedIn。执行前按统一入口核对已选账号。沿用已确认的范围，从本次结果自动选取首位具名且有实际主页链接的人，不要求用户复制链接或再次选人。匿名引用不得拼接为主页。只读搜索列表，按 [搜索结果口径](search-result-contract.md) 汇报；第 4 项可用用户已有的精确主页链接独立执行。
- 第 5 项按同包 Sales Navigator Skill 的账号检查契约执行。用户未选择该专项时跳过。
- 遇到验证、受限、账号不符或未知执行结果，记录停止位置并按 [恢复说明](recovery.md) 处理。本地用例与真实账号用例分别标注“通过／部分完成／受阻／未执行”。

### 环境状态处理

Windows 固定入口自动复用已有桥接；缺服务时在当前命令内启动普通子进程，命令结束清理自己启动的桥接。无需 MCP、计划任务或外部窗口。多组任务的子命令复用本任务桥接。账号仍须实时核对；宿主拒绝立即停止，不换工具或调整安全策略。

严格验收：用户指定异常即停时，优先执行该约束；任何命令失败、安装中断或环境未就绪即结束本轮，不继续 recovery、交叉探测或另建目录重装。仅整理已有日志。Doctor 默认 `check_scope=installation`，不代表平台可用；业务就绪以本次固定命令内检查为准；只读 `--linkedin-runtime` 是时间点快照，不能要求已结束的任务保持桥接。账号仍须单独核验。`host_permission=not_checked` 不是宿主拒绝，只有实际拒绝证据才可报告拦截。


已取得宿主 Program Blacklist 拒绝证据时，不再安排相同启动验收，不改为外部终端、其他shell或等价接口来避开拒绝；等待宿主明确支持的安装路径或管理员许可。`host_policy_blocked` 与仅有 `EPERM` 的 `startup_permission_denied` 分开报告，不把权限问题包装成下载/安装重试。

日常使用直接执行固定 CLI。命令结束后 daemon 未运行是正常状态，不提示用户保活、配置 MCP 或打开终端。

## 桥接留证
固定入口在 stderr 输出 JSON 行 `event=bridge_lifecycle`：`phase=ready/finished`、`action=start/reuse/none`、`started`、`pid`、`cleanup`。stdout 仍为原业务回执。以 finished 的 `cleanup=owned_child_stopped` 判断本次子进程已退出，`not_owned` 表示未清理复用的进程；失败按原停止规则处理。`outcome=callback_returned` 只说明命令函数已返回，业务成功仍须核对 stdout 与退出码；没有 finished 不能推断清理成功。不得只凭 daemon 两个时间点状态推断冷启动。教育结束日期不能证明学位已取得，需明确毕业或获授证据。
