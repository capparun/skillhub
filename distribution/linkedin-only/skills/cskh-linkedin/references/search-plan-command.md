# 固定搜索入口

日常单组、多组普通 LinkedIn 搜索，只生成 JSON 参数和用户可读方案，不临时编写 JS 浏览器采集器或循环脚本。浏览器导航、解析、账号核验、分页由已安装适配器执行；跨组去重、预算、回执由固定命令执行。测试计时脚本仅用于开发验收。

1. 在当前对话展示 search-brief.md 的搜索确认表，确认账号、每组词及筛选、列表/页数/时间上限。地区关键词不等于平台筛选。用户确认后才写 `confirmed:true`。
2. 普通搜索先用固定入口 `profile list` 选 Profile，再用 `--profile <contextId> hunter-linkedin identity-check --target-url "<本轮已批准的目标URL>" -f json` 核验账号。target-url 接受 https://www.linkedin.com 下的 `/in/<slug>/`、`/company/<slug>/`、`/search/results/people/`、`/messaging/`，不带 query/hash；只选本轮已批准访问的目标。消息页可能影响默认会话已读状态，不作为搜人时的默认替代。不要猜 `/feed/` 等地址。普通搜索不额外调用用于多渠道能力诊断的 `account-inspect`。
3. 确认后直接运行 `node scripts/opencli.mjs hunter-linkedin search-plan --input search.json -f json`。新任务仅需下方一份 JSON；directory 是本轮独立绝对路径，程序自动建目录和 people_discovery 账本，预算取查询组数、各组页数之和及 max_seconds。无需先写 task.json 或调用 task-create。已有账本沿用原预算，不覆盖、不重置；非空目录缺账本时报错，不能换目录绕过。确认后再执行，任务计时从此开始。

search.json 结构示例（示例值须替换为本轮确认内容）：
```json
{
  "directory": "/absolute/private/task-directory",
  "task_id": "search-01",
  "plan_id": "approved-01",
  "confirmed": true,
  "account": {
    "profile": "CONNECTED_CONTEXT_ID",
    "expected_identity": "已核对账号姓名",
    "expected_profile_url": "https://www.linkedin.com/in/verified-account/"
  },
  "queries": [
    {"keyword": "已确认关键词1", "limit": 10, "max_pages": 1, "anonymousPolicy": "continue", "evidence": true},
    {"keyword": "已确认关键词2", "limit": 10, "max_pages": 1, "anonymousPolicy": "continue", "evidence": true}
  ],
  "max_results": 20,
  "max_seconds": 240
}
```
`max_results` 是全部组累计返回行的上限，重复行同样占额度，不是承诺可得到多少符合者。每组 max_pages 内分页交给 scout；未完成时保留原任务回执及游标，不自动续跑、换词或重试。

输出分开报告 observed_rows、unique_references、named、anonymous_references、unkeyed_observations；匿名引用不算已确认候选人，无标识卡片不能计算唯一人数。每组报告 new_named。传统模式下零新增具名暂停扩量，不能单独据此断言限流。

同一 plan_id 和完全相同的参数只读回已有结果，不重新搜索；参数变化报冲突，未知执行结果先核对账本，不换 ID 重跑。partial 必须报告停止原因和未执行组，不写成全部完成。平台限制、身份错误或读取中断立即停止后续组。

特殊一次性编排仅在固定命令确实不支持且用户范围明确时使用，说明缺口；禁止重写账号绑定、DOM 提取、候选人解析及错误恢复。

验收或需要事后核对时，每组 queries 写 `"evidence":true`（JSON布尔值，不能写字符串）。固定入口透传到 scout，结果和任务回执保留 card_evidence.raw_lines/source_url/observed_at。用 `hunter-linkedin scout-replay --input <搜索计划stdout JSON> -f json` 离线回放；无需重搜或临时转换JSON。省略开关仍不留原文。回放一致仅证明解析可复现，还须对照原文判断字段语义；captured_lines_only 不等于完整页面。

### 顾问需要多少位可用人选
新回执的 funnel 分开报告已检查卡片 cards、具名卡片 named、返回行中含具名个人链接的 valid_profile_rows、按主页去重的 unique_profiles 和可提交查重的 ready_for_dedup。shortfall 优先对照 target_valid，未设置时对照 max_results 计算，若业务目标不同，按业务目标重新计算缺口。未进入返回行的匿名卡只计观察，不生成主页。无逐页诊断时卡片数以返回行数为下界。计划执行完毕不代表人数达标或任职资格已核实。继续前核对剩余预算和原游标，遇中断先诊断。

### 有效人数目标
普通按人数寻访，先列出每个关键词的一度组和获准补充的二度组，分别明确 connection 为 1st 或 2nd。计划顶层 target_valid 为去重后可用人数，max_results 仍限制总返回行数，前者不可大于后者。每组 limit、max_pages 和全局 max_seconds 均有效。不要擅自改变匿名策略、添加查询或扩大预算。
例如目标 30 人，可在已确认的 60 行预算内设置 "target_valid":30,"max_results":60。先执行一度组，达到目标即停止，保留末页超出目标的有效人选。未达标才使用已批准的二度组，二度组建议开启 evidence。若首页仅前三位具名且其余均明确匿名、第二页全部明确匿名并仍可续读，则提前结束该组，记录 strategy_stop=second_page_anonymous。原文缺失、未渲染或身份未决不能推定为匿名。其他情况下，同一二度组连续两页无新增有效人选则结束该组。每页沿用官方游标，groups 逐页列出 new_valid，no_gain_stop 标明主动停止。仅将 effective_results 中具名且有有效本人公开主页的去重人选交给下游。匿名引用、未解析身份及重复链接不计入目标。结果不足时报告缺口，发现限制、验证、未知结果或中断即停。未设置 target_valid 的旧计划保留原搜索顺序和停止规则。
