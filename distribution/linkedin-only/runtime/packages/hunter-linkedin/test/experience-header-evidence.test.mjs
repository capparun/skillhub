import test from 'node:test';
import assert from 'node:assert/strict';
import {experienceHeaderEvidence,inferredEmployerEvidence} from '../lib/profile-evidence.js';

const row = {title:'Teacher', company:'Example School', date_range:'Jan 2020 - Present',
  raw_text:'Example School\nTeacher\nJan 2020 – Present',evidence_header:'Example School | Teacher | Jan 2020 – Present'};
const page = 'Example School\nTeacher\nJan 2020 – Present';

test('card evidence requires all three fields on the same page', () => {
  assert.equal(experienceHeaderEvidence(row,page,true).verdict,'fields_match');
  assert.equal(experienceHeaderEvidence(row,page,false).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,company:'Other School'},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence(row,'Example School\nTeacher',true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,evidence_header:'Teacher | Jan 2020 – Present'},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,date_range:''},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,company:'Example'},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,title:'Teach'},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,date_range:'Jan 2020'},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...row,evidence_header:'Example School · Full-time | Teacher | Jan 2020 – Present · 6 yrs'},page,true).verdict,'fields_match');
  assert.equal(experienceHeaderEvidence(row,'Example School Two\nTeacher\nJan 2020 – Present',true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence(row,'Example School\nTeacher Assistant\nJan 2020 – Present',true).verdict,'needs_comparison');
});

test('text-only employer inference never claims a card-level match', () => {
  const evidence=inferredEmployerEvidence({company_excerpt:'School A | 2 yrs',role_excerpt:'Teacher | Full-time | Jan 2020 – Present'},true);
  assert.equal(evidence.same_page,true);
  assert.equal(evidence.verdict,'needs_comparison');
  assert.match(evidence.page_excerpt,/School A/);
  assert.match(evidence.page_excerpt,/Teacher/);
});

test('grouped role needs observed shared DOM evidence when employer is outside its card', () => {
  const grouped={...row,raw_text:'Teacher Jan 2020 - Present'};
  assert.equal(experienceHeaderEvidence(grouped,page,true).verdict,'needs_comparison');
  const group_evidence={method:'shared_dom_ancestor',scope_contains_headers:true,
    group_header:'Example School | 3 yrs',role_header:'Teacher | Jan 2020 – Present',scope_excerpt:page};
  assert.equal(experienceHeaderEvidence({...grouped,group_evidence},page,true).verdict,'fields_match');
  assert.equal(experienceHeaderEvidence({...grouped,group_evidence:{...group_evidence,group_header:'Other School | 3 yrs'}},page,true).verdict,'needs_comparison');
  assert.equal(experienceHeaderEvidence({...grouped,group_evidence:{...group_evidence,scope_contains_headers:false}},page,true).verdict,'needs_comparison');
});

test('literal separator inside a role is one DOM line, not two independent fields',()=>{
 const title='Robotics | STEAM Teacher';
 const lines=[row.company,title,row.date_range];
 const card={...row,title,evidence_lines:lines,evidence_header:lines.join(' | '),raw_text:lines.join(' ')};
 assert.equal(experienceHeaderEvidence(card,lines.join('\n'),true).verdict,'fields_match');
 assert.equal(experienceHeaderEvidence(card,lines.join('\n').replace(' | ','\n'),true).verdict,'needs_comparison');
 assert.equal(experienceHeaderEvidence({...card,title:'Robotics'},'Robotics\n'+lines.join('\n'),true).verdict,'needs_comparison');
});
