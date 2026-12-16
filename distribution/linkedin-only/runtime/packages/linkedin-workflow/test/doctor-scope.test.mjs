import test from 'node:test';import assert from 'node:assert/strict';import {doctor} from '../src/doctor.mjs';
test('bridge diagnostic does not claim provider account access',async()=>{
 const r=await doctor({profile:'example'},{run:async()=>({stdout:'2.0.2'}),transport:{profiles:async()=>({profiles:[{contextId:'example',connected:true}]})}});
 assert.equal(r.bridge.status,'selected_profile_connected');assert.equal(r.provider_access.linkedin,'not_checked');assert.equal(r.provider_access.salesnav,'not_checked');assert.match(r.command_routes['person.search'],/ordinary LinkedIn/);
});

test('browser session listing does not start the managed bridge',async()=>{
 const {requiresEnvironment}=await import('../../../environment-policy.mjs');
 assert.equal(requiresEnvironment({site:'browser',name:'session',args:['browser','session','list','--profile','example']}),false);
});
