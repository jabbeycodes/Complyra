import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requirementPopulation } from './requirementPopulation';
import { CONSENT_ITEM_CATEGORY } from './consentCompliance';
import { monthlyAttention } from './monthlyAttention';
import { LocalApi, MemoryStore } from '../../data/localApi';
import { createEvergreenSeed } from '../../data/seed';
import { teamComplianceSummary } from '../personalCompliance/personalCompliance';
import type { Requirement } from '../../domain';

const login=(username:string)=>({agencyCode:'EVERGREEN-MO',username,password:'Evergreen!demo1'});
test('simulation PM: empty register beside 18 expiring consents cannot be 100% or On track',()=>{
 const result=requirementPopulation([]);
 assert.equal(result.scoreText,'Not assessed');
 assert.equal(result.assessed,false);
 assert.match(result.explanation,/consents/);
 assert.doesNotMatch(result.status,/On track|clear|current/i);
});
test('Juniper: overdue monthly drill/safety records remain visible when requirement population is empty',async()=>{
 const store=new MemoryStore(structuredClone(createEvergreenSeed()));const api=new LocalApi(store);
 const session=await api.signIn(login('sarah.mitchell'));const workspace=await api.loadWorkspace(session);
 workspace.requirements=[];
 const site=workspace.sites[0];
 const drill=workspace.monthly.drills.find(row=>row.siteId===site.id)!;
 const safety=workspace.monthly.safetyReports.find(row=>row.siteId===site.id)!;
 workspace.monthly.drills=[{...drill,id:'juniper-drill',monthKey:'2026-10',date:null,time:null,leaderName:null}];
 workspace.monthly.safetyReports=[{...safety,id:'juniper-safety',monthKey:'2026-10',lines:[]}];
 workspace.monthlyDue={equipmentDay:7,drillDay:7,safetyDay:7};
 const rows=monthlyAttention(workspace,[site],'2026-10-31');
 assert.ok(rows.some(row=>row.id==='juniper-drill'&&row.dueOn==='2026-10-07'));
 assert.ok(rows.some(row=>row.id==='juniper-safety'&&row.dueOn==='2026-10-07'));
 assert.equal(requirementPopulation(workspace.requirements).scoreText,'Not assessed');
 // A same-agency home and a foreign agency record must not enter the cohort.
 workspace.monthly.drills.push({...workspace.monthly.drills[0],id:'other-home',siteId:'another-home'});
 workspace.monthly.drills.push({...workspace.monthly.drills[0],id:'other-agency',agencyId:'foreign-agency'});
 assert.ok(!monthlyAttention(workspace,[site],'2026-10-31').some(row=>['other-home','other-agency'].includes(row.id)));
});
test('HR: inaccessible care population and unassigned staff readiness are not passing assessments',()=>{
 assert.equal(requirementPopulation([],false).status,'Unavailable');
 assert.equal(teamComplianceSummary([[],[]]).fullyCurrent,0);
 assert.equal(teamComplianceSummary([[],[]]).unassessed,2);
});
test('site score and drill-down use exactly the selected register cohort',()=>{
 const rows=[{id:'a',site:'Juniper',status:'Overdue'},{id:'b',site:'Other',status:'Compliant'}] as Requirement[];
 const selected=rows.filter(row=>row.site==='Juniper');
 const result=requirementPopulation(selected);
 assert.equal(result.overdue,1);assert.equal(result.total,1);assert.equal(result.scoreText,'0%');
 assert.equal(requirementPopulation(rows.filter(row=>row.site==='Missing')).scoreText,'Not assessed');
});


