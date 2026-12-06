import test from 'node:test';
import assert from 'node:assert/strict';
import {linkedinUpgradePrompt} from '../src/lib/linkedin-upgrade-prompt';
test('formal upgrade prompt uses current release and preserves safe upgrade boundaries',()=>{
 for(const version of ['2.1.29','2.1.30']){
 const prompt=linkedinUpgradePrompt({version,sha256:'a'.repeat(64),appUrl:'https://example.test',environment:'Windows WorkBuddy'});
 for(const text of [version,'a'.repeat(64),'https://example.test/skills/linkedin','全部 skillTargets','不降级','官方更新器','不要自动改成重装','10条列表覆盖','真实业务能力本轮未测'])assert.ok(prompt.includes(text),text);
 }
});
