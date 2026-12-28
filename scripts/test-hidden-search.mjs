// Local browser regression. Never attach to a running browser or navigate to a public URL.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {inspectOrdinarySearchDOM,collectOrdinarySearch} from '../distribution/linkedin-only/runtime/packages/hunter-linkedin/lib/ordinary-search-collector.js';

const chrome=[process.env.CHROME_PATH,...[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
  .filter(Boolean).map(p=>join(p,'Google/Chrome/Application/chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome'].find(p=>p&&existsSync(p));
assert(chrome,'Google Chrome required');
const origin='https://www.linkedin.com'; // logical adapter input only
const route='/search/results/people/?keywords=local-regression';
function html(page){
  const cards=Array.from({length:10},(_,i)=>{
    const id=page===1?[1,2,3][i]:[3,4][i];
    const header=id?'<a href="'+origin+'/in/fixture-'+id+'/">Fixture '+id+' • 2nd</a>':'LinkedIn Member';
    return '<li class="reusable-search__result-container"><p>'+header+'</p><p>Role '+page+'-'+i+'</p><p>Test City</p></li>';
  });
  const buttons=[1,2,3].map(n=>'<button aria-label="Page '+n+'" aria-current="'+(page===n)+'">'+n+'</button>');
  return '<!doctype html><meta charset=utf-8><main hidden><ul>'+cards.join('')+'</ul><nav>'+buttons.join('')+'</nav></main>';
}
const hits=[],external=[];
const server=createServer((req,res)=>{
  if(![route,route+'&page=2'].includes(req.url)){res.writeHead(404);res.end();return;}
  const page=req.url===route?1:2;
  hits.push(page);
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; base-uri 'none'",'X-DNS-Prefetch-Control':'off','Cache-Control':'no-store'});
  res.end(html(page));
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const local='http://127.0.0.1:'+server.address().port;
const profile=mkdtempSync(join(tmpdir(),'hidden-search-'));
const browser=spawn(chrome,['--headless=new','--remote-debugging-pipe','--user-data-dir='+profile,
  '--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server','about:blank'],
  {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
const exited=once(browser,'exit');
let sequence=0,buffer='',sessionId;
const pending=new Map();
browser.stdio[4].setEncoding('utf8').on('data',chunk=>{
  const messages=(buffer+chunk).split('\0');buffer=messages.pop();
  for(const message of messages){
    const m=JSON.parse(message);
    if(m.method==='Network.requestWillBeSent'&&!m.params.request.url.startsWith(local+'/'))external.push(m.params.type);
    pending.get(m.id)?.(m);
  }
});
function send(method,params={},session=sessionId){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},10000);
    pending.set(id,m=>{
      clearTimeout(timer);pending.delete(id);
      if(m.error)reject(Error(m.error.message));else resolve(m.result);
    });
    browser.stdio[3].write(JSON.stringify({id,method,params,sessionId:session})+'\0');
  });
}
async function evaluate(expression){
  const r=await send('Runtime.evaluate',{expression,returnByValue:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description);
  return r.result.value;
}
async function navigate(url){
  assert([origin+route,origin+route+'&page=2'].includes(url));
  const href=local+url.slice(origin.length);
  const nav=await send('Page.navigate',{url:href});
  assert(!nav.errorText,nav.errorText);
  for(let i=0;i<80;i++){
    if(await evaluate('location.href==='+JSON.stringify(href)+' && document.readyState==="complete"'))return;
    await delay(50);
  }
  throw Error('local navigation failed');
}
async function read(){
  const frame=await evaluate('('+inspectOrdinarySearchDOM.toString()+')()');
  assert.equal(new URL(frame.url).origin,local);
  // Translate only the fixture origin, leaving query, page, DOM and pagination intact.
  frame.url=origin+frame.url.slice(local.length);
  return frame;
}
try{
  const version=(await send('Browser.getVersion')).product;
  const {targetId}=await send('Target.createTarget',{url:'about:blank',background:true});
  sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
  await send('Network.enable');
  await send('Network.setBlockedURLs',{urls:['https://*','http://*.linkedin.com/*']});
  await navigate(origin+route);
  const result=await collectOrdinarySearch({searchUrl:origin+route,read,navigate,limit:20,maxPages:2,
    anonymousPolicy:'continue',waitMs:5500,scroll:()=>{throw Error('unexpected scroll');}});
  const trace=Object.values(result.timing.layout_by_page);
  console.log(JSON.stringify({version,hits,external,stop:result.stop_reason,pages:result.page_observations,
    trace:trace.map(t=>[t.last.visibility,t.last.rendered_cards,t.last.hidden_main,t.return_reason,t.last.structure]),ms:result.timing.total_ms}));
  assert.deepEqual(external,[]);
  assert.deepEqual(hits,[1,2]);
  assert.equal(result.interruption,null);
  assert.equal(result.stop_reason,'page_limit');
  assert.equal(result.timing.navigations,1);
  assert.deepEqual(result.page_observations.map(p=>[p.page,p.named_people,p.anonymous_people]),[[1,3,7],[2,2,8]]);
  assert.deepEqual(result.results.map(r=>r.profileId),[1,2,3,4].map(i=>'fixture-'+i));
  for(const t of trace){
    assert.equal(t.return_reason,'stable_background_pager');
    for(const f of [t.first,t.last])assert.deepEqual([f.visibility,f.rendered_cards,f.hidden_main],['hidden',0,true]);
  }
} finally {
  server.close();server.closeAllConnections();
  if(browser.exitCode===null){
    sessionId=undefined;
    await send('Browser.close').catch(()=>{});
    const timer=setTimeout(()=>browser.kill(),5000);
    await exited;clearTimeout(timer);
  }
  rmSync(profile,{recursive:true,force:true,maxRetries:6,retryDelay:250});
}
