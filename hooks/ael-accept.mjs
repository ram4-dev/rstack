#!/usr/bin/env node
// Firma, verifica y audita la aceptación de `.ael/`. Uso:
//   node hooks/ael-accept.mjs sign [--key <clave privada>] [--principal <nombre>] [--base <rama o commit>]
//   node hooks/ael-accept.mjs verify [--root <repo>]
//   node hooks/ael-accept.mjs audit [--expect absent|present] [--root <repo>]
//   node hooks/ael-accept.mjs tree [--root <repo>]
// Cada repo tiene sus claves: las rutas y `.rstack/ael/allowed_signers` salen del repo donde corrés esto.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {allowedSigners,formatReason,readReceipt,signReceipt,signingCapability,treeHash,verifyReceipt} from './spec-sign.mjs';

const argv=process.argv.slice(2);
const mode=argv[0];
const flag=name=>{const index=argv.indexOf(`--${name}`);return index<0?null:argv[index+1]??null;};
const repoDir=resolve(flag('root')??process.cwd());

if(mode==='sign'){
 const key=flag('key')??process.env.RSTACK_DESIGN_KEY??join(homedir(),'.ssh/ael_design');
 if(!existsSync(key)){
  console.error(`No encuentro la clave privada en ${key}. El rol de diseño la genera con:\n  ssh-keygen -t ed25519 -C design -f ${key}\ny publica la pública en .rstack/ael/allowed_signers.`);
  process.exit(2);
 }
 const principal=flag('principal')??process.env.RSTACK_DESIGN_PRINCIPAL??key.split('/').pop();
 const base=flag('base')??(defaultBase(repoDir));
 const receipt=signReceipt({repoDir,key,principal,base});
 console.log(`Firmado: .ael/ ${receipt.tree.slice(0,12)} por ${receipt.principal}, ${receipt.at}`);
 console.log(`Base: ${base} ${receipt.base?`(.ael/ ${receipt.base.slice(0,12)})`:'(sin .ael/)'}`);
 console.log('Commité .rstack/ael/accept.json y accept.json.sig con el cambio de spec.');
 process.exit(0);
}

// La base de un cambio es la rama principal de la que parte: origin/main si existe, si no el commit anterior.
function defaultBase(repoDir){
 for(const ref of ['origin/main','origin/master','HEAD']){
  try{execFileSync('git',['-C',repoDir,'rev-parse','--verify','--quiet',`${ref}^{commit}`],{stdio:['ignore','ignore','ignore']});return ref;}catch{}
 }
 return null;
}

if(mode==='verify'){
 const receipt=verifyReceipt(repoDir);
 if(receipt.valid){console.log(`Aceptado: .ael/ ${receipt.tree.slice(0,12)} firmado por ${receipt.principal}.`);process.exit(0);}
 console.error(formatReason(receipt));
 process.exit(1);
}

if(mode==='tree'){
 const tree=treeHash(repoDir);
 if(!tree){console.error('Este repo no tiene `.ael/`.');process.exit(1);}
 console.log(tree);
 process.exit(0);
}

if(mode==='state'){
 const receipt=readReceipt(repoDir);
 console.log(receipt?JSON.stringify(receipt,null,2):'Sin recibo.');
 process.exit(0);
}

if(mode==='audit'){
 const expect=flag('expect');
 const {canSign,keys,allowed}=signingCapability(repoDir);
 console.log(`repo:     ${repoDir}`);
 console.log(`firmantes: ${allowed.length?allowed.map(entry=>entry.principal).join(', '):'ninguno en .rstack/ael/allowed_signers'}`);
 console.log(`puede firmar: ${canSign?'SÍ':'no'}`);
 for(const key of keys)console.log(`  - ${key.source} (${key.principal}, ${key.fingerprint})`);
 if(expect==='absent'&&canSign){
  console.error(`\nEste entorno puede firmar una aceptación de \`.ael/\` y no debería: la privada del rol de diseño no puede estar al alcance de un worker. Sacala o corré el worker en otra máquina o usuario.`);
  process.exit(1);
 }
 if(expect==='present'&&!canSign){
  console.error('\nEste entorno no puede firmar y el rol de diseño sí debería: falta la privada o no está en allowed_signers.');
  process.exit(1);
 }
 process.exit(0);
}

console.error('Uso: ael-accept.mjs sign [--key <priv>] [--principal <nombre>] | verify | audit [--expect absent|present] | state | tree');
process.exit(2);
