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

test('a draft is the only PR that opens without a PASS', ()=>{
 for(const command of [
  'gh pr create --draft',
  'gh pr create -d --fill',
  'gh pr new --draft --fill',
  'git push -u origin HEAD && gh pr create --draft --base main --title x --body-file b.md',
  'GH_TOKEN=x gh pr create --draft --title "docs: explica el draft"',
  'url=$(gh pr create --draft)',
  'gh pr create \\\n  --draft \\\n  --title x',
  'gh pr create --draft --title x --body "$(cat <<\'EOF\'\n## Why\nCloses #1\nEOF\n)"',
 ])assert.equal(gatedAction(bash(command)),null,command);
 assert.equal(gatedAction({tool_name:'mcp__t3-code__pull_request_create',tool_input:{draft:true}}),null);
});

test('a PR that only looks like a draft stays gated', ()=>{
 for(const command of [
  'gh pr create --title --draft',
  'gh pr create --title "x --draft"',
  'gh pr create --body x # --draft',
  'gh pr create --fill\n# --draft',
  'gh pr create --title "gh pr create --draft"',
  'gh pr create --draft=false',
  'gh pr create --draft --draft=false',
  'gh pr create --draft "--draft=false"',
  'gh pr create --draft --dra""ft=false',
  'gh pr create --draft \\\n --draft=false',
  'gh pr create --draft --draft$NO',
  'gh pr create -d -d=false',
  'gh pr create -d -fd=false',
  'gh pr create --draft --label agent:review',
  'gh pr create --draft -l "bug,agent:review"',
  'gh pr create --draft --label "needs qa, agent:review"',
  'gh pr create --drafty',
  'gh pr new --fill',
  'url=$(gh pr create --fill)',
  'gh api repos/o/r/pulls -f title=x -f head=b -f base=main -F draft=true',
  'gh api graphql -f query=\'mutation { createPullRequest(input:{draft:true}) { clientMutationId } }\'',
 ])assert.ok(gatedAction(bash(command)),command);
 for(const draft of [false,'true',undefined])assert.ok(gatedAction({tool_name:'mcp__t3-code__pull_request_create',tool_input:{draft}}),String(draft));
});

test('a draft does not carry another action with it', ()=>{
 for(const next of ['gh pr ready','gh pr ready 7','gh pr merge 7 --auto','gh issue edit 1 --add-label agent:review','gh pr create --fill','gh api -X PUT repos/o/r/pulls/7/merge'])
  for(const glue of [' && ',' ; ',' || ',' | ',' & ','\n','\\\\\n'])for(const command of [`gh pr create --draft${glue}${next}`,`${next}${glue}gh pr create --draft`])assert.ok(gatedAction(bash(command)),command);
 assert.ok(gatedAction(bash('gh pr create --draft --title "$(gh pr merge 7)"')));
 assert.ok(gatedAction(bash('gh pr ready 7 --undo')));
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
  'npm test 2>&1 | tail -5',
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

test('recognizes the worker branches', ()=>{
 assert.equal(isWorkerBranch('agent/issue-12-intake-u82o'),true);
 assert.equal(isWorkerBranch('main'),false);
 assert.equal(issueFromBranch('agent/issue-12-intake-u82o'),12);
});
