'use client';
import {useSyncExternalStore,useState} from 'react';
import Link from 'next/link';

import {freeCliCommand,windowsCliCommand} from '@/lib/prompts';
import {type ReleaseState} from '@/lib/product-release';
import {useId} from 'react';
import styles from './landing.module.css';

import {linkedinUpgradePrompt} from '@/lib/linkedin-upgrade-prompt';
function Copy({text,label}:{text:string;label:string}) {
 const [copied,setCopied]=useState<string|null>(null);
 const [copyError,setCopyError]=useState(false);
 const id=useId();
 async function copy(){try{await navigator.clipboard.writeText(text);setCopied(text);setCopyError(false);}catch{setCopied(null);setCopyError(true);}}
 return <div className={styles.inlineCopy}><button type="button" onClick={copy}>{label}</button><span role="status">{copyError?'复制未成功，请展开指令手动复制':copied===text?'已复制':''}</span><details><summary>展开指令</summary><pre id={id}>{text}</pre><p>复制失败时，可选中上方全文手动复制。</p></details></div>;
}
type Props={release:{version:string;sha256:string}|null;releaseState:ReleaseState;appUrl:string;view?:'overview'|'install'};
const subscribePlatform=()=>()=>{};
const detectPlatform=(): 'mac'|'windows'=>/Windows/i.test(navigator.userAgent)?'windows':'mac';
const serverPlatform=(): 'mac'|'windows'=>'mac';
const agents=['WorkBuddy','Codex','Claude Code','其他本地 AI 助手'];
const tasks={
  people:'请使用 LinkedIn Skill 找人。岗位或目标角色：[填写]；地区：[填写]；硬性条件：[填写]；优先条件：[填写]；目标人数：[填写]。先确认当前 Chrome Profile、LinkedIn 账号及可用权限，再与我确认筛选方案和本次执行范围。每轮记录条件、结果总数与已读数量，按数量决定是否调整条件或继续翻页。评估已采集的人选，缺少证据的标明原因；用表格交付姓名、公司、职位、匹配依据、待确认项和来源链接。不发送消息或邀请。',
  companies:'请使用 LinkedIn Skill 找公司。目标行业或产品：[填写]；公司规模：[填写]；业务地区：[填写]；必须满足的条件及证据要求：[填写]；目标家数：[填写]。先核实账号是否具备 Sales Navigator；没有权限时说明普通 LinkedIn 可做的范围，不假定有高级筛选。和我确认筛选条件与执行范围，记录每轮总数及已读数量，去重并逐家评估。人数估算须标明依据与不确定性。输出公司、业务、规模、地区、符合依据和来源链接的表格。不联系任何人。',
  messages:'请使用 cskh-outreach 查看最近 3 个 LinkedIn 会话的最新一条完整消息。先核对当前账号，有多个账号时让我选择。逐个读取，不摘要、不截断，保留原文换行；列出会话对象、时间、发言人和“我发出／我收到／无法确认”。收件箱预览只用于定位，无法确定方向时明确说明。读取可能改变已读状态；不回复、不发送消息或邀请。',
  existing:'请使用 LinkedIn Skill 研究这份已有名单：[粘贴公司或人员链接]。研究目的：[填写]；需要核实的信息：[填写]。复用已有资料，仅补充任务需要的信息。每个对象都给出结论、依据、缺口和来源；无法访问的单独说明，不用“未评估”代替已经能完成的判断。执行范围先与我确认；不发送消息或邀请。'
};
export function LinkedInLanding({release,releaseState,appUrl,view='overview'}:Props){
 const [chosenPlatform,setPlatform]=useState<'mac'|'windows'|null>(null);const [agent,setAgent]=useState('WorkBuddy');const [task,setTask]=useState<keyof typeof tasks>('people');const [taskCopied,setTaskCopied]=useState<string|null>(null);
 const detectedPlatform=useSyncExternalStore(subscribePlatform,detectPlatform,serverPlatform);
 const platform=chosenPlatform??detectedPlatform;
 const command=(platform==='windows'?windowsCliCommand:freeCliCommand)({appUrl,productSlug:'soho-sourcing'});
 const target=`我使用 ${agent}，系统是 ${platform==='windows'?'Windows':'macOS'}。`;
 const install=`${target}请安装猎策 LinkedIn 正式版 ${release?.version??''}。先核对 Node.js 22+、npm、Chrome，以及此助手实际支持的本地 Skill 目录和命令执行权限。按安装器支持的目标参数或 HUNTER_SKILLS_DIR 指定正确的 Skill 目录；不要猜路径或覆盖其他插件配置。执行官网命令：\n${command}\n安装包 SHA-256 应为 ${release?.sha256??''}（不是安装脚本的哈希）。完成后执行安装包提供的 doctor，保存安装回执，确认助手可发现 cskh-linkedin 与 cskh-linkedin-salesnav。命令调用优先用回执中的包内 OpenCLI 启动入口，不假定系统 PATH 上的 opencli 就是本包版本。失败时报告阶段与日志，不反复重装。不要自动执行搜索、发送消息或邀请。`;
 const connect=`${target}请读取猎策 LinkedIn 安装回执，使用包内 OpenCLI 检查浏览器连接。浏览器扩展使用 Chrome 商店官方 OpenCLI，不使用猎聘 HL MCP 或开发候选扩展。列出实际连接的 Chrome Profile，识别 LinkedIn 登录账号；多个 Profile 时确认目标账号后绑定。分别核实普通 LinkedIn、Premium、Sales Navigator 的可用能力，不把 Premium 等同于 Sales Navigator，不把未知余额说成零。RPS 尚未实现。优先复用现有标签，不重复打开首页；遇到登录、验证或访问限制时停止并说明。只做连接与账号检查，不搜索、不读取私信、不发送消息或邀请。`;
 const diagnose=`${target}请诊断猎策 LinkedIn 为什么不能使用。依次读取已有安装回执并检查 Skill 目录、包内 CLI 与 doctor，然后检查官方 OpenCLI 扩展连接、目标 Chrome Profile、LinkedIn 登录账号和实际权限。先报告具体卡在哪一步，再给出最小修复步骤；不要反复重装、覆盖其他工具、切换账号或自动升级。不要搜索、读取私信、发送消息或邀请。`;
 const upgrade=release?linkedinUpgradePrompt({...release,appUrl,environment:target}):'';
 const nav=<nav className={styles.nav} aria-label="LinkedIn 站点导航"><Link aria-current={view==='overview'?'page':undefined} href="/skills/linkedin">产品介绍</Link><Link aria-current={view==='install'?'page':undefined} href="/skills/linkedin/install">安装升级</Link><Link href="/skills/linkedin/manual">使用手册</Link></nav>;
 if(view==='overview') return <main className={styles.page}>{nav}
 <header className={styles.intro}>
   <p className={styles.edition}>猎策 · LinkedIn　/　v2.1.90</p>
   <h1>LinkedIn 人才寻访</h1>
   <p>把岗位要求或候选人链接发给 WorkBuddy 等 AI 助手。用你自己的 LinkedIn 账号找人、核对履历，拿到一份有来源、能复查的候选名单。</p>
   <p>想找 10 位能核对身份的人？可以先搜一度人脉，不足时再按你确认的方案补搜二度。只计算有姓名和本人主页的不同人选，匿名卡片单独统计。只看名单时不会自动打开个人主页。</p>
   <div className={styles.links}><Link href="/skills/linkedin/install">安装或升级</Link><Link href="/skills/linkedin/manual">查看手册与示例</Link></div>
 </header>
 <aside className={styles.example} aria-label="寻访示例">
   <strong>试试这样问助手</strong>
   <p>“帮我在曼谷找国际学校物理老师。先看 10 位，把有 IB 教学经历证据的人单列出来，证据不足的标为待核实。先给我看搜索方案。”</p>
   <a href="/skills/linkedin/manual#workflow">复制搜索示例 →</a>
 </aside>
 <section className={styles.feature}><h2>先看名单，再决定深入了解谁</h2>
 <p>按岗位、地区和目标公司找人，也可以先研究公司。确认账号、条件和人数后再搜索。先看列表中的职位、地区与主页链接，选中人选后再读详情。高级筛选取决于你的 Sales Navigator 权限。</p></section>
 <section className={styles.feature}><h2>核对履历，分清已读到和待核实的内容</h2>
 <p>默认在后台核对工作经历与教育详情，保留职位、公司、日期和原文。需要时可指定核对技能、证书或头像。遇到分批加载的证书，助手会核对卡片和页面总数。无法核全时，保留已读资料并说明缺口。</p>
 <a href="/skills/linkedin/manual#profile">已有主页链接，直接核对履历 →</a></section>
 <section className={styles.feature}><h2>把筛选结果带到下一步</h2>
 <p>给团队看名单，可生成带匹配依据和来源的 HTML 报告与 CSV 表格。要把个人资料交给其他工具，可从已保存的结果导出标准 JSON 和文件清单，无需再次打开候选人主页。</p>
 <a href="/skills/linkedin/manual#export">查看两种交付方式 →</a></section>
 <section className={styles.feature}><h2>看清往来记录，再决定如何联系</h2>
 <p>查看最近会话或指定聊天，区分对方回复和自己发出的消息。可以只起草，不发送。发送前须确认账号、收件人、渠道和全文。</p>
 <a href="/skills/linkedin/manual#messages">查看消息示例 →</a></section>
 <p className={styles.requirements}>使用前请准备好 Chrome、OpenCLI 扩展和已登录的 LinkedIn 账号。<a href="/skills/linkedin/install">查看安装步骤</a></p>
 </main>;
 return <main className={styles.page}>{nav}<h1>安装与升级</h1><p>首次使用先安装、再连接账号。已经安装过的用户可直接<a href="#upgrade">升级版本</a>。</p>
 <section id="installation" className={styles.installation}><span id="install-center"/><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>第一次使用</p><h2>安装好，再连接你的账号</h2></div><p>复制指令，交给你的 AI 助手执行。</p></div>
 <div id="environment" className={styles.environment}><h3>你在哪个环境使用？</h3><div className={styles.selectors}><label>电脑系统<select aria-label="电脑系统" value={platform} onChange={e=>setPlatform(e.target.value as 'mac'|'windows')}><option value="mac">macOS</option><option value="windows">Windows</option></select></label><label>AI 助手<select aria-label="AI 助手" value={agent} onChange={e=>setAgent(e.target.value)}>{agents.map(a=><option key={a}>{a}</option>)}</select></label></div><p className={styles.note}>安装、连接和升级指令都会跟随你的选择更新。</p></div>
 <article className={styles.step}><span className={styles.stepNumber}>01</span><div className={styles.stepContent}><h3>安装 Skill</h3><p>复制到 {agent} 的新对话，助手会检查环境并安装官方版本。</p>{releaseState==='ready'&&release?<><Copy text={install} label="复制安装指令"/><details><summary>手动安装、下载与校验</summary><Copy text={command} label="复制终端命令"/><a href={`${appUrl}/api/products/soho-sourcing/download`}>下载 v{release.version} 安装包</a><p className={styles.code}>SHA-256：{release.sha256}</p></details></>:<div role="alert"><p>暂时无法获取正式版本，安装指令尚不可用。</p><button className={styles.secondary} onClick={()=>window.location.reload()}>重新获取版本</button><Link href="/">查看产品与访问权限</Link></div>}<span className={styles.check}>完成标志：助手确认已安装，并报告安装位置。</span></div></article>
 <article className={styles.step}><span className={styles.stepNumber}>02</span><div className={styles.stepContent}><h3>连接浏览器和账号</h3><p>在目标 Chrome 用户配置中启用 <a href="https://chromewebstore.google.com/detail/opencli/ildkmabpimmkaediidaifkhjpohdnifk" target="_blank" rel="noreferrer">官方 OpenCLI 扩展 ↗</a>，并登录你要使用的 LinkedIn 账号。</p><Copy text={connect} label="复制连接检查指令"/><span className={styles.check}>完成标志：助手说出正确账号和可用功能。随后即可开始任务。</span></div></article>
 </section>
 <section id="upgrade" className={styles.upgrade}><div className={styles.upgradeIntro}><p className={styles.eyebrow}>已经安装过</p><h2>升级就好，不用重新开始。</h2><p>沿用原安装目录，保留任务和配置。</p></div><div>{releaseState==='ready'&&release?<><p className={styles.releaseVersion}>正式版 <strong>v{release.version}</strong></p><p className={styles.note}>{platform==='windows'?'Windows':'macOS'} · {agent}　<a href="#environment">修改环境</a></p><Copy text={upgrade} label="复制完整升级提示词"/></>:<p role="status">暂时无法获取正式版本，请稍后重试。</p>}<p className={styles.note}>升级后刷新技能或新开对话，加载新版。</p></div></section>
 <section id="start" className={styles.installation}><span id="usage-examples"/><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>开始第一个任务</p><h2>选一件事，直接交给助手</h2></div><p>把方括号换成你的需求。</p></div><div className={styles.taskTabs} role="group" aria-label="选择任务">{([['people','找候选人'],['companies','找公司'],['existing','研究已有名单'],['messages','查看消息']] as const).map(([id,label])=><button key={id} aria-pressed={task===id} onClick={()=>setTask(id)}>{label}</button>)}</div><pre className={styles.taskTemplate}>{tasks[task]}</pre><button className={styles.secondary} onClick={async()=>{try{await navigator.clipboard.writeText(tasks[task]);setTaskCopied(tasks[task]);}catch{setTaskCopied('error');}}}>复制任务模板</button><span className={styles.copyStatus} role="status">{taskCopied===tasks[task]?' 已复制':taskCopied==='error'?' 复制失败，请手动复制上方全文':''}</span><div className={styles.outcome}><strong>你会拿到什么？</strong><p>{task==='messages'?'会话对象、时间、完整消息和收发方向。无法确认的单独标明，不会自动回复。':'带来源与判断依据的表格名单。搜索量、主页读取量和时间先确认；结果不足按实际交付，不自动发消息。'}</p></div></section>
 <section id="diagnostics" className={styles.installation}><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>遇到问题</p><h2>先检查，不用反复重装</h2></div><Copy text={diagnose} label="复制诊断指令"/></div><div className={styles.problemList}>{[['助手找不到 Skill','核对安装目录，刷新技能或新开对话。'],['Chrome 开着，却找不到账号','核对目标 Chrome 用户配置中的官方扩展是否连接。'],['没有高级搜索或公司筛选','先确认 Sales Navigator 权限；Premium 不等于 Sales Navigator。'],['下载或升级失败','保留完整错误和日志，区分网络与安装问题。']].map(([title,body])=><details key={title}><summary>{title}</summary><p>{body}</p></details>)}</div><p className={styles.note}>安装诊断通过不等于所有账号功能可用。遇到登录验证或访问限制，停止平台操作。</p></section>
 <footer className={styles.footer}><span>猎策 · LinkedIn 寻访</span><Link href="/skills/linkedin/manual">查看完整手册与命令参考 ↗</Link><Link href="/gllue/">下一步：谷露人才库查重 →</Link></footer>
 </main>;
}
