import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {aelAcceptance,decideAel} from '../ael.mjs';
import {ALLOWED,DIR,RECEIPT,SIGNATURE,fingerprint,readReceipt,repoId,signReceipt,signingCapability,treeHash,verifyReceipt} from '../spec-sign.mjs';
import '../../scripts/test/tmp.mjs';

const bash=command=>({tool_name:'Bash',tool_input:{command}});
const acceptance=command=>aelAcceptance(bash(command));

function repo(){
 const dir=mkdtempSync(join(tmpdir(),'rstack-ael-'));
 mkdirSync(join(dir,'.ael'),{recursive:true});
 writeFileSync(join(dir,'.ael/system.k'),'ael.Component("ledger") {}\n');
 return dir;
}

function key(dir,name='design'){
 const path=join(dir,`${name}_key`);
 execFileSync('ssh-keygen',['-q','-t','ed25519','-N','','-C',name,'-f',path]);
 const pub=execFileSync('ssh-keygen',['-y','-f',path],{encoding:'utf8'}).trim();
 return {path,pub};
}

const allow=(dir,principal,pub)=>{
 mkdirSync(join(dir,DIR),{recursive:true});
 writeFileSync(join(dir,ALLOWED),`${principal} ${pub.split(' ').slice(0,2).join(' ')}\n`);
};

test('gates every way of accepting a `.ael/` change', ()=>{
 for(const command of [
  'ael check --yes',
  'ael check --strict --depth --yes',
  'ael check -y',
  'ael check --base origin/main --yes',
  'npm test && ael check --yes',
  'AEL_NO_DAEMON=1 ael check --yes',
  'ael --no-daemon check --yes',
  'ael --root . check --yes',
  './node_modules/.bin/ael check --yes',
  'npx -y @0xff-ai/ael check --yes',
  'AEL_ARCHITECT=1 ael check',
  'heavy-turn ael check --yes',
  'HEAVY_TURN_TURNS=1 ~/.local/bin/heavy-turn --wait 60 -- npx -y @0xff-ai/ael check --yes',
  'heavy-turn -- ael lock',
  'ael lock',
  'ael lock --root .',
  'git -c ael.architect=true commit -m "spec"',
 ])assert.ok(acceptance(command),command);
});

test('lets reading and checking through', ()=>{
 for(const command of [
  'ael check',
  'ael check --strict --depth',
  'ael check --sarif',
  'heavy-turn -- ael check --strict',
  'ael diff --fail-on-breaking',
  'ael map',
  'ael contract src/a.ts',
  'ael inspect component.storage',
  'ael scan --limit 10',
  'git commit -m "ael check --yes"',
  'echo ael check --yes',
  'npm test',
 ])assert.equal(acceptance(command),null,command);
});

test('without a signed acceptance, accepting is refused', ()=>{
 const verdict=decideAel({acceptance:'aceptar un cambio de `.ael/` con `ael check --yes`',receipt:verifyReceipt(repo())});
 assert.equal(verdict.ok,false);
 assert.match(verdict.reason,/rol de diseño/);
 assert.match(verdict.reason,/no tiene una aceptación firmada/);
});

test('anything that is not an acceptance passes untouched', ()=>{
 assert.equal(decideAel({acceptance:null,receipt:{valid:false,reason:'x'}}).ok,true);
});

test('the design key signs and the state verifies everywhere', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 signReceipt({repoDir:dir,key:path,principal:'design'});
 const receipt=verifyReceipt(dir);
 assert.equal(receipt.valid,true,receipt.reason);
 assert.equal(receipt.principal,'design');
 assert.equal(decideAel({acceptance:'aceptar un cambio de `.ael/` con `ael check --yes`',receipt}).ok,true);
});

test('signing again replaces the old signature instead of keeping it', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 signReceipt({repoDir:dir,key:path,principal:'design'});
 writeFileSync(join(dir,'.ael/system.k'),'ael.Component("ledger") {}\nael.Component("api") {}\n');
 const second=signReceipt({repoDir:dir,key:path,principal:'design'});
 const receipt=verifyReceipt(dir);
 assert.equal(receipt.valid,true,receipt.reason);
 assert.equal(receipt.tree,second.tree);
});

test('editing `.ael/` after the signature invalidates it', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 signReceipt({repoDir:dir,key:path,principal:'design'});
 writeFileSync(join(dir,'.ael/system.k'),'ael.Component("ledger") {}\nael.Component("api") {}\n');
 const receipt=verifyReceipt(dir);
 assert.equal(receipt.valid,false);
 assert.match(receipt.reason,/cambió después de la firma/);
 assert.equal(decideAel({acceptance:'aceptar un cambio de `.ael/` con `ael check --yes`',receipt}).ok,false);
});

test('a signature from a key outside allowed_signers does not count', ()=>{
 const dir=repo();
 const design=key(dir,'design');
 const impostor=key(dir,'impostor');
 allow(dir,'design',design.pub);
 signReceipt({repoDir:dir,key:impostor.path,principal:'design'});
 assert.equal(verifyReceipt(dir).valid,false);
});

test('a receipt edited by hand does not count', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 signReceipt({repoDir:dir,key:path,principal:'design'});
 const receipt=JSON.parse(readFileSync(join(dir,RECEIPT),'utf8'));
 writeFileSync(join(dir,RECEIPT),JSON.stringify({...receipt,principal:'otro'},null,2)+'\n');
 assert.equal(verifyReceipt(dir).valid,false);
 assert.equal(readReceipt(dir).principal,'otro');
});

