---
name: cskh-linkedin-verify
description: 验证猎策 LinkedIn 安装和首次使用，支持“测试 LinkedIn 读取”和“只读自检”。用户说“验证 LinkedIn”“检查 LinkedIn 安装”“试试 LinkedIn 能不能用”时使用，也支持手动点名。本入口用于试用和自检，具体岗位寻访交给寻访 Skill。
---

# 验证 LinkedIn

从本 Skill 目录运行一条固定命令，不生成临时脚本，不另跑 profile list。桥接异常时按[环境检查说明](../cskh-linkedin/references/quick-start-checks.md)解释原因，当前轮次停止，不自行恢复。

- “验证 LinkedIn”或“检查安装”用 `node scripts/smoke.mjs`。检查四条命令的只读契约与桥接连接，不访问平台。仅代表入口和连接正常。
- “测试 LinkedIn 读取，用我自己的主页”用 `node scripts/smoke.mjs --live`。只在用户明确要求真实自测时执行。已指定 Profile 则追加 `--profile <ID>`。多个连接未指定时只请用户从 choices 选一次。身份初始化可能打开本人主页，随后后台串行核对本人主页、经历及教育，每项一次，单项最多90秒，总计最多4分钟。默认不搜索、不读消息、不邀请、不保存。
- 按 steps 汇报每项状态、条数、覆盖范围、耗时和总耗时。明确空态可通过，但未验证有内容时的解析。未运行的步骤标未执行。失败按 reason 停止，不自动重试、切账号或切前台。

实际在 LinkedIn 搜人或搜公司前，准备全部完成后，在当前对话单独展示[搜索执行确认表](../cskh-linkedin/references/search-brief.md)，用户确认该表后才可搜索。JBF 的确认仅用于岗位画像。专项直达、验证实测与接手已有任务同样适用。

## 严格验收（异常即停）
用户要求“遇到问题立即停止”时，任一步报错、超时、中断安装、环境未就绪或证据不符，就结束本轮并保留已有日志。不得另建目录重装、切换入口交叉探测、换工具重试或执行恢复。只整理已有证据，后续步骤标为未执行，等待新的明确指令。多个正常已连接账号的选择和计划确认不属于异常。

Doctor 默认只证明安装完整性：查看 `check_scope`、`installation_ok` 与独立的 `runtime_ready`；`runtime_ready=null` 是未检查。业务前置以固定 CLI 当前命令内的就绪检查为准；`--linkedin-runtime` 仅为当前时间点快照，不要求任务结束后仍常驻。桥接可用仍不等于账号已核验。恢复方案的 `if_blocked_by_host` 是条件指引；未有实际拒绝日志时不得声称宿主拦截。
