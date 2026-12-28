---
name: cskh-linkedin
description: 猎策 LinkedIn 渠道入口。用户点名 LinkedIn、Sales Navigator 或本轮已确认使用该渠道时适用。按用户目标分发安装验证、岗位画像、完整寻访、普通人员查询、Sales Navigator 筛选、联系渠道和产品升级。
---

# LinkedIn 统一入口

列表初筛不打开主页。获准采集履历后默认后台执行，主页、经历详情、教育详情各访问一次。经历保留已加载条目，教育在同页等稳定。未核全标 partial，未观察到不能判空。默认跳过 Skills。仅在用户明确允许前台完整采集或另行确认后传 `--window foreground`，不得自动切前台或补读。
若仅主页教育摘要待加载，且同人教育详情稳定、逐条同页证据及数量核对通过，交付汇总可返回 `homepage_resolution=education_detail_verified`。保留主页原始状态和各栏目 coverage，`collection_status=ok` 不代表平台所有栏目已核全。无需为摘要再次打开主页。

批量读取时，教育详情未渲染或解析不全，保留 partial 并继续下一人，结束时汇总 education_incomplete。education_text_source 为 homepage_summary 时只引用主页摘要，不当作详情核验。遇验证、限制或执行结果未知立即停止。超时先看 stderr 的 adapter_session_diagnostic 或检查点 session_diagnostic。必要时只读运行 `node scripts/opencli.mjs --profile <已绑定ID> browser session list --surface adapter`。空会话不能证明命令成功、失败或可解锁。


### 连续只读任务

账号、范围和操作都已确认，且用户允许访问人员搜索页核验身份时，优先用一次 `node scripts/opencli.mjs read-task --input task.json`。任务内核对指定连接和账号，再执行一次普通搜索或一批已授权的履历读取。无需在外面重复执行 profile list 或 identity-check。只共享桥接，原有锁、暂停、预算、检查点和结果完整性规则继续生效。最终 stdout 沿用对应业务命令，stderr 含 task_bridge_lifecycle 和各命令事件。结果未知先核账，不切回单条重试。

task.json 示例，所有示例值替换为本轮已确认的值，output 使用绝对路径。只有确认后才写 confirmed=true。
```json
{"confirmed":true,"profile":"CONTEXT_ID","expected_public_id":"account-slug","identity_target":"https://www.linkedin.com/search/results/people/","operation":"profile-read-batch","input":{"profile_urls":["https://www.linkedin.com/in/example/"],"limit":1,"output":"/absolute/new-output"}}
```
搜索时 operation 改为 search-plan，input 为[已确认搜索方案](references/search-plan-command.md)完整 JSON，内外 Profile 必须一致，expected_profile_url 必须是 https://www.linkedin.com/in/ 加 expected_public_id 和结尾斜杠。需先看列表再选人时，返回列表后结束任务，绝不自动打开候选人。账号未确定、未授权搜索页、只需单项操作或已核验时沿用原独立入口。仅本地检查用 `node scripts/opencli.mjs read-task --check CONTEXT_ID`，不访问平台，不验证登录。

Windows 固定入口自动复用已有桥接；缺服务时在当前命令内启动普通子进程，命令结束清理自己启动的桥接。无需 MCP、计划任务或外部窗口。多组任务的子命令复用本任务桥接。账号仍须实时核对；宿主拒绝立即停止，不换工具或调整安全策略。

实际在 LinkedIn 搜人或搜公司前，准备全部完成后，在当前对话单独展示[搜索执行确认表](references/search-brief.md)，用户确认该表后才可搜索。JBF 的确认仅用于岗位画像。专项直达、验证实测与接手已有任务同样适用。

普通 LinkedIn 寻访先用搜索列表初筛。学历为硬条件时，在搜索确认表列出拟核验人数、教育详情访问和预算。仅对进入核验范围的人调用 `hunter-linkedin profile-education`（已有任务可用 `person.education`）；已取得的同人教育详情回执可复用。学历结论依据详情条目及同页原文。普通主页 `profile-read.education` 仅作可见摘要。未读详情记“未评估”，超时或未渲染记“待核实”，仅明确空态可记“页面未列教育经历”。

## 按用户目标选择入口

下表以渠道已确定为前提。仅说“帮我找人”且对象不明时，先问想找哪类人；明确招聘岗位但渠道未定时，交给通用寻访 cskh-sourcing 制定计划。用户点名专项 Skill 时直接使用该专项。收到招聘兼容入口交回的已确认请求时，直接进入下方“寻访执行”，跳过分发。其余请求按下表选择一次，沿用已知账号、条件和预算。

