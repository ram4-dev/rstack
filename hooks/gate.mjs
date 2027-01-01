// Pure rules for the adversarial review gate. review-gate.mjs wires them to git and the hook I/O.

export const VERIFIER='rstack:verifier';
export const isWorkerBranch=branch=>/^agent\/issue-\d+-/.test(branch??'');
export const issueFromBranch=branch=>Number(branch?.match(/^agent\/issue-(\d+)-/)?.[1])||null;

// `gh pr create \` + newline is one command, so continuations are joined before splitting.
const joined=command=>command.replace(/(?<!\\)((?:\\\\)*)\\\n/g,'$1 ');
// Split twice: the second pass also sees what runs after a lone `&` or inside `$(…)`.
const segments=command=>[...command.split(/&&|\|\||[;|\n]/),...joined(command).split(/&&|\|\||[;|&\n]|\$\(/)];
// Each pattern must match where a command starts, so `git commit -m "gh pr create"` passes.
const GH=String.raw`^\s*(?:\w+=\S*\s+)*gh\s+`;
export const OPEN='abrir la PR';
const BASH_GATES=[
 [String.raw`pr\s+(?:create|new)\b`,OPEN],
 [String.raw`pr\s+ready\b`,'pasar la PR a lista'],
 [String.raw`pr\s+merge\b`,'mergear la PR'],
 [String.raw`issue\s+edit\b.*--add-label[\s=]+\S*review`,'poner el label de review'],
 [String.raw`api\b.*\/pulls\/\d+\/merge\b`,'mergear la PR'],
 [String.raw`api\b.*\/pulls\b(?!\/).*(\s-[fF]\s|--field|--raw-field|-X\s*POST|--method\s+POST)`,OPEN],
].map(([pattern,action])=>[new RegExp(GH+pattern),action]);
const GRAPHQL_GATE=/\bgh\s+api\s+graphql\b.*\b(createPullRequest|mergePullRequest|enablePullRequestAutoMerge|markPullRequestReadyForReview)\b/;
const MCP_GATES=[[/^mcp__.+__pull_request_create$/,OPEN],[/^mcp__.+__pull_request_merge$/,'mergear la PR']];

// A draft is the one PR a worker opens without a PASS. The flag has to come right after the subcommand: anywhere
// else it could be the value of another flag, or text. When in doubt it is not a draft.
function opensDraft(command){
 const plain=joined(command).replace(/['"]|\\/g,'');
 const opens=[...plain.matchAll(/\bgh\s+pr\s+(?:create|new)\b/g)];
 return opens.length>0
  &&opens.every(({0:match,index})=>/^\s+(?:--draft|-d)(?=[\s)]|$)/.test(plain.slice(index+match.length)))
  &&!/--draft(?![\s)]|$)/.test(plain) // --draft=false, or --draft$X
  &&!/(?:^|\s)-\w*d=/.test(plain) // -d=false, -fd=false
  &&!/(?:--label|\s-\w*l)[\s=]*(?:"[^"]*review|'[^']*review|\S*review)/.test(joined(command));
}

// What the call would do that needs a PASS, or null.
export function gatedAction({tool_name,tool_input}){
 if(tool_name==='Bash'){
  const command=String(tool_input?.command??'');
  if(GRAPHQL_GATE.test(command.replace(/\s+/g,' ')))return 'abrir o mergear la PR';
  const draft=opensDraft(command);
  let opens=null;
  for(const part of segments(command))for(const [pattern,action] of BASH_GATES)if(pattern.test(part)){
   if(action!==OPEN)return action;
   if(!draft||!/\bpr\s+(?:create|new)\b/.test(part))opens=OPEN;
  }
  return opens;
 }
 if(/^mcp__.+__pull_request_create$/.test(tool_name??'')&&tool_input?.draft===true)return null;
 return MCP_GATES.find(([pattern])=>pattern.test(tool_name??''))?.[1]??null;
}

const VERDICTS_PATH=/rstack[\\/]verdicts/;
export function tampers({tool_name,tool_input}){
 if(tool_name==='Bash')return VERDICTS_PATH.test(String(tool_input?.command??''));
 return ['Write','Edit','MultiEdit','NotebookEdit'].includes(tool_name)&&VERDICTS_PATH.test(String(tool_input?.file_path??tool_input?.notebook_path??''));
}

export function allowsVerifierModel(model, configured = process.env.RSTACK_CLAUDE_VERIFIER_MODELS ?? ''){
 if(typeof model!=='string')return false;
 const bedrockPrefix=/^(?:(?:global|us|eu|jp|apac|au)\.)?anthropic\./i;
 const id=bedrockPrefix.test(model)
  ?model.replace(bedrockPrefix,'').replace(/:0$/,'').replace(/-v\d+$/,'')
  :model;
 if(/^opus$/i.test(model)
  ||/^claude-opus-\d+(?:-\d+)?(?:-\d{8}|-latest|-(?:low|medium|high|xhigh)(?:-fast)?|-fast)?$/i.test(id)
  ||/^claude-\d+(?:-\d+)?-opus(?:-\d{8}|-latest)?$/i.test(id))return true;
 if(!configured.split(',').some(entry=>entry.trim()===model))return false;
 return /^(?:sonnet|haiku|fable)$/i.test(model)
  ||/^claude-(?:sonnet|haiku|fable)-\d+(?:-\d+)?(?:-\d{8})?$/i.test(id)
  ||/^claude-\d+(?:-\d+)?-(?:sonnet|haiku|fable)(?:-\d{8}|-latest)?$/i.test(id);
}

export function verifierModelViolation({tool_name,tool_input}, configured){
 if(tool_name!=='Agent'&&tool_name!=='Task')return null;
 if(tool_input?.subagent_type!==VERIFIER)return null;
 const model=tool_input?.model;
 return model&&!allowsVerifierModel(model,configured)?`${VERIFIER} no admite el modelo "${model}" en esta sesión de Claude Code. Lanzalo sin model para usar el predeterminado, o seleccioná un modelo autorizado.`:null;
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

export const approvedVerifierModels=(models,configured)=>models.length>0&&models.every(model=>allowsVerifierModel(model,configured));

// receipts: verdicts recorded for this sha, oldest first.
export function decide(receipts,sha){
 const short=sha.slice(0,12);
 if(receipts.some(receipt=>receipt.verdict==='FAIL'))return {ok:false,reason:`El HEAD ${short} tiene un FAIL de ${VERIFIER}. Arreglá los hallazgos, commiteá e informale el HEAD nuevo a tu Captain, que lo hace verificar de nuevo.`};
 if(!receipts.some(receipt=>receipt.verdict==='PASS'))return {ok:false,reason:`El HEAD ${short} no tiene un PASS de ${VERIFIER} en este checkout. El verifier lo lanza tu Captain, y con el PASS él pasa la PR a lista y la mergea: informale el HEAD y terminá.`};
 return {ok:true};
}
