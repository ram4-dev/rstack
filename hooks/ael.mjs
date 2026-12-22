// Pure rules for the AEL spec gate. La identidad no se lee de la rama ni del nombre del agente:
// sale de una firma sobre el contenido de `.ael/`, que sólo puede producir quien tiene la privada del
// rol de diseño (hooks/spec-sign.mjs). review-gate.mjs conecta esto al hook.

const envPrefixes=/^(?:\w+=\S*\s+)+/;
// `npx @0xff-ai/ael`, `./node_modules/.bin/ael` y `AEL_NO_DAEMON=1 ael` se leen como `ael`.
const launcher=/^(?:npx|bunx|pnpm(?:\s+dlx)?|yarn(?:\s+dlx)?)\s+(?:(?:-\S+)\s+)*(?:@[\w./-]+\/)?/;
// `heavy-turn --wait 60 -- ael lock` acepta lo mismo que `ael lock`: esperar un turno no saltea la firma.
const turn=/^(?:(?:\S*\/)?heavy-turn\s+(?:--(?:turns|memory|wait)\s+\S+\s+)*(?:--\s+)?)+/;
const normalize=part=>{
 const stripped=part.trim().replace(envPrefixes,'').replace(turn,'').replace(launcher,'');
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

// Qué acción sobre `.ael/` acepta un cambio, o null.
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

// `receipt` es lo que devuelve verifyReceipt(): {valid, principal?, reason?}.
export function decideAel({acceptance,receipt}){
 if(!acceptance)return {ok:true};
 if(receipt?.valid)return {ok:true};
 return {
  ok:false,
  reason:`No se puede ${acceptance}: el \`.ael/\` de este repo no tiene una aceptación firmada que cierre para el estado actual. ${receipt?.reason??'No hay aceptación firmada.'} La aceptación la firma el rol de diseño (el Captain o el dueño) con su clave privada, no el worker, el Architect ni el verifier: publicá la propuesta en el chat del issue y esperá el recibo firmado (skills/issue-worker/diseno.md).`,
 };
}
