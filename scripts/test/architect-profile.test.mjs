import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withProfileRow} from '../architect.mjs';

const profile = `# Flujo

## Perfil rstack

| Clave       | Valor          |
| ----------- | -------------- |
| dueño       | \`ram4-dev\`    |
| riesgo alto | dinero         |

Texto después.
`;

test('adds the design chat row inside the profile table, padding it like the others', () => {
  const {markdown, changed} = withProfileRow(profile, 'r4code');
  assert.equal(changed, true);
  const row = markdown.split('\n').find(line => line.startsWith('| chat de diseño'));
  assert.ok(row, 'la fila está');
  assert.match(row, /^\| chat de diseño \| \`r4code\` /);
  assert.equal(markdown.split('\n').filter(line => line.trim().startsWith('|')).length, 5);
  assert.match(markdown, /Texto después\./);
});

test('a file that already declares the right project is left untouched', () => {
  const once = withProfileRow(profile, 'r4code').markdown;
  const twice = withProfileRow(once, 'r4code');
  assert.equal(twice.changed, false);
  assert.equal(twice.markdown, once);
});

test('a row naming another project is corrected in place, not duplicated', () => {
  const once = withProfileRow(profile, 'r4code').markdown;
  const fixed = withProfileRow(once, 'twitch-predict');
  assert.equal(fixed.changed, true);
  assert.match(fixed.markdown, /\`twitch-predict\` en Agent Notifications/);
  assert.equal(fixed.markdown.split('\n').filter(line => line.startsWith('| chat de diseño')).length, 1);
});

test('a file without the profile section is reported, never guessed', () => {
  const {changed, reason} = withProfileRow('# Otra cosa', 'r4code');
  assert.equal(changed, false);
  assert.match(reason, /Perfil rstack/);
});

test('a row whose key is written in backticks, like the real profiles, counts as existing', () => {
  const real = '## Perfil rstack\n\n| Clave            | Valor |\n| ---------------- | ----- |\n| `dueño`          | rama  |\n| `chat de diseño` | `r4code` en Agent Notifications. |\n';
  const result = withProfileRow(real, 'r4code');
  assert.equal(result.changed, false);
  assert.equal(result.markdown, real);
});

import {WORKER_AGENTS, workerAgents} from '../architect.mjs';

test('the worker identities enabled in the chat are the keys of every client, per machine', () => {
  const keys = ['architect-r4code', 'claude-ovh', 'claude-oracle', 'codex-ovh', 'opencode-instabox', 'grokbot-ovh'];
  assert.deepEqual(workerAgents(keys, undefined), ['claude-ovh', 'claude-oracle', 'codex-ovh', 'opencode-instabox']);
  assert.deepEqual(workerAgents(['claude'], undefined), ['claude']);
  assert.deepEqual(workerAgents(keys, ['Codex-Ovh', 'nadie']), ['codex-ovh']);
});
