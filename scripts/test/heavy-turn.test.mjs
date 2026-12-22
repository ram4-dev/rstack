// Las pruebas de heavy-turn están en bash; esto las suma a `node --test` y al CI. Solo Linux: usa flock.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const SUITE = fileURLToPath(new URL('./heavy-turn.sh', import.meta.url));

test('heavy-turn takes turns, passes the command through and frees the turn', {skip: process.platform !== 'linux' && 'solo Linux'}, t => {
  const {status, stdout, stderr} = spawnSync('bash', [SUITE], {encoding: 'utf8', timeout: 180_000});
  for (const line of stdout.split('\n')) if (line.startsWith('salto')) t.diagnostic(line);
  assert.equal(status, 0, stdout + stderr);
});
