# 安装后的能力发现与自由编排

## 三层职责

平台原子能力：账号核验、搜索列表、读取 Profile、工作经历、项目经历、公司资料。筛选值是输入参数，不是独立业务能力。
执行保障：身份绑定、预算、锁、结果保存、去重和游标。必须保留，不能为了自由编排绕过。
Skill：理解需求、选择顺序、决定是否补读、判断匹配、解释结果。任务创建、批处理、报告是可选组合能力，不是所有调用的必经流程。

## 安装后发现

先读 [能力全景](capabilities-map.md)：86 个已注册命令按业务目的分组，标明用途、前置条件、副作用与同类命令的选择关系。

再按需取机读清单，从本 Skill 目录运行：

```sh
node scripts/opencli.mjs hunter-linkedin capability-catalog --summary -f json
node scripts/opencli.mjs hunter-linkedin capability-catalog --command "linkedin profile-read" -f json
node scripts/opencli.mjs hunter-linkedin capabilities -f json
```

`--summary` 只给命令、用途、层级与读写属性（约 15KB，适合先整体判断）；带 `--command` 才返回参数、网关契约与历史输出字段；不带参数的全量目录约 125KB，除非需要审计否则不要一次拉取。`capabilities` 只列统一网关支持的操作，不能当成全产品目录。三者均不证明账号和浏览器可用。
目录的 `direct_command_contract` 描述直接 CLI 的原始返回、前置条件、影响、错误和验证范围；`gateway_contracts` 描述统一网关的请求及封装，二者不可混用。`platform_contract` 为已补齐的 SalesNav 契约。空值表示契约尚未补齐，不代表命令不存在，也不允许自行猜测输入输出。`verification.live_execution: not_checked` 表示本次目录发现没有执行浏览器；契约内的历史实测记录不等于本次连接可用。

按需只查一个命令，避免每步加载全目录：

```sh
node scripts/opencli.mjs hunter-linkedin capability-catalog --command "linkedin profile-experience" -f json
```

Profile 主页返回的经历/教育文本可能缺失或截断；只有业务需要时再补读相应子页。返回 completed 只表示该能力声明的范围完成，不代表整份简历完整。普通 scout 的 limit 是累计列表目标，续读使用最近一次返回的 cursor，maxPages 是本次页数；不得反复使用旧游标。列表200人不等于读取了200人详情。

选定命令后读取该命令 `--help -f json`。使用 `--input` 的命令还须读取产品文档中的 JSON 输入契约；help 中的 input 文件参数不等于完整业务 schema。

## 选择执行方式

- 单个原子操作：可直接使用固定入口下的对应命令，或通过 plan 校验后 execute；必须满足账号绑定及用户授权。
- 多步、需续读或恢复：优先 task-create / task-execute / task-status；task-continue 仅适用已声明的单查询普通列表续读。
- 用户改变需求：模型重新规划受影响步骤，保留已有结果；账号或查询变化不得复用旧游标，条件变化不得沿用旧评估。
- 只读十人的经历、停止搜索评估已有名单、跳过详情等都允许，不强制完整流水线。

## 原子能力契约与验证

每项能力必须明确输入、输出、适用账号、外部影响、错误和验证证据。当前 help 是参数依据，历史命令目录仅供检索；不存在的教育/证书能力不得从用户全局目录拼装。

| 核验层 | 能证明什么 |
| --- | --- |
| 当前安装入口及 help | 命令存在、参数可发现 |
| 离线输入输出测试 | 指定合成数据的契约成立 |
| 当前账号真实执行 | 指定平台操作可用 |
| Skill 组合验收 | Agent 能按业务需求编排这些操作 |

历史通过不能代替当前安装验收。执行失败保留错误与局部结果，不能改代码或切旧入口制造成功。

### 中断后的列表进度
先调用 `task-recovery` 读取任务记录。`search_checkpoints` 保存该任务每页完成后的游标位置与累计人数；`saved_not_revalidated` 仅表示已落盘，不等于账号、有效期或执行停止已核验。`resumable:false` 时不得自行把游标交给搜索、删锁或改原回执。未知执行结果先诊断，再按用户已批准的范围恢复；未完成诊断时报告已保存数量及阻断原因。

超时或锁异常时按需读取 [中断诊断与恢复边界](recovery.md)，不要仅凭PID退出或pending=0恢复操作。

### 普通LinkedIn身份核验与导航
统一网关执行普通平台操作前，通过 `identity-check` 在当前LinkedIn页面实时读取账号身份，不依赖身份缓存。无站内页面时直接初始化到请求目标页面；账号诊断 `account.inspect` 仍执行完整官方whoami。此优化消除网关的固定回首页导航，不保证上游资料命令或平台自身重定向完全不导航。


## 产品版本与内部组件版本

验证安装或升级是否生效时，先读取同一安装范围的 `cskh-update/.hunter-installation.json`，取得 `stateRoot` 与 `product`；核对 `stateRoot/installations/<product>.json` 和 `stateRoot/packages/<product>/distribution.json` 的产品version。两处应一致，固定运行入口也应位于该产品持久目录中。文件不存在时报告准确路径与错误，不遍历整个node_modules猜版本。