| 用户意图（示例） | 入口与第一步 |
|---|---|
| 看看 LinkedIn 装好了没、测试本人资料读取 | [安装验证](../cskh-linkedin-verify/SKILL.md)。默认检查命令与桥接。明确要求本人只读实测时走 smoke.mjs --live。 |
| 帮我理清这个岗位该找什么人 | [岗位画像](../cskh-align/SKILL.md)。整理已知条件，只补关键缺口。 |
| 按这个岗位在 LinkedIn 给我找一批人 | [完整寻访](../cskh-sourcing/SKILL.md)。复用画像，按 LinkedIn 渠道交接。搜索前列出关键词、筛选、人数范围和预计时长，等确认。 |
| 搜一下这个人 | 使用本入口普通人员查询。有主页直接按链接读取，有姓名按姓名查询；对象不明时只询问对象。平台操作沿用账号和预算确认要求。 |
| 用 Sales Navigator 按公司规模筛选 | [高级筛选](../cskh-linkedin-salesnav/SKILL.md)。沿用规模区间，缺少时询问。 |
| 这些人怎么联系？ | [触达](../cskh-outreach/SKILL.md)。依据关系给出渠道建议，发送须另有明确授权。 |
| 升级猎策 LinkedIn | [更新](../cskh-update/SKILL.md)。按正式安装指针先检查版本。 |

## 寻访执行

普通人员搜索或接手旧批跑脚本前，先读 [搜索结果口径与升级接班](references/search-result-contract.md)。旧成功判据不能直接沿用；具名名单、待解析引用和列表覆盖分开统计。

安装后第一件事：读 [LinkedIn 能力全景](references/capabilities-map.md)（86 个已注册命令的分组、用途、前置条件、副作用与"该用哪个"的选择关系），再按 [能力发现与自由编排](references/capability-use.md) 选择独立操作或任务编排。不要凭命令名猜测用途，也不要把"命令存在"当成"当前账号可用"。

需要参数时只查单条：`node scripts/opencli.mjs hunter-linkedin capability-catalog --command "linkedin profile-read" -f json`；需要全量精简清单用 `--summary -f json`（86 行、约 15KB，含层级与读写属性），不要一次拉全量契约。以下任务流程适用于需要记录和恢复的多步任务，不是单个操作的强制前置。

从此 Skill 目录运行 `node scripts/opencli.mjs hunter-linkedin capabilities -f json`。命令输入使用本地 JSON 文件，详细契约见 ../../docs/LINKEDIN_GATEWAY.md。

1. 恢复用户已经确认的需求，输出 task_id、intent、criteria（required/preferred）、target（count、candidates/qualified），保存任务文件并运行 task-validate。行业、国家、人数、估算依据都是任务数据，不能固化规则。已有确认的 SourcingRequest 保留原文作为任务附件，模型逐项映射并记录；不强制重复 Align。
2. 模型基于平台能力提出 provider、operation、account、input。用 plan 验证，不发生浏览器操作。没有支持的字段不静默删除；不将未知权限当未订阅。公司高级筛选优先评估 SalesNav，人员任务按实际需要选择。
3. execute 执行。必须明确 Profile、站内完整姓名及个人主页 URL。普通 LinkedIn 的运行时绑定由产品入口自动完成，Agent 不设置内部入口环境变量。每次普通调用先核验身份，暂不缓存；SalesNav 复用原执行上下文和批处理机制。
4. 工具 completed 仅表示操作返回，不表示任务达标。业务判断由模型分别保存 evidence、assessment、gap；unknown 不能计为符合。估算须有依据，平台关联人数不是实际工资册人数。
5. 逐查询记录条件、总数原文、读取覆盖、去重数、游标和停止原因。依据结果数量和证据决定续页、拆分或补证；达到单批上限不是任务完成。恢复使用原 provider/account/cursor，不跨平台转译游标。
6. 账号/验证/限流/未知派发故障停止依赖操作；局部选项错误挂起该项。不得自动跨渠道绕过限制。普通入口共享 SalesNav profile 锁，但绕过统一入口的旧普通 CLI 不受此锁约束，禁止并发使用。
7. 最终交付人可读 HTML 表格和 CSV，机器 JSON 仅供追溯。复用 SalesNav export，保持来源时间、判断理由、具体缺口、实际/目标数量及剩余范围。PDF 为独立步骤。

旧 cskh-linkedin-salesnav 入口保留。招聘兼容入口使用此统一流程；Recruiter、X-Ray 暂不接入执行网关，不宣称已覆盖。安装、真实跨路由端到端验收与发布分别记录。禁止发送消息、邀请或保存名单。

## 能力索引与维护入口

按用户需求选择能力、核对输入输出或更新本 Skill 时，先查 [能力使用与 Skill 维护手册](../../docs/ATOMIC_CAPABILITIES.md)。按稳定的 P/T 编号引用相关能力；参数定义以代码为准，验证范围以实际回执为准，不复制整张筛选表到本 Skill。

