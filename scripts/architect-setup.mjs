#!/usr/bin/env node
// Pone en marcha al Architect persistente de un proyecto. Es parte del setup de un repo, junto a
// ael-setup.mjs, y se puede correr las veces que haga falta: lo que ya está bien no se toca.
//
//   node scripts/architect-setup.mjs --project r4code --captain "R4 Manager" \
//     --device-id machine_… --ssh ovh-agents [--repo ram4-dev/r4code]… [--thread <id>] [--check]
//
// Deja cuatro cosas:
//   1. La clave `architect-<proyecto>` en Agent Notifications, escrita en la VPS (~/.config/agent-notifications,
//      permisos 600) sin pasar por la salida.
//   2. Esa clave habilitada en el chat del proyecto.
//   3. El hilo de registro del proyecto (rstack/architect#1), que es la memoria del Architect.
//   4. El thread del Architect en la tripulación del Captain, en esa VPS. Si está archivado, lo reactiva.
//
// Necesita CAPY_API_KEY (Capy → Settings → API) y la clave owner de Agent Notifications: en AN_OWNER_KEY,
// con --owner-key <archivo>, o la que deja la app en ~/.config/agent-notifications/<owner>.key.
// Con vault-env: vault-env run --names CAPY_API_KEY,AN_OWNER_KEY -- node scripts/architect-setup.mjs …
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {REGISTRY, agentName, brief, findArchitect, requestId, title, withProfileRow, workerAgents} from './architect.mjs';

import {resolveModel} from './model-config.mjs';

const {values} = parseArgs({
  options: {
    project: {type: 'string'},
    captain: {type: 'string'},
    'device-id': {type: 'string'},
    ssh: {type: 'string'},
    repo: {type: 'string', multiple: true},
    thread: {type: 'string'},
    'owner-key': {type: 'string'},
    agent: {type: 'string', multiple: true},
    model: {type: 'string'},
    reasoning: {type: 'string'},
    profile: {type: 'string'},
    'models-config': {type: 'string'},
    ref: {type: 'string', default: 'vps-live'},
    root: {type: 'string'},
    check: {type: 'boolean', default: false},
  },
});
let model;
try {
  model = resolveModel({
    role: 'architect', harness: 'capy', profile: values.profile, model: values.model,
    reasoning: values.reasoning, configPath: values['models-config'],
  });
} catch (error) {
  fail(error.message);
}
const check = values.check;
const root = resolve(values.root ?? process.cwd());
const CAPY = process.env.CAPY_API ?? 'https://api.capy.ai/api/v1';
const AN = (process.env.AN_URL ?? 'https://agent-notifications-seven.vercel.app').replace(/\/$/, '') + '/api/v1';
const done = [];
const problems = [];
const ok = line => done.push(`ok    ${line}`);
const did = line => done.push(`hecho ${line}`);
const missing = line => problems.push(line);

for (const name of ['project', 'captain', 'device-id', 'ssh'])
  if (!values[name]) fail(`Falta --${name}.`);
// Las claves salen del entorno, de --owner-key, o del vault: así el setup lo corre un agente solo.
withVault(() => {
  // La clave owner sale del entorno, de --owner-key, o de donde la deja la app en esta máquina.
  if (!process.env.AN_OWNER_KEY && values['owner-key'])
    process.env.AN_OWNER_KEY = readFileSync(values['owner-key'].replace(/^~(?=\/)/, homedir()), 'utf8').trim();
  if (!process.env.AN_OWNER_KEY) {
    const local = join(homedir(), '.config/agent-notifications', `${process.env.AN_OWNER ?? 'rama'}.key`);
    if (existsSync(local)) process.env.AN_OWNER_KEY = readFileSync(local, 'utf8').trim();
  }
});
if (!process.env.CAPY_API_KEY) fail('Falta CAPY_API_KEY: cargala en el vault (vault-env), exportala, o corré con --owner-key y el vault a mano.');
if (!process.env.AN_OWNER_KEY) fail(`Falta la clave owner de Agent Notifications: AN_OWNER_KEY, --owner-key <archivo>, o ${join(homedir(), '.config/agent-notifications', (process.env.AN_OWNER ?? 'rama') + '.key')}.`);
const project = values.project;
const agent = agentName(project);
const repos = values.repo?.length ? values.repo : [originRepo()].filter(Boolean);
if (!repos.length) fail('No encuentro el repo: corré esto dentro del repo o pasá --repo dueño/repo.');

for (const step of [ensureProfile, anKey, anMembership, anRegistry, capyThread]) {
  try {
    await step();
  } catch (error) {
    missing(error.message);
  }
}