产品包版本与内部组件版本独立。例如产品2.1.21使用hunter-linkedin 2.0.10、SalesNav组件2.1.2及OpenCLI2.0.1是正常组合；不得仅据组件版本较小判定升级失败，不得为此修改回执或重新安装。命令数量与帮助注册也不能单独证明产品版本。

`linkedin whoami`只核验当前返回账号，不列举全部Chrome Profile；确认连接数量须使用当前固定入口支持的profile list，不能从单个账号回执推导只有一个Profile。

### 任务账号绑定
`account.profile` 必须是当前 `profile list` 返回且 connected=true 的 Chrome bridge contextId，不是 LinkedIn public_id，也不是候选人的主页标识。`expected_identity` 和 `expected_profile_url` 是登录账号身份。不存在、未连接、无法读取桥接清单分别返回 task_profile_not_found、task_profile_disconnected、task_profile_inventory_unavailable。平台执行被阻断时不创建新 account.json。已有错误绑定仍需受控恢复，不应手动删除文件。

恢复旧错误绑定使用 `hunter-linkedin task-account-rebind --input <file>`：提供directory、task_id、完整expected_account、目标account及confirm=true。只允许没有成功、部分成功或结果未知操作的任务；先核验目标账号，保留旧绑定备份。否则新建任务，不删除account.json。

### Open to Work
普通搜索 `scout` 的 candidates 与批量详情 `profile-read-batch` 提供 `openToWork`：status（publicly_visible / not_observed / unknown）、source、observed_at、evidence。主页还单独记录headline_signal。未观察到不代表没有求职意愿；仅招聘者可见的状态不能从普通页面保证获取，不作为硬排除条件。搜索卡仅检测明确alt/aria-label标识，不按绿色像素推断。旧游标没有该字段时保留unknown，不伪造观察时间。普通官方单人profile-read尚不承诺提供此字段。

批量读取的 `identity_unclassified` 非空时，表示顶部原文无法可靠区分职位与地点；原文可供复核，不得自行填入 headline 或 location。

### 分页与诊断
limit为累计唯一人数目标，maxPages为本次真实页数上限。滚动停滞但存在明确可用Next时可继续；observation_warnings记录未完整读取的页，completeness保持partial，不可声称全量。没有可靠下一页时停止。ok只表示命令协议成功，业务完成看status/completeness及stop_reason；task-execute续读使用返回resume中的account、provider、operation和input作为新request，新operation_id并沿用最新cursor，不复用旧游标。
SalesNav doctor中的bridge只检查其安装运行时看到的浏览器连接，不代表SalesNav权益；普通person.search调用hunter-linkedin scout。doctor矛盾时先比对固定运行入口和contextId，不能仅凭SalesNav诊断断连就判定普通搜索不可用，也不能忽略共享浏览器确实断连。

### 业务成功与协议结果
顶层ok不能代替业务完成判断：blocked返回ok=false及非零退出码；partial返回ok=true、completed=false并保留数据，调用方分别统计completed、partial、blocked。execution_outcome_unknown不表示未派发，禁止据此重试；读取持久任务回执及恢复信息。旧运行时返回ok=true且data.status=blocked时，新插件转发层也按失败处理。任务CLI、插件输入及批量详情输入支持UTF-8 BOM。服务未运行返回task_bridge_service_unavailable，不应解释成账号public_id填写错误。

### 本机OpenCLI统一版本
使用产品固定入口。若多个工具共享本机 19825 桥接，核对活跃 daemon 与所用入口的 OpenCLI 版本是否一致。冲突时报告版本和入口，不切换到旧备份或全局 CLI，不自动删除安装或停止正在工作的服务。

### 匿名卡片详情读取

普通搜索保留带唯一 ACo 标识的 candidates，返回 profile_reference、identity_status=unresolved、profileUrl（待验证访问地址）及空 name。保留来源摘要作为初筛证据，不能把 LinkedIn Member 当真实姓名。无可靠标识的匿名卡片按 anonymousPolicy 处理。

原子调用沿用 `person.read` 的 `input.profile_url`，直接填搜索返回的 profileUrl；独立命令为 `linkedin profile-read --profile-url <profileUrl>`。批量通过 `hunter-linkedin profile-read-batch --input <file>` 的 profile_urls 数组传入。以上均经安装后的 `node scripts/opencli.mjs` 固定入口执行。

成功输出包含正式 profile_url、requested_profile_url、profile_reference，以及 identity_resolution（status=resolved、source=profile_topcard、requested_url、url、observed_reference、name、observed_at）。顶部标识不匹配或页面在读取中改变时返回 profile_identity_mismatch。详情内容 completeness 仍独立反映实际读取范围，身份解析成功不能代表工作经历已经完整。

列表 limit 包含具名与带稳定标识的匿名人员。已采集同一人的别名与正式地址只计一次；批量 summary.selected_results_total 是成功请求数，results_total 是正式主页去重人数。续读沿用原 URL 输入和 checkpoint，不手改游标或清锁。任务报告中的 aliases 保留历史身份关联，正式交付显示已解析主页。

OpenCLI 2.1.0 配合浏览器扩展 1.0.28 时，可用 `browser session list --profile <contextId>` 核对会话与标签。旧扩展返回 `extensionSessionsSupported=false` 时仅有 daemon 租约信息。命令超时后应核对原标签和业务结果；租约为空无法证明操作已取消。
