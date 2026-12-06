# 经历与教育读取契约

适用于 `linkedin profile-experience` 与 `hunter-linkedin profile-education`。
默认成功输出继续是数组。需要明确区分空数据与未读到时加 `--diagnostics true -f json`，读取外层 `data.items / data.status / data.diagnostics`。

| status | 含义 | 下游处理 |
|---|---|---|
| ok | 有实际读取的条目 | 使用条目，不推断其他栏目齐全 |
| empty_section | 同页明确展示无条目提示 | 合法空数据，不按系统故障重试 |
| not_rendered | 无足够正文证据 | 待核实，不能写成没有经历/学历 |
| parser_miss | 有候选卡无法解析，或部分行缺少可靠证据而被拒绝 | 保留已读条目并标为部分结果，提交诊断，不自动重读 |

旧数组模式下，`not_rendered / parser_miss` 返回专用错误码，而非静默 `[]`；只有明确空栏目才成功返回 `[]`。页面没有标题本身不能证明栏目为空。

页面操作超时：`page_operation_timeout`，message 和 `error.details` 含 stage、navigation。不自动重试；超时不证明底层浏览器操作已经取消。登录或 checkpoint 分别保留 `not_logged_in / verification_required`，停止依赖操作。

教育读取最多三次同页观察和两次滚动补偿，不刷新、不重新导航。读取证据来自当前页面；不得将旧回执当本次实测。上游子进程必须保留 stdout JSON、stderr、退出码；丢弃错误回执后仅报 Command failed 会丢失这些诊断。

完整简历编排仍由调用方负责。本次未新增主页/经历/教育组合命令，也不承诺一次导航能获取所有栏目。

## 扩展样本验收补充

教育栏目可能缺少日期、学位，或只有单一年份。缺项保持为空，单一年份保留原文，不推断起止；学校、学位必须按同一卡片边界对应，禁止从上一条借字段。

页面有正文却未提取出条目属于 parser_miss；明确显示空栏目才算 empty_section。not_rendered 不等于没有学历/经历。诊断保留有界 section_excerpt，失败时先检查已有原文，不为排错自动重开页面。

30人分层测试的调用成功不等于30人全部验收通过；分别统计实际连接级别、各栏目状态、字段核对和剩余问题。Windows验收须使用同一校验包，Mac通过不代替Windows通过。

## 字段证据与部分结果

- `diagnostics.rejected_rows` 非空时，即使 `items` 有有效条目也不能宣称完整读取。拒绝行只用于排错，不进入候选人履历。
- `diagnostics.recovered_rows` 保存被结构化卡片纠正的旧行及新字段，用于核对职位与公司错位；不能把恢复记录重复计为经历。
- `fields_match` 表示本条要求的字段有对应原文；`observed_fields_match` 仅表示 `observed_fields` 所列字段对应，`unobserved_fields` 仍未知。自雇而未列公司名时不得补造公司。
- 分组经历只能继承所属公司卡片的雇主；分组存在歧义时保留未知，不从附近职责文字猜测。
- 仅有一个月份的短期经历保留该月份，结束日期留空；正文中的年份不单独作为任职日期。附件文件名不计为学历。
