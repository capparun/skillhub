import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCapabilitySnapshot} from '../lib/capability-probe.js';
const expected={profileUrl:'https://www.linkedin.com/in/example/',expectedName:'Example'};
const observation={profileUrl:expected.profileUrl,profileName:'Example',shapeSupported:true,navLinks:[]};
test('missing navigation is explicitly unobserved',()=>{
 const result=buildCapabilitySnapshot(observation,expected);
 assert.equal(result.session.inboxAvailable,false);
 assert.equal(result.session.inboxObservation,'not_observed');
 assert.ok(result.warnings.includes('inbox_navigation_not_observed'));
});
test('visible messaging navigation is recorded',()=>{
 const result=buildCapabilitySnapshot({...observation,navLinks:['/messaging/']},expected);
 assert.equal(result.session.inboxObservation,'visible');
 assert.equal(result.session.inboxAvailable,true);
});
