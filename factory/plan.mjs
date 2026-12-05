// Pure decisions of the issue factory, separate from GitHub, git and T3 so they can be tested.

// Complexity label → model of the thread that coordinates the issue.
export const DEFAULT_MODELS={
 'complexity:low':{provider:'claudeAgent',model:'claude-sonnet-5-5',effort:'medium'},
 'complexity:medium':{provider:'claudeAgent',model:'claude-sonnet-5-5',effort:'high'},
 'complexity:high':{provider:'claudeAgent',model:'claude-opus-5-5',effort:'high'},
};
export const STATES=['agent:ready','agent:running','agent:question','agent:review','agent:failed'];
export const DEFAULT_SKILL='rstack:issue-worker';
const names=issue=>issue.labels.map(label=>label.name);

export function complexity(issue,models=DEFAULT_MODELS){
 const found=names(issue).filter(name=>name in models);
 return found.length===1?found[0]:null;
}

// Native GitHub dependencies ("blocked by"): each blocker comes with its state, so no extra lookup is needed.
// An issue may start only when every blocker was closed as completed. A blocker closed as "not planned" still blocks.
export const blockers=issue=>issue.blockedBy??[];
const completed=blocker=>blocker.state==='CLOSED'&&blocker.stateReason==='COMPLETED';

// Legacy: "Depende de: #12, #13" (or "Depends on:") on a line of its own. Still honored so older issues do not start
// early, but new issues use the native relation. The dispatcher warns when an issue has only the text.
export function dependencies(body){
 const found=new Set();
 for(const [,list] of (body??'').matchAll(/^[ \t>*_-]*(?:depende de|depends on)[*_]*:[*_]*(.*)$/gim))for(const [,number] of list.matchAll(/#(\d+)/g))found.add(Number(number));
 return [...found];
}
export const onlyTextDependencies=issue=>dependencies(issue.body).length>0&&blockers(issue).length===0;
export const unblocked=(issue,closed)=>blockers(issue).every(completed)&&dependencies(issue.body).every(closed);

export const running=issues=>issues.filter(issue=>names(issue).includes('agent:running')).length;

// Issues to start now, oldest first. `max` is how many may run at once; `closed` tells whether a legacy text dependency was completed.
export function toStart(issues,{owner,max,closed,models=DEFAULT_MODELS}){
 return issues
  .filter(issue=>names(issue).includes('agent:ready')&&!STATES.slice(1).some(state=>names(issue).includes(state)))
  // A public repository takes issues from anyone: only the owner's text is a request.
  .filter(issue=>issue.author.login===owner)
  .filter(issue=>complexity(issue,models)&&unblocked(issue,closed))
  .sort((a,b)=>a.number-b.number)
  .slice(0,Math.max(0,max-running(issues)));
}

// What to do with an issue labeled `agent:running` whose thread is in this state.
export function recover(status,{retries,idleMs},{maxRetries=3,graceMs=10*60_000}={}){
 if(!status)return 'fail';
 if(['preparing','queued','starting','running','waiting'].includes(status))return 'wait';
 // A turn that just ended may be about to change its label, or to be woken by a background task.
 if(idleMs<graceMs)return 'wait';
 return retries<maxRetries?'continue':'fail';
}

// Without maxWorkers there is no limit.
const limit=(value,where)=>{
 if(value==null)return Infinity;
 if(!Number.isInteger(value)||value<1)throw new Error(`${where}: maxWorkers must be a positive integer, or left out for no limit`);
 return value;
};

// The config file with defaults filled in. Throws on what would make the dispatcher act on the wrong repository.
export function normalizeConfig(raw={}){
 const models={...DEFAULT_MODELS,...raw.models},maxWorkers=limit(raw.maxWorkers,'config');
 const seen=new Set();
 const repos=(raw.repos??[]).map(entry=>{
  if(!/^[\w.-]+\/[\w.-]+$/.test(entry.repo??''))throw new Error(`repo must look like owner/name: ${JSON.stringify(entry.repo)}`);
  if(seen.has(entry.repo))throw new Error(`${entry.repo} is listed twice`);
  seen.add(entry.repo);
  if(!entry.path?.startsWith('/'))throw new Error(`${entry.repo}: path must be absolute`);
  if(!entry.owner)throw new Error(`${entry.repo}: owner is required`);
  return {base:'main',skill:DEFAULT_SKILL,...entry,maxWorkers:entry.maxWorkers==null?maxWorkers:limit(entry.maxWorkers,entry.repo),models:{...models,...entry.models}};
 });
 return {maxWorkers,models:raw.models??{},repos};
}

// State is keyed by `owner/name#number`. The single-repo dispatcher keyed it by number alone.
export const key=(repo,number)=>`${repo}#${number}`;
export function migrateState(state,repos){
 const legacy=Object.keys(state).filter(name=>/^\d+$/.test(name));
 if(!legacy.length)return {state,migrated:0};
 if(repos.length!==1)throw new Error(`state has entries without a repository (${legacy.join(', ')}); configure exactly one repo to adopt them`);
 const next={};
 for(const [name,entry] of Object.entries(state))next[/^\d+$/.test(name)?key(repos[0].repo,name):name]=entry;
 return {state:next,migrated:legacy.length};
}

export const branchName=(issue,now=Date.now())=>{
 const slug=issue.title.normalize('NFD').replace(/[^\w\s-]/g,'').trim().toLowerCase().replace(/[\s_-]+/g,'-').slice(0,40).replace(/-+$/,'');
 return `agent/issue-${issue.number}-${slug||'task'}-${now.toString(36).slice(-4)}`;
};

export const startPrompt=({repo,skill},issue,level)=>
 `Resolvé el issue #${issue.number} de ${repo} de punta a punta con la skill ${skill} (cargala con la tool Skill). Complejidad: ${level}. Usá los subagentes que define esa skill y no pidas permiso para pasar de una etapa a otra.`;
