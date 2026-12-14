// Firma y verificación de la aceptación de `.ael/`.
// La identidad no se declara: sale de una clave. La privada la tiene sólo el rol de diseño; la pública
// vive en `.rstack/ael/allowed_signers`, que viaja en el repo, así que cualquiera verifica y nadie más firma.
// Un hook, un thread de Capy y un job de CI miran lo mismo, porque el artefacto es el mismo.
//
// Cada repo que adopta AEL tiene sus propias claves y su propia lista: acá no hay estado global.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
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

// Identidad del repo, para que una aceptación no sirva en otro: el remoto si hay, si no el directorio.
export function repoId(repoDir){
 try{
  const url=execFileSync('git',['-C',repoDir,'config','--get','remote.origin.url'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  if(url)return url.replace(/\.git$/,'').replace(/^git@([^:]+):/,'https://$1/').toLowerCase();
 }catch{}
 return null;
}

// Hash del contenido de `.ael/`: mismo árbol, mismo hash, en cualquier máquina.
export function treeHash(repoDir){
 const dir=join(repoDir,'.ael');
 if(!existsSync(dir))return null;
 const lines=walk(dir).map(path=>`${path}\0${sha256(readFileSync(join(dir,path)))}`);
 return lines.length?sha256(lines.join('\n')):null;
}

// Hash del `.ael/` de una revisión de git, sin tocar el árbol de trabajo; null si esa revisión no lo tiene.
export function treeHashAt(repoDir,rev){
 try{
  // -z: git no comilla ni escapa los nombres raros, así un archivo no ASCII no rompe el hash.
  const files=execFileSync('git',['-C',repoDir,'ls-tree','-r','--name-only','-z',rev,'--','.ael'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).split('\0').filter(path=>path&&!path.startsWith('.ael/.gen/'));
  if(!files.length)return null;
  const lines=files.map(path=>`${path.slice('.ael'.length+1)}\0${sha256(execFileSync('git',['-C',repoDir,'show',`${rev}:${path}`],{stdio:['ignore','pipe','ignore']}))}`);
  return sha256(lines.sort().join('\n'));
 }catch{return null;}
}

export function readReceipt(repoDir){
 try{return JSON.parse(readFileSync(join(repoDir,RECEIPT),'utf8'));}catch{return null;}
}

const ssh=(args,options)=>execFileSync('ssh-keygen',args,{...options,stdio:['pipe','pipe','pipe']});

// Verifica la firma sobre el `.ael/` que hay ahora en el disco.
export function verifyReceipt(repoDir){
 const current=treeHash(repoDir);
 // Sin `.ael/` no hay nada que aceptar: el repo todavía no adoptó AEL.
 if(!current)return {valid:true,none:true};
 const receipt=readReceipt(repoDir);
 if(!receipt)return {valid:false,reason:noReceipt};
 if(receipt.tree!==current)return {valid:false,reason:'El `.ael/` cambió después de la firma.'};
 const currentRepo=repoId(repoDir);
 if(receipt.repo&&currentRepo&&receipt.repo!==currentRepo)return {valid:false,reason:`El recibo se firmó para \`${receipt.repo}\`, no para \`${currentRepo}\`.`};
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
// `base` es la revisión de la que parte el cambio (origin/<rama>): el recibo queda atado a esa
// transición, así el mismo recibo no sirve para volver a un estado viejo desde otro punto de partida.
export function signReceipt({repoDir,key,principal,base}){
 const tree=treeHash(repoDir);
 if(!tree)throw new Error('No hay `.ael/` para firmar.');
 if(base&&!/^[\w./-]+$/.test(base))throw new Error(`La base \`${base}\` no sirve como revisión de git.`);
 const receipt={version:1,repo:repoId(repoDir),tree,principal,at:new Date().toISOString()};
 if(base)receipt.base=treeHashAt(repoDir,base);
 mkdirSync(join(repoDir,DIR),{recursive:true});
 writeFileSync(join(repoDir,RECEIPT),JSON.stringify(receipt,null,2)+'\n');
 // `ssh-keygen -Y sign` no pisa una firma existente: sin esto, volver a firmar deja la vieja y `verify` falla sin motivo.
 rmSync(join(repoDir,SIGNATURE),{force:true});
 ssh(['-Y','sign','-f',key,'-n',NAMESPACE,join(repoDir,RECEIPT)],{});
 return receipt;
}

export function formatReason(receipt){
 if(receipt.valid)return null;
 return `${receipt.reason} ${receipt.reason===noReceipt?'':'Volvé a firmar el estado actual.'}`.trim();
}

// Huella SHA256 de una clave pública, con el formato que imprime ssh-keygen.
export function fingerprint(line){
 const blob=String(line).trim().split(/\s+/)[1];
 if(!blob)return null;
 try{return 'SHA256:'+createHash('sha256').update(Buffer.from(blob,'base64')).digest('base64').replace(/=+$/,'');}catch{return null;}
}

// Principales y huellas de `.rstack/ael/allowed_signers`.
export function allowedSigners(repoDir){
 const path=join(repoDir,ALLOWED);
 if(!existsSync(path))return [];
 return readFileSync(path,'utf8').split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('#')).map(line=>{
  const fields=line.split(/\s+/);
  const keyIndex=fields.findIndex(field=>/^(ssh-|ecdsa-|sk-)/.test(field));
  if(keyIndex<0)return null;
  return {principal:fields[0],fingerprint:fingerprint(fields.slice(keyIndex,keyIndex+2).join(' '))};
 }).filter(Boolean);
}

// Qué claves privadas puede usar este entorno, buscando sólo huellas que estén en allowed_signers.
// No prueba una intención: enumera capacidades. Si devuelve algo, esta máquina puede firmar.
export function signingCapability(repoDir){
 const allowed=allowedSigners(repoDir);
 const wanted=new Map(allowed.filter(entry=>entry.fingerprint).map(entry=>[entry.fingerprint,entry.principal]));
 if(!wanted.size)return {canSign:false,keys:[],allowed};
 const found=[];
 const consider=(fingerprint,source)=>{
  if(fingerprint&&wanted.has(fingerprint))found.push({source,principal:wanted.get(fingerprint),fingerprint});
 };
 const candidates=[process.env.RSTACK_DESIGN_KEY,join(homedir(),'.ssh/ael_design')].filter(Boolean);
 const dir=join(homedir(),'.ssh');
 if(existsSync(dir))for(const name of readdirSync(dir)){
  const full=join(dir,name);
  try{if(!statSync(full).isFile()||name.endsWith('.pub'))continue;}catch{continue}
  if(/PRIVATE KEY/.test(readFileSync(full,'utf8').slice(0,80)))candidates.push(full);
 }
 for(const key of [...new Set(candidates)]){
  if(!existsSync(key))continue;
  const pub=`${key}.pub`;
  if(existsSync(pub))consider(fingerprint(readFileSync(pub,'utf8')),key);
  else{try{consider(fingerprint(ssh(['-y','-f',key],{encoding:'utf8'})),key);}catch{}}
 }
 try{
  for(const line of ssh(['-l','-E','sha256'],{encoding:'utf8'}).split('\n')){
   const match=line.match(/(SHA256:[A-Za-z0-9+/]+)/);
   if(match)consider(match[1],'ssh-agent');
  }
 }catch{}
 return {canSign:found.length>0,keys:found,allowed};
}
