#!/usr/bin/env node
// Claude Code hook: from an issue-worker branch, a PR is only opened as a draft. Marking it for review or merging
// it needs a PASS of rstack:verifier, running on an approved model in this checkout, on the current HEAD.
// Modes: pre (PreToolUse), record (SubagentStop), stop (Stop). Rules live in gate.mjs.
import {execFileSync} from 'node:child_process';
import {appendFileSync,mkdirSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {VERIFIER,approvedVerifierModels,decide,gatedAction,isWorkerBranch,issueFromBranch,modelsFrom,parseVerdict,tampers,verifierModelViolation,OPEN} from './gate.mjs';
import {aelAcceptance,decideAel} from './ael.mjs';
import {verifyReceipt} from './spec-sign.mjs';

const input=JSON.parse(readFileSync(0,'utf8')||'{}');
const cwd=input.cwd??process.cwd();
const git=(...args)=>{try{return execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{return null;}};
const gh=(...args)=>{try{return execFileSync('gh',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:20000}).trim();}catch{return null;}};
const print=value=>process.stdout.write(JSON.stringify(value));
const deny=reason=>print({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:reason}});

const forced=process.env.RSTACK_GATE;
const active=()=>forced==='0'?false:forced==='1'||isWorkerBranch(git('rev-parse','--abbrev-ref','HEAD'));
const verdictsDir=()=>{const common=git('rev-parse','--git-common-dir');return common&&join(resolve(cwd,common),'rstack','verdicts');};
function receipts(sha){
 const dir=verdictsDir();
 if(!dir)return [];
 try{return readFileSync(join(dir,`${sha}.jsonl`),'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));}catch{return [];}
}

const mode=process.argv[2];

if(mode==='pre'){
 const modelViolation=verifierModelViolation(input);
 const acceptance=aelAcceptance(input);
 const aelVerdict=forced==='0'||!acceptance?{ok:true}:decideAel({acceptance,receipt:verifyReceipt(git('rev-parse','--show-toplevel')??cwd)});
 if(modelViolation)deny(modelViolation);
 else if(!aelVerdict.ok)deny(aelVerdict.reason);
 else if(tampers(input))deny('Los veredictos de rstack los escribe solo el hook. No se tocan a mano.');
 else{
  const action=gatedAction(input);
  if(action&&active()){
   const sha=git('rev-parse','HEAD');
   const verdict=sha?decide(receipts(sha),sha):{ok:false,reason:'No pude leer el HEAD del repo.'};
   if(!verdict.ok)deny(action===OPEN
    ?'Desde una rama de issue la PR se abre en borrador: `gh pr create --draft …`, con --draft primero, sin negarlo después y sin label de review. En la herramienta de PR del agente, draft: true.'
    :`No se puede ${action} todavía. ${verdict.reason}`);
  }
 }
}

if(mode==='record'&&input.agent_type===VERIFIER){
 const parsed=parseVerdict(input.last_assistant_message);
 const sha=git('rev-parse','HEAD');
 const dirty=git('status','--porcelain');
 const retry=reason=>{if(!input.stop_hook_active)print({decision:'block',reason});};
 if(!parsed)retry('Tu respuesta tiene que terminar exactamente con dos líneas: "VEREDICTO: PASS" o "VEREDICTO: FAIL", y "HEAD: <sha completo>".');
 else if(dirty)retry('El árbol del repo no está limpio. Deshacé los archivos que creaste o cambiaste en el repo (tus sondas van en un directorio temporal) y repetí el veredicto.');
 else if(parsed.sha!==sha)retry(`Revisaste ${parsed.sha.slice(0,12)}, pero el HEAD actual es ${sha?.slice(0,12)}. Revisá el HEAD actual y repetí el veredicto.`);
 else{
  let transcript='';
  try{transcript=readFileSync(input.agent_transcript_path,'utf8');}catch{}
  const models=modelsFrom(transcript);
  if(approvedVerifierModels(models)){
   const dir=verdictsDir();
   mkdirSync(dir,{recursive:true});
   appendFileSync(join(dir,`${sha}.jsonl`),JSON.stringify({sha,verdict:parsed.verdict,models,agent:input.agent_id,at:new Date().toISOString()})+'\n');
  }
  else retry('No se pudo comprobar que el verifier usó un modelo autorizado en la sesión de Claude Code.');
 }
}

if(mode==='stop'&&!input.stop_hook_active&&active()){
 const sha=git('rev-parse','HEAD');
 // A draft may wait for its verifier in another session. An open PR that is not a draft may not.
 const pr=()=>{try{return JSON.parse(gh('pr','view','--json','state,isDraft'))??{};}catch{return {};}};
 const listed=({state,isDraft})=>state==='OPEN'&&isDraft!==true;
 if(sha&&!decide(receipts(sha),sha).ok&&listed(pr())){
  const issue=issueFromBranch(git('rev-parse','--abbrev-ref','HEAD'));
  const labels=issue?gh('issue','view',String(issue),'--json','labels','-q','[.labels[].name]|join(",")')??'':'';
  if(!/fail/i.test(labels))print({decision:'block',reason:`La PR de esta rama está abierta, no es un borrador, y ${decide(receipts(sha),sha).reason} Decile también que la PR tiene que volver a borrador.`});
 }
}