console.log(done.join('\n'));
if (problems.length) {
  console.error(`\n${problems.length} cosa(s) por resolver:\n${problems.map(p => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(check ? '\nTodo en orden.' : `\nArchitect de ${project} listo. Anotá el thread en el PROJECT.md del Captain.`);

// Si faltan las claves y hay vault-env, las trae de ahí: el agente no ve los valores ni los imprime.
function withVault(fill) {
  fill();
  if (process.env.RSTACK_ARCHITECT_VAULT === '1') return;
  let vault;
  try {
    vault = execFileSync('sh', ['-c', 'command -v vault-env'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
  } catch {
    return;
  }
  let listed = '';
  try {
    listed = execFileSync(vault, ['list'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
  } catch {
    return;
  }
  const names = ['CAPY_API_KEY', 'AN_OWNER_KEY'].filter(name => !process.env[name] && listed.includes(name));
  if (!names.length) return;
  try {
    const out = execFileSync(vault, ['run', '--names', names.join(','), '--', process.execPath, process.argv[1], ...process.argv.slice(2)], {
      encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], env: {...process.env, RSTACK_ARCHITECT_VAULT: '1'},
    });
    process.stdout.write(out);
    process.exit(0);
  } catch (error) {
    process.exit(error.status ?? 1);
  }
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

function originRepo() {
  try {
    const url = execFileSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
    return url.match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

// El perfil del repo tiene que declarar el chat: la fila la pone este setup, no la mano de nadie.
function ensureProfile() {
  if (!existsSync(join(root, '.ael'))) {
    missing(`${root} no tiene .ael/: el Architect audita specs de AEL, corré primero ael-setup.mjs.`);
    return;
  }
  const file = join(root, 'docs/issue-workflow.md');
  if (!existsSync(file)) return missing(`Falta ${file}: el perfil del repo, con la sección ## Perfil rstack.`);
  const result = withProfileRow(readFileSync(file, 'utf8'), project);
  if (!result.changed) {
    if (result.reason) missing(`No pude agregar \`chat de diseño\` al perfil: ${result.reason}.`);
    else ok(`perfil: chat de diseño nombra ${project}`);
    return;
  }
  if (check) return missing(result.current ? `El perfil declara otro proyecto en \`chat de diseño\`: ${result.current}` : `El perfil no declara \`chat de diseño\` = \`${project}\`.`);
  writeFileSync(file, result.markdown);
  did(`perfil: chat de diseño = ${project}`);
}

async function call(base, token, method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: {authorization: `Bearer ${token}`, ...(body ? {'content-type': 'application/json'} : {})},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${data?.error ?? data?.message ?? text.slice(0, 200)}`);
  return data;
}
function an(method, path, body) {
  return call(AN, process.env.AN_OWNER_KEY, method, path, body);
}
function capy(method, path, body) {
  return call(CAPY, process.env.CAPY_API_KEY, method, path, body);
}

function ssh(script, input) {
  return execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', values.ssh, script], {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']});
}

// La clave se crea en el owner y viaja directo a la VPS: nunca se imprime ni queda en disco local.
async function anKey() {
  const file = `~/.config/agent-notifications/${agent}.key`;
  const onDisk = ssh(`test -s ${file} && echo si || echo no`).trim() === 'si';
  const existing = (await an('GET', '/keys')).keys.find(k => k.name === agent);
  if (existing && onDisk) {
    ok(`clave ${agent} en Agent Notifications y en ${values.ssh}`);
    return;
  }
  if (check) {
    missing(existing ? `La clave ${agent} existe pero falta ${file} en ${values.ssh}.` : `Falta la clave ${agent} en Agent Notifications.`);
    return;
  }
  // Una clave se muestra una sola vez: si existe y no está en la VPS, no hay forma de recuperarla.
  if (existing) await an('DELETE', `/keys?id=${encodeURIComponent(existing.id)}`);
  const created = await an('POST', '/keys', {name: agent, role: 'agent'});
  ssh(`umask 077 && mkdir -p ~/.config/agent-notifications && cat > ${file}`, created.key);
  did(`clave ${agent} ${existing ? 'rotada' : 'creada'} y escrita en ${values.ssh}:${file}`);
}

// El chat es de todos los que participan del issue: el Architect y las identidades de los workers,
// que son las que publican la propuesta. Habilitar solo al Architect deja al worker sin poder postear.
async function anMembership() {
  const members = (await an('GET', '/members')).members;
  const keys = (await an('GET', '/keys')).keys.map(k => k.name);
  const wanted = [agent, ...workerAgents(keys, values.agent)];
  for (const name of wanted) {
    if (members.some(m => m.project === project && m.agent === name)) {
      ok(`${name} participa en el chat de ${project}`);
      continue;
    }
    if (check) {
      missing(`${name} no está habilitado en el chat de ${project}.`);
      continue;
    }
    await an('POST', '/members', {project, agent: name});
    did(`${name} habilitado en el chat de ${project}`);
  }
  for (const name of values.agent ?? []) if (!keys.includes(name)) missing(`${name} no tiene clave en Agent Notifications: creala antes de habilitarla en el chat.`);
}

async function anRegistry() {
  const query = new URLSearchParams({project, repo: REGISTRY.repo, issue: String(REGISTRY.issue)});
  const thread = await an('GET', `/conversations?${query}`);
  const messages = thread?.messages ?? [];
  if (messages.length) return ok(`registro ${REGISTRY.repo}#${REGISTRY.issue} con ${messages.length} mensaje(s)`);
  if (check) return missing(`Falta el hilo de registro ${REGISTRY.repo}#${REGISTRY.issue} en el chat de ${project}.`);
  await an('POST', '/conversations', {
    project, ...REGISTRY, requestId: 'registro-apertura',
    text: `Registro del Architect de ${project}. Una entrada por veredicto: repo#issue, versión, hash, PASS o CAMBIOS y por qué. También los diseños en curso con su orden y los criterios que se fijen. Lo escribe ${agent}; el Captain lo lee antes de firmar.`,
  });
  did(`registro ${REGISTRY.repo}#${REGISTRY.issue} abierto`);
}

async function capyThread() {
  const captain = await findCaptain(values.captain);
  if (!captain) return missing(`No encuentro el Captain ${values.captain} con esta API key.`);
  const crew = (await capy('GET', `/captains/${captain.id}/crew`)).items;
  let thread = values.thread
    ? await capy('GET', `/threads/${encodeURIComponent(values.thread)}`)
    : findArchitect(crew, project) ?? await findInProject(captain);
  if (!thread) {
    if (check) return missing(`El Captain ${captain.name} no tiene Architect para ${project}.`);
    thread = await capy('POST', '/threads', {
      requestId: requestId(project),
      projectId: captain.projectId,
      captainId: captain.id,
      title: title(project),
      message: brief({project, repos, captain: captain.name, ref: values.ref}),
      model: {modelId: model.model_id, reasoningMode: model.reasoning_mode ?? undefined},
      device: {deviceId: values['device-id'], workspace: {kind: 'worktree'}},
    });
    if (thread.lastModelId && thread.lastModelId !== model.model_id)
      return missing(`Capy abrió ${thread.id} con ${thread.lastModelId}; se pidió ${model.model_id}.`);
    return did(`Architect creado: ${thread.title} (${thread.id}) en la tripulación de ${captain.name}`);
  }
  if (thread.archived) {
    if (check) return missing(`El Architect ${thread.title} (${thread.id}) está archivado.`);
    thread = await capy('POST', `/threads/${thread.id}/unarchive`);
    did(`Architect reactivado: ${thread.title} (${thread.id})`);
  } else ok(`Architect ${thread.title} (${thread.id}), ${thread.status}`);
  // Un thread adoptado con --thread toma el título y el brief de rstack, así el próximo setup lo encuentra.
  if (thread.title !== title(project)) {
    if (check) return missing(`El thread ${thread.id} se llama "${thread.title}", no "${title(project)}": corré el setup con --thread para adoptarlo.`);
    await capy('PATCH', `/threads/${thread.id}`, {title: title(project)});
    await capy('POST', `/threads/${thread.id}/message`, {text: brief({project, repos, captain: captain.name, ref: values.ref}), delivery: 'queue', clientKey: `${requestId(project)}-adopt`});
    did(`thread ${thread.id} adoptado: título "${title(project)}" y brief de rstack`);
  }
  if (thread.captain?.jamId !== captain.id) missing(`El thread ${thread.id} no está en la tripulación de ${captain.name}: sumalo desde la app o con --thread.`);
}

async function findCaptain(wanted) {
  let cursor = null;
  do {
    const page = await capy('GET', `/captains?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    const hit = page.items.find(c => c.id === wanted || c.name?.toLowerCase() === wanted.toLowerCase());
    if (hit) return hit;
    cursor = page.cursor;
  } while (cursor);
  return null;
}

// La tripulación lista solo threads vivos; uno archivado se busca entre los threads del proyecto.
async function findInProject(captain) {
  let cursor = null;
  for (let pages = 0; pages < 10; pages++) {
    const page = await capy('GET', `/threads?projectId=${encodeURIComponent(captain.projectId)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    const hit = findArchitect(page.items, project);
    if (hit) return hit;
    cursor = page.cursor;
    if (!cursor) break;
  }
  return null;
}
