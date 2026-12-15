import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CLIENTS, agentName, askHint, checkAgentName, clientAgent} from '../captain.mjs';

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

test('pve client keys are named per client and host, like the worker keys on the VPSs', () => {
  assert.deepEqual(CLIENTS.map(client => clientAgent(client, 'pve')), ['claude-pve', 'codex-pve', 'opencode-pve']);
  assert.equal(clientAgent('codex', 'ovh'), 'codex-ovh');
  assert.throws(() => clientAgent('claude', 'un host'), /no sirve como nombre de clave/);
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
