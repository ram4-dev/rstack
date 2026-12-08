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
// `paused` holds providers at their usage limit: an issue for one of them would fail as soon as it starts.
export const providerOf=(issue,models=DEFAULT_MODELS)=>models[complexity(issue,models)]?.provider??'claudeAgent';
export function toStart(issues,{owner,max,closed,models=DEFAULT_MODELS,paused=new Set()}){
 return issues
  .filter(issue=>names(issue).includes('agent:ready')&&!STATES.slice(1).some(state=>names(issue).includes(state)))
  // A public repository takes issues from anyone: only the owner's text is a request.
  .filter(issue=>issue.author.login===owner)
  .filter(issue=>complexity(issue,models)&&unblocked(issue,closed))
  .filter(issue=>!paused.has(providerOf(issue,models)))
  .sort((a,b)=>a.number-b.number)
  .slice(0,Math.max(0,max-running(issues)));
}

// Threads still working, or about to.
export const ACTIVE=['preparing','queued','starting','running','waiting'];

// A turn the provider refused over a usage or rate limit, as `t3 thread show --json` reports it. T3 snoozes such a
// thread until the limit resets and resumes it then, so nudging it before only spends retries. `until` is null when
// T3 armed no resume.
const LIMIT=/usage limit|rate limit|quota|too many requests/i;
export function providerLimit(thread,now=Date.now()){
 if(thread?.status!=='failed'||!LIMIT.test(thread.error??''))return null;
 const until=Date.parse(thread.snoozedUntil??'');
 return {provider:thread.providerInstanceId??'unknown',until:Number.isFinite(until)&&until>now?new Date(until).toISOString():null,error:thread.error};
}

// What to do with an issue labeled `agent:running` whose thread is in this state.
export function recover(status,{retries,idleMs,limited=false},{maxRetries=3,graceMs=10*60_000}={}){
 if(!status)return 'fail';
 if(ACTIVE.includes(status))return 'wait';
 // T3 resumes it when the limit resets; until then a nudge fails in seconds and counts as a retry.
 if(limited)return 'limited';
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
 if(raw.notify?.board&&!/^https?:\/\//.test(raw.notify.board.url??''))throw new Error('notify.board.url must be the board URL, like http://127.0.0.1:4100/api/board');
 return {maxWorkers,models:raw.models??{},repos,notify:raw.notify??{}};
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

// Codex calls its effort option reasoningEffort.
export const effortOption=(provider,effort)=>`${provider==='codex'?'reasoningEffort':'effort'}=${effort}`;

// Codex has no Skill tool: it reads the skill from the worktree.
export const startPrompt=({repo,skill},issue,level,provider='claudeAgent')=>provider==='codex'
 ?`Resolvé el issue #${issue.number} de ${repo}. Leé .agents/skills/${skill}/SKILL.md y docs/issue-workflow.md de este worktree y seguí ese flujo sin pedir permiso entre pasos. Complejidad: ${level}.`
 :`Resolvé el issue #${issue.number} de ${repo} de punta a punta con la skill ${skill} (cargala con la tool Skill). Complejidad: ${level}. Esa skill corre el flujo de pstack: no pidas permiso entre pasos.`;

// ---------- reconcile: what deserves a notification ----------

// `items` are the open issues labeled `agent:running` or `agent:failed`, each with its state entry and its thread
// (undefined when T3 no longer has it). Every event has a stable id, so the notifier sends each one once however many
// passes see it. A new thread for the same issue is a new event.
export function reconcileEvents(items,now=Date.now()){
 const events=[],limits=new Map();
 for(const {repo,issue,entry,thread} of items){
  const tag=`${repo}#${issue.number}`,where=`${tag} ${issue.title}`,link=thread?.link??entry?.thread??'';
  const limit=providerLimit(thread,now);
  // T3 snoozes each thread a few seconds apart: one limit per provider, at its earliest reset.
  if(limit?.until){
   const known=limits.get(limit.provider);
   limits.set(limit.provider,{...limit,until:known&&known.until<limit.until?known.until:limit.until,issues:[...known?.issues??[],tag]});
  }
  if(!names(issue).includes('agent:failed'))continue;
  if(thread&&ACTIVE.includes(thread.status)){
   events.push({id:`revived:${tag}:${thread.latestRunId??thread.updatedAt}`,kind:'revived',repo,issue:issue.number,
    text:`${where}: su thread volvió a correr aunque el issue está en agent:failed. Si debe seguir, cambiá agent:failed por agent:running para que la factory lo acompañe; si no, frená el thread. ${link}`});
   continue;
  }
  const cause=thread?.error?` Último error: ${thread.error}`:thread?'':' T3 ya no tiene su thread.';
  events.push({id:`failed:${tag}:${entry?.thread??'none'}`,kind:'failed',repo,issue:issue.number,
   text:`${where} quedó en agent:failed.${cause} ${link}`.trim()});
 }
 for(const {provider,until,error,issues} of [...limits.values()].reverse())events.unshift({id:`limit:${provider}:${until.slice(0,13)}`,kind:'limit',provider,until,
  text:`${provider} llegó a su límite de uso hasta ${until}. La factory no arranca issues de ${provider} hasta entonces y T3 retoma solo los threads cortados (${issues.join(', ')}). ${error}`});
 return events;
}
