---
name: cskh-sourcing-linkedin
description: 已确认招聘寻访需求的兼容入口，将 SourcingRequest 转交统一 cskh-linkedin 任务流程，保留原始画像与条件。
---

# LinkedIn 招聘兼容入口

列表初筛不打开主页。获准采集履历后默认后台执行，主页、经历详情、教育详情各访问一次。经历保留已加载条目，教育在同页等稳定。未核全标 partial，未观察到不能判空。默认跳过 Skills。仅在用户明确允许前台完整采集或另行确认后传 `--window foreground`，不得自动切前台或补读。


实际在 LinkedIn 搜人或搜公司前，准备全部完成后，在当前对话单独展示[搜索执行确认表](../cskh-linkedin/references/search-brief.md)，用户确认该表后才可搜索。JBF 的确认仅用于岗位画像。专项直达、验证实测与接手已有任务同样适用。

普通 LinkedIn 寻访若含学历硬条件，在确认表中列明入围者的教育详情读取范围和预算；交接时沿用[教育读取与交接](../cskh-linkedin/SKILL.md#教育读取与交接)，使用 `profile-education` 核验。

这是招聘兼容入口，复用统一任务和固定搜索命令，不沿用客户临时批跑脚本。

1. 恢复用户已确认的 SourcingRequest、persona、searchParameters、channelPlans，不重新要求已经完成的确认。未确认的关键条件先明确，不伪造 confirmed。
2. 直接进入[寻访执行](../cskh-linkedin/SKILL.md#寻访执行)，跳过入口分发。以下导入步骤沿用同一个任务与计划。
3. 模型将原请求映射为 people_discovery 任务，逐项保留硬条件与偏好、目标数量、证据口径，原始请求一并保存。不能从一个案例固化行业、地点、数量或关键词。
4. 从本目录执行 `node scripts/opencli.mjs hunter-linkedin task-import-sourcing --input input.json -f json`。输入包括 directory、confirmed:true、sourcing_request、task、mapping_note。confirmed 只能来自用户已有确认。
5. 普通单组或多组搜索使用 [search-plan 固定入口](../cskh-linkedin/references/search-plan-command.md)，仅生成 JSON 参数；后续使用 task-status、task-assess、task-report，其他原子操作使用 task-execute。平台操作按实际可用能力选择；不默认强制 X-Ray。未接入的 Recruiter/X-Ray 明确标为不支持，不能悄悄换条件。
6. 输出人员表格、证据及具体缺口；初选不等于最终符合。平台原有执行器和全局工具不修改。

## OpenCLI 统一入口

客户调用统一通过 `node scripts/opencli.mjs hunter-linkedin <command> --input input.json -f json` 调用；SalesNav命令加 `salesnav-` 前缀。先确认插件已安装并检查 `--help`；安装未完成时不得声称命令已可用。账号绑定仍来自输入文件，不能以全局Profile选项覆盖。安装与字段规则见 `../../docs/OPENCLI_PLUGIN.md`。内部 Node 入口仅供开发诊断，客户任务不要直接调用。


## 安装后调用

从本 Skill 目录运行 `node scripts/opencli.mjs hunter-linkedin --help`，可查看全部命令。该入口使用产品自带的固定运行时；不要改用其他全局安装版本。Sales Navigator 需要当前账号实际具备权限，普通 LinkedIn 不需要订阅 Sales Navigator。

200 人审阅沿用 [搜索执行确认表](../cskh-linkedin/references/search-brief.md) 的授权渠道、首批校准、跨批进度和账号暂停规则。
