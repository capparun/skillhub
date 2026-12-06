---
name: cskh-linkedin-verify
description: 验证猎策 LinkedIn 安装和首次使用。用户说“验证 LinkedIn”“检查 LinkedIn 安装”“试试 LinkedIn 能不能用”时使用，也支持手动点名。本入口用于试用和自检，具体岗位寻访交给寻访 Skill。
---

# 验证 LinkedIn

环境检查与恢复统一遵循[新手验证步骤](../cskh-linkedin/references/quick-start-checks.md)，不在本入口另写启动流程。通过固定入口的 `profile list` 检查已连接 Profile。入口在当前命令内按需启动桥接并自动清理，健康桥接直接复用；无需计划任务、MCP 或外部窗口。宿主拒绝立即停止，不重复申请已有授权、不绕过限制。

实际在 LinkedIn 搜人或搜公司前，准备全部完成后，在当前对话单独展示[搜索执行确认表](../cskh-linkedin/references/search-brief.md)，用户确认该表后才可搜索。JBF 的确认仅用于岗位画像。专项直达、验证实测与接手已有任务同样适用。

遵循[新手验证步骤](../cskh-linkedin/references/quick-start-checks.md)。从同一安装目录下的 `cskh-linkedin` 执行步骤中的命令，该目录提供运行入口和样例。

先自动检查本地命令和联系渠道演练。只验安装时直接汇报。用户想实测时，把账号、搜索条件、数量和时长放进一次确认；用第一位有姓名和主页链接的结果检查详情。最后列出每项实际结果及下一步。

## 严格验收（异常即停）
用户要求“遇到问题立即停止”时，任一步报错、超时、中断安装、环境未就绪或证据不符，就结束本轮并保留已有日志。不得另建目录重装、切换入口交叉探测、换工具重试或执行恢复。只整理已有证据，后续步骤标为未执行，等待新的明确指令。多个正常已连接账号的选择和计划确认不属于异常。

Doctor 默认只证明安装完整性：查看 `check_scope`、`installation_ok` 与独立的 `runtime_ready`；`runtime_ready=null` 是未检查。业务前置以固定 CLI 当前命令内的就绪检查为准；`--linkedin-runtime` 仅为当前时间点快照，不要求任务结束后仍常驻。桥接可用仍不等于账号已核验。恢复方案的 `if_blocked_by_host` 是条件指引；未有实际拒绝日志时不得声称宿主拦截。
