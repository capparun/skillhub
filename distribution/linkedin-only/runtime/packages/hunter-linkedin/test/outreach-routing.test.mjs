import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRelationshipState} from '../lib/relationship-state.js';
import {buildOutreachPlan} from '../lib/outreach-plan.js';
import {getRecommendedAction} from '../lib/linkedin-relationship.js';
const candidate={name:'Example',profileUrl:'https://www.linkedin.com/in/example/'};
for (const degree of ['1st','· 1st','• 1st','1st degree connection','1度','一度']) {
 test(`first degree from target page: ${degree}`,()=>{
  const state=resolveRelationshipState({candidate,connections:[],profile:{connectionDegree:degree}});
  assert.equal(state.isConnected,true);
  assert.equal(buildOutreachPlan({candidate,relationshipState:state}).primaryChannel,'linkedin_message');
 });
}
test('existing InMail history alone does not grant ordinary messaging',()=>{
 const state=resolveRelationshipState({candidate,profile:{hasConversation:true,connectionDegree:'2nd'}});
 assert.equal(state.hasConversation,true);
 assert.equal(state.canMessage,false);
 assert.equal(buildOutreachPlan({candidate,relationshipState:state}).primaryChannel,'pause');
});
test('first degree with chat remains ordinary messaging',()=>{
 const state=resolveRelationshipState({candidate,profile:{hasConversation:true,connectionDegree:'1st'}});
 assert.equal(buildOutreachPlan({candidate,relationshipState:state}).primaryChannel,'linkedin_message');
});
test('unknown relationship never defaults to paid InMail',()=>{
 assert.equal(getRecommendedAction({}).action,'pause');
 assert.equal(getRecommendedAction({connectionDegree:'3度'}).action,'pause');
 assert.equal(buildOutreachPlan({candidate,relationshipState:{hasConversation:true}}).primaryChannel,'pause');
});
test('message button alone is not evidence of free messaging',()=>{
 const state=resolveRelationshipState({candidate,profile:{actions:['Message']}});
 assert.equal(state.canMessage,false);
 assert.equal(buildOutreachPlan({candidate,relationshipState:state}).primaryChannel,'pause');
});
