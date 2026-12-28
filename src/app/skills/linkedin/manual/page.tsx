import type {Metadata} from 'next';
import {Copy} from '../copy-instruction';
import catalog from './commands.json';
import styles from './manual.module.css';
export const metadata:Metadata={title:'LinkedIn · 使用手册与 CLI 命令表｜猎策'};
function Example({text}:{text:string}) {
 return <div className={styles.example}><p>{text}</p><Copy text={text} label="复制示例" compact/></div>;
}
export default function Manual(){return <main className={styles.page}>
<nav className={styles.nav} aria-label="LinkedIn 站点导航"><a href="/skills/linkedin">产品介绍</a><a href="/skills/linkedin/install">安装升级</a><a href="/skills/linkedin/manual" aria-current="page">使用手册</a></nav>
<header className={styles.hero}><h1>LinkedIn 使用手册</h1>
<p>适用版本 v2.1.90　·　<a href="/skills/linkedin/install">首次安装或升级</a></p>
<p>复制下方示例，替换方括号里的内容，发给你的 AI 助手。已有主页链接可以直接核对履历，已有采集结果可以直接导出。</p></header>
<nav className={styles.contents} aria-label="手册目录">
<a href="#accounts">连接账号</a><a href="#workflow">找人和公司</a><a href="#profile">核对履历</a><a href="#coverage">看懂结果</a><a href="#export">导出资料</a><a href="#messages">消息与邀请</a><a href="#resume">中断处理</a><a href="#commands">命令参考</a>
</nav>
<section id="accounts" className={styles.docs}><h2>01　确认用哪个账号</h2>
<p>在电脑上打开 Chrome，在要使用的浏览器配置中启用 OpenCLI 扩展并登录 LinkedIn。安装后若助手找不到 Skill，请新建对话。多账号时，先确认姓名和个人主页链接。</p>
<Example text="请检查 LinkedIn 连接，列出已连接的 Chrome 配置。若有多个，等我选择后再核对当前登录姓名和主页链接。这次不搜索、不联系任何人。"/>
<p>普通账号可以从基础搜索开始。只有实际开通 Sales Navigator 的账号才能使用相应的高级筛选。不要把密码、验证码或登录凭据发给助手。</p></section>
<section className={styles.docs}><h2>连续执行时，怎样减少等待？</h2><p>如果已选定账号并允许使用人员搜索页核验身份，助手可以在同一次连接中先核对账号，再执行一次已确认的搜索或一批履历读取。首次连接仍需等待。搜索和打开主页分别授权，不会从名单自动跳转到简历。</p><p>账号不符或平台要求验证时会停止。结果不明时，请让助手先核对任务记录，不要重新提交。</p></section>
<section id="workflow" className={styles.docs}><h2>02　从岗位或公司开始找人</h2>
<p>说清硬性条件和加分项。先核对搜索方案中的账号、关键词、地区筛选、人数、页数和预计用时，再确认执行。关键词里写了城市，不一定已应用地区筛选。</p>
<p>后台搜索时，助手会核对结果卡片和翻页入口。页面没有加载完成时，不会把空白认作无人匹配。遇到账号验证、平台限制或结果不明时会停止。</p>
<Example text="在曼谷找国际学校物理老师，IB 教学经验优先。先看 1 页，最多 10 人。先展示搜索方案，等我确认后只读列表。去重后列出姓名、职位、地区、主页链接和待核实项。不要打开个人主页或联系任何人。"/>
<Example text="先找 5 家在新加坡开展业务的教育科技公司，列出业务、规模、当地业务证据和来源。先确认账号权限和筛选方案，等我选好公司再找人。"/>
<p>按有效人数找人时，可以这样说：“我要 10 位不同人选。先查一度，不足再补二度，最多看 30 条，每组最多 2 页。先列方案，等我确认。”只有具名且有本人主页的人选才计入目标。同一主页只算一次。二度搜索若首页仅前三位具名、其余明确匿名，第二页也全部明确匿名，即使还能翻页也会提前结束该组。请查看还差几人，再决定是否扩大范围。</p>
<p>逐项看实际浏览页数、去重人数和停止原因。达到人数上限只表示本轮结束。匿名结果、同名但主页不同的人要分开处理。列表里没有写 IB 经历的，先留作待核实。</p></section>
<section id="profile" className={styles.docs}><h2>03　核对一份或多份履历</h2>
<p>提供个人主页链接，或从上一步名单中点选。默认后台读取主页摘要、工作经历和教育详情。多位人选可一次给出链接和人数上限，按顺序处理。</p>
<Example text="请在后台只读这位候选人一次：[LinkedIn 个人主页链接]。按公司列出每段职位和任职日期，同公司多个岗位分开列。逐条列出学校、学位、日期和原文依据。标出缺失或归属不明的字段，不联系本人。"/>
<h3>需要技能、证书或头像时，请在采集前说明</h3>
<Example text="本次请额外读取技能和证书详情，列出技能、证书名称、颁发机构和日期。对照页面总数，注明实际读到几项。仅保留同一主页核验通过的本人头像，不切前台。"/>
<p>技能和证书可能分批出现。助手会按请求检查同人的详情页。头像需核对姓名和照片位置，无法确认时留空。涉及个人资料时，只请求工作所需且有权使用的内容。</p></section>
<section id="coverage" className={styles.docs}><h2>04　判断资料能否使用</h2>
<p>先看本次要求读哪些栏目，再看各栏目的原文和数量。整体 <code>ok</code> 只覆盖本次要求，未要求展开的栏目仍可能只有摘要。</p>
<ul><li><strong>已核全</strong>　例如页面显示 13 张证书，先出现 10 张，随后读到 13 张独立卡片，加载也已结束。</li>
<li><strong>已读到可见末尾</strong>　经历标记 <code>likely_complete</code> 时，已观察到底部稳定，平台未给出足够的完整性证明。</li>
<li><strong>部分读取</strong>　例如技能摘要显示 19 项，只读到 2 项。保留这 2 项，其他 17 项仍待核实。<code>partial</code> 不等于整份资料无效。</li>
<li><strong>未加载或无法解析</strong>　<code>not_rendered</code> 表示正文尚未出现，<code>parser_miss</code> 表示有内容但未能可靠识别。只有页面明确显示空态，才可报告该栏目为空。</li></ul>
<h3>为什么主页还在加载，教育却可以交付？</h3>
<p>从 2.1.82 起，如果主页仅教育摘要待加载，同一人的教育详情已稳定、数量和逐条原文核对通过，助手可采用详情交付。回执会标记 <code>homepage_resolution=education_detail_verified</code>，并保留主页原始状态。无需为了摘要重开主页。</p></section>
<section id="export" className={styles.docs}><h2>05　导出名单或个人资料</h2>
<h3>给同事看筛选结果</h3><Example text="请用刚才的寻访结果生成 HTML 报告和 CSV 表格，列出匹配依据、待核实项和来源链接，说明目标人数、实际人数和剩余范围。"/>
<h3>把已采集资料交给其他工具</h3>
<Example text="请从已有的 profiles.json 离线导出 [指定主页链接对应的一人或全部人选]，保存到新的本地目录。每人一份 candidate-profile.v1 JSON，附 manifest.json 和 SHA-256。保留原文、栏目状态与已核实头像，不重新访问 LinkedIn，不写入其他系统。"/>
<p>使用本产品保存的采集结果。缺少可靠身份或采集时间时，先检查原回执。清单列出姓名、主页链接、文件路径和校验值。分享前请核对接收人及个人资料授权。</p></section>
<section id="messages" className={styles.docs}><h2>06　查看消息、起草回复和邀请</h2>
<Example text="请查看最近 3 个会话各自最新一条消息，按会话列出时间、发言人、收发方向和已加载的完整原文。标出未读全的部分，只起草回复，不发送。"/>
<p>打开聊天可能改变已读状态。发送消息或邀请前，先核对账号、对方主页、联系渠道和全文。邀请还要确认是否带附言。若发送结果不明，先回查，不重复发送，也不自动改用付费 InMail。</p></section>
<section id="resume" className={styles.docs}><h2>07　任务停了怎么办？</h2>
<p>保留原任务目录和回执。遇到登录失效、平台验证或访问限制，先暂停操作，由你在原浏览器中处理。遇到超时或结果未知，先核对任务记录和会话，不删锁、不换账号重跑。</p>
<Example text="请只读检查上次任务的回执，列出已完成、部分完成、未执行和结果未知的人选。先说明哪些结果可以复用，哪些需要我确认，不重新搜索或采集。"/></section>
<section id="commands" className={styles.docs}><h2>给技术同事的命令参考</h2>
<p>日常操作直接使用上面的示例。技术集成请使用安装目录内的 <code>cskh-linkedin/scripts/opencli.mjs</code>。连续只读任务可使用入口的顶层命令 <code>read-task --input task.json</code> 复用桥接。以下命令属于 <code>hunter-linkedin</code>。</p>
<ul><li><code>identity-check</code>　核验当前登录身份。</li><li><code>search-plan</code>　执行已确认的搜索方案。需要列表原文时，在每组查询指定 <code>evidence: true</code>。</li>
<li><code>profile-read-batch</code>　单人和批量采集。按需指定 <code>skills_details</code>、<code>certification_details</code>、<code>profile_photo</code>。</li>
<li><code>candidate-profile-export</code> 与 <code>candidate-profile-export-batch</code>　从本地回执导出单人或批量资料。</li></ul>
<details><summary>历史命令目录（2026-10-26，仅供旧版对照）</summary><p>下列 {catalog.length} 项为旧版快照，参数和验证范围以实际安装版本的帮助为准。</p>
<div className={styles.tableWrap}><table><thead><tr><th>命令</th><th>用途</th><th>记录的验证情况</th></tr></thead><tbody>{catalog.map((c,i)=><tr key={c.command}><td><a href={`#cmd-${i}`}><code>{c.command}</code></a></td><td>{c.purpose}</td><td>{c.status}</td></tr>)}</tbody></table></div>
{catalog.map((c,i)=><article id={`cmd-${i}`} key={c.command} className={styles.docs}><h3><code>{c.command}</code></h3><p>{c.purpose} · {c.group}</p><p><strong>输入：</strong>{c.input}</p><p><strong>输出：</strong>{c.output}</p><p><strong>验证边界：</strong>{c.status}；{c.note}</p><p>{c.verification.label}。{c.verification.scope}</p><div className={styles.tableWrap}><table><thead><tr><th>参数</th><th>类型 / 必填</th><th>说明 / 默认值</th></tr></thead><tbody>{c.parameters.map((p,n)=><tr key={`${p.name}-${n}`}><td><code>{p.name}</code></td><td>{p.type} / {p.required}</td><td>{p.description}{p.default!==undefined&&p.default!==''?`；默认：${String(p.default)}`:''}</td></tr>)}</tbody></table></div><details><summary>补充参数说明</summary><pre>{c.params}</pre></details></article>)}
</details></section><footer className={styles.footer}><a href="/skills/linkedin">返回产品介绍</a><span>源目录：linkedin-cli-catalog.json；开发打包脚本不列入用户命令。</span></footer></main>}
