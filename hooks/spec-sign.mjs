// Firma y verificación de la aceptación de `.ael/`.
// La identidad no se declara: sale de una clave. La privada la tiene sólo el rol de diseño; la pública
// vive en `.rstack/ael/allowed_signers`, que viaja en el repo, así que cualquiera verifica y nadie más firma.
// Un hook, un thread de Capy y un job de CI miran lo mismo, porque el artefacto es el mismo.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {join, relative} from 'node:path';

export const DIR='.rstack/ael';
export const RECEIPT=`${DIR}/accept.json`;
export const SIGNATURE=`${DIR}/accept.json.sig`;
export const ALLOWED=`${DIR}/allowed_signers`;
export const NAMESPACE='rstack-ael';

const SKIP=new Set(['.gen']);

function walk(dir,base=dir,out=[]){
 if(!existsSync(dir))return out;
 for(const entry of readdirSync(dir,{withFileTypes:true})){
  if(SKIP.has(entry.name))continue;
  const full=join(dir,entry.name);
  if(entry.isDirectory())walk(full,base,out);
  else if(entry.isFile())out.push(relative(base,full).split('\\').join('/'));
 }
 return out.sort();
}

const sha256=data=>createHash('sha256').update(data).digest('hex');

// Hash del contenido de `.ael/`: mismo árbol, mismo hash, en cualquier máquina.
export function treeHash(repoDir){
 const dir=join(repoDir,'.ael');
 if(!existsSync(dir))return null;
 const lines=walk(dir).map(path=>`${path}\0${sha256(readFileSync(join(dir,path)))}`);
 return lines.length?sha256(lines.join('\n')):null;
}

export function readReceipt(repoDir){
 try{return JSON.parse(readFileSync(join(repoDir,RECEIPT),'utf8'));}catch{return null;}
}

const ssh=(args,options)=>execFileSync('ssh-keygen',args,{...options,stdio:['pipe','pipe','pipe']});

// Verifica la firma sobre el `.ael/` que hay ahora en el disco.
export function verifyReceipt(repoDir){
 const receipt=readReceipt(repoDir);
 if(!receipt)return {valid:false,reason:noReceipt};
 const current=treeHash(repoDir);
 if(!current)return {valid:false,reason:'No hay `.ael/` en este repo.'};
 if(receipt.tree!==current)return {valid:false,reason:'El `.ael/` cambió después de la firma.'};
 const signature=join(repoDir,SIGNATURE);
 const allowed=join(repoDir,ALLOWED);
 if(!existsSync(signature))return {valid:false,reason:'Falta la firma de la aceptación.'};
 if(!existsSync(allowed))return {valid:false,reason:`Falta \`${ALLOWED}\` con las claves del rol de diseño.`};
 try{
  ssh(['-Y','verify','-f',allowed,'-I',receipt.principal,'-n',NAMESPACE,'-s',signature],{input:readFileSync(join(repoDir,RECEIPT))});
  return {valid:true,principal:receipt.principal,tree:receipt.tree};
 }catch{
  return {valid:false,reason:`La firma no cierra con ninguna clave de \`${ALLOWED}\` para \`${receipt.principal}\`, o el recibo se editó a mano.`};
 }
}

const noReceipt='No hay aceptación firmada: el `.ael/` de este repo no lo firmó el rol de diseño. Firma con `node hooks/ael-accept.mjs sign` y commiteá el recibo.';

// Firma el `.ael/` actual. Sin la privada del rol de diseño, esto no corre.
export function signReceipt({repoDir,key,principal}){
 const tree=treeHash(repoDir);
 if(!tree)throw new Error('No hay `.ael/` para firmar.');
 const receipt={version:1,tree,principal,at:new Date().toISOString()};
 mkdirSync(join(repoDir,DIR),{recursive:true});
 writeFileSync(join(repoDir,RECEIPT),JSON.stringify(receipt,null,2)+'\n');
 ssh(['-Y','sign','-f',key,'-n',NAMESPACE,join(repoDir,RECEIPT)],{});
 return receipt;
}

export function formatReason(receipt){
 if(receipt.valid)return null;
 return `${receipt.reason} ${receipt.reason===noReceipt?'':'Volvé a firmar el estado actual.'}`.trim();
}
