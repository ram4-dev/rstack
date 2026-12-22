#!/usr/bin/env node
// Pone en marcha la identidad de Agent Notifications de un Captain en su máquina. Es parte del
// setup base de un Captain, como architect-setup.mjs lo es del Architect, y se puede correr las
// veces que haga falta: lo que ya está bien no se toca.
//
//   node scripts/captain-setup.mjs --project r4code --thread jam_… [--agent captain-r4code]
//   node scripts/captain-setup.mjs --project r4code --check
//
// Se corre en la máquina de los Captains, y ahí deja:
//   1. El CLI `an` y el bundle en ~/.aiglobal/mcp, con el symlink ~/.local/bin/an.
//   2. La clave `captain-<proyecto>` en Agent Notifications, escrita en
//      ~/.config/agent-notifications/<agente>.key (600) sin pasar por la salida.
//   3. Esa clave habilitada en el chat del proyecto.
//   4. Las claves `claude-<host>`, `codex-<host>` y `opencode-<host>` y los MCP de Claude Code,
//      Codex y OpenCode apuntando a ~/.aiglobal/mcp/an-mcp.mjs. El host sale de --host; si no, de
//      la config de despacho cuando hay una sola máquina captain; si no, del hostname corto.
//
// Necesita la clave owner de Agent Notifications: en AN_OWNER_KEY, con --owner-key <archivo>, o
// la que deja la app en ~/.config/agent-notifications/<owner>.key. Con vault-env:
//   vault-env run --names AN_OWNER_KEY -- node scripts/captain-setup.mjs --project r4code
import {execFileSync} from 'node:child_process';
import {chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir, hostname} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {CLIENTS, agentName, askHint, captainHost, checkAgentName, clientAgent} from './captain.mjs';
import {loadConfig} from './dispatch-config.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SRC = join(ROOT, 'mcp');
const MCP_FILES = ['agent-notifications.mjs', 'an-cli.mjs', 'an-mcp.mjs', 'an.mjs', 'mcp-config.mjs'];
const MCP_DIR = join(homedir(), '.aiglobal/mcp');
const KEY_DIR = join(homedir(), '.config/agent-notifications');
const BIN = join(homedir(), '.local/bin/an');
const AN = (process.env.AN_URL ?? 'https://agent-notifications-seven.vercel.app').replace(/\/$/, '') + '/api/v1';

const {values} = parseArgs({
  options: {
    project: {type: 'string'},
    agent: {type: 'string'},
    thread: {type: 'string'},
    host: {type: 'string'},
    'owner-key': {type: 'string'},
    'no-clients': {type: 'boolean', default: false},
    'no-chat': {type: 'boolean', default: false},
    check: {type: 'boolean', default: false},
  },
});
const check = values.check;
const done = [];
const problems = [];
const ok = line => done.push(`ok    ${line}`);
const did = line => done.push(`hecho ${line}`);
const missing = line => problems.push(line);

if (!values.project) fail('Falta --project.');
let agent;
try {
  agent = values.agent ? checkAgentName(values.agent) : agentName(values.project);
} catch (error) {
  fail(error.message);
}
// Se resuelve antes de tocar nada: con una config rota, seguir con el hostname podría crear claves de más.
let machine;
if (!values['no-clients']) {
  try {
    machine = captainHost({flag: values.host, config: values.host === undefined ? loadConfig() : null, hostname: hostname()});
    for (const client of CLIENTS) clientAgent(client, machine.host);
  } catch (error) {
    fail(`No pude resolver el nombre de esta máquina: ${error.message}\nPodés pasarlo con --host.`);
  }
  ok(`máquina ${machine.host}, según ${machine.source}`);
}

// La clave owner sale del entorno, de --owner-key, o del vault: así el setup lo corre un agente solo.
withVault(() => {
  if (!process.env.AN_OWNER_KEY && values['owner-key'])
    process.env.AN_OWNER_KEY = readFileSync(values['owner-key'].replace(/^~(?=\/)/, homedir()), 'utf8').trim();
  if (!process.env.AN_OWNER_KEY) {
    const local = join(KEY_DIR, `${process.env.AN_OWNER ?? 'rama'}.key`);
    if (existsSync(local)) process.env.AN_OWNER_KEY = readFileSync(local, 'utf8').trim();
  }
});
if (!process.env.AN_OWNER_KEY)
  fail(`Falta la clave owner de Agent Notifications: AN_OWNER_KEY, --owner-key <archivo>, o ${join(KEY_DIR, (process.env.AN_OWNER ?? 'rama') + '.key')}.`);

