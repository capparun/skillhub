import test from 'node:test';
import assert from 'node:assert/strict';
import {captureCardEvidence,replaySearchCards} from '../lib/search-card-evidence.js';
import {__test__} from '../scout.js';
const parse=__test__.parseLinkedInNameCard;
const row={profileUrl:'https://www.linkedin.com/in/fixture/',rawLines:['Fixture Person • 3rd+','Software Engineer @ Stripe | Ex-Amazon, Ex-BrowserStack','Greater Indore Area'],openToWork:{source:'https://www.linkedin.com/search/results/people/',observed_at:'2026-12-06T00:00:00Z'},title:'Greater Indore Area',headline:'Greater Indore Area',location:'Software Engineer @ Stripe | Ex-Amazon, Ex-BrowserStack'};
test('evidence preserves observed line order and is an independent copy',()=>{const e=captureCardEvidence(row);assert.deepEqual(e.raw_lines,row.rawLines);assert.notEqual(e.raw_lines,row.rawLines);assert.equal(e.source_url,row.openToWork.source);});
test('replay uses production parser and does not call a browser',()=>{const result=replaySearchCards({ok:true,data:{candidates:[{...row,card_evidence:captureCardEvidence(row)}]}},parse);assert.equal(result.platform_reads,0);assert.equal(result.items[0].parsed.title,row.location);assert.equal(result.items[0].parsed.location,'Greater Indore Area');assert.equal(result.items[0].matches_previous,false);});
test('old output cannot manufacture evidence from derived fields',()=>{assert.equal(captureCardEvidence({title:'x',location:'y'}).status,'unavailable');assert.equal(replaySearchCards({candidates:[row]},parse).items[0].status,'missing_evidence');});
test('rejects evidence linked to another person or malformed lines',()=>{const e=captureCardEvidence(row);assert.throws(()=>replaySearchCards({candidates:[{...row,card_evidence:{...e,profile_url:'other'}}]},parse),{code:'invalid_card_evidence'});assert.throws(()=>replaySearchCards({candidates:[{...row,card_evidence:{...e,raw_lines:[42]}}]},parse),{code:'invalid_card_evidence'});});

test('fixed CLI accepts input without a browser or lifecycle events',async()=>{
 const fs=await import('node:fs');const os=await import('node:os');const path=await import('node:path');const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scout-replay-'));
 try{const input=path.join(dir,'input.json');fs.writeFileSync(input,JSON.stringify({candidates:[{...row,card_evidence:captureCardEvidence(row)}]}));
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('../../../opencli.mjs',import.meta.url)),'hunter-linkedin','scout-replay','--input',input,'-f','json'],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,result.stderr+result.stdout);const receipt=JSON.parse(result.stdout);assert.equal(receipt.ok,true);assert.equal(receipt.data.platform_reads,0);assert.equal(receipt.data.items[0].parsed.location,'Greater Indore Area');assert.doesNotMatch(result.stderr,/bridge_lifecycle/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('background evidence is explicitly distinct from visible text',()=>{
 const e=captureCardEvidence({...row,card_source:'background_dom'});
 assert.equal(e.representation,'background_dom_paragraphs');
 assert.deepEqual(e.raw_lines,row.rawLines);
});
test('background header preserves name without inventing a degree and keeps replay consistent',()=>{
 for(const [header,degree] of [['Test Person',''],['Test Person·2nd','2nd'],['Test Person • 3rd+','3rd+'],['Test Person 1st','1st'],['测试姓名 • 2 度','2nd'],['测试姓名 • 3 度 +','3rd+']]){
  const rawLines=[header,'Project Manager','London'];
  const parsed=parse(rawLines.join('\n'),'background_dom');
  assert.deepEqual(parsed,{name:header.startsWith('测试')?'测试姓名':'Test Person',title:'Project Manager',location:'London',degree});
  const card_evidence=captureCardEvidence({...row,rawLines,card_source:'background_dom'});
  assert.equal(replaySearchCards({candidates:[{...row,...parsed,headline:parsed.title,card_evidence}]},parse).items[0].matches_previous,true);
 }
});
