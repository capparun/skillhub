/** Formal-release instructions: version and hash come from the published release record. */
export function linkedinUpgradePrompt({version,sha256,appUrl,environment}:{version:string;sha256:string;appUrl:string;environment:string}) {
 return `${environment}请升级已安装的猎策 LinkedIn，目标为官网正式版 ${version}。本次授权升级与本地验收，不授权 LinkedIn 搜索、详情读取、私信或发送。

官网：${appUrl}/skills/linkedin
目标产品：soho-sourcing
目标产品版本：${version}
目标安装包 SHA-256：${sha256}

1. 读取正式 cskh-update 的安装指针与完整回执，确认产品版本、stateRoot、全部 skillTargets；不猜路径、不加载 .old / backup 目录。产品版本与内部组件版本分别记录，不把组件版本不同判为升级失败。
2. 使用已安装 Skill 提供的官方更新器检查。已是目标版本则跳过安装；本地高于目标则保留，不降级。若官网版本或哈希已变化，先报告并刷新本提示词，不按旧目标盲目安装。
3. 检查匹配后执行一次官方升级，保留原安装目标、任务与配置，保持 NODE_OPTIONS。不要改源码、手工补回执、删锁、清备份、切换全局 OpenCLI 或自行换旧运行时。更新器失败时停止，报告阶段、退出码和日志路径；不要自动改成重装或反复重试。
4. 升级成功后运行持久目录 Doctor 和正式更新入口的只读检查各一次；核对回执与 distribution.json 的产品版本、全部安装目标及固定 CLI 入口，读取 installation_summary。若失败，报告安装器记录的回滚结果，不自行修补。
5. 读取本次安装的 cskh-linkedin/SKILL.md 及其要求的结果契约文档。用本地合成例子说明：3位具名用户＋7条匿名引用，应报告10条列表覆盖、3位具名用户、7条身份待确认引用；不能说10位已确认候选人。零具名不能单独判为限流；复用 operation_id 返回旧回执不算新搜索。
6. 表格交付：升级结果、产品版本、安装范围、Doctor、Skill实际加载路径、理解验证、耗时与日志。无法确认宿主加载新版时标未验证并提示刷新技能或新开对话；真实业务能力本轮未测，不能声称全部通过。`;
}
