#!/usr/bin/env node
// Firma y verifica la aceptación de `.ael/`. Uso:
//   node hooks/ael-accept.mjs sign [--key <clave privada>] [--principal <nombre>]
//   node hooks/ael-accept.mjs verify [--root <repo>]
// La clave privada no se pide por argumento de otra forma que no sea la ruta: vive en
// `~/.ssh/ael_design` o en `RSTACK_DESIGN_KEY`, y sólo el rol de diseño la tiene.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {formatReason,readReceipt,signReceipt,verifyReceipt} from './spec-sign.mjs';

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
 const principal=flag('principal')??process.env.RSTACK_DESIGN_PRINCIPAL??join(homedir(),'.ssh/ael_design').split('/').pop();
 const receipt=signReceipt({repoDir,key,principal});
 console.log(`Firmado: .ael/ ${receipt.tree.slice(0,12)} por ${receipt.principal}, ${receipt.at}`);
 console.log('Commité .rstack/ael/accept.json y accept.json.sig con el cambio de spec.');
 process.exit(0);
}

if(mode==='verify'){
 const receipt=verifyReceipt(repoDir);
 if(receipt.valid){console.log(`Aceptado: .ael/ ${receipt.tree.slice(0,12)} firmado por ${receipt.principal}.`);process.exit(0);}
 console.error(formatReason(receipt));
 process.exit(1);
}

if(mode==='state'){
 const receipt=readReceipt(repoDir);
 console.log(receipt?JSON.stringify(receipt,null,2):'Sin recibo.');
 process.exit(0);
}

console.error('Uso: ael-accept.mjs sign [--key <priv>] [--principal <nombre>] | verify | state');
process.exit(2);
