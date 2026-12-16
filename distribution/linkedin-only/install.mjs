#!/usr/bin/env node
import {updateSource} from './update-source.mjs';
import {installationTransaction,installJournal} from './install-transaction.mjs';
import {preflightSkills,replaceSkillSet,archiveLegacySkillBackups,retainedPath,preflightSkillMoves} from './skill-install.mjs';
import {findPackageRoot} from './package-root.mjs';
// Hunter 客户包装机:插件运行时 + Skills 安装。
// 本地模式: 解压后在本目录执行  node install.mjs [--force]
// 远程模式: node install.mjs --from <url> [--sha256 <hex>] [其他参数...]
// 在线登记: --product <slug> --version <v> --server <url> [--update-credential <cred>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  resolveNpmInvocation,
  resolveOpencliInvocation,
  runInvocation,
  spawnInvocation,
} from './process-distribution.mjs';
import { MINIMUM_NODE_VERSION, resolveInstallationTargets, supportsNodeVersion } from './target-distribution.mjs';

const argv = process.argv.slice(2);

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write('Usage: node install.mjs [--preflight [--json] | --dry-run | --recover-interrupted | --help] [--agent <name>] [--project-dir <path>] [--skills-dir <path> ...] [--state-dir <path>] [--product <slug>] [--version <version>] [--force]\n');
  process.exit(0);
}

function getArg(name) {
  const index = argv.indexOf(name);
  return index !== -1 ? argv[index + 1] : null;
}

function withoutArgs(args, names) {
  const result = [];
  for (let i = 0; i < args.length; i += 1) {
    if (names.includes(args[i])) {
      i += 1; // 跳过该参数的值
      continue;
    }
    result.push(args[i]);
  }
  return result;
}

