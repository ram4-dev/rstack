// Pure rules for the adversarial review gate. review-gate.mjs wires them to git and the hook I/O.

export const VERIFIER='rstack:verifier';
export const isWorkerBranch=branch=>/^agent\/issue-\d+-/.test(branch??'');
export const issueFromBranch=branch=>Number(branch?.match(/^agent\/issue-(\d+)-/)?.[1])||null;

const segments=command=>command.split(/&&|\|\||[;|\n]/);
// Each pattern must match where a command starts, so `git commit -m "gh pr create"` passes.
const GH=String.raw`^\s*(?:\w+=\S*\s+)*gh\s+`;
const BASH_GATES=[
 [String.raw`pr\s+create\b`,'abrir la PR'],
 [String.raw`pr\s+ready\b`,'pasar la PR a lista'],
 [String.raw`pr\s+merge\b`,'mergear la PR'],
 [String.raw`issue\s+edit\b.*--add-label[\s=]+\S*review`,'poner el label de review'],
 [String.raw`api\b.*\/pulls\/\d+\/merge\b`,'mergear la PR'],
 [String.raw`api\b.*\/pulls\b(?!\/).*(\s-[fF]\s|--field|--raw-field|-X\s*POST|--method\s+POST)`,'abrir la PR'],
].map(([pattern,action])=>[new RegExp(GH+pattern),action]);
const GRAPHQL_GATE=/\bgh\s+api\s+graphql\b.*\b(createPullRequest|mergePullRequest|enablePullRequestAutoMerge|markPullRequestReadyForReview)\b/;
const MCP_GATES=[[/^mcp__.+__pull_request_create$/,'abrir la PR'],[/^mcp__.+__pull_request_merge$/,'mergear la PR']];

// What the call would do that needs a PASS, or null.
export function gatedAction({tool_name,tool_input}){
 if(tool_name==='Bash'){
  const command=String(tool_input?.command??'');
  if(GRAPHQL_GATE.test(command.replace(/\s+/g,' ')))return 'abrir o mergear la PR';
  for(const part of segments(command))for(const [pattern,action] of BASH_GATES)if(pattern.test(part))return action;
  return null;
 }
 return MCP_GATES.find(([pattern])=>pattern.test(tool_name??''))?.[1]??null;
}

const VERDICTS_PATH=/rstack[\\/]verdicts/;
export function tampers({tool_name,tool_input}){
 if(tool_name==='Bash')return VERDICTS_PATH.test(String(tool_input?.command??''));
 return ['Write','Edit','MultiEdit','NotebookEdit'].includes(tool_name)&&VERDICTS_PATH.test(String(tool_input?.file_path??tool_input?.notebook_path??''));
}

export function verifierModelViolation({tool_name,tool_input}){
 if(tool_name!=='Agent'&&tool_name!=='Task')return null;
 if(tool_input?.subagent_type!==VERIFIER)return null;
 const model=tool_input?.model;
 return model&&!/opus/i.test(model)?`${VERIFIER} corre solo con Opus. Lanzalo sin el parámetro model (pediste "${model}").`:null;
}

// The verdict is the last two non-empty lines: "VEREDICTO: PASS|FAIL" and "HEAD: <sha>".
export function parseVerdict(text){
 const lines=String(text??'').split('\n').map(line=>line.replace(/[`*]/g,'').trim()).filter(Boolean);
 const verdict=lines.at(-2)?.match(/^VEREDICTO:\s*(PASS|FAIL)$/)?.[1];
 const sha=lines.at(-1)?.match(/^HEAD:\s*([0-9a-f]{40})$/)?.[1];
 return verdict&&sha?{verdict,sha}:null;
}

export function modelsFrom(transcript){
 const models=new Set();
 for(const line of String(transcript??'').split('\n')){
  if(!line.trim())continue;
  try{const entry=JSON.parse(line);if(entry.type==='assistant'&&entry.message?.model)models.add(entry.message.model);}catch{}
 }
 return [...models];
}

export const allOpus=models=>models.length>0&&models.every(model=>/opus/i.test(model));

// receipts: verdicts recorded for this sha, oldest first.
export function decide(receipts,sha){
 const short=sha.slice(0,12);
 if(receipts.some(receipt=>receipt.verdict==='FAIL'))return {ok:false,reason:`El HEAD ${short} tiene un FAIL de ${VERIFIER}. Arreglá los hallazgos con un delegado, commiteá y corré un verifier nuevo sobre el HEAD nuevo.`};
 if(!receipts.some(receipt=>receipt.verdict==='PASS'))return {ok:false,reason:`El HEAD ${short} no tiene un PASS de ${VERIFIER}. Con el árbol limpio, lanzá ${VERIFIER} (sin el parámetro model) y volvé a intentarlo cuando dé PASS.`};
 return {ok:true};
}
