---
name: cskh-sourcing
description: |
  猎头寻访平台分发器 skill。接收 cskh-align 交付的 SourcingRequest 后，
  按用户确认的渠道调用对应平台的原子化 pipeline。用户按岗位找候选人但未指定平台时，由本入口承接。
  触发词: sourcing / 寻访 / pipeline / 人才寻访 / 候选人搜索
type: skill
version: 2.2.2
status: ready
disable: false
---

# cskh-sourcing: 寻访平台分发器

实际在 LinkedIn 搜人或搜公司前，准备全部完成后，在当前对话单独展示[搜索执行确认表](../cskh-linkedin/references/search-brief.md)，用户确认该表后才可搜索。JBF 的确认仅用于岗位画像。专项直达、验证实测与接手已有任务同样适用。

普通 LinkedIn 寻访若含学历硬条件，在确认表中列明入围者的教育详情读取范围和预算；交接时沿用[教育读取与交接](../cskh-linkedin/SKILL.md#教育读取与交接)，使用 `profile-education` 核验。

本 skill 是寻访执行的**通用入口**，不负责需求对齐、平台环境检查或具体平台内部的执行逻辑。收到“按这个岗位给我找一批人”时，复用已有画像。渠道未定就把建议渠道、理由和搜索范围放进计划一次确认；本轮已经确认 LinkedIn 就沿用该选择。只有请求与执行范围已确认后才派发平台搜索。

> **平台原子化原则**：不同平台的寻访逻辑、字段、命令相互独立，一个 skill 只负责一个平台。当前版本优先实现 LinkedIn，猎聘和脉脉的完整 pipeline 作为未来扩展。

## 触发条件

以下任一情况自动触发：
- 收到 `requestType: hunter-sourcing` 且 `nextAction: start_sourcing` 的 SourcingRequest。
- 对齐报告生成后，用户明确确认“现在开始搜索”。
- 用户带着已确认的对齐结果说“开始 sourcing / 寻访 / 候选人搜索”。

如果用户只提供 JD 或模糊招聘需求，先交给 `cskh-align`，不得在本 Skill 内重复对齐。

## 最小执行路径（TL;DR）

```
Step 1:  验证 SourcingRequest 结构和用户确认的渠道
Step 2:  验证本次开始搜索的授权证据
Step 3:  检查已明确提供的客户配置；仅明确启用内部人才库时先走可选库内寻访
Step 4:  根据 confirmedChannels 和当前继续决定进入外部平台 skill
```

## 平台选择

### 可选内部人才库

- 只检查本次明确提供的配置。没有配置时直接沿用已确认的外部渠道。只识别明确标为内部人才库的集成或用户指定的人才库，兼容原有 `integrations.<渠道名>.enabled` 和 `defaultSearchLimit`。不得从安装情况自动推断、扫描目录或执行配置里的命令。
- 配置不可读、类型不明或多个库未指定时先澄清。仅 enabled 为 true 时建议前置查库，先确认范围和人数（默认建议 50，须为正整数）。用户只要求库内寻访时可直接交给指定 Skill，无需选择外部渠道。
- 同意后向对应独立 Skill 传递只读画像、配置路径和本次选择。缺少能力时说明，不自动安装。记录 completed / skipped / failed 和报告路径；续跑复用已完成结果。报告独立展示，不混排、不入库、不联系。
- 前置查库完成、拒绝或失败后均须确认是否继续外部渠道。不得改写 confirmedChannels、JBF 或 Align 文件。

若请求中没有 `confirmedChannels`，必须先问用户：

> 请选择寻访平台：
> 1. **LinkedIn**（推荐，当前版本重点支持）
> 2. 猎聘
> 3. 脉脉

### 选择 LinkedIn

将上下文交给 `cskh-sourcing-linkedin` skill 执行：

```
进入 cskh-sourcing-linkedin pipeline：
读取已确认画像 → LinkedIn 关键词 → LinkedIn 发现路径 → normalize → LLM 评估 → LinkedIn 报告
```

### 选择猎聘

当前完整 pipeline skill 尚未实现。明确告知用户该渠道暂不可执行；不要在分发器内拼装或执行猎聘命令。

### 选择脉脉

当前完整 pipeline skill 尚未实现。明确告知用户该渠道暂不可执行；不要在分发器内拼装或执行脉脉命令。

## 输入输出

**输入：**
- `cskh-align` 生成的 SourcingRequest。
- `startAuthorization`：`approved`、`approvedAt`、`source` 三项齐全的本次授权证据。
- 已确认的 `persona`、`confirmedChannels` 和 `searchParameters`。
- `alignResultPath` 和 `alignReportPath`，均作为只读输入。

**输出：**
- 平台选择结果
- 对应平台的执行计划或 CLI 命令
- 如果选 LinkedIn：由 `cskh-sourcing-linkedin` 输出完整报告

## 平台交接契约

分发到平台 Skill 时，只传递以下已确认内容，不补写或改写字段：

- `persona`
- 当前单个平台的 `confirmedChannel`
- `searchParameters`
- `alignResultPath`、`alignReportPath`

## 开始授权校验

只有同时满足以下条件才能进入平台 Skill：

1. `startAuthorization.approved === true`
2. `startAuthorization.approvedAt` 是有效的 ISO-8601 时间
3. `startAuthorization.source === "current_conversation"`
4. 当前对话中存在用户本次明确要求开始搜索的语义，或本请求由 `cskh-align` 在同一连续流程中即时交接

缺少字段、值无效或只加载了历史 SourcingRequest 时，停止执行并返回 `cskh-align` 刷新授权。历史 `approved: true` 仅是审计记录，不得单独触发搜索；分发器不得自行补造时间、来源或批准状态。

平台 Skill 必须返回一个终态：

| status | 分发器行为 |
|---|---|
| `completed` | 记录平台产物路径；多平台任务继续下一平台 |
| `unsupported` | 向用户说明该平台尚不可执行；不替换成其他平台 |
| `failed` | 保留错误分类和已有产物；不修改 Align 结果 |

全部渠道结束后，分发器只汇总各平台状态和产物路径，不重新解释候选人数据或生成平台报告。

## 触发词优先级

| 用户输入 | 触发行为 |
|---------|---------|
| "LinkedIn sourcing" / "LinkedIn 寻访" | 有已确认对齐结果时触发 `cskh-sourcing-linkedin`；否则先进入 `cskh-align` |
| "猎聘寻访" | 明确提示对应平台 Skill 尚未实现 |
| "脉脉寻访" | 明确提示对应平台 Skill 尚未实现 |
| "帮我招一个 AI 工程师" | 先触发 `cskh-align` |
| "sourcing / 寻访 / pipeline" | 有 SourcingRequest 时执行；否则要求先完成对齐 |

## 边界条件

1. **SourcingRequest 字段或本次授权不完整**：返回 Align 补齐或刷新授权，不自行推断已确认项。
2. **用户未确认渠道**：停止初始化，并要求先确认渠道。
3. **用户同时确认多个平台**：逐个平台执行独立 pipeline，不共享平台内部状态。
4. **请求包含未支持渠道**：明确报告，不静默替换渠道。
5. **执行失败**：只更新 Sourcing 状态，不修改 `align.json` 或 `align.html`。

## 与平台 skill 的关系

```
用户请求
   │
   ▼
cskh-sourcing（分发器）
   │
   ├── 选择 LinkedIn ──→ cskh-sourcing-linkedin
   │
   ├── 选择猎聘 ───────→ 报告暂不支持（未来 cskh-sourcing-liepin）
   │
   └── 选择脉脉 ───────→ 报告暂不支持（未来 cskh-sourcing-maimai）
```

LinkedIn 任务必须加载并遵循 `cskh-sourcing-linkedin` 的“浏览器导航稳定性规则”。分发器不得自行并发执行 LinkedIn 浏览器命令、创建逐关键词 session、关闭命令留下的标签页，或在 `xray` 外重复编排 Google/Brave/Yahoo；具体冷却时间、有限重试和错误分类以平台 Skill 为准。