## 普通搜索固定入口

顾问按可用人数寻访且未限定人脉时，优先提议一度、二度补充，按 [有效人数目标](references/search-plan-command.md) 设置 target_valid。只执行已确认的筛选组，按 effective_results 交付。明确指定人脉或要求不限人脉时保留原条件。

单关键词和常见多组关键词搜索，按[固定搜索入口](references/search-plan-command.md)使用 `search-plan --input search.json`，不临时生成浏览器采集或批跑 JS；先完成搜索方案确认。JSON 是任务参数，产品自带 .mjs 是固定入口，两者不属于临时编码。

## 可选的任务记录与恢复流程

普通单组或多组搜索由 search-plan 自动准备新任务账本，无需先 task-create。其他多步任务需要持久记录与恢复时，以 task-create 保存任务（directory 指向授权项目的私有结果目录）。使用 task-execute 执行平台请求，每次稳定 operation_id 关联本轮计划。重复ID只能取回原回执；改变参数需新操作ID。未知派发结果先核对，不换ID绕过重跑保护。

task-status 恢复账本和实体观察；按覆盖决定下一步。用 task-assess 保存模型评估，qualified 必须逐硬条件提供关联该实体观察的 operation_id、来源和解释。新条件新任务，不沿用旧评估。最后 task-report 导出 HTML 和普通表格 CSV，核对实际/目标数量与报告内容。

全部流程均可用合成回执测试，但报告必须声明合成；不能据此声称真实平台已验收。当前仍需模型判断证据语义、额外覆盖条件和终止理由。

## 从公司继续找人

用户需要在公司名单中寻找角色时，选定父任务中的公司key，调用 task-company-people 创建关联的 people_discovery 子任务，保存公司观察及父任务版本。人员目标条件由本次需求决定，不照搬公司规模等条件。不把公司名称当成已验证平台筛选值；先解析并核对选项，再执行人员查询。汇报时按来源公司组织名单，不把“查询限定该公司”冒充已核实当前任职详情。

## 完成状态和局部失败

交付后 task-status 返回该报告状态；新资料或评估使旧交付失效，回到 in_progress。task-resolve 仅用于已用同平台同操作成功替代的局部参数失败，必须说明替代为何满足原意。原错误保留。未知派发、账号或平台限制不能关闭为成功，不更换操作ID绕过。

### 减少重复平台操作

任务入口会自动沿用同任务最新且有效的 SalesNav 账号上下文，底层仍核验身份和连接。筛选、搜索、详情首次隐式完整检查成功后，也会产出短期上下文供后续 task-execute 自动沿用；无需先额外调用 account.inspect。跨命令仍新核验连接和自身主页，不把诊断缓存描述为持续浏览器会话。无需每步手动先执行 account.inspect；账号切换、上下文失效或明确阻塞时按回执处理，不连续刷新重试。已知的一组公司/人员详情优先用受控 operations.batch；需要先观察结果才能决定的下一步保持分步执行。不要把浏览器会话复用与本地回执重放混为一谈。

报告必须区分“未评估”与“证据不足”：未读详情或尚未作模型判断时保持未评估，不人为补一个证据不足结论。两者都不计入达标数。

### 完成与预算契约

需要读完已观察查询时显式设置coverage.mode=all_observed_queries；只要求达标数量可用默认target_only，仍披露未读范围。不要把查询窗口完整称市场全量。budgets可用max_operations/max_pages/max_detail_reads/max_elapsed_seconds；页数与详情按请求保守预留，时间自创建计，重放不消耗，失败不返还。普通 LinkedIn 列表搜索支持任务页预算，执行请求须明确 max_pages；失败调用仍计入已预留预算；上游success:false即阻塞，linkedin_sales_pitch不能误称账号未订阅或通过其他渠道规避。

### 既有触达能力的范围说明

用户询问联系/Reach/Outreach时，说明外部Hunter已有cskh-outreach及关系、计划、台账、Connect和消息能力，见能力手册R01–R13/O01–O03；这些未接入当前网关，不要声称全局不存在，也不要把搜索结果自动转为发送。只在明确触达任务下读取相应Skill并恢复其输入/授权流程；查询能力本身不授权私有关系读取、草稿填写或发送。

### 全局能力盘点契约

当用户问整个LinkedIn的能力、遗漏或整合范围时，先读取[全局能力审计](../../docs/LINKEDIN_GLOBAL_AUDIT.md)及[命令输入输出索引](../../docs/reference/linkedin-command-inventory.json)。不得用本包gateway.operations代替全局清单。分别核对Skill编排、独立脚本、Hunter扩展、项目锁定OpenCLI与全局OpenCLI；每项分别标记来源、是否接入、验证证据与缺口。同名入口不假定语义相同，注册/help可见不等于账号可用。内部库不虚构为独立CLI，旧规则评分不得冒充模型判断。更新能力时维护旧入口到新入口映射；不因盘点而调用私有关系读取或发送操作。