// 读取 Skill 目录 SKILL.md frontmatter 的 name 字段,用于识别"猎策自己的旧版本"。
function readSkillName(skillDir) {
  const skillFile = path.join(skillDir, 'SKILL.md');
  if (!fs.existsSync(skillFile)) return null;
  const text = fs.readFileSync(skillFile, 'utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const name = match[1].match(/^name:\s*(.+)$/m);
  return name ? name[1].trim() : null;
}

// 目标目录已存在时,仅当它与本次安装的 Skill 同名(即猎策旧版本)时允许自动覆盖;
// 未知目录仍要求显式 --force,避免误删用户自己的同名目录。
function isHunterOwnedSkill(source, destination) {
  const sourceName = readSkillName(source);
  if (!sourceName) return false;
  return readSkillName(destination) === sourceName;
}

// 把已有目录改名让位(rename 不触发删除守卫),返回旧路径供调用方尽力清理;
// 目录不存在时返回 null。
function rotateDirectory(dir,stage) {
  if (!fs.existsSync(dir)) { journal.record(dir,null,stage);return null; }
  const rotated = `${dir}.old-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  journal.record(dir,rotated,stage);
  fs.renameSync(dir, rotated);
  return rotated;
}

function relinkRuntimeWorkspaces(runtimeDir, packages) {
  for (const runtimePackage of packages) {
    const link = path.join(runtimeDir, 'node_modules', runtimePackage.name);
    const target = path.join(runtimeDir, runtimePackage.path);
    try {
      if (!fs.lstatSync(link).isSymbolicLink()) continue;
      fs.unlinkSync(link);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    fs.mkdirSync(path.dirname(link), { recursive: true });
    // npm 在 Windows 使用绝对 junction，必须重新绑定到持久目录。
    fs.symlinkSync(
      process.platform === 'win32' ? target : path.relative(path.dirname(link), target),
      link, process.platform === 'win32' ? 'junction' : 'dir',
    );
  }
}

// 临时路径判定:系统临时目录或 Hunter 自己的安装/更新解压目录,
// 其中的 projectDir 等元数据不应写入安装回执。
function isTransientPath(candidate) {  const variants = new Set([path.resolve(candidate)]);
  try {
    variants.add(fs.realpathSync.native(candidate));
  } catch {
    // 路径不存在时只用文本形式判断。
  }
  for (const resolved of variants) {
    const tmpRoots = [os.tmpdir(), '/private/tmp', '/tmp'].map(root => path.resolve(root));
    for (const root of tmpRoots) {
      let realRoot = root;
      try {
        realRoot = fs.realpathSync.native(root);
      } catch {
        // 保留文本形式。
      }
      if (resolved === realRoot || resolved.startsWith(realRoot + path.sep)) return true;
    }
    if (/[/\\]hunter-(?:install|update|upgrade)-[^/\\]*[/\\]/.test(resolved)) return true;
  }
  return false;
}

// --from: 下载 → 校验 SHA-256 → 解压 → 委托包内 install.mjs 继续
const fromUrl = getArg('--from');
if (fromUrl) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunter-install-'));
  const tgzPath = path.join(tmpDir, 'package.tar.gz');
  console.log(`下载安装包: ${fromUrl}`);
  const response = await fetch(fromUrl);
  if (!response.ok) throw new Error(`下载失败: HTTP ${response.status}`);
  fs.writeFileSync(tgzPath, Buffer.from(await response.arrayBuffer()));

  const expectedSha = (getArg('--sha256') ?? response.headers.get('x-sha256'))?.toLowerCase();
  if (expectedSha) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(tgzPath)).digest('hex');
    if (actual !== expectedSha) {
      throw new Error(`安装包校验失败(期望 ${expectedSha},实际 ${actual}),已中止`);
    }
    console.log('SHA-256 校验通过');
  } else {
    console.warn('警告: 未提供 SHA-256,跳过完整性校验');
  }

  runInvocation({ command: 'tar', prefixArgs: [] }, ['-xzf', tgzPath, '-C', tmpDir]);
  const packageDir = findPackageRoot(tmpDir);
  if (!packageDir) throw new Error('安装包内容不正确: 未找到 install.mjs');

  const rest = withoutArgs(argv, ['--from', '--sha256']);
  const result = spawnInvocation(
    { command: process.execPath, prefixArgs: [] },
    [path.join(packageDir, 'install.mjs'), ...rest],
    { stdio: 'inherit' },
  );
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(result.status ?? 1);
}

const distributionRoot = path.dirname(fileURLToPath(import.meta.url));
const receipt = JSON.parse(fs.readFileSync(path.join(distributionRoot, 'distribution.json'), 'utf8'));
const runtimeRoot = path.join(distributionRoot, 'runtime');
const plugins = (receipt.requirements?.plugins ?? []).map(({ name }) => name);
const isolatedRuntime = fs.existsSync(path.join(runtimeRoot, 'opencli.mjs'));
const skills = (receipt.skills ?? []).map(({ id }) => id);
const product = getArg('--product') ?? receipt.product;
const version = getArg('--version') ?? receipt.version;
if (!/^[a-z0-9][a-z0-9-]*$/.test(product ?? '') || typeof version !== 'string' || !version.trim() || product !== receipt.product || version !== receipt.version) {
  process.stderr.write('installation_identity_mismatch: product/version must match distribution.json; omit these flags to use the package identity.\n');
  process.exit(2);
}
const targets = resolveInstallationTargets(argv,product);
const priorPath = product ? path.join(targets.stateRoot, 'installations', `${product}.json`) : null;
const previous = priorPath && fs.existsSync(priorPath) ? JSON.parse(fs.readFileSync(priorPath,'utf8')) : {};
const source = product ? updateSource({explicit:getArg('--server'),previous,manifest:receipt}) : null;
const skillsRoots = targets.skillRoots;
const pluginRegistrations = (isolatedRuntime ? [] : plugins).map((name) => {
  const registrationPath = path.join(os.homedir(), '.opencli', 'plugins', name);
  let exists = false;
  try {
    fs.lstatSync(registrationPath);
    exists = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { name, registrationPath, exists, willReplace: exists };
});
const plan = {
  schemaVersion: 1,
  platform: process.platform,
  node: { version: process.version, minimumVersion: MINIMUM_NODE_VERSION, ok: supportsNodeVersion(process.version) },
  agent: {
    requested: getArg('--agent') ?? 'auto',
    detected: targets.detectedAgent,
    selectionApplied: targets.selectionApplied,
  },
  plugins,
  pluginRegistrations,
  skills,
  skillTargets: skillsRoots,
  runtimeTarget: isolatedRuntime ? path.join(targets.stateRoot, 'packages', product, 'runtime') : runtimeRoot,
  product,
  version,
  stateTarget: targets.stateRoot,
  actions: [
    ...(plugins.length > 0 ? ['install-runtime', isolatedRuntime ? 'verify-bundled-plugins' : 'install-plugins'] : []),
    'install-skills',
    'write-installation-receipt',
  ],
  directoryMovePolicy:{windows_attempts:5,delays_ms:[200,600,1200,2000],overwrite:false,preflight:'fresh_empty_directory_only'},
  recommendedNextAction: 'node doctor.mjs',
};

const persistentFiles=[
    'install.mjs',
    'skill-install.mjs',
    'install-transaction.mjs',
    'doctor.mjs',
    'update.mjs',
    'process-distribution.mjs',
    'target-distribution.mjs',
    'package-root.mjs',
    'update-source.mjs',
    'distribution.json',
  ];
if(argv.includes('--recover-interrupted')){
  console.log(JSON.stringify(installJournal(plan,persistentFiles,true)));
  process.exit(0);
}
if(fs.existsSync(path.join(targets.stateRoot,'installation-logs',product+'.pending.json')))
  throw Error('installation_pending: inspect owner before --recover-interrupted');
if (argv.includes('--dry-run')) {
  process.stdout.write(`${JSON.stringify(plan)}\n`);
  process.exit(0);
}
if (argv.includes('--preflight')) {
  process.stdout.write(`${JSON.stringify(plan, null, argv.includes('--json') ? 2 : 0)}\n`);
  process.exit(plan.node.ok ? 0 : 30);
}

if (process.platform === 'win32' && isolatedRuntime) {
  const {inspectWindowsEnvironment} = await import('./runtime/windows-environment.mjs');
  const environment=await inspectWindowsEnvironment();
  console.log(JSON.stringify({stage:'windows-environment-preflight',...environment}));
  if(environment.runtime_ready!==true) console.error('Browser runtime is not ready; installation may continue but does not imply browser readiness. Startup permissions were not checked.');
}

const force = argv.includes('--force');
const logDirectory=path.join(targets.stateRoot,'installation-logs');
fs.mkdirSync(logDirectory,{recursive:true});
const logFile=path.join(logDirectory,`install-${Date.now()}-${crypto.randomUUID()}.jsonl`);
const installStarted=Date.now();let stageStarted=installStarted;let currentStage='preflight';
const moveOptions={onEvent:event=>installEvent('operation',event)};
const journal=installJournal(plan,persistentFiles);
Object.assign(moveOptions,journal);
const transaction=installationTransaction(moveOptions);
function installEvent(status,extra={}){
 fs.appendFileSync(logFile,JSON.stringify({time:new Date().toISOString(),elapsed_ms:Date.now()-installStarted,stage_elapsed_ms:Date.now()-stageStarted,stage:currentStage,status,...extra})+'\n',{mode:0o600});
}
console.log(`安装日志：${logFile}`);
process.on('uncaughtExceptionMonitor',error=>{if(error.rollback?.status==='failed')moveOptions.preserveJournal=true;try{installEvent('failed',{code:error.code??'installation_failed',message:error.message,rollback:transaction.rollback(),local_rollback:error.rollback??null,diagnostic:error.renameDiagnostic??null});}catch{}});
process.on('exit',code=>{if(code!==0){try{installEvent('process-exit',{exit_code:code,rollback:transaction.rollback()});}catch{}}});
function beginStage(name){installEvent('completed');currentStage=name;stageStarted=Date.now();installEvent('started');}
installEvent('started');
// Store only scope/version evidence, never credentials or the complete receipt.
installEvent('snapshot',{event:'installation_targets_before',product,
 previous:{version:previous.version??null,stateTarget:previous.stateTarget??null,skillTargets:previous.skillTargets??[]},
 planned:{version,stateTarget:targets.stateRoot,skillTargets:skillsRoots}});
preflightSkills(path.join(distributionRoot,'skills'),skillsRoots,skills,force);
preflightSkillMoves(skillsRoots,moveOptions);
console.log('安装阶段：Skill源文件与全部目标预检通过');
let pluginRuntimeRoot = runtimeRoot;
if (plugins.length > 0) {
  if (!fs.existsSync(runtimeRoot)) throw new Error('交付包缺少 runtime 目录');
  let dependencyRoot=runtimeRoot;
  if(product){
    pluginRuntimeRoot=path.join(targets.stateRoot,'packages',product,'runtime');
    beginStage('runtime-copy');
    const parent=path.dirname(pluginRuntimeRoot);
    fs.mkdirSync(parent,{recursive:true});
    for(const dir of fs.readdirSync(parent,{withFileTypes:true})){
      if(dir.isDirectory() && /^runtime\.staging-[a-f0-9-]+$/.test(dir.name))
        installEvent('staging-retained',{path:path.join(parent,dir.name),reason:'ownership_unconfirmed'});
    }
    const staged=pluginRuntimeRoot+'.staging-'+crypto.randomUUID();
    installEvent('staging',{path:staged,pid:process.pid});
    fs.cpSync(runtimeRoot,staged,{recursive:true,verbatimSymlinks:true,
      filter:source=>path.basename(source)!=='node_modules'});
    dependencyRoot=staged;
  }
  beginStage('runtime-dependencies');
  runInvocation(resolveNpmInvocation(), [fs.existsSync(path.join(dependencyRoot,'package-lock.json')) ? 'ci' : 'install',
    '--prefer-offline','--omit=dev','--no-audit','--no-fund',...(isolatedRuntime?['--ignore-scripts']:[])],{cwd:dependencyRoot});
  if (product) {
    beginStage('runtime-switch');
    const stagedRuntime=dependencyRoot;
    relinkRuntimeWorkspaces(stagedRuntime,receipt.runtime?.packages??[]);
    if(!fs.existsSync(path.join(stagedRuntime,'opencli.mjs')))throw new Error('runtime_stage_invalid');
    const staleRuntime=rotateDirectory(pluginRuntimeRoot,stagedRuntime);
    try{fs.renameSync(stagedRuntime,pluginRuntimeRoot);}
    catch(error){
      if(staleRuntime)try{fs.renameSync(staleRuntime,pluginRuntimeRoot);}
      catch(restore){moveOptions.preserveJournal=true;throw restore;}
      throw error;
    }
    transaction.directory(pluginRuntimeRoot,staleRuntime);
    relinkRuntimeWorkspaces(pluginRuntimeRoot,receipt.runtime?.packages??[]);
    console.log(`插件运行时已持久化到 ${pluginRuntimeRoot}`);
    if(staleRuntime)console.log(`旧运行时备份已保留：${staleRuntime}`);

  }

  const opencli = resolveOpencliInvocation(pluginRuntimeRoot);
  const runtimePackages = new Map(
    (receipt.runtime?.packages ?? []).map(runtimePackage => [runtimePackage.name, runtimePackage]),
  );
  if (isolatedRuntime) {
    for (const plugin of plugins) runInvocation(opencli, [plugin, '--help']);
  } else {
  // 已安装的同名插件先卸载再装(opencli install 不支持覆盖,file:// 路径随包变化)
  const listResult = spawnInvocation(opencli, ['plugin', 'list']);
  const installedPlugins = `${listResult.stdout || ''}${listResult.stderr || ''}`;
  const opencliPluginsDir = path.join(os.homedir(), '.opencli', 'plugins');
  for (const plugin of plugins) {
    const runtimePackage = runtimePackages.get(plugin);
    if (!runtimePackage) throw new Error(`交付包缺少插件运行时: ${plugin}`);
    const pluginPath = path.join(pluginRuntimeRoot, runtimePackage.path);
    if (installedPlugins.includes(plugin)) {
      // lock 有记录不等于可用:软链目标被系统清理后 existsSync 为假,
      // 此时 uninstall 会抛"未安装"中断升级。悬空软链自行清理,
      // install 的原子替换会覆盖 lock 记录。
      const pluginLink = path.join(opencliPluginsDir, plugin);
      let linkPresent = false;
      let linkReachable = false;
      let linkIsSymbolic = false;
      try {
        linkIsSymbolic = fs.lstatSync(pluginLink).isSymbolicLink();
        linkPresent = true;
        linkReachable = fs.existsSync(pluginLink);
      } catch {
        linkPresent = false;
      }
      if (linkPresent && linkIsSymbolic) {
        // 只解除注册链接，绝不把链接目标递归交给宿主的删除 shim。
        // 目标可能属于 TRAE / WorkBuddy / 其他 IDE 的共享运行时。
        fs.unlinkSync(pluginLink);
        console.warn(`警告: 插件 ${plugin} 使用注册软链接，已只解除链接本身。`);
      } else if (linkPresent && linkReachable) {
        runInvocation(opencli, ['plugin', 'uninstall', plugin]);
      } else if (linkPresent) {
        fs.unlinkSync(pluginLink);
        console.warn(`警告: 插件 ${plugin} 的注册软链已悬空(目标目录已被清理),已清理残留软链。`);
      } else {
        console.warn(`警告: 插件 ${plugin} 有注册记录但安装目录不存在,直接重新安装。`);
      }
    }
    runInvocation(opencli, ['plugin', 'install', pathToFileURL(pluginPath).href]);
  }
  }

}

beginStage('skills');
const skillReplacements=[];
for (const skillsRoot of skillsRoots) {
  fs.mkdirSync(skillsRoot, { recursive: true });
  for (const skill of skills) {
    const source = path.join(distributionRoot, 'skills', skill);
    const destination = path.join(skillsRoot, skill);
    skillReplacements.push({source,destination,prepare:stage=>{
      if(isolatedRuntime&&fs.existsSync(path.join(stage,'scripts/opencli-runtime.mjs'))){
        fs.writeFileSync(path.join(stage,'scripts/opencli-entry.json'),JSON.stringify({entry:path.join(pluginRuntimeRoot,'opencli.mjs')}));
      }
      if(['cskh-linkedin','cskh-linkedin-salesnav','cskh-sourcing-linkedin'].includes(skill)){
        const file=path.join(stage,'SKILL.md'),sourcePath=path.join(pluginRuntimeRoot,'packages/linkedin-workflow');
        let text=fs.readFileSync(file,'utf8');
        text=text.replaceAll('node ../../src/linkedin-cli.mjs','node "'+sourcePath+'/src/linkedin-cli.mjs"').replaceAll('node ../../src/cli.mjs','node "'+sourcePath+'/src/cli.mjs"').replaceAll('../../src/',sourcePath+'/src/').replaceAll('../../docs/',sourcePath+'/docs/').replaceAll('../../README.md',sourcePath+'/README.md');
        fs.writeFileSync(file,text);
      }
    }});
  }



}

const replacedSkills=replaceSkillSet(skillReplacements,moveOptions);
for(const item of replacedSkills)transaction.directory(item.destination,item.backup,retainedPath(item.destination,'failed'));
for(const item of replacedSkills)console.log(JSON.stringify({stage:'skill-replaced',...item}));
for(const root of skillsRoots)console.log(`Skills 已安装到 ${root}`);
beginStage('receipt-and-pointers');
// 在线登记:记录安装信息 + 把安装/更新脚本复制到固定位置(更新不依赖原解压目录)
if (product) {
  const home = targets.stateRoot;
  // 旧版本回执可能残留临时解压目录的 projectDir(系统清理后变成误导性脏数据)。
  const projectDir = targets.projectDir && !isTransientPath(targets.projectDir)
    ? targets.projectDir
    : null;
  const record = {
    product,
    version,
    serverUrl: source.serverUrl,
    updateCredential: getArg('--update-credential') ?? source.updateCredential,
    agent: targets.detectedAgent ?? targets.requestedAgent,
    projectDir,
    skillTargets: targets.skillRoots,
    stateTarget: targets.stateRoot,
    installedAt: new Date().toISOString(),
  };
  const installDir = path.join(home, 'installations');
  fs.mkdirSync(installDir, { recursive: true });
  const receiptFile=path.join(installDir,product+'.json');
  const nextReceipt=receiptFile+'.next-'+crypto.randomUUID();
  fs.writeFileSync(nextReceipt,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
  transaction.file(receiptFile,nextReceipt);
  fs.renameSync(nextReceipt,receiptFile);

  const packageHome = path.join(home, 'packages', product);
  fs.mkdirSync(packageHome, { recursive: true });
  for (const file of persistentFiles) {
    const source = path.join(distributionRoot, file);
    if (fs.existsSync(source)) {transaction.file(path.join(packageHome,file));fs.copyFileSync(source, path.join(packageHome, file));}
  }

  // 更新 Skill 通过这个安装时生成的指针定位真实状态目录，避免假定 ~/.hunter。
  for (const skillsRoot of skillsRoots) {
    const updateSkillRoot = path.join(skillsRoot, 'cskh-update');
    if (!skills.includes('cskh-update') || !fs.existsSync(updateSkillRoot)) continue;
    fs.writeFileSync(
      path.join(updateSkillRoot, '.hunter-installation.json'),
      `${JSON.stringify({ schemaVersion: 1, product, stateRoot: home }, null, 2)}\n`,
      { mode: 0o600 },
    );
  }
  console.log(`安装信息已登记到 ${path.join(installDir, `${product}.json`)}`);
  console.log(`以后更新请运行: node ${path.join(packageHome, 'update.mjs')}`);
}

console.log(`安装完成：${plugins.length} 个插件，${skills.length} 个 Skills × ${skillsRoots.length} 个 Agent 目录。`);

installEvent('completed');

const installedReceipt=priorPath?JSON.parse(fs.readFileSync(priorPath,'utf8')):null;
installEvent('snapshot',{event:'installation_targets_after',product,
 installed:{version:installedReceipt?.version??version,stateTarget:installedReceipt?.stateTarget??targets.stateRoot,skillTargets:installedReceipt?.skillTargets??skillsRoots}});
transaction.commit();
const archived=archiveLegacySkillBackups(skillsRoots,skills,moveOptions);
for(const item of archived.moved)console.log(JSON.stringify({stage:'legacy-skill-backup-archived',...item}));
for(const item of archived.warnings)console.error(JSON.stringify({stage:'legacy-skill-backup-warning',...item}));

// Commit already succeeded: a reporting failure must not masquerade as a rollback.
const summary={event:'installation_summary',outcome:archived.warnings.length?'succeeded_with_warnings':'succeeded',
 product,version,stateTarget:targets.stateRoot,skillTargets:skillsRoots,
 plugin_count:plugins.length,skill_count:skills.length,skill_target_count:skillsRoots.length,
 archived_count:archived.moved.length,archive_warning_count:archived.warnings.length,logPath:logFile};
try{installEvent('succeeded',summary);}
catch(error){console.error(JSON.stringify({event:'installation_log_warning',code:error.code??'log_write_failed',logPath:logFile}));}
console.log(JSON.stringify({...summary,elapsed_ms:Date.now()-installStarted}));