test('the copied files are what CI checks', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 signReceipt({repoDir:dir,key:path,principal:'design'});
 const other=repo();
 mkdirSync(join(other,DIR),{recursive:true});
 copyFileSync(join(dir,RECEIPT),join(other,RECEIPT));
 copyFileSync(join(dir,SIGNATURE),join(other,SIGNATURE));
 copyFileSync(join(dir,ALLOWED),join(other,ALLOWED));
 assert.equal(verifyReceipt(other).valid,true);
 writeFileSync(join(other,'.ael/system.k'),'ael.Requirement("x") {}\n');
 assert.equal(verifyReceipt(other).valid,false);
});

test('the tree hash ignores .gen and sees every other file', ()=>{
 const dir=repo();
 mkdirSync(join(dir,'.ael/.gen'),{recursive:true});
 writeFileSync(join(dir,'.ael/.gen/ael.k'),'x');
 const before=treeHash(dir);
 writeFileSync(join(dir,'.ael/.gen/ael.k'),'y');
 assert.equal(treeHash(dir),before);
 writeFileSync(join(dir,'.ael/ael.lock'),'{}');
 assert.notEqual(treeHash(dir),before);
});

test('the audit sees whether this environment can sign', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 const blocked=signingCapability(dir);
 assert.equal(blocked.keys.some(entry=>entry.source===path),false);
 assert.equal(signingCapability(dir).allowed[0].principal,'design');
 process.env.RSTACK_DESIGN_KEY=path;
 try{
  const open=signingCapability(dir);
  assert.equal(open.canSign,true);
  assert.equal(open.keys[0].principal,'design');
 }finally{delete process.env.RSTACK_DESIGN_KEY;}
});

test('a key outside allowed_signers does not count as signing power', ()=>{
 const dir=repo();
 const {path,pub}=key(dir);
 allow(dir,'design',pub);
 const stray=key(dir,'stray');
 process.env.RSTACK_DESIGN_KEY=stray.path;
 try{assert.equal(signingCapability(dir).canSign,false);}finally{delete process.env.RSTACK_DESIGN_KEY;}
});

test('fingerprints match what ssh-keygen prints', ()=>{
 const dir=repo();
 const {path}=key(dir);
 const printed=execFileSync('ssh-keygen',['-l','-E','sha256','-f',`${path}.pub`],{encoding:'utf8'}).trim().split(/\s+/)[1];
 assert.equal(fingerprint(readFileSync(`${path}.pub`,'utf8')),printed);
});

test('an acceptance does not travel to another repo', ()=>{
 const one=repo();
 const {path,pub}=key(one);
 allow(one,'design',pub);
 execFileSync('git',['-C',one,'init','-q']);
 execFileSync('git',['-C',one,'remote','add','origin','https://github.com/o/uno.git']);
 signReceipt({repoDir:one,key:path,principal:'design'});
 const other=repo();
 mkdirSync(join(other,DIR),{recursive:true});
 copyFileSync(join(one,RECEIPT),join(other,RECEIPT));
 copyFileSync(join(one,SIGNATURE),join(other,SIGNATURE));
 copyFileSync(join(one,ALLOWED),join(other,ALLOWED));
 execFileSync('git',['-C',other,'init','-q']);
 execFileSync('git',['-C',other,'remote','add','origin','https://github.com/o/otro.git']);
 assert.equal(repoId(one),'https://github.com/o/uno');
 assert.equal(verifyReceipt(other).valid,false);
 assert.match(verifyReceipt(other).reason,/no para/);
});

test('a repo without `.ael/` has nothing to accept, so it is not blocked', async () => {
 const { mkdtempSync } = await import('node:fs')
 const bare = mkdtempSync(join(tmpdir(), 'rstack-bare-'))
 const receipt = verifyReceipt(bare)
 assert.equal(receipt.valid, true)
 assert.equal(receipt.none, true)
 assert.equal(decideAel({ acceptance: 'aceptar un cambio de `.ael/` con `ael check --yes`', receipt }).ok, true)
})

test('a receipt signed on the Captain checkout verifies on the worker draft it was sent to', ()=>{
 const clone=()=>{
  const dir=repo();
  execFileSync('git',['-C',dir,'init','-q']);
  execFileSync('git',['-C',dir,'remote','add','origin','https://github.com/o/repo.git']);
  return dir;
 };
 const worker=clone();
 const captain=clone();
 writeFileSync(join(worker,'.ael/system.k'),'ael.Component("ledger") {}\nael.Component("rewards") {}\n');
 copyFileSync(join(worker,'.ael/system.k'),join(captain,'.ael/system.k'));
 const tree=execFileSync('node',[new URL('../ael-accept.mjs',import.meta.url).pathname,'tree','--root',worker],{encoding:'utf8'}).trim();
 assert.equal(tree,treeHash(captain));
 const {path,pub}=key(captain,'captain');
 allow(captain,'captain-repo',pub);
 allow(worker,'captain-repo',pub);
 signReceipt({repoDir:captain,key:path,principal:'captain-repo'});
 assert.equal(verifyReceipt(worker).valid,false);
 for(const file of [RECEIPT,SIGNATURE])copyFileSync(join(captain,file),join(worker,file));
 const receipt=verifyReceipt(worker);
 assert.equal(receipt.valid,true,receipt.reason);
 assert.equal(receipt.principal,'captain-repo');
});
