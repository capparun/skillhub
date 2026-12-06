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

输出分开报告 observed_rows、unique_references、named、anonymous_references、unkeyed_observations；匿名引用不算已确认候选人，无标识卡片不能计算唯一人数。每组报告 new_named。零新增具名暂停扩量，不能单独据此断言限流。

同一 plan_id 和完全相同的参数只读回已有结果，不重新搜索；参数变化报冲突，未知执行结果先核对账本，不换 ID 重跑。partial 必须报告停止原因和未执行组，不写成全部完成。平台限制、身份错误或读取中断立即停止后续组。

特殊一次性编排仅在固定命令确实不支持且用户范围明确时使用，说明缺口；禁止重写账号绑定、DOM 提取、候选人解析及错误恢复。

验收或需要事后核对时，每组 queries 写 `"evidence":true`（JSON布尔值，不能写字符串）。固定入口透传到 scout，结果和任务回执保留 card_evidence.raw_lines/source_url/observed_at。用 `hunter-linkedin scout-replay --input <搜索计划stdout JSON> -f json` 离线回放；无需重搜或临时转换JSON。省略开关仍不留原文。回放一致仅证明解析可复现，还须对照原文判断字段语义；captured_lines_only 不等于完整页面。