### 账号权益：按需读取

普通 / Premium / SalesNav / RPS 分开；RPS 未开发。套餐权益≠当前权限≠余额≠本地预算；未知不填零，付费不代表发送获准。遇验证、限流或未知结果停止依赖动作。

只读取本次所需专题：搜索/资料读[搜索与读取](references/search-entitlements.md)；消息/额度读[消息与额度](references/messaging-entitlements.md)；套餐解释读[账号与套餐](references/account-plans.md)。字段诊断或维护见[索引](references/account-entitlements.md)，不要默认全部展开。同任务复用有效知识与账号检查；切换、过期、断线或权限变化再核验，保留执行器必要的身份检查。仅在知识过时、冲突、影响当前决策或用户要求最新时查询官方资料。

### 普通路径与方案检查

需要比较普通与 SalesNav 路径时，可用 `route-options` 对模型提出的候选请求和已有操作证据做本地检查，见 [输入输出契约](../../docs/LINKEDIN_ROUTE_OPTIONS.md)。它不自动采集权限或切换路径，eligible 不代替执行校验。普通入口新增 company.read、person.experience、person.projects；经历与项目归到同一人，不按段数增加候选数。当前仅合成验证，不声称真实账号已通过。

### 准备联系名单（不发送）

使用 `task-prepare-outreach` 将已评估符合的人员交给后续流程，输入输出见 [名单交接契约](../../docs/LINKEDIN_ROUTE_OPTIONS.md#名单交接task-prepare-outreach)。新资料加入后，先重评再交接；assessment_stale 不可通过复制或补填版本绕过。旧交接是历史快照，进入触达前重新核对资料版本。生成文件不等于候选人批准或发送批准；沿用 cskh-outreach 的授权要求，通用商务流程尚未接通。

旧 Outreach 每次接收一名 candidate。准备招聘联系时，可用 `task-outreach-input` 将交接名单的一人转为输入，必须提供真实已确认岗位资料；旧交接版本失效则重新评估/交接。输出仍待候选人批准，不生成 candidateApproval，不自动调用收件箱或发送。用前重新核对来源版本，具体字段见名单交接契约。

需要新读取账号检查时使用 `account-inspect`（account + candidates），按候选涉及的平台复用现有确定性检查；它只检查、不执行候选请求。普通路径只验证身份，不能因此声称搜索权限或套餐已确认；SN按实际回执保留权限与余额。blocked停止依赖操作，unknown先说明缺口，不以配置补齐。当前没有跨调用诊断缓存，已有有效证据时不反复调用。详见账号路径契约。

明确需要确认套餐或余额时，account-inspect 增加 include_subscription:true；只识别受支持的订阅区域，默认不开订阅页。续期原文不是额度重置日期；余额未显示时保持未知。已识别套餐仍不替代具体操作权限与用户授权。

### 搜索摘要与中断恢复

人员搜索保留 `fields.search_summary`（页面搜索卡片原文），可用于模型初筛；它不是结构化的当前任职证明，不能直接填入详情职位。历史回执缺少摘要时保持缺失，不编造。用 `task-recovery` 和原任务的 directory/task_id 读取已完成详情、待读名单和中断原因；此命令只生成本地清单、不派发浏览器操作。诊断完成前不自动重试，不因单人展开失败重读已经完成的人员。报告分别显示搜索覆盖、评估进度与操作中断；达到数量不等于无中断完成。

核实当前公司和岗位时，person.read 可传 `include_about:false`：保留身份及目标页面校验，读取已显示的当前任职；About标记not_requested，不假装读过完整简介。需要简介证据时使用默认完整读取。浏览器窗口故障不会因略去简介而自动解除账号或访问限制。

### 正式续跑与跨批次交付

`task-resume`：directory/task_id、operation_id、task-status返回的evidence_revision、person_keys（仅限task-recovery.pending）、可选include_about/request_budget。沿用原任务账号和预算，通过task-execute派发；版本变化、已经读取、未诊断中断均拒绝。不会创建新任务来重置预算，也不会自动清除故障；当前仅支持无未解决中断的人员待读队列。

`task-consolidate`：directory（输出目录）、report_id、sources数组，每项含directory/task_id/assessment_id。只读本地已保存的回执与评估，不调用平台；校验相同账号、意图、标准及评估版本，按实体去重，较新资料替代旧观察，缺评估不继承旧判断。输出HTML、CSV和来源版本清单；核对候选=符合+不符合+证据不足+未评估。人员评估完成不等于历史错误已解决，来源异常保留。旧报告是快照，新资料需重新评估并生成新报告。

## OpenCLI 统一入口

客户调用统一通过 `node scripts/opencli.mjs hunter-linkedin <command> --input input.json -f json` 调用；SalesNav命令加 `salesnav-` 前缀。先确认插件已安装并检查 `--help`；安装未完成时不得声称命令已可用。账号绑定仍来自输入文件，不能以全局Profile选项覆盖。安装与字段规则见 `../../docs/OPENCLI_PLUGIN.md`。内部 Node 入口仅供开发诊断，客户任务不要直接调用。

## 本机桥接假断连排查

受限执行环境的profile_not_connected或daemon停止提示不单独证明用户未连接。若本机桥接端口已有监听，先在获准访问本机服务的环境只读核对profile list/doctor，仍需明确Profile及本人身份；不要求用户重复连接、不重启正常服务、不切换账号。不要自动提权或绕过权限；宿主需授权时按其机制申请。详见[安装排错](../../docs/INSTALL.md#agent执行环境与假断连排查)。环境检查和真实搜索分别记录，失败不能当零匹配；已用完的搜索预算不自动重置。


## 安装后调用

从本 Skill 目录运行 `node scripts/opencli.mjs hunter-linkedin --help`，可查看全部命令。该入口使用产品自带的固定运行时；不要改用其他全局安装版本。Sales Navigator 需要当前账号实际具备权限，普通 LinkedIn 不需要订阅 Sales Navigator。

### 人员发现：默认列表覆盖至少 200 人

新建人员搜索/招聘寻访任务时，用户未指定列表读取量，默认计划跨查询累计读取至少 200 位去重人员的搜索列表资料。此数是列表覆盖下限，不是合格人数、详情读取量、平台每页数量或单次 CLI 的默认 limit；公司搜索和只核实用户提供的固定名单不适用。用户明确指定的列表范围优先，最终目标人数仍单独确认。

- 开始时说明“默认先覆盖至少 200 位去重候选人的列表资料，再按相关性选择详情核验”；创建任务时传入 `coverage: {mode: "target_only", min_unique_people: 200}`，在计划/进度表记录默认值来源；要求读完查询时保留 `all_observed_queries` 模式并同样设置该下限。不要写入人员匹配 criteria。工具按搜索列表的唯一人员统计并检查覆盖，详情单独读取不能补足列表覆盖。用户明确调整时记录实际值和来源。
- 每批显式传入 limit，按实际返回的游标续页；跨筛选组合按稳定人员 ID/规范主页链接去重，同一人重复出现不增加覆盖数。SalesNav search-page 的 limit 是累计目标，必须大于此前累计数；不要把 max_pages=1 当任务终点。
- 即使已提前找到目标数量的合格人选，也要完成约定列表覆盖再交付；覆盖 200 人后若合格人数未达目标，继续按结果与已确认预算调整策略。核对回执 `list_coverage` 的实际人数、缺口和 met；尚未满足覆盖要求时报告保持 partial。
- 结果耗尽、平台限制、用户停止或已确认预算不足时，可以不足 200 人，但必须报告实际数、差额、原因及未读范围，不能宣称覆盖已达标；不擅自放宽硬条件或重置预算。默认数量不是未确认的时间/调用预算授权。
- 仅需读取列表已展示的信息做初筛，不默认打开 200 份个人详情。报告分别列出列表去重人数、详情读取人数、已评估人数、合格人数及列表覆盖目标。

### 首次运行入口

安装后始终使用本 Skill 的 `scripts/opencli.mjs`。不要设置 `HUNTER_OPENCLI_ENTRY` 或 `OPENCLI_BIN`，不要改用全局 OpenCLI 或直接调用内部 Node 入口。遇到入口不一致先移除本次调用覆盖；同一错误不得靠更换 operation_id 重试。帮助命令通过仅证明命令存在，不代表账号检查或搜索成功。

### 普通列表续读

单查询、候选人数目标的任务，使用 `node scripts/opencli.mjs hunter-linkedin task-continue --input continue.json`。输入仅包含 directory、task_id、operation_id；同一次请求重试沿用 operation_id。程序选择最新进度并沿用原预算，不手动搬运游标。多查询返回 multiple_queries_require_selection；中断返回 diagnosis_required；预算耗尽停止。此能力不等于页级崩溃恢复，不能用新操作 ID 绕过中断。task-resume 仍用于补读详情。

### 经历硬条件核验

当经历用于资格判定，或用户明确要求尽可能读全单人的经历时，按[经历与教育读取契约](references/section-read-contract.md)使用经历详情固定入口。批量结果的 `experience_coverage=partial` 只能作为初筛证据；是否补读按已确认的样本与预算执行。

### 批量详情读取

普通 LinkedIn 的 200 人详情审阅默认采用人工站内查看、Agent 离线整理，执行前按 references/search-brief.md 校准前 10 人。批量自动读取须有覆盖该用途的平台授权接口；当前浏览器命令本身不能证明已获授权。

已获对应授权的适用环境，使用明确的 --profile <桥接 contextId>。一次读取多人主页用 `node scripts/opencli.mjs hunter-linkedin profile-read-batch --input batch.json`；稳态节奏下每次传 3–5 人，目标 ≥10 人时用同一 `output` 目录连续续读，不要把所有 URL 塞进一次命令。输入 `profile_urls[]`，可选 `output`（结果目录）、`wait_seconds`（主页身份初检上限，默认 8；就绪即返回）、`limit`。每人按锚点页读取：主页取 name/headline/location/about，经历走内置 `linkedin profile-experience`（`/details/experience/`），教育走 `hunter-linkedin profile-education`（`/details/education/`）。不要再自行滚动主页拼字段；单人教育经历用 `profile-education --profile-url`。单个浏览器会话内顺序导航，每人读完立即追加一行正文到 `profiles.jsonl`、再写一条 `checkpoint.jsonl` 状态，结束时汇总生成 `profiles.json`；进程被杀或风控中断时已读正文不会丢。中断后用同一输出目录重跑即可跳过已读人员，并合并 `profiles.jsonl` 与已有 `profiles.json`（按 profile_url 去重），不要更换目录或重复读取失败项。失败项记入检查点，`AUTH_REQUIRED`/验证类错误会立即停止整批，不重试。节奏默认 `--pacing steady`（5–15 秒间隔，每 6–10 人停顿 20–30 秒，每 25–30 人休息 30–45 秒；批次休息替代当次普通间隔，不叠加。这是任务等待配置，不是平台安全阈值）；正常任务沿用默认档，不因历史限制自动切档。仅在用户明确要求保守档时传 `--pacing conservative`。沿用账号账本，已安排的剩余等待由入口执行，不另加等待。账号暂停、验证、限制或执行结果未知时立即停止，不换档重试。每条命令的 `--budget`（默认 240 秒）在开始下一人前检查，正在读取的人完成后才停止，实际耗时可能超出预算；停止原因和超时状态见进度事件 `batch_completed` 或输出目录的 `summary.json`，剩余人员留在检查点里；看到该停止原因就用同一 `--output` 目录再跑一次续读，不要换目录、不要重复已读人员，也不要靠加大 `--timeout`（默认 300 秒）硬扛——节奏等待计入同一预算，硬扛只会让命令层先超时、后台仍在跑。搜索翻页间隔为 2–6 秒随机，不要改成连发。

### 匿名结果与分页策略

普通列表搜索按“结果卡”分类，不看整页文本（共同联系人里也可能出现 LinkedIn Member）。回执 `identity_summary` 的卡片计数只统计本次运行：`cards_inspected`（读取卡片）、`named_cards`（具名卡）、`visibility_limited_cards`（明确不可见）、`unresolved_cards`（未解析）；`referenced_anonymous_cards` 是带可靠标识的匿名卡片数；`collected_total` 是含游标历史、去重后的具名记录与待解析引用总数，不是具名人数。`page_observations` 逐页记录同一口径。

- 具名候选人始终保留，不因同页出现匿名卡而丢弃整页结果。
- 未解析卡片（尚未加载完成或身份无法读取）不丢弃、不静默跳过，也不阻塞翻页：计入 `unresolved_cards`，本次结果标为 partial；只有整页都无可读卡片且没有下一页时才以 `profiles_unresolved` 停止并诊断。
- 无可靠标识且明确受可见性限制的卡片默认 `anonymousPolicy=stop`：保留已采集的具名记录及待解析引用，`completeness=partial`，回执无游标，停止原因 `profile_identity_unavailable`。
- 只有用户已了解“将跳过无法识别者”并明确同意，才使用 `anonymousPolicy=continue`；该策略仅在有下一页时继续，末页仍有匿名卡时以 `visibility_limited_pagination_end` 结束，不能称为 complete。
- 有可靠 ACo 标识的匿名卡按引用去重，计入列表覆盖，单独记为待解析引用；没有可靠标识的匿名卡不计入唯一人数。两者都不能直接计入具名短名单或合格人数。
- `cursor` 只在确有下一页或本页仍有未读卡片时返回；`pagination_unavailable`、`no_new_people`、末尾匿名页结束时不返回游标，不要据旧游标重读同一页。
- `continue` 会跨匿名页继续翻页，直到达到用户设定的 max_pages/limit、检测到页面重复，或没有下一页；整页匿名本身不是停止理由。
- 页面卡片状态稳定后即返回，15 秒只是慢加载的硬上限；慢页的未解析卡会计入 `unresolved_cards` 并让结果保持 partial，但不会阻塞后续页；仍应报告未解析数量。
- 续读游标绑定筛选条件与该策略；改筛选或策略后沿用旧游标会被拒绝，CLI 实际返回 `search_cursor_query_mismatch`（游标 requestKey 已同时包含筛选与策略）。`cursor_policy_mismatch` 只在程序内直接传 previous 时出现，`cursor_query_mismatch` 对应查询指纹不一致；策略值非法返回 `invalid_anonymous_policy`。

## 故障处理

遇 task_busy，调用 `task-lock-inspect`，输入 directory、task_id。running 等待原任务；unknown 保留现场，不删锁；owner_exited 仅说明主进程已退出，不证明浏览器操作停止。不要自行把 execution_stopped_confirmed 填为 true。确认相关执行已停止后才可使用 task-lock-recover，必须传最新 revision；恢复不会重跑原操作。profile_busy 暂停并核对账号锁，不能清全局锁目录。

入口错误先检查安装回执与本次环境变量，不修改产品源码、不搜索旧运行时替代。缺少教育或证书能力时明确报告不支持，不使用来源未核实的用户级适配器。匿名结果不能直接归因于加载慢或账号限制；先保留页面与解析证据。

初始化分开报告：安装入口／离线命令／浏览器连接／本人身份／首次业务结果。help 和 capabilities 不能证明浏览器可用。已有有效检查不重复执行；真实搜索和详情读取沿用用户批准的范围。

### 匿名搜索卡片与主页解析

搜索回执的 `unresolved_references` 保存匿名卡片的 `id`（ACo 标识）、`lookup_url`、`rawLines`、`source_url`、页码与采集时间。带唯一标识的匿名卡片同时保存在 candidates，identity_status=unresolved、name为空，计入去重列表覆盖；姓名解析完成数单独统计。无可靠标识的卡片不计入唯一人数。使用摘要初筛，按用户确认的详情预算选择需要读取的人。

将 `lookup_url` 作为 `person.read` 的 `profile_url`，或作为 `profile-read-batch` 的 `profile_urls` 元素。执行器核对主页 Topcard 中的 ACo 标识，匹配后才返回正式主页、姓名、`requested_profile_url` 与 `identity_resolution`。发生 `profile_identity_mismatch` 时保留原记录并报告，禁止把旧页面或推荐人物的信息补入候选人。

批量续读沿用原输入 URL、输出目录和 checkpoint；正式 URL 用于交付与任务实体合并；同人的原标识记录保留为 aliases，checkpoint 按原请求 URL 对账。同一人的解析前后记录不得重复增加人数。搜索匿名标识保存在游标和 checkpoint 中；没有标识的匿名卡片保留原覆盖限制。列表总量、待解析数、详情成功数和失败数分别报告。

同一浏览器 Profile 的批量读取跨命令保存累计尝试数、页面访问次数及最早续读时间；进程结束或预算用尽后沿用原目录。遇到 account_paused 时停止本账号所有操作，不换 Profile。人工在站内看见风险提示时，用 --pause-reason unusual_activity（验证码 verification_required、访问受限 account_restricted）记录暂停。用本地 hunter-linkedin review-account --context <contextId> 查看原因；用户确认平台已解除限制后，携带当前 --resume-revision 解除暂停。若上次中断于某人，先对照已有回执人工确认其处理结果，再确认 --acknowledge-interrupted-url；该操作不访问平台。

## 消息请求路由

用户要求查看收件箱、未读消息、指定聊天或发送普通消息时，转交 `cskh-outreach` 的“查看消息与主页消息路由”。只读消息不要求招聘 JD 或短名单，也不自动生成／发送回复。

## 经历与教育为空或读取超时

先读 [栏目读取状态契约](references/section-read-contract.md)。新编排使用 `--diagnostics true`；区分明确为空与未读到，不把后者判成候选人无经历或学历。旧数组调用仍兼容成功条目，未知空读返回明确错误。

## 现职判断

以工作经历详情明确标注在职的记录为第一依据。批量结果优先读取 `current_employment`，single 使用 primary，multiple 并列展示 roles，unresolved 标注待核实。旧结果沿用相同规则。Headline 原样保留，冲突时说明差异，不覆盖详情。列表初筛仅作线索，不把已结束的职位或缺少结束日期的记录直接认作现职。

## 选择最小读取范围

- 列表初筛复用搜索结果，不逐人开主页，不将摘要当作完整履历。
- 标准采集用 profile-read-batch 读取主页可见摘要、经历和教育详情。头像按业务需要和授权开启。已有结果优先离线导出。
- 深度采集仅按明确需求开启证书或技能详情。保持后台，不因 partial 自动转前台、刷新或补访。平台验证、身份异常和结果未知仍须停止。

## 批量资料交接

`profile-read-batch` 交接本次目录的 `summary.json`（`handoff_version: 1`）及同目录去重后的 `profiles.json`（命令直接返回本轮行）。旧回执缺版本时按原字段读取，不补造状态。以 `outcomes` 对照请求 URL、采集状态及 `incomplete_sections`，勿将 `rows_log` 追加日志当最终名单。保留来源和证据，未知版本先核对兼容性。接收方负责字段映射和写入授权，采集不自动触发外部操作。

## 教育读取与交接

需要教育信息时，使用固定入口 `node scripts/opencli.mjs hunter-linkedin profile-education --profile-url "<已确认主页>" --diagnostics true -f json`；已有任务可用 task-execute 的 `person.education`（input.profile_url），沿用账号、详情次数和时间预算。不是搜索操作，新增详情访问必须在已确认范围内。

主页身份初检后，在同页分段滚动，基本观察预算 45 秒。批量入口仅在核心正文新出现、仍有加载迹象且总预算充足时额外观察至多 10 秒，记录 homepage.trace 的占位区、忙碌、可见性与正文变化。读取主页摘要看 homepage.sections、states、counts、links、reason。visible_summary_only 仅代表主页可见摘要，未观察到不代表不存在。只有 empty_section 表示页面明确空态。hidden_timeout 禁止自动转前台。本人或候选人身份不符、账号验证或访问异常立即停止。

完整简历使用 hunter-linkedin profile-read-batch（单人也适用），按授权在 JSON 指定 certification_details:true 才访问同人证书详情，必须核对 certification_detail.reason=stable、cards、expected。collection_status 只覆盖已请求的栏目，经历、教育另核对各自 status、coverage、items 和拒绝行；其他未展开栏目一律未核全。partial 保留原文，不作否定结论。

`linkedin profile-read` 的 education 是主页观察摘要，空值只表示本次未观察到，不得据此填写“无教育”。结构化教育用教育详情命令的 items 为来源；批量入口复用同一实现。禁止临时写滚动解析器或改用其他业务Skill采集LinkedIn。

回执分别报告 ok（读到条目）、empty_section（页面明确显示空状态）、not_rendered（未观察到）、parser_miss（可见但未完整解析）。coverage=observed_items_only 不等于全量；两个空回执也不能证明候选人没有学历。交接包含学校、学位原文、日期、source_url、observed_at、同页证据和状态，不推断最高学历，不替下游写表单。

## 本地人才资料导出

使用本产品已核验的 profile-read-batch 输出 profiles.json，导出阶段不打开网页。

- 单人使用 `node scripts/opencli.mjs hunter-linkedin candidate-profile-export --input <profiles.json> --profile-url <回执中的正式主页URL> --output <本地目录> -f json`
- 批量使用 `node scripts/opencli.mjs hunter-linkedin candidate-profile-export-batch --input <profiles.json> --output <本地目录> -f json`

输出 candidate-profile.v1 及 manifest.json，每人一项含 name、url、receipt.path、receipt.sha256。未核实身份或采集时间时停止。只有已核验本人图像才内嵌，缺图标为 unavailable。主页可见摘要和未核全栏目保留 partial，明确空态才记为 empty。主 Agent 决定后续业务动作。详见 [数据契约](references/candidate-profile.v1.md)。

profile-read-batch 默认核验并内嵌本人头像，明确不取头像时设置 `profile_photo:false`。可按需设置 `skills_details:true`、`certification_details:true`。头像在相同主页核对顶卡姓名、照片控件和可见边界，从浏览器截图裁切，源图不另行下载。技能和证书优先沿同人主页链接读取。明确请求详情且主页加载未完成、未见入口时，先读经历和教育，再以已核验的同人公开主页路径访问各请求栏目一次。核对详情页域名、路径及卡片。未提供可靠总数时保留 partial，禁止用历史数量补齐。只有已知总数匹配且正文稳定时标为完整。缺乏总数或未核全时保留 partial。

交接前逐项看 Experience.coverage.fieldIssues（序号从 1 起）与 photo.reason。日期证据不足时仅交付已知字段并保留 partial，禁止补成在职或挪用相邻岗位日期。rejectedCount 只计采集拒绝行，unstructuredCount 单独计无法完整结构化的岗位。旧回执没有头像字段时不补采。
单页搜索明确允许 anonymousPolicy=continue，且后台稳定、具名及受限卡片合计覆盖全页、无未知卡片时，可保留 background_dom_only 局部结果并继续计划。plan_completed 仅指计划已执行，仍要报告 partial。遇中断、身份异常、验证或限流立即停止。
