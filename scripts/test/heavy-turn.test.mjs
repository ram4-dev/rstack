// Las pruebas de heavy-turn están en bash; esto las suma a `node --test` y al CI. En macOS corren también, sin las del tope del kernel.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const SUITE = fileURLToPath(new URL('./heavy-turn.sh', import.meta.url));

test('heavy-turn takes turns by memory, caps the command and frees the turn', {skip: process.platform === 'win32' && 'pide bash'}, t => {
  const {status, stdout, stderr} = spawnSync('bash', [SUITE], {encoding: 'utf8', timeout: 600_000});
  for (const line of stdout.split('\n')) if (/^salto|^ok +Chrome/.test(line)) t.diagnostic(line);
  assert.equal(status, 0, stdout + stderr);
});
