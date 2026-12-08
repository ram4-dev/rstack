import test from 'node:test';
import assert from 'node:assert/strict';
import {branchName,complexity,dependencies,effortOption,migrateState,normalizeConfig,onlyTextDependencies,providerLimit,reconcileEvents,recover,startPrompt,toStart} from '../plan.mjs';

const issue=(number,labels,extra={})=>({number,title:'t',body:'',author:{login:'me'},labels:labels.map(name=>({name})),...extra});
const options={owner:'me',max:2,closed:()=>true};
const numbers=list=>list.map(item=>item.number);

test('only ready issues by the owner with exactly one complexity start, oldest first',()=>{
 const ready=['agent:ready','complexity:low'];
 assert.deepEqual(numbers(toStart([issue(9,ready),issue(3,ready),issue(1,ready,{author:{login:'stranger'}}),issue(2,['complexity:low']),issue(4,['agent:ready']),issue(5,[...ready,'complexity:high']),issue(6,[...ready,'agent:failed'])],options)),[3,9]);
});
test('without a limit every ready issue starts',()=>{
 const ready=['agent:ready','complexity:low'];
 assert.deepEqual(numbers(toStart([issue(1,['agent:running']),issue(2,ready),issue(3,ready),issue(4,ready)],{...options,max:Infinity})),[2,3,4]);
});
test('running issues use up the worker limit',()=>{
 const ready=['agent:ready','complexity:high'];
 assert.deepEqual(numbers(toStart([issue(1,['agent:running']),issue(2,ready),issue(3,ready)],options)),[2]);
 assert.deepEqual(toStart([issue(1,['agent:running']),issue(2,['agent:running']),issue(4,['agent:running']),issue(3,ready)],options),[]);
});
test('a repository can define its own complexity labels',()=>{
 const models={'size:s':{model:'m'}};
 assert.deepEqual(numbers(toStart([issue(1,['agent:ready','size:s']),issue(2,['agent:ready','complexity:low'])],{...options,models})),[1]);
 assert.equal(complexity(issue(1,['size:s']),models),'size:s');
});
test('an issue waits for its native blockers to be closed as completed',()=>{
 const ready=['agent:ready','complexity:low'];
 const blocked=state=>issue(5,ready,{blockedBy:[{number:1,state:'CLOSED',stateReason:'COMPLETED'},{number:3,...state}]});
 assert.deepEqual(toStart([blocked({state:'OPEN',stateReason:null})],options),[]);
 assert.deepEqual(toStart([blocked({state:'CLOSED',stateReason:'NOT_PLANNED'})],options),[]);
 assert.deepEqual(numbers(toStart([blocked({state:'CLOSED',stateReason:'COMPLETED'})],options)),[5]);
 assert.deepEqual(numbers(toStart([issue(6,ready,{blockedBy:[]})],options)),[6]);
});
test('text dependencies are legacy: still honored, and flagged when there is no native relation',()=>{
 const ready=['agent:ready','complexity:low'];
 assert.equal(onlyTextDependencies(issue(5,ready,{body:'Depende de: #4'})),true);
 assert.equal(onlyTextDependencies(issue(5,ready,{body:'Depende de: #4',blockedBy:[{number:4,state:'OPEN'}]})),false);
 assert.equal(onlyTextDependencies(issue(5,ready,{body:'Depende de: ninguno'})),false);
 assert.deepEqual(toStart([issue(5,ready,{body:'Depende de: #4',blockedBy:[{number:4,state:'CLOSED',stateReason:'COMPLETED'}]})],{...options,closed:()=>false}),[]);
});
test('an issue waits for its dependencies',()=>{
 assert.deepEqual(dependencies('Contexto #1\n**Depende de:** #12, #13\nDepends on: #14'),[12,13,14]);
 assert.deepEqual(dependencies('Depende de: ninguno'),[]);
 assert.deepEqual(dependencies(null),[]);
 const waiting=issue(5,['agent:ready','complexity:low'],{body:'Depende de: #4'});
 assert.deepEqual(toStart([waiting],{...options,closed:()=>false}),[]);
 assert.deepEqual(numbers(toStart([waiting],options)),[5]);
});
test('a stopped thread continues a few times and then fails',()=>{
 const old=60*60_000;
 assert.equal(recover('running',{retries:9,idleMs:old}),'wait');
 assert.equal(recover('waiting',{retries:0,idleMs:old}),'wait');
 assert.equal(recover('completed',{retries:0,idleMs:1000}),'wait');
 assert.equal(recover('failed',{retries:0,idleMs:old}),'continue');
 assert.equal(recover('completed',{retries:3,idleMs:old}),'fail');
 assert.equal(recover(undefined,{retries:0,idleMs:0}),'fail');
 assert.equal(complexity(issue(1,['bug'])),null);
});
test('config fills defaults per repository and rejects what points at the wrong place',()=>{
 const config=normalizeConfig({maxWorkers:3,models:{'complexity:low':{model:'x'}},repos:[{repo:'a/b',path:'/p/b',owner:'me'},{repo:'c/d',path:'/p/d',owner:'me',maxWorkers:1,skill:'issue-worker',models:{'complexity:high':{model:'y'}}}]});
 assert.equal(config.maxWorkers,3);
 const [first,second]=config.repos;
 assert.deepEqual([first.base,first.skill,first.maxWorkers,first.models['complexity:low'].model,first.models['complexity:high'].model],['main','rstack:issue-worker',3,'x','claude-opus-5-5']);
 assert.deepEqual([second.skill,second.maxWorkers,second.models['complexity:low'].model,second.models['complexity:high'].model],['issue-worker',1,'x','y']);
 assert.deepEqual(normalizeConfig({}).repos,[]);
 const open=normalizeConfig({repos:[{repo:'a/b',path:'/p/b',owner:'me'},{repo:'c/d',path:'/p/d',owner:'me',maxWorkers:2}]});
 assert.deepEqual([open.maxWorkers,open.repos[0].maxWorkers,open.repos[1].maxWorkers],[Infinity,Infinity,2]);
 assert.throws(()=>normalizeConfig({maxWorkers:0}),/positive integer/);
 assert.throws(()=>normalizeConfig({repos:[{repo:'a/b',path:'/p',owner:'me',maxWorkers:'2'}]}),/positive integer/);
 assert.throws(()=>normalizeConfig({repos:[{repo:'nope',path:'/p',owner:'me'}]}),/owner\/name/);
 assert.throws(()=>normalizeConfig({repos:[{repo:'a/b',path:'rel',owner:'me'}]}),/absolute/);
 assert.throws(()=>normalizeConfig({repos:[{repo:'a/b',path:'/p'}]}),/owner/);
 assert.throws(()=>normalizeConfig({repos:[{repo:'a/b',path:'/p',owner:'me'},{repo:'a/b',path:'/q',owner:'me'}]}),/twice/);
});
test('state from the single-repository dispatcher moves under its repository',()=>{
 const one=[{repo:'a/b'}];
 assert.deepEqual(migrateState({'7':{thread:'t'},'c/d#1':{thread:'u'}},one),{state:{'a/b#7':{thread:'t'},'c/d#1':{thread:'u'}},migrated:1});
 assert.deepEqual(migrateState({'a/b#7':{}},[]),{state:{'a/b#7':{}},migrated:0});
 assert.throws(()=>migrateState({'7':{}},[{repo:'a/b'},{repo:'c/d'}]),/exactly one/);
});
test('branch and prompt name the issue, the repository and the skill',()=>{
 assert.match(branchName({number:12,title:'Arreglá el ¡botón! de pago'},36**4+5),/^agent\/issue-12-arregla-el-boton-de-pago-[0-9a-z]{4}$/);
 assert.match(branchName({number:3,title:'¿?'}),/^agent\/issue-3-task-/);
 const prompt=startPrompt({repo:'a/b',skill:'rstack:issue-worker'},{number:4},'complexity:low');
 assert.match(prompt,/#4 de a\/b/);
 assert.match(prompt,/rstack:issue-worker/);
});

// The thread of ram4-dev/r4code#4 on 2026-12-06, as `t3 thread show --json` gave it.
const NOW=Date.parse('2026-12-06T11:20:00Z');
const limited={threadId:'mcp:fa05',status:'failed',providerInstanceId:'codex',latestRunId:'run:4',snoozedUntil:'2026-12-10T12:57:00.000Z',updatedAt:'2026-12-06T11:14:10Z',link:'https://app.t3.codes/threads/x/mcp%3Afa05',
 error:'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 10th, 2026 12:56 PM.'};

test('a usage limit with a resume armed is detected, other failures are not',()=>{
 assert.deepEqual(providerLimit(limited,NOW),{provider:'codex',until:'2026-12-10T12:57:00.000Z',error:limited.error});
 assert.equal(providerLimit({...limited,snoozedUntil:null},NOW).until,null);
 assert.equal(providerLimit(limited,Date.parse('2026-12-11T00:00:00Z')).until,null);
 assert.equal(providerLimit({...limited,error:'spawn codex ENOENT'},NOW),null);
 assert.equal(providerLimit({...limited,status:'completed'},NOW),null);
 assert.equal(providerLimit(undefined,NOW),null);
});
test('a thread stopped by a usage limit waits for T3 instead of spending retries',()=>{
 const old=60*60_000;
 assert.equal(recover('failed',{retries:0,idleMs:old,limited:true}),'limited');
 assert.equal(recover('failed',{retries:3,idleMs:old,limited:true}),'limited');
 assert.equal(recover('running',{retries:0,idleMs:old,limited:true}),'wait');
 assert.equal(recover('failed',{retries:0,idleMs:old,limited:false}),'continue');
});
test('no issue starts for a provider at its limit',()=>{
 const models={'complexity:low':{provider:'codex',model:'sol'},'complexity:high':{provider:'claudeAgent',model:'opus'}};
 const list=[issue(1,['agent:ready','complexity:low']),issue(2,['agent:ready','complexity:high'])];
 assert.deepEqual(numbers(toStart(list,{...options,models,paused:new Set(['codex'])})),[2]);
 assert.deepEqual(numbers(toStart(list,{...options,models})),[1,2]);
});
test('codex gets reasoningEffort and a prompt that reads the skill from the worktree',()=>{
 assert.equal(effortOption('codex','high'),'reasoningEffort=high');
 assert.equal(effortOption('claudeAgent','high'),'effort=high');
 assert.match(startPrompt({repo:'o/r',skill:'rstack-issue-worker'},{number:4},'complexity:high','codex'),/Leé \.agents\/skills\/rstack-issue-worker\/SKILL\.md/);
 assert.match(startPrompt({repo:'o/r',skill:'rstack:issue-worker'},{number:4},'complexity:high'),/tool Skill/);
});
test('reconcile names each failure with its cause, and one limit for every thread it stopped',()=>{
 const failed=n=>({repo:'ram4-dev/r4code',issue:issue(n,['agent:failed','complexity:high'],{title:`Issue ${n}`}),entry:{thread:`mcp:${n}`},thread:{...limited,threadId:`mcp:${n}`}});
 // T3 snoozed #3 at 12:56:33 and #4 at 12:57:00.
 const events=reconcileEvents([{...failed(3),thread:{...failed(3).thread,snoozedUntil:'2026-12-10T12:56:33.000Z'}},failed(4)],NOW);
 assert.deepEqual(events.map(event=>event.id),['limit:codex:2026-12-10T12','failed:ram4-dev/r4code#3:mcp:3','failed:ram4-dev/r4code#4:mcp:4']);
 assert.equal(events[0].until,'2026-12-10T12:56:33.000Z');
 assert.match(events[0].text,/ram4-dev\/r4code#3, ram4-dev\/r4code#4/);
 assert.match(events[2].text,/Issue 4 quedó en agent:failed\. Último error: You’ve hit your usage limit/);
});
test('reconcile flags a failed issue whose thread runs again, and a failure with no thread',()=>{
 const revived=reconcileEvents([{repo:'o/r',issue:issue(4,['agent:failed']),entry:{thread:'mcp:4'},thread:{...limited,status:'running',error:null,latestRunId:'run:5'}}],NOW);
 assert.deepEqual(revived.map(event=>event.id),['revived:o/r#4:run:5']);
 const lost=reconcileEvents([{repo:'o/r',issue:issue(5,['agent:failed'])}],NOW);
 assert.deepEqual(lost.map(event=>[event.id,/ya no tiene su thread/.test(event.text)]),[['failed:o/r#5:none',true]]);
 assert.deepEqual(reconcileEvents([{repo:'o/r',issue:issue(6,['agent:running']),entry:{thread:'mcp:6'},thread:{status:'running'}}],NOW),[]);
});
test('a board notifier needs its URL',()=>{
 assert.throws(()=>normalizeConfig({notify:{board:{}}}),/notify\.board\.url/);
 assert.deepEqual(normalizeConfig({notify:{board:{url:'http://127.0.0.1:4100/api/board'}}}).notify.board.url,'http://127.0.0.1:4100/api/board');
});
