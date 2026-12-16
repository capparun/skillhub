import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {getRegistry} from '@jackwener/opencli/registry';
import {installLinkedInCompatibility} from '../../../linkedin-compat.js';
import {findProfileServicesLink,observeServicesPage} from '../lib/services-scope.js';

await installLinkedInCompatibility(fileURLToPath(new URL('../../../node_modules/@jackwener/opencli/',import.meta.url)));
const command=getRegistry().get('linkedin/services-read');
const profileUrl='https://www.linkedin.com/in/test-person/';
const safeUrl='https://www.linkedin.com/services/page/safe/';

function fakePage(scopedUrl,{returnedUrl=safeUrl}={}) {
 const visited=[],observations=[];
 return {visited,observations,async goto(url){visited.push(url);},async wait(){},async evaluate(expression,...args){
  if(expression===findProfileServicesLink){observations.push(args[0]);return {services_url:scopedUrl};}
  if(expression===observeServicesPage)return {url:returnedUrl,main_text:'Services provided\nConsulting'};
  if(typeof expression==='string' && expression.includes('services_provided:'))return {service_url:returnedUrl,page_title:'Services',services_provided:['Consulting']};
  return false; // Authentication probe: signed in.
 }};
}

test('actual registered command never navigates an unowned recommendation link',async()=>{
 const page=fakePage('');
 await assert.rejects(command.func(page,{'profile-url':profileUrl}),/no data/i);
 assert.deepEqual(page.visited,[profileUrl]);
 assert.deepEqual(page.observations,[{expectedProfileUrl:profileUrl}]);
});
test('actual registered command retains upstream read when the scoped link is verified',async()=>{
 const page=fakePage(safeUrl);
 const result=await command.func(page,{'profile-url':profileUrl});
 assert.deepEqual(page.visited,[profileUrl,safeUrl]);
 assert.equal(result[0].service_url,safeUrl);assert.equal(result[0].services_provided,'Consulting');
});
test('different services page identity is rejected',async()=>{
 const page=fakePage(safeUrl,{returnedUrl:'https://www.linkedin.com/services/page/other/'});
 await assert.rejects(command.func(page,{'profile-url':profileUrl}),/services_page_identity_mismatch/);
});
test('optional evidence captures the same services page',async()=>{
 const previous=process.env.HUNTER_PROFILE_EVIDENCE;process.env.HUNTER_PROFILE_EVIDENCE='1';
 try {
  const [row]=await command.func(fakePage(safeUrl),{'profile-url':profileUrl});
  assert.equal(row.service_page_evidence.same_page,true);
  assert.match(row.service_page_evidence.page_excerpt,/Consulting/);
 } finally {if(previous===undefined)delete process.env.HUNTER_PROFILE_EVIDENCE;else process.env.HUNTER_PROFILE_EVIDENCE=previous;}
});
test('owner default keeps the upstream edit and media read sequence',async()=>{
 const page=fakePage(safeUrl);
 const [row]=await command.func(page,{});
 assert.deepEqual(page.visited,[
  'https://www.linkedin.com/in/me/',safeUrl,
  'https://www.linkedin.com/services/page/safe/edit/',
  'https://www.linkedin.com/services/page/safe/media/',
 ]);
 assert.equal(row.service_url,safeUrl);
 assert.deepEqual(page.observations,[{expectedProfileUrl:''}]);
});
test('explicit services URL uses the actual registered command without profile discovery',async()=>{
 const page=fakePage('');
 const [row]=await command.func(page,{'services-url':safeUrl});
 assert.deepEqual(page.visited,[safeUrl]);
 assert.equal(page.observations.length,0);
 assert.equal(row.service_url,safeUrl);
});
test('explicit services URL rejects a different returned page',async()=>{
 const page=fakePage('',{returnedUrl:'https://www.linkedin.com/services/page/other/'});
 await assert.rejects(command.func(page,{'services-url':safeUrl}),/services_page_identity_mismatch/);
});
