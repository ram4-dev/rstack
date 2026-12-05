import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allOpus,decide,gatedAction,isWorkerBranch,issueFromBranch,modelsFrom,parseVerdict,tampers,verifierModelViolation} from '../gate.mjs';

const bash=command=>({tool_name:'Bash',tool_input:{command}});
const SHA='a'.repeat(40);

test('gates every way of opening, readying or merging a PR', ()=>{
 for(const command of [
  'gh pr create --base main --title x --body-file b.md',
  'git push -u origin HEAD && gh pr create --fill',
  'gh pr ready 7',
  'gh pr merge 7 --squash',
  'gh issue edit 1 --add-label agent:review --remove-label agent:running',
  'gh issue edit 1 --add-label "agent:running,agent:review"',
  'gh api -X PUT repos/o/r/pulls/7/merge',
  'gh api repos/o/r/pulls -f title=x -f head=b -f base=main',
  'gh api graphql -f query=\'mutation {\n  mergePullRequest(input:{pullRequestId:"x"}) { clientMutationId }\n}\'',
 ])assert.ok(gatedAction(bash(command)),command);
 assert.ok(gatedAction({tool_name:'mcp__t3-code__pull_request_create',tool_input:{}}));
 assert.ok(gatedAction({tool_name:'mcp__t3-code__pull_request_merge',tool_input:{}}));
});

test('lets ordinary work through', ()=>{
 for(const command of [
  'gh pr view 7 --json state',
  'gh pr list',
  'gh issue edit 1 --add-label agent:running --remove-label agent:review',
  'gh api repos/o/r/pulls/7',
  'gh api repos/o/r/pulls/7/comments -f body=hola',
  'git commit -m "gh pr create later"',
  'npm test',
 ])assert.equal(gatedAction(bash(command)),null,command);
 assert.equal(gatedAction({tool_name:'mcp__t3-code__pull_request_update',tool_input:{}}),null);
});

test('only rstack:verifier on a non-Opus model is refused', ()=>{
 const agent=(subagent_type,model)=>({tool_name:'Agent',tool_input:{subagent_type,model,prompt:'x'}});
 assert.ok(verifierModelViolation(agent('rstack:verifier','sonnet')));
 assert.equal(verifierModelViolation(agent('rstack:verifier')),null);
 assert.equal(verifierModelViolation(agent('rstack:verifier','opus')),null);
 assert.equal(verifierModelViolation(agent('pstack:poteto-agent','sonnet')),null);
});

test('verdict files cannot be written by hand', ()=>{
 assert.ok(tampers(bash('echo {} >> .git/rstack/verdicts/x.jsonl')));
 assert.ok(tampers({tool_name:'Write',tool_input:{file_path:'/r/.git/rstack/verdicts/x.jsonl'}}));
 assert.equal(tampers(bash('git status')),false);
});

test('parses the verdict only from the last two lines', ()=>{
 assert.deepEqual(parseVerdict(`hallazgos...\n\nVEREDICTO: PASS\nHEAD: ${SHA}\n`),{verdict:'PASS',sha:SHA});
 assert.deepEqual(parseVerdict(`\`\`\`\nVEREDICTO: FAIL\nHEAD: ${SHA}\n\`\`\``),{verdict:'FAIL',sha:SHA});
 assert.equal(parseVerdict(`VEREDICTO: PASS\nHEAD: ${SHA}\nalgo más`),null);
 assert.equal(parseVerdict(`VEREDICTO: PASS\nHEAD: abc123`),null);
 assert.equal(parseVerdict('VEREDICTO: MAYBE\nHEAD: '+SHA),null);
});

test('reads the models from the subagent transcript', ()=>{
 const transcript=[
  {type:'user',message:{role:'user'}},
  {type:'assistant',message:{model:'claude-opus-5-5'}},
  {type:'assistant',message:{model:'claude-opus-5-5'}},
 ].map(entry=>JSON.stringify(entry)).join('\n')+'\nnot json\n';
 assert.deepEqual(modelsFrom(transcript),['claude-opus-5-5']);
 assert.equal(allOpus(['claude-opus-5-5']),true);
 assert.equal(allOpus(['claude-opus-5-5','claude-sonnet-5-5']),false);
 assert.equal(allOpus([]),false);
});

test('a HEAD needs a PASS and no FAIL', ()=>{
 assert.equal(decide([],SHA).ok,false);
 assert.equal(decide([{verdict:'PASS'}],SHA).ok,true);
 assert.equal(decide([{verdict:'FAIL'},{verdict:'PASS'}],SHA).ok,false);
});

test('recognizes the factory branches', ()=>{
 assert.equal(isWorkerBranch('agent/issue-12-intake-u82o'),true);
 assert.equal(isWorkerBranch('main'),false);
 assert.equal(issueFromBranch('agent/issue-12-intake-u82o'),12);
});
