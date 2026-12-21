import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {chmodSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HOOK=fileURLToPath(new URL('../review-gate.mjs',import.meta.url));

// A repo on `branch` with one commit, and a fake gh that answers with `pr` and the issue's `labels`.
function repo(t,{branch='agent/issue-7-x',pr=null,labels='agent:running'}={}){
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
  const {status,stdout,stderr}=spawnSync(process.execPath,[HOOK,mode],{encoding:'utf8',input:JSON.stringify({cwd:dir,...input}),env:{...env,PATH:bin+delimiter+env.PATH}});
  assert.equal(status,0,stderr);
  return stdout?JSON.parse(stdout):null;
 };
 return {
  bash:command=>hook('pre',{tool_name:'Bash',tool_input:{command}})?.hookSpecificOutput??null,
  stop:(input={})=>hook('stop',input),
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
