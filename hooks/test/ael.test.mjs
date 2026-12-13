import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aelAcceptance,decideAel} from '../ael.mjs';

const bash=command=>({tool_name:'Bash',tool_input:{command}});
const WORKER='agent/issue-42-arreglar-el-gate';
const acceptance=command=>aelAcceptance(bash(command));

test('gates every way of accepting a `.ael/` change', ()=>{
 for(const command of [
  'ael check --yes',
  'ael check --strict --depth --yes',
  'ael check -y',
  'ael check --base origin/main --yes',
  'npm test && ael check --yes',
  'AEL_NO_DAEMON=1 ael check --yes',
  'ael --no-daemon check --yes',
  'ael --root . check --yes',
  './node_modules/.bin/ael check --yes',
  'npx -y @0xff-ai/ael check --yes',
  'AEL_ARCHITECT=1 ael check',
  'ael lock',
  'ael lock --root .',
  'git -c ael.architect=true commit -m "spec"',
 ])assert.ok(acceptance(command),command);
});

test('lets reading and checking through', ()=>{
 for(const command of [
  'ael check',
  'ael check --strict --depth',
  'ael check --sarif',
  'ael diff --fail-on-breaking',
  'ael map',
  'ael contract src/a.ts',
  'ael inspect component.storage',
  'ael scan --limit 10',
  'git commit -m "ael check --yes"',
  'echo ael check --yes',
  'npm test',
 ])assert.equal(acceptance(command),null,command);
});

test('the design role accepts and the worker does not', ()=>{
 assert.equal(decideAel({acceptance:'x',branch:WORKER}).ok,false);
 assert.equal(decideAel({acceptance:'x',branch:'spec/ael'}).ok,true);
 assert.equal(decideAel({acceptance:'x',branch:'main'}).ok,true);
 assert.equal(decideAel({acceptance:null,branch:WORKER}).ok,true);
 assert.match(decideAel({acceptance:'x',branch:WORKER}).reason,/rol de diseño/);
});

test('the refusal names the branch and the way out', ()=>{
 const {reason}=decideAel({acceptance:'re-lockear `.ael/ael.lock` con `ael lock`',branch:WORKER});
 assert.match(reason,new RegExp(WORKER.replace(/[/-]/g,'.')));
 assert.match(reason,/spec\/\*/);
 assert.match(reason,/rebase/);
});