test('Juniper phone house card does not render a passing percentage for zero source records',async()=>{
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {MobileComplianceBandHouse}=await import('../mobile/MobileComplianceBand');
 const html=renderToStaticMarkup(createElement(MobileComplianceBandHouse,{row:{siteId:'juniper',siteName:'Juniper',items:[],score:100,total:0,done:0,overdue:0,dueSoon:0,review:0,population:requirementPopulation([]),consentUnknown:false,consentTotal:0,consentCurrent:0,consentNotCurrent:0},onOpen:()=>{}}));
 assert.match(html,/Not assessed/);
 assert.doesNotMatch(html,/100%|On track|Nothing overdue/);
});
test('combined population: one requirement and one consent are labelled and counted as requirements and consents',()=>{
 const requirement={id:'r1',site:'Juniper',status:'Compliant',category:'Required forms'} as Requirement;
 const consent={id:'consent:p1:medication',site:'Juniper',status:'Expired',category:CONSENT_ITEM_CATEGORY} as Requirement;
 const result=requirementPopulation([requirement,consent]);
 // Both records count: the denominator is the combined population.
 assert.equal(result.total,2);
 assert.equal(result.done,1);
 assert.equal(result.overdue,1);
 assert.equal(result.scoreText,'50%');
 // The displayed population label names both populations, never register-only.
 assert.equal(result.includesConsents,true);
 assert.equal(result.scopeName,'Requirements and consents');
 assert.match(result.explanation,/Requirements and consents in this scope, scored together/);
 assert.doesNotMatch(result.explanation,/register only/i);
 // The denominator/count wording the Overview renders agrees with the label.
 assert.equal(`of ${result.total} ${result.itemNoun}`,'of 2 requirements and consents');
 assert.equal(result.basis,'1 of 2 requirements and consents complete (50%).');
 assert.equal(`${result.overdue} overdue ${result.itemNoun}`,'1 overdue requirements and consents');
 // A clean combined population does not claim only requirements are clear.
 const clean=requirementPopulation([requirement,{...consent,status:'Compliant'} as Requirement]);
 assert.equal(clean.status,'No overdue requirements or consents');
 // Requirements alone keep the register-only label and wording.
 const solo=requirementPopulation([requirement]);
 assert.equal(solo.includesConsents,false);
 assert.equal(solo.scopeName,'Requirement register');
 assert.equal(`of ${solo.total} ${solo.itemNoun}`,'of 1 requirements');
 assert.equal(solo.status,'No overdue requirements');
 assert.match(solo.explanation,/Requirement register only, including items waiting for review\. Consents, monthly checks/);
});
test('T43 honest load: a pool still loading or failed carries no figures at all',()=>{
 const requirement={id:'r1',site:'Juniper',status:'Compliant',category:'Required forms'} as Requirement;
 const overdue={id:'r2',site:'Juniper',status:'Overdue',category:'Required forms'} as Requirement;
 const loading=requirementPopulation([requirement,overdue],true,'loading');
 assert.deepEqual([loading.total,loading.done,loading.overdue,loading.dueSoon,loading.review,loading.score],[0,0,0,0,0,0]);
 assert.equal(loading.assessed,false);
 assert.equal(loading.final,false);
 assert.equal(loading.scoreText,'Loading…');
 assert.equal(loading.status,'Loading');
 assert.equal(loading.basis,'');
 assert.doesNotMatch(loading.scoreText+loading.explanation,/\d+%|register only/i);
 assert.match(loading.explanation,/Consent records are still loading/);
 const failed=requirementPopulation([requirement],true,'error');
 assert.equal(failed.scoreText,'Unavailable');
 assert.equal(failed.status,'Unavailable');
 assert.equal(failed.final,false);
 assert.match(failed.explanation,/could not be loaded/);
 assert.doesNotMatch(failed.explanation,/still loading/);
});
test('T44: the basis states the arithmetic, pending review counted as not yet complete',()=>{
 const items=[
  {id:'a',site:'Juniper',status:'Compliant'},{id:'b',site:'Juniper',status:'Compliant'},{id:'c',site:'Juniper',status:'Compliant'},
  {id:'d',site:'Juniper',status:'Pending review'},
  ...Array.from({length:25},(_,i)=>({id:`o${i}`,site:'Juniper',status:'Overdue'})),
 ] as Requirement[];
 const result=requirementPopulation(items);
 // 29 items on the donut, 29 in the denominator: "3 of 29", never "3 of 28".
 assert.equal(result.total,29);
 assert.equal(result.scoreText,'10%');
 assert.equal(result.basis,'3 of 29 requirements complete (10%). 1 waiting for review counts as not yet complete.');
});
