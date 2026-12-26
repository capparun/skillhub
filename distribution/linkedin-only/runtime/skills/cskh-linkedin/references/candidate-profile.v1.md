# candidate-profile.v1

独立生产方输出每人一个 UTF-8 JSON 文件。交接清单包含 name、url、receipt.path（本机绝对路径）、receipt.sha256（文件原始字节的 64 位小写十六进制 SHA-256，不带前缀）。先写临时文件，完成后原子发布，清单最后生成。哈希用于一致性校验，不能代替来源授权。

```json
{
  "schema":"candidate-profile.v1",
  "source":{"provider":"linkedin","url":"https://www.linkedin.com/in/example-qa/","collectedAt":"2026-12-18T00:00:00Z","identityVerified":true},
  "name":"Example QA","headline":"Physics Teacher","location":"Shanghai",
  "photo":{"status":"unavailable"},
  "sections":[
    {"key":"About","status":"absent","items":[]},
    {"key":"Experience","status":"read","total":1,"items":[{"company":"QA School","title":"Physics Teacher","start":{"year":2023,"month":9},"current":true,"end":null,"description":"Teaching physics","location":"Shanghai","lines":["QA School","Sep 2023 – Present","Shanghai","Teaching physics"]}]},
    {"key":"Education","status":"read","items":[{"school":"QA University","lines":["BSc Physics","2015 – 2019"]}]},
    {"key":"Licenses & certifications","status":"absent","items":[]},
    {"key":"Skills","status":"partial","reason":"not_rendered","total":3,"items":[{"title":"Physics","lines":[]}]}
  ]
}
```

- schema、source、name、photo、sections 必填。provider 标识来源，此生产方只输出 linkedin 及 HTTPS 本人 /in/ URL。collectedAt 为 UTC ISO 时间。identityVerified 为布尔值，未核实不得继续。headline、location 允许字符串或 null。不要传 Cookie、令牌或任何下游写入参数。
- photo.status 为 available、default_photo 或 unavailable。仅 available 同时传 verified:true 和 dataUrl（核验本人 JPEG/PNG，内嵌 data URL 总长不超过 400000 字符）。不可用不传图。禁止远程下载或替代头像。
- sections 为数组，示例五个 key 必须各出现一次。其他实际栏目如 Languages、Projects 也逐项保留。key 不带计数，total 是已知条目总数，未知省略。read 为内容完整，empty 为明确空态，absent 为核实完整主页后确认无栏目。空态和缺栏 items 必须为空。partial、failed 必须给 reason，保留已读条目。加载未完、权限问题、计数不符不得报空或完整。账号或平台异常由主 Agent 停止依赖操作。
- Experience 一岗一条，company、title、start、current、end 必填，日期用整数 year 和可选 month，在职 end=null。location、description 可省略，未知不猜。Education 每条含 school，可选 dates:{start,end,current}。其他条目可带 title。所有条目 lines 为原文字符串数组（不重复标题，保留单位、日期、描述等全部原文，供附件展示）。结构化字段与原文必须相符。无法结构化时标记 partial 并交还复核。
- 清单由主 Agent 映射为下游任务，绝不引入对方路径、SDK 或运行时依赖。来源方不提供租户、查重结论、是否提交等业务决定。新版本显式协商，未知版本停止。

## 可选栏目 coverage

新增对象与 status、reason 并存，接收方可忽略未知字段。classification 取 confirmed_complete、visible_exhausted、known_incomplete、not_rendered、parse_failed、explicit_empty、confirmed_absent、indeterminate。visible_exhausted 表示可见内容已读至稳定底部，未发现遗漏迹象，原 status 仍为 partial。

observedCount 为已结构化条数。单块主页摘要无法计数时为 null。expectedCount 是回执提供的总数，未知时为 null，禁止用本地 total_count 或已读数回填。expectedCountSource 为 homepage_count 或 detail_expected。termination 保留观察停止原因。continuationEvidence 为 observed 或 not_observed；paginationCapture 为 responses_observed 或 no_responses。没有捕获响应不能证明末页。rejectedCount 未记录时为 null。无适用证据的字段为 null。

证书和技能详情在无可靠总数、可见页面稳定到底、无加载或解析异常、卡片去重且数量一致时，可标 visible_exhausted。仍为 partial，禁止用已读数推断总数。
教育 coverage.visibleCardsVerified 为可选字段。true 表示同人详情卡片已逐条核对、正文稳定、可见卡片全部解析。它不证明平台总数或已到底。缺失时不能推断教育为空。termination 与 timeoutStage 保留超时及阶段。
接收方按业务必需字段决定能否预览。导出不授权写入，不因 partial 自动补采。
