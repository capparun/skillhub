import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const root=new URL('../../',import.meta.url);
test('verify Skill delegates recovery and cannot reintroduce direct ensure instruction',()=>{
 const skill=readFileSync(new URL('distribution/linkedin-only/skills/cskh-linkedin-verify/SKILL.md',root),'utf8');
 assert.match(skill,/references\/quick-start-checks\.md/);
 assert.match(skill,/profile list/);
 assert.doesNotMatch(skill,/daemon ensure/);
});
test('quick start keeps health reuse and no host policy bypass',()=>{
 const text=readFileSync(new URL('distribution/linkedin-only/skills/cskh-linkedin/references/quick-start-checks.md',root),'utf8');
 assert.match(text,/复用已有桥接/);assert.match(text,/命令结束清理/);assert.match(text,/宿主拒绝立即停止/);assert.doesNotMatch(text,/提示用户正常打开产品/);
});
test('strict acceptance stops at interrupted install without alternative retries',()=>{
 const skill=readFileSync(new URL('distribution/linkedin-only/skills/cskh-linkedin-verify/SKILL.md',root),'utf8');
 assert.match(skill,/中断安装/);assert.match(skill,/不得另建目录重装/);assert.match(skill,/runtime_ready=null/);
});
