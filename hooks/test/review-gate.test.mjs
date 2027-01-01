import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {chmodSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HOOK=fileURLToPath(new URL('../review-gate.mjs',import.meta.url));

// A repo on `branch` with one commit, and a fake gh that answers with `pr` and the issue's `labels`.
function repo(t,{branch='agent/issue-7-x',pr=null,labels='agent:running',models=''}={}){
 const dir=mkdtempSync(join(tmpdir(),'rstack-gate-')),bin=mkdtempSync(join(tmpdir(),'rstack-gh-'));
 t.after(()=>{for(const path of [dir,bin])rmSync(path,{recursive:true,force:true});});
 const git=(...args)=>execFileSync('git',['-C',dir,'-c','user.name=t','-c','user.email=t@t',...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 git('init','-q','-b',branch);
 git('commit','-q','--allow-empty','-m','x');
 writeFileSync(join(bin,'gh'),`#!/bin/sh\ncase "$1" in pr) ${pr?`echo '${JSON.stringify(pr)}'`:'exit 1'};; issue) echo '${labels}';; esac\n`);
 chmodSync(join(bin,'gh'),0o755);
 const sha=git('rev-parse','HEAD');
 const {RSTACK_GATE:_,...env}=process.env;
 const hook=(mode,input)=>{
  const {status,stdout,stderr}=spawnSync(process.execPath,[HOOK,mode],{encoding:'utf8',input:JSON.stringify({cwd:dir,...input}),env:{...env,PATH:bin+delimiter+env.PATH,RSTACK_CLAUDE_VERIFIER_MODELS:models}});
  assert.equal(status,0,stderr);
  return stdout?JSON.parse(stdout):null;
 };
 return {
  launch:(tool_name,model)=>hook('pre',{tool_name,tool_input:{subagent_type:'rstack:verifier',model}})?.hookSpecificOutput?.permissionDecision??null,
  bash:command=>hook('pre',{tool_name:'Bash',tool_input:{command}})?.hookSpecificOutput??null,
  stop:(input={})=>hook('stop',input),
  record:executed=>{
   const transcript=join(bin,'verifier.jsonl');
   const lines=executed.map(model=>JSON.stringify({type:'assistant',message:{model}}));
   writeFileSync(transcript,lines.join('\n'));
   return hook('record',{
    agent_type:'rstack:verifier',agent_transcript_path:transcript,
    last_assistant_message:`VEREDICTO: PASS\nHEAD: ${sha}`,
   });
  },
  verdict:value=>{const at=join(dir,'.git/rstack/verdicts');mkdirSync(at,{recursive:true});writeFileSync(join(at,`${sha}.jsonl`),JSON.stringify({sha,verdict:value})+'\n');},
 };
}

const GATED=['gh pr ready','gh pr merge --squash','gh issue edit 7 --add-label agent:review','gh pr create --fill'];

test('without a PASS a worker branch opens a draft and nothing else', t=>{
 const {bash}=repo(t);
 assert.equal(bash('gh pr create --draft --fill'),null);
 for(const command of GATED)assert.equal(bash(command)?.permissionDecision,'deny',command);
 assert.match(bash('gh pr create --fill').permissionDecisionReason,/--draft/);
 assert.match(bash('gh pr ready').permissionDecisionReason,/Captain/);
});

test('a FAIL still lets the draft open, and a PASS lifts the gate', t=>{
 const {bash,verdict}=repo(t);
 verdict('FAIL');
 assert.equal(bash('gh pr create --draft --fill'),null);
 for(const command of GATED)assert.equal(bash(command)?.permissionDecision,'deny',command);
 verdict('PASS');
 for(const command of GATED)assert.equal(bash(command),null,command);
});

test('other branches are not gated', t=>{
 const {bash,stop}=repo(t,{branch:'docs/x',pr:{state:'OPEN',isDraft:false}});
 for(const command of GATED)assert.equal(bash(command),null,command);
 assert.equal(stop(),null);
});

test('the turn closes with a draft, and not with a listed PR without a PASS', t=>{
 assert.equal(repo(t,{pr:{state:'OPEN',isDraft:true}}).stop(),null);
 assert.equal(repo(t,{pr:{state:'MERGED',isDraft:false}}).stop(),null);
 assert.equal(repo(t).stop(),null);
 const listed=repo(t,{pr:{state:'OPEN',isDraft:false}});
 assert.equal(listed.stop().decision,'block');
 assert.match(listed.stop().reason,/Captain/);
 assert.equal(listed.stop({stop_hook_active:true}),null);
 listed.verdict('PASS');
 assert.equal(listed.stop(),null);
 // An answer without isDraft is not proof of a draft.
 assert.equal(repo(t,{pr:{state:'OPEN'}}).stop().decision,'block');
 assert.equal(repo(t,{pr:{state:'OPEN',isDraft:false},labels:'agent:failed'}).stop(),null);
});

test('records verdicts only when the transcript uses approved verifier models', t=>{
 const approved=repo(t,{models:'sonnet,claude-sonnet-5-6'});
 assert.equal(approved.record(['claude-sonnet-5-6']),null);
 assert.equal(approved.bash('gh pr ready'),null);

 const onlyOpus=repo(t);
 assert.equal(onlyOpus.record(['claude-sonnet-5-6']).decision,'block');
 assert.equal(onlyOpus.bash('gh pr ready').permissionDecision,'deny');

 const mixed=repo(t,{models:'sonnet,claude-sonnet-5-6'});
 assert.equal(mixed.record(['claude-sonnet-5-6','claude-haiku-5-5']).decision,'block');
 assert.equal(mixed.bash('gh pr ready').permissionDecision,'deny');
});

for(const model of ['gemini-4-neon','fake-sonnet','claude-gemini-4','claude-sonnet-4-fake','us.anthropic.gemini-4-neon:0']){
 test(`configuration cannot authorize ${model} for launch or PASS`, t=>{
  const {launch,record,bash}=repo(t,{models:model});
  assert.deepEqual([
   launch('Agent',model),launch('Task',model),
   record([model])?.decision,bash('gh pr ready')?.permissionDecision,
  ],['deny','deny','block','deny']);
 });
}

test('configured Claude aliases and exact IDs work alongside default Opus', t=>{
 const ids=['claude-sonnet-5-6','claude-3-haiku-20240307','us.anthropic.claude-3-5-sonnet-20241022-v2:0'];
 const {launch,record,bash}=repo(t,{models:['sonnet','haiku',...ids].join(', ')});
 for(const model of ['opus','sonnet','haiku',...ids]){
  assert.equal(launch('Agent',model),null);
  assert.equal(launch('Task',model),null);
 }
 assert.equal(record(['claude-opus-5-5',...ids]),null);
 assert.equal(bash('gh pr ready'),null);
});

test('Fable requires explicit authorization for both the launch alias and transcript ID', t=>{
 const id='claude-fable-5-2';
 const defaults=repo(t);
 assert.equal(defaults.launch('Agent','fable'),'deny');
 assert.equal(defaults.launch('Task',id),'deny');
 assert.equal(defaults.record([id])?.decision,'block');
 assert.equal(defaults.bash('gh pr ready')?.permissionDecision,'deny');

 const aliasOnly=repo(t,{models:'fable'});
 assert.equal(aliasOnly.launch('Agent','fable'),null);
 assert.equal(aliasOnly.record([id])?.decision,'block');

 const approved=repo(t,{models:`fable,${id}`});
 assert.equal(approved.launch('Agent','fable'),null);
 assert.equal(approved.launch('Task',id),null);
 assert.equal(approved.record([id]),null);
 assert.equal(approved.bash('gh pr ready'),null);
});

test('default Opus rejects arbitrary suffixes before launch and verdict recording', t=>{
 const {launch,record,bash}=repo(t);
 const fake='claude-opus-4-gemini';
 assert.deepEqual([
  launch('Agent',fake),launch('Task',fake),
  record([fake])?.decision,bash('gh pr ready')?.permissionDecision,
 ],['deny','deny','block','deny']);
 const ids=['claude-3-opus-20240229','us.anthropic.claude-opus-4-5-20251101-v1:0','claude-opus-5-5-high-fast'];
 for(const id of ids)assert.equal(launch('Agent',id),null);
 assert.equal(record(ids),null);
 assert.equal(bash('gh pr ready'),null);
});
