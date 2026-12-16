import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requiresEnvironment} from '../../distribution/linkedin-only/runtime/environment-policy.mjs';
test('local commands and help never start bridge',()=>{for(const name of ['plan','task-create','task-status','task-report','salesnav-doctor','salesnav-export','capability-catalog'])assert.equal(requiresEnvironment({site:'hunter-linkedin',name}),false);assert.equal(requiresEnvironment({site:'linkedin',name:'inbox',browser:true,args:['--help']}),false);});
test('browser and orchestrators share readiness',()=>{for(const name of ['task-execute','task-continue','salesnav-lead-search'])assert.equal(requiresEnvironment({site:'hunter-linkedin',name}),true);assert.equal(requiresEnvironment({site:'linkedin',name:'inbox',browser:true}),true);assert.equal(requiresEnvironment({site:'browser',name:'eval'}),true);});
test('cleanup and tab inventory do not revive stopped services',()=>{assert.equal(requiresEnvironment({site:'browser',name:'close'}),false);assert.equal(requiresEnvironment({site:'browser',name:'tab',args:['browser','tab','list']}),false);assert.equal(requiresEnvironment({site:'browser',name:'tab',args:['browser','tab','new']}),true);});
test('profile inventory prepares bridge but local profile settings and help do not',()=>{
 assert.equal(requiresEnvironment({site:'profile',name:'list'}),true);
 for(const name of ['rename','use'])assert.equal(requiresEnvironment({site:'profile',name}),false);
 assert.equal(requiresEnvironment({site:'profile',name:'list',args:['--help']}),false);
});
test('only interruption acknowledgement needs the bridge for idle session verification',()=>{
 const needs=(...args)=>requiresEnvironment({site:'hunter-linkedin',name:'review-account',args});
 const flag='--acknowledge-interrupted-url', url='https://www.linkedin.com/in/example/';
 assert.equal(needs('--context','sample'),false);
 assert.equal(needs('--resume-revision','revision'),false);
 assert.equal(needs(flag,url,'--help'),false);
 assert.equal(needs(flag,url),true);
 assert.equal(needs(flag+'='+url),true);
});
