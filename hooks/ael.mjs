// Pure rules for the AEL spec gate: `.ael/` lo acepta el rol de diseño, no el worker ni su verifier.
// Un hook no ve el nombre del agente, así que el rol sale del espacio de ramas: `agent/issue-*` es
// implementación y review; cualquier otra es diseño. review-gate.mjs lo conecta al hook.
import {isWorkerBranch} from './gate.mjs';

const envPrefixes=/^(?:\w+=\S*\s+)+/;
// `npx @0xff-ai/ael`, `./node_modules/.bin/ael` y `AEL_NO_DAEMON=1 ael` se leen como `ael`.
const launcher=/^(?:npx|bunx|pnpm(?:\s+dlx)?|yarn(?:\s+dlx)?)\s+(?:(?:-\S+)\s+)*(?:@[\w./-]+\/)?/;
const normalize=part=>{
 const stripped=part.trim().replace(envPrefixes,'').replace(launcher,'');
 const words=stripped.split(/\s+/).filter(Boolean);
 return words.length&&/(?:^|\/)ael$/.test(words[0])?words:[];
};

const YES=/^(?:--yes|-y)$/;
const ARCHITECT_COMMIT=/\bgit\b[^\n]*?\s-c\s+ael\.architect(?:=true)?\b/;

const ARGUMENT_WITH_VALUE=new Set(['--root','-h']);

function subcommand(words){
 let index=1;
 while(index<words.length){
  const word=words[index];
  if(word.startsWith('-')&&!ARGUMENT_WITH_VALUE.has(word)){index++;continue;}
  if(word.startsWith('-')){index+=2;continue;}
  break;
 }
 return {sub:words[index]??null,args:words.slice(index+1)};
}

// Qué acción sobre `.ael/` necesita al rol de diseño, o null.
export function aelAcceptance({tool_name,tool_input}){
 if(tool_name!=='Bash')return null;
 for(const part of String(tool_input?.command??'').split(/&&|\|\||[;|\n]/)){
  if(/\bAEL_ARCHITECT=1\b/.test(part))return 'declararse arquitecto con `AEL_ARCHITECT=1`';
  if(ARCHITECT_COMMIT.test(part))return 'commitear con `ael.architect=true`';
  const words=normalize(part);
  if(!words.length)continue;
  const {sub,args}=subcommand(words);
  if(sub==='check'&&args.some(arg=>YES.test(arg)))return 'aceptar un cambio de `.ael/` con `ael check --yes`';
  if(sub==='lock')return 're-lockear `.ael/ael.lock` con `ael lock`';
 }
 return null;
}

export function decideAel({acceptance,branch}){
 if(!acceptance||!isWorkerBranch(branch))return {ok:true};
 return {
  ok:false,
  reason:`No se puede ${acceptance} desde ${branch}: el spec lo acepta el rol de diseño, no el worker ni su verifier. Si el cambio de \`.ael/\` es necesario, pará y devolvé el issue con la razón; el diseño lo acepta en una rama \`spec/*\` o en la principal, y vos rebaseás después.`,
 };
}
