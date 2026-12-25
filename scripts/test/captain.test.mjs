import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdtempSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CLIENTS, agentName, askHint, captainHost, checkAgentName, clientAgent} from '../captain.mjs';
import {parseConfig} from '../dispatch-config.mjs';
import './tmp.mjs';

const config = (...captains) => parseConfig(JSON.stringify({
  machines: {obrador: {roles: ['worker']}, ...Object.fromEntries(captains.map(name => [name, {roles: ['captain']}]))},
}));

test('the Captain key is named after its project and fits Agent Notifications names', () => {
  assert.equal(agentName('r4code'), 'captain-r4code');
  assert.equal(agentName('twitch-predict'), 'captain-twitch-predict');
  assert.throws(() => agentName('Proyecto Con Espacios'), /no sirve como nombre de clave/);
  assert.throws(() => agentName('x'.repeat(25)), /hasta 32/);
});

test('an explicit Captain key is validated the same way as the derived one', () => {
  assert.equal(checkAgentName(' Captain-Principal '), 'captain-principal');
  assert.throws(() => checkAgentName('captain_viejo'), /no sirve como nombre de clave/);
});

test('client keys are named per client and host, and the host is never assumed', () => {
  assert.deepEqual(CLIENTS.map(client => clientAgent(client, 'faro')), ['claude-faro', 'codex-faro', 'opencode-faro']);
  assert.throws(() => clientAgent('claude'), /Falta el host/);
  assert.throws(() => clientAgent('claude', 'un host'), /no sirve como nombre de clave/);
});

test('the host comes from --host, then from the only captain machine, then from the short hostname', () => {
  const host = options => captainHost({hostname: 'Mi-Host.lan', ...options}).host;
  assert.equal(host({flag: 'otro', config: config('faro')}), 'otro');
  assert.equal(host({config: config('faro')}), 'faro');
  assert.equal(host({config: config('faro', 'puerto')}), 'mi-host');
  assert.equal(host({config: config()}), 'mi-host');
  assert.equal(host({config: null}), 'mi-host');
});

// Corre captain-setup --check contra un servidor local vacío, con HOME temporal y el hostname fingido.
async function setup({hostname, env = {}, args = []}) {
  const calls = [];
  const server = createServer((request, response) => {
    calls.push(request.method);
    response.end('{"keys": [], "members": []}');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const home = mkdtempSync(join(tmpdir(), 'rstack-captain-'));
  const fake = `import os from 'node:os'; import {syncBuiltinESMExports} from 'node:module'; os.hostname = () => '${hostname}'; syncBuiltinESMExports();`;
  const child = spawn(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(fake)}`,
    join(import.meta.dirname, '..', 'captain-setup.mjs'), '--project', 'demo', '--check', ...args,
  ], {env: {PATH: process.env.PATH, HOME: home, AN_URL: `http://127.0.0.1:${server.address().port}`, AN_OWNER_KEY: 'falsa', ...env}});
  let output = '';
  child.stdout.on('data', data => output += data);
  child.stderr.on('data', data => output += data);
  const [status] = await once(child, 'close');
  server.close();
  assert.ok(!existsSync(join(home, '.config')));
  assert.ok(calls.every(method => method === 'GET'));
  return {status, output, calls, keys: [...output.matchAll(/Falta la clave (\S+) en/g)].map(match => match[1])};
}

test('an installation whose hostname is pve keeps its client keys without a config', async () => {
  for (const hostname of ['pve', 'pve.lan']) {
    const {keys} = await setup({hostname});
    assert.deepEqual(keys, ['captain-demo', 'claude-pve', 'codex-pve', 'opencode-pve']);
  }
});

test('captain-setup takes the host from the config and stops on a broken one', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'rstack-captain-')), 'dispatch.json');
  const env = {RSTACK_DISPATCH: path};
  writeFileSync(path, '{"machines": {"faro": {"roles": ["captain"]}}}');
  assert.deepEqual((await setup({hostname: 'otro', env})).keys.slice(1), ['claude-faro', 'codex-faro', 'opencode-faro']);

  writeFileSync(path, '{"machines": {}}');
  const broken = await setup({hostname: 'otro', env});
  assert.equal(broken.status, 2);
  assert.match(broken.output, /dispatch\.json no es válido/);
  assert.deepEqual(broken.calls, []);
  assert.deepEqual((await setup({hostname: 'otro', env, args: ['--host', 'faro']})).keys.slice(1), ['claude-faro', 'codex-faro', 'opencode-faro']);
});

test('the ask hint carries the Captain identity and wakes its own thread', () => {
  const line = askHint({agent: 'captain-r4code', project: 'r4code', thread: 'jam_123'});
  assert.match(line, /^AN_AGENT=captain-r4code ~\/\.local\/bin\/an ask /);
  assert.match(line, /--project r4code/);
  assert.match(line, /--context "<contexto>"/);
  assert.equal((line.match(/--option /g) ?? []).length, 2);
  assert.match(line, /--wake capy:jam_123/);
  assert.match(askHint({agent: 'captain-r4code', project: 'r4code'}), /--wake capy:<threadId>/);
});
