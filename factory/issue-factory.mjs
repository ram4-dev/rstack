#!/usr/bin/env node
// Turns GitHub issues labeled `agent:ready` into T3 Code threads on this machine, for every repository in its config.
// See README.md next to this file. Commands: run, reconcile, notify-test, install, add, list.
import {execFileSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {homedir,platform} from 'node:os';
import {fileURLToPath} from 'node:url';
import {STATES,branchName,complexity,effortOption,key,migrateState,normalizeConfig,onlyTextDependencies,providerLimit,reconcileEvents,recover,running,startPrompt,toStart} from './plan.mjs';
import {sinks} from './notify.mjs';

const home=homedir();
const configFile=process.env.FACTORY_CONFIG??join(home,'.config/issue-factory/config.json');
const stateDir=process.env.FACTORY_STATE??join(home,'.local/state/issue-factory');
const stateFile=join(stateDir,'state.json'),notifiedFile=join(stateDir,'notified.json');
const target=join(home,'.local/share/issue-factory');
const dry=process.env.DRY_RUN==='1';
const MARKETPLACE={source:'ram4-dev/rstack',name:'rstack'};

const run=(command,args,options={})=>execFileSync(command,args,{encoding:'utf8',maxBuffer:64<<20,timeout:180_000,...options});
const act=(command,args,options)=>{if(dry){console.log('[dry]',command,args.join(' '));return '';}return run(command,args,options);};
const works=(command,args)=>{try{run(command,args,{stdio:['ignore','pipe','pipe']});return true;}catch{return false;}};
const readJSON=(file,fallback)=>existsSync(file)?JSON.parse(readFileSync(file,'utf8')):fallback;
const writeJSON=(file,value)=>{mkdirSync(dirname(file),{recursive:true});writeFileSync(file+'.tmp',JSON.stringify(value,null,1)+'\n');renameSync(file+'.tmp',file);};
const labels=issue=>issue.labels.map(label=>label.name);

// Open issues with their labels and native "blocked by" relations, oldest first (up to 200, like before).
const ISSUES_QUERY=`query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){issues(states:OPEN,first:100,after:$after,orderBy:{field:CREATED_AT,direction:ASC}){pageInfo{hasNextPage endCursor}nodes{number title body author{login}labels(first:50){nodes{name}}blockedBy(first:50){nodes{number state stateReason repository{nameWithOwner}}}}}}}`;
function listIssues(repo){
 const [owner,name]=repo.split('/'),issues=[];
 let after=null;
 do{
  const args=['api','graphql','-f',`query=${ISSUES_QUERY}`,'-F',`owner=${owner}`,'-F',`name=${name}`];
  if(after)args.push('-F',`after=${after}`);
  const page=JSON.parse(run('gh',args)).data.repository.issues;
  for(const node of page.nodes)issues.push({
   number:node.number,title:node.title,body:node.body,author:{login:node.author?.login??''},
   labels:node.labels.nodes,
   blockedBy:node.blockedBy.nodes.map(blocker=>({number:blocker.number,state:blocker.state,stateReason:blocker.stateReason,repo:blocker.repository.nameWithOwner})),
  });
  after=page.pageInfo.hasNextPage?page.pageInfo.endCursor:null;
 }while(after&&issues.length<200);
 return issues;
}

// ---------- run: one pass over every configured repository ----------

function dispatch(){
 const config=normalizeConfig(readJSON(configFile,{}));
 if(!config.repos.length){console.log(`No repositories in ${configFile}. Add one with: issue-factory add owner/name`);return;}
 const loaded=migrateState(readJSON(stateFile,{}),config.repos),state=loaded.state;
 const save=()=>{if(!dry)writeJSON(stateFile,state);};
 if(loaded.migrated){console.log(`State: ${loaded.migrated} entries moved under ${config.repos[0].repo}`);save();}
 const show=threadShower();

 // Read everything first: the machine-wide worker limit counts every repository.
 const listed=[];
 for(const repo of config.repos){
  try{listed.push({repo,issues:listIssues(repo.repo)});}
  catch(error){console.error(`${repo.repo}: cannot list issues: ${error.message}`);}
 }
 let free=config.maxWorkers-listed.reduce((sum,{issues})=>sum+running(issues),0);
 // Providers at their usage limit, from any repository's threads: no issue of theirs starts this pass.
 const paused=new Set();
 for(const {repo,issues} of listed)for(const issue of issues.filter(issue=>labels(issue).includes('agent:running'))){
  const entry=state[key(repo.repo,issue.number)];
  try{const limit=entry&&providerLimit(show(entry.thread));if(limit?.until)paused.add(limit.provider);}
  catch(error){console.error(`${repo.repo}#${issue.number}: cannot read its thread: ${error.message}`);}
 }

 for(const {repo,issues} of listed){
  const tag=number=>`${repo.repo}#${number}`;
  const gh=(...args)=>act('gh',[...args,'-R',repo.repo]);
  const edit=(number,add,remove)=>gh('issue','edit',String(number),'--add-label',add,'--remove-label',remove);
  const comment=(number,body)=>gh('issue','comment',String(number),'--body',body);
  try{
   // 1. Threads that stopped halfway (sandbox paused, provider error) go on from their artifacts.
   for(const issue of issues.filter(issue=>labels(issue).includes('agent:running'))){
    const entry=state[key(repo.repo,issue.number)],thread=entry&&show(entry.thread),limit=providerLimit(thread);
    const next=recover(thread?.status,{retries:entry?.retries??0,idleMs:thread?Date.now()-Date.parse(thread.updatedAt):0,limited:Boolean(limit?.until)});
    if(next==='limited')console.log(`${tag(issue.number)}: ${limit.provider} is at its usage limit until ${limit.until}; T3 resumes the thread then`);
    if(next==='continue'){
     console.log(`${tag(issue.number)}: thread is ${thread.status}, continuing`);
     entry.retries=(entry.retries??0)+1;save();
     act('t3',['thread','send',entry.thread,'-'],{input:`Tu turno terminó y el issue #${issue.number} sigue en agent:running. Retomá la skill ${repo.skill} desde el primer paso sin terminar, según el estado de git, la PR y el rastro de show-me-your-work. Si ya abriste la PR, completá el cambio de labels.`});
    }
    if(next==='fail'){
     console.log(`${tag(issue.number)}: giving up`);
     edit(issue.number,'agent:failed','agent:running');
     comment(issue.number,thread?`El thread terminó ${entry.retries} veces sin completar el flujo: ${thread.link}${thread.error?`\n\nÚltimo error: ${thread.error}`:''}`:'No encuentro el thread de este issue en la máquina de los agentes. Para empezar de nuevo, sacá `agent:failed` y poné `agent:ready`.');
    }
   }

   // 2. Start what is ready, within this repository's limit and the machine's.
   for(const issue of issues.filter(onlyTextDependencies))console.log(`${tag(issue.number)}: dependencies only as text ("Depende de"); add them as native \"blocked by\" relations`);
   const closed=number=>{const found=JSON.parse(run('gh',['issue','view',String(number),'-R',repo.repo,'--json','state,stateReason']));return found.state==='CLOSED'&&found.stateReason==='COMPLETED';};
   const ready=toStart(issues,{owner:repo.owner,max:Math.min(repo.maxWorkers,running(issues)+Math.max(0,free)),closed,models:repo.models,paused});
   if(paused.size)console.log(`${repo.repo}: not starting issues for ${[...paused].join(', ')} until their limit resets`);
   if(ready.length)act('git',['-C',repo.path,'fetch','--quiet','origin',repo.base]);
   for(const issue of ready){
    const level=complexity(issue,repo.models),{provider='claudeAgent',model,effort}=repo.models[level];
    const branch=branchName(issue);
    console.log(`${tag(issue.number)}: starting with ${model} (${level})`);
    // The label goes first: if this process dies here, the issue ends in agent:failed instead of starting twice.
    edit(issue.number,'agent:running','agent:ready');
    free--;
    delete state[key(repo.repo,issue.number)];save();
    try{
     const args=['thread','start',repo.path,'-','--title',`#${issue.number} ${issue.title}`.slice(0,120),'--provider',provider,'--model',model];
     if(effort)args.push('--option',effortOption(provider,effort));
     args.push('--worktree',`origin/${repo.base}`,'--branch',branch,'--json');
     const output=act('t3',args,{input:startPrompt(repo,issue,level,provider)});
     if(dry)continue;
     const started=JSON.parse(output),thread=started.threadId??started.id??started.thread?.threadId;
     if(!thread)throw new Error('t3 returned no thread id');
     state[key(repo.repo,issue.number)]={thread,branch,retries:0};save();
     comment(issue.number,`Lo tomó un agente (${model}, rama \`${branch}\`): ${show(thread)?.link??thread}`);
    }catch(error){
     // Without a saved thread it is safe to try again only by hand.
     console.error(`${tag(issue.number)}: ${error.message}`);
     if(!state[key(repo.repo,issue.number)]){edit(issue.number,'agent:failed','agent:running');comment(issue.number,'No se pudo crear el thread de T3 Code. Revisá `journalctl --user -u issue-factory` en la máquina de los agentes.');}
    }
   }

   // 3. Closed issues free their checkout. git refuses to remove one with uncommitted work.
   const open=new Set(issues.map(issue=>issue.number));
   for(const [name,entry] of Object.entries(state)){
    if(!name.startsWith(`${repo.repo}#`)||open.has(Number(name.slice(repo.repo.length+1)))||entry.kept)continue;
    const thread=show(entry.thread);
    if(thread&&recover(thread.status,{retries:0,idleMs:Date.now()-Date.parse(thread.updatedAt)})==='wait')continue;
    const listing=run('git',['-C',repo.path,'worktree','list','--porcelain']).split('\n\n').find(block=>block.includes(`branch refs/heads/${entry.branch}\n`)||block.endsWith(`branch refs/heads/${entry.branch}`));
    const path=listing?.match(/^worktree (.+)$/m)?.[1];
    try{if(path&&path!==repo.path)act('git',['-C',repo.path,'worktree','remove',path]);if(!dry){delete state[name];save();}console.log(`${name}: closed, checkout removed`);}
    catch{console.error(`${name}: ${path} has uncommitted work, keeping it`);entry.kept=true;save();}
   }
  }catch(error){console.error(`${repo.repo}: ${error.message}`);process.exitCode=1;}
 }

 // 4. Tell the owner what needs them. A notifier that fails never stops the next pass.
 try{reconcile({config,listed,state,show});}
 catch(error){console.error(`reconcile: ${error.message}`);process.exitCode=1;}
}

// `t3 thread show` once per thread and pass. Undefined when T3 no longer has the thread.
function threadShower(){
 const seen=new Map();
 return id=>{
  if(!seen.has(id)){
   try{const shown=JSON.parse(run('t3',['thread','show',id,'--messages','1','--json']));seen.set(id,shown.thread&&{...shown.thread,error:shown.error??null});}
   catch(error){if(/not.?found|no longer available/i.test(`${error.stderr??''}${error.stdout??''}`))seen.set(id,undefined);else throw error;}
  }
  return seen.get(id);
 };
}

// ---------- reconcile: notify what went wrong, once ----------

// Read-only on GitHub and T3: it looks at the issues each pass already listed and notifies new events.
// notified.json keeps the ids of events still happening, to skip the sinks on later passes. An event that stops and
// comes back is sent again, and the board's idempotency key turns that into a no-op when it is the same event.
function reconcile({config,listed,state,show}){
 const send=sinks(config.notify,{dry});
 if(!send.length)return;
 const items=[];
 for(const {repo,issues} of listed)for(const issue of issues){
  if(!labels(issue).some(name=>name==='agent:running'||name==='agent:failed'))continue;
  const entry=state[key(repo.repo,issue.number)];
  items.push({repo:repo.repo,issue,entry,thread:entry&&show(entry.thread)});
 }
 const events=reconcileEvents(items),notified=readJSON(notifiedFile,{}),next={};
 for(const event of events){
  if(notified[event.id]){next[event.id]=notified[event.id];continue;}
  try{
   const results=send.map(sink=>sink(event));
   console.log(`notify ${event.id}: ${results.join(', ')}`);
   if(!dry)next[event.id]=new Date().toISOString();
  }catch(error){console.error(`notify ${event.id}: ${error.message}`);process.exitCode=1;}
 }
 if(!dry)writeJSON(notifiedFile,next);
}

function reconcileOnly(){
 const config=normalizeConfig(readJSON(configFile,{}));
 const listed=config.repos.map(repo=>({repo,issues:listIssues(repo.repo)}));
 reconcile({config,listed,state:readJSON(stateFile,{}),show:threadShower()});
}

function notifyTest(){
 const config=normalizeConfig(readJSON(configFile,{})),send=sinks(config.notify,{dry});
 if(!send.length){console.error(`No notify sink in ${configFile}. See README.md.`);process.exit(1);}
 const event={id:`test:${Date.now()}`,kind:'test',text:'Prueba de la factory: si ves esto, las notificaciones llegan.'};
 console.log(send.map(sink=>sink(event)).join(', '));
}

// ---------- install: once per machine, and again to update ----------

function install(){
 const missing=[['node',['--version']],['git',['--version']],['gh',['auth','status']],['t3',['--version']],['claude',['--version']]].filter(([command,args])=>!works(command,args)).map(([command])=>command);
 if(missing.length){console.error(`Missing or not signed in: ${missing.join(', ')}. Install them and sign in to gh and claude, then run install again.`);process.exit(1);}

 // The threads load the issue-worker skill from the rstack plugin, which also carries pstack.
 const plugins=run('claude',['plugin','list']);
 // Before ram4-dev/rstack, rstack and pstack came from the cursor-plugins fork. Both copies loaded at once would duplicate every skill.
 for(const old of ['rstack@cursor-plugins','pstack@cursor-plugins'])if(plugins.includes(old)){console.log(`Removing ${old}`);works('claude',['plugin','uninstall',old]);}
 if(!new RegExp(`rstack@${MARKETPLACE.name}\\b`).test(plugins)){
  console.log('Installing the rstack plugin for Claude Code');
  if(!run('claude',['plugin','marketplace','list']).includes(MARKETPLACE.name))run('claude',['plugin','marketplace','add',MARKETPLACE.source],{stdio:'inherit'});
  run('claude',['plugin','install',`rstack@${MARKETPLACE.name}`],{stdio:'inherit'});
 }else{
  console.log('Updating the rstack plugin');
  works('claude',['plugin','marketplace','update',MARKETPLACE.name]);
  works('claude',['plugin','update',`rstack@${MARKETPLACE.name}`]);
 }

 const here=dirname(fileURLToPath(import.meta.url));
 mkdirSync(target,{recursive:true});
 if(here!==target)for(const file of ['plan.mjs','notify.mjs','issue-factory.mjs'])copyFileSync(join(here,file),join(target,file));
 if(!existsSync(configFile)){writeJSON(configFile,{repos:[]});console.log(`Created ${configFile}`);}

 if(platform()!=='linux'){console.log(`Copied to ${target}. No systemd here: run "node ${target}/issue-factory.mjs run" every minute with your own scheduler.`);return;}
 const units=join(home,'.config/systemd/user'),node=process.execPath;
 mkdirSync(units,{recursive:true});
 writeFileSync(join(units,'issue-factory.service'),`[Unit]
Description=Start T3 Code agents for GitHub issues
After=t3code.service
[Service]
Type=oneshot
Environment=PATH=${dirname(node)}:${home}/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=T3CODE_HOME=${process.env.T3CODE_HOME??join(home,'.t3')}
ExecStart=${node} ${target}/issue-factory.mjs run
TimeoutStartSec=15min
`);
 writeFileSync(join(units,'issue-factory.timer'),`[Unit]
Description=Look for GitHub issues every minute
[Timer]
OnBootSec=2min
OnUnitInactiveSec=1min
[Install]
WantedBy=timers.target
`);
 run('systemctl',['--user','daemon-reload']);
 if(!works('sh',['-c','loginctl show-user "$USER" -p Linger | grep -q yes']))console.log('Warning: linger is off, so the timer stops when you log out. Fix: sudo loginctl enable-linger "$USER"');
 console.log(`Installed in ${target}.
Add a repository: node ${target}/issue-factory.mjs add owner/name
Try a pass:       DRY_RUN=1 node ${target}/issue-factory.mjs run
Start:            systemctl --user enable --now issue-factory.timer`);
}

// ---------- add: once per repository ----------

function flags(args){
 const found={_:[]};
 for(let i=0;i<args.length;i++){
  if(!args[i].startsWith('--')){found._.push(args[i]);continue;}
  const [name,inline]=args[i].slice(2).split('=',2);
  found[name]=inline??args[++i];
 }
 return found;
}

function add(args){
 const options=flags(args),repo=options._[0];
 if(!/^[\w.-]+\/[\w.-]+$/.test(repo??'')){console.error('Usage: issue-factory add owner/name [--path dir] [--owner login] [--max n|none] [--base main] [--skill rstack:issue-worker]');process.exit(1);}
 const raw=readJSON(configFile,{repos:[]});
 const previous=(raw.repos??[]).find(entry=>entry.repo===repo)??{};
 const path=options.path??previous.path??join(process.env.FACTORY_PROJECTS??join(home,'projects'),basename(repo));
 const owner=options.owner??previous.owner??run('gh',['api','user','--jq','.login']).trim();
 const entry={...previous,repo,path,owner};
 if(options.max==='none')delete entry.maxWorkers;
 else if(options.max)entry.maxWorkers=Number(options.max);
 if(options.base)entry.base=options.base;
 if(options.skill)entry.skill=options.skill;

 if(!existsSync(path)){console.log(`Cloning ${repo} into ${path}`);mkdirSync(dirname(path),{recursive:true});run('gh',['repo','clone',repo,path],{stdio:'inherit'});}
 const origin=run('git',['-C',path,'remote','get-url','origin']).trim();
 if(!origin.toLowerCase().replace(/\.git$/,'').endsWith(repo.toLowerCase())){console.error(`${path} has origin ${origin}, not ${repo}`);process.exit(1);}
 if(!works('t3',['project','add',path]))console.log(`t3 project add ${path} failed; it may already be a project`);

 // The same entry with defaults filled in, so a bad value fails before anything is written.
 const repos=[...(raw.repos??[]).filter(other=>other.repo!==repo),entry];
 const config=normalizeConfig({...raw,repos}),normalized=config.repos.find(other=>other.repo===repo);
 console.log('Creating labels');
 const describe=level=>{const {model,effort}=normalized.models[level];return `El agente coordina con ${model}${effort?` (esfuerzo ${effort})`:''}`;};
 const label=(name,color,description)=>run('gh',['label','create',name,'-R',repo,'--color',color,'--description',description,'--force']);
 const colors=['c2e0c6','fbca04','d93f0b','b60205','5319e7'];
 Object.keys(normalized.models).forEach((level,index)=>label(level,colors[index%colors.length],describe(level)));
 const state={'agent:ready':['0e8a16','Un agente lo toma en cuanto haya lugar'],'agent:running':['1d76db','Un agente está trabajando'],'agent:question':['d876e3','El agente espera una respuesta de diseño'],'agent:review':['5319e7','PR lista para que la pruebe el dueño'],'agent:failed':['b60205','El agente no pudo terminar']};
 for(const name of STATES)label(name,...state[name]);
 // A merged PR takes its branch with it, so agent branches do not pile up on the remote.
 if(!works('gh',['api','-X','PATCH',`repos/${repo}`,'-F','delete_branch_on_merge=true']))console.log(`Could not turn on delete_branch_on_merge for ${repo}; turn it on in the repo settings`);

 run('git',['-C',path,'fetch','--quiet','origin',normalized.base]);
 let guide='';
 try{guide=run('git',['-C',path,'show',`origin/${normalized.base}:docs/issue-workflow.md`],{stdio:['ignore','pipe','ignore']});}catch{}
 if(!/^## Perfil rstack/m.test(guide))console.log(`Warning: origin/${normalized.base} has no "## Perfil rstack" in docs/issue-workflow.md. The worker will use the defaults in rstack/skills/issue-worker/perfil.md.`);

 // What the repository needs from the machine once (hosts entries, system packages). It may ask for sudo.
 const setup=join(path,'.rstack/machine-setup.sh');
 if(existsSync(setup)){console.log(`Running ${setup}`);run('bash',[setup],{cwd:path,stdio:'inherit'});}

 writeJSON(configFile,{...raw,repos});
 console.log(`${repo} → ${path}, issues by ${owner}. Saved in ${configFile}.`);
}

// ---------- list ----------

function list(){
 const config=normalizeConfig(readJSON(configFile,{})),state=readJSON(stateFile,{});
 const most=n=>n===Infinity?'no limit':`max ${n}`;
 console.log(`${configFile}: ${most(config.maxWorkers)} on this machine`);
 for(const repo of config.repos){
  console.log(`\n${repo.repo}  ${repo.path}  owner ${repo.owner}  ${most(repo.maxWorkers)}  base ${repo.base}  skill ${repo.skill}`);
  for(const [name,entry] of Object.entries(state))if(name.startsWith(`${repo.repo}#`))console.log(`  ${name.slice(repo.repo.length)}  ${entry.branch}  ${entry.thread}${entry.kept?'  (kept: uncommitted work)':''}`);
 }
}

const [command,...rest]=process.argv.slice(2);
const commands={run:dispatch,reconcile:reconcileOnly,'notify-test':notifyTest,install,add:()=>add(rest),list};
if(!commands[command]){console.log('Usage: issue-factory <run|reconcile|notify-test|install|add|list>. See README.md next to this file.');process.exit(command?1:0);}
commands[command]();
