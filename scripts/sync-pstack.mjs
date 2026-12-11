#!/usr/bin/env node
// Copies pstack's Claude Code tree from cursor/plugins into this plugin and renames its namespace to rstack.
// The files it writes are listed in pstack.lock.json: never edit them by hand, change upstream or the rules below.
//
//   node scripts/sync-pstack.mjs                 # latest cursor/plugins main
//   node scripts/sync-pstack.mjs --ref <sha>     # a specific upstream commit
//   node scripts/sync-pstack.mjs --from <dir>    # a local harness/pstack/claude-code tree
//   node scripts/sync-pstack.mjs --check         # fail if the tree differs from the locked commit
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,relative} from 'node:path';

const ROOT=join(dirname(new URL(import.meta.url).pathname),'..');
const LOCK=join(ROOT,'pstack.lock.json');
const UPSTREAM='cursor/plugins';
const TREE='harness/pstack/claude-code';

// Upstream path -> path in this plugin. Anything else upstream is left out.
const PLACE=[
 [/^skills\//,path=>path],
 [/^agents\//,path=>path],
 [/^docs\//,path=>path],
 [/^README\.md$/,()=>'docs/pstack-README.md'],
 [/^LICENSE$/,()=>'LICENSE-pstack'],
];

// Only Markdown is rewritten: the skills' scripts never name the plugin.
const REWRITES=[
 [/pstack@cursor-plugins/g,'rstack@rstack'],
 [/marketplace add cursor\/plugins/g,'marketplace add ram4-dev/rstack'],
 [/\bcursor-plugins\b/g,'rstack'],
 [/\bpstack:(?=[\w<`])/g,'rstack:'],
];
const rewrite=(path,text)=>{
 let out=REWRITES.reduce((acc,[pattern,to])=>acc.replace(pattern,to),text);
 if(path.startsWith('docs/guide/'))out=out.replace(/^!\[[^\]]*\]\(\.?\/?images\/[^)]*\)\s*$\n?/gm,'');
 return out;
};

// Upstream files that do not travel: the README duplicate of pstack and the guide's
// illustrations, which are binaries that carry nothing a markdown reader can't get.
const DROP=[
 /^docs\/pstack-README\.md$/,
 /^docs\/guide\/images\//,
];

// rstack-owned text injected into upstream Markdown at sync time, so `--check` stays green
// and a fresh sync never drops it. Each anchor must appear exactly once.
const INSERTS=[
 {
  into:'skills/poteto-mode/SKILL.md',
  before:'\n## Principles\n',
  text:`
- **Formal before TDD.** When the repo's \`## Perfil rstack\` declares \`verificar formal\`, run it and get it green before you write the TDD test, because the model decides what the test may assert. When the change touches states, concurrency, or idempotency, extend the spec first with the **statechart** skill (TLA+ or Lean 4, as the repo declares) and commit it where the profile says. With no spec and none declared, say so in one line and continue.
`,
 },
 {
  into:'skills/poteto-mode/playbooks/multi-phase-plan.md',
  before:'\n1. When the change is one or two files',
  text:`

**The plan is not a repo file.** Write it under the scratch directory and hand back its path. Never commit it and never add it to \`docs/\`: the repo tracks issues, code and tests, not plans.
`,
 },
];
const insert=(path,text)=>{
 for(const entry of INSERTS.filter(candidate=>candidate.into===path)){
  if(!text.includes(entry.before))throw new Error(`sync-pstack: anchor not found in ${path}: ${JSON.stringify(entry.before)}`);
  text=text.replace(entry.before,entry.text+entry.before);
 }
 return text;
};

const args=process.argv.slice(2);
const flag=name=>{const i=args.indexOf(name);return i<0?null:args[i+1];};
const check=args.includes('--check');
const lock=existsSync(LOCK)?JSON.parse(readFileSync(LOCK,'utf8')):{files:[]};
const git=(cwd,...a)=>execFileSync('git',a,{cwd,encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim();

function source(){
 const from=flag('--from');
 if(from)return {dir:from,commit:flag('--commit')??lock.commit??'local'};
 const ref=flag('--ref')??(check?lock.commit:'main');
 const tmp=mkdtempSync(join(tmpdir(),'pstack-sync-'));
 git(tmp,'init','-q');
 git(tmp,'remote','add','origin',`https://github.com/${UPSTREAM}.git`);
 git(tmp,'sparse-checkout','set',TREE);
 git(tmp,'fetch','-q','--depth','1','origin',ref);
 git(tmp,'checkout','-q','FETCH_HEAD');
 return {dir:join(tmp,TREE),commit:git(tmp,'rev-parse','HEAD'),tmp};
}

function walk(dir,base=dir){
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const full=join(dir,entry.name);
  return entry.isDirectory()?walk(full,base):[relative(base,full)];
 });
}

function build(dir){
 const files=new Map();
 for(const path of walk(dir)){
  const rule=PLACE.find(([pattern])=>pattern.test(path));
  if(!rule)continue;
  const target=rule[1](path);
  if(DROP.some(pattern=>pattern.test(target)))continue;
  const raw=readFileSync(join(dir,path));
  const body=target.endsWith('.md')?Buffer.from(insert(target,rewrite(target,raw.toString('utf8')))):raw;
  files.set(target,{body,mode:statSync(join(dir,path)).mode&0o777});
 }
 return files;
}

const src=source();
try{
 const files=build(src.dir);
 const version=JSON.parse(readFileSync(join(src.dir,'plugin.json'),'utf8')).version;
 const owned=new Set(lock.files);

 if(check){
  const problems=[];
  for(const [path,{body}] of files){
   const here=join(ROOT,path);
   if(!existsSync(here))problems.push(`missing ${path}`);
   else if(!readFileSync(here).equals(body))problems.push(`differs ${path}`);
  }
  for(const path of owned)if(!files.has(path))problems.push(`not upstream ${path}`);
  if(problems.length){console.error(`pstack tree is not ${lock.commit}:\n  ${problems.slice(0,30).join('\n  ')}`);process.exit(1);}
  console.log(`pstack tree matches ${UPSTREAM}@${lock.commit.slice(0,12)} (${version})`);
  process.exit(0);
 }

 const ours=[...files.keys()].filter(path=>!owned.has(path)&&existsSync(join(ROOT,path)));
 if(ours.length){console.error(`Upstream now ships files rstack owns. Rename ours first:\n  ${ours.join('\n  ')}`);process.exit(1);}

 for(const path of owned)if(!files.has(path))rmSync(join(ROOT,path),{force:true});
 for(const [path,{body,mode}] of files){
  const here=join(ROOT,path);
  mkdirSync(dirname(here),{recursive:true});
  writeFileSync(here,body);
  chmodSync(here,mode);
 }
 writeFileSync(LOCK,JSON.stringify({upstream:UPSTREAM,tree:TREE,commit:src.commit,version,files:[...files.keys()].sort()},null,1)+'\n');
 console.log(`Synced pstack ${version} from ${UPSTREAM}@${src.commit.slice(0,12)}: ${files.size} files. Bump .claude-plugin/plugin.json and commit.`);
}finally{
 if(src.tmp)rmSync(src.tmp,{recursive:true,force:true});
}