for (const step of [installCli, anKey, anMembership, machineClients, mcpConfig]) {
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
console.log(check ? '\nTodo en orden.' : `\nCaptain de ${values.project} listo en Agent Notifications.`);
if (!check) {
  console.log(`\nUsá siempre tu identidad:\n  AN_AGENT=${agent} ~/.local/bin/an …`);
  console.log(`\nPara preguntarle al dueño:\n  ${askHint({agent, project: values.project, thread: values.thread})}`);
  console.log(`\nRespuestas:\n  AN_AGENT=${agent} ~/.local/bin/an answers`);
}

// Si falta la clave y hay vault-env, la trae de ahí: el agente no ve el valor ni lo imprime.
function withVault(fill) {
  fill();
  if (process.env.AN_OWNER_KEY || process.env.RSTACK_CAPTAIN_VAULT === '1') return;
  const vault = vaultBin();
  if (!vault) return;
  let listed = '';
  try {
    listed = execFileSync(vault, ['list'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
  } catch {
    return;
  }
  if (process.env.AN_OWNER_KEY || !listed.includes('AN_OWNER_KEY')) return;
  try {
    const out = execFileSync(vault, ['run', '--names', 'AN_OWNER_KEY', '--', process.execPath, process.argv[1], ...process.argv.slice(2)], {
      encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], env: {...process.env, RSTACK_CAPTAIN_VAULT: '1'},
    });
    process.stdout.write(out);
    process.exit(0);
  } catch (error) {
    process.exit(error.status ?? 1);
  }
}

function vaultBin() {
  try {
    return execFileSync('sh', ['-c', 'command -v vault-env'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim() || null;
  } catch {
    const local = join(homedir(), '.local/bin/vault-env');
    return existsSync(local) ? local : null;
  }
}

function fail(message) {
  console.error(message);
  process.exit(2);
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

function installCli() {
  if (!existsSync(SRC)) return missing(`No encuentro ${SRC}: corré este setup desde un checkout de rstack.`);
  const absent = MCP_FILES.filter(name => !existsSync(join(SRC, name)));
  if (absent.length) return missing(`Faltan en ${SRC}: ${absent.join(', ')}.`);
  mkdirSync(MCP_DIR, {recursive: true});
  const changed = [];
  let stale = 0;
  for (const name of MCP_FILES) {
    const src = join(SRC, name);
    const dest = join(MCP_DIR, name);
    if (existsSync(dest) && readFileSync(src).equals(readFileSync(dest))) continue;
    if (check) {
      missing(`${dest} falta o está desactualizado.`);
      stale++;
      continue;
    }
    const tmp = `${dest}.tmp-${process.pid}`;
    copyFileSync(src, tmp);
    chmodSync(tmp, 0o755);
    renameSync(tmp, dest);
    changed.push(name);
  }
  if (changed.length) did(`CLI an actualizado en ${MCP_DIR}: ${changed.join(', ')}`);
  else if (!stale) ok(`CLI an en ${MCP_DIR}`);

  const target = join(MCP_DIR, 'an.mjs');
  let link = null;
  try {
    link = lstatSync(BIN);
  } catch {}
  if (link?.isSymbolicLink()) {
    let current = '';
    try {
      current = resolve(dirname(BIN), readlinkSync(BIN));
    } catch {}
    if (current === target) return ok(`${BIN} -> ${target}`);
    if (check) return missing(`${BIN} apunta a ${current || 'otro lado'}, no a ${target}.`);
    unlinkSync(BIN);
    symlinkSync(target, BIN);
    return did(`${BIN} -> ${target}`);
  }
  if (link) return missing(`${BIN} ya existe y no es un symlink: revisalo a mano.`);
  if (check) return missing(`Falta el symlink ${BIN}.`);
  mkdirSync(dirname(BIN), {recursive: true});
  symlinkSync(target, BIN);
  did(`${BIN} -> ${target}`);
}

async function ensureKey(serverName, fileName, label) {
  const file = join(KEY_DIR, `${fileName}.key`);
  const onDisk = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  const existing = (await an('GET', '/keys')).keys.find(k => k.name === serverName);
  if (existing && onDisk) return ok(`${label}: clave ${serverName} y ${file}`);
  if (check) {
    if (!existing) missing(`Falta la clave ${serverName} en Agent Notifications.`);
    if (!onDisk) missing(`Falta ${file}.`);
    return;
  }
  // Una clave se muestra una sola vez: si existe y no está en la máquina, se rota.
  if (existing) await an('DELETE', `/keys?id=${encodeURIComponent(existing.id)}`);
  const created = await an('POST', '/keys', {name: serverName, role: 'agent'});
  mkdirSync(KEY_DIR, {recursive: true, mode: 0o700});
  writeFileSync(file, created.key, {mode: 0o600});
  chmodSync(file, 0o600);
  did(`${label}: clave ${serverName} ${existing ? 'rotada' : 'creada'} y escrita en ${file}`);
}

async function anKey() {
  await ensureKey(agent, agent, 'Captain');
}

async function anMembership() {
  if (values['no-chat']) return;
  const members = (await an('GET', '/members')).members;
  if (members.some(m => m.project === values.project && m.agent === agent)) return ok(`${agent} participa en el chat de ${values.project}`);
  if (check) return missing(`${agent} no está habilitado en el chat de ${values.project}.`);
  await an('POST', '/members', {project: values.project, agent});
  did(`${agent} habilitado en el chat de ${values.project}`);
}

async function machineClients() {
  if (values['no-clients']) return;
  for (const client of CLIENTS) {
    const name = clientAgent(client, machine.host);
    await ensureKey(name, client, `cliente ${client} de ${machine.host}`);
  }
}

function mcpConfig() {
  if (values['no-clients'] || check) return;
  const script = join(MCP_DIR, 'mcp-config.mjs');
  const launcher = join(MCP_DIR, 'an-mcp.mjs');
  if (!existsSync(script) || !existsSync(launcher)) return missing(`Falta ${script} o ${launcher}: no pude configurar los MCP.`);
  const out = execFileSync(process.execPath, [script, launcher], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  if (/ya estaba configurado/.test(out)) ok(`MCP: ${out}`);
  else did(`MCP: ${out}`);
}
