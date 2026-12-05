import test from 'node:test';
import assert from 'node:assert/strict';
import {branchName,complexity,dependencies,migrateState,normalizeConfig,onlyTextDependencies,recover,startPrompt,toStart} from '../plan.mjs';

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
