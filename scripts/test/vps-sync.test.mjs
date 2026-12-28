import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SYNC = fileURLToPath(new URL('../../vps/sync.sh', import.meta.url));
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

// curl, rulesync y claude falsos: el sync corre entero, sin red y en un home propio.
function machine(t) {
  const home = mkdtempSync(join(tmpdir(), 'vps-sync-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, '.rulesync', 'bin');
  mkdirSync(bin, { recursive: true });
  const calls = join(home, 'calls.log');
  const fake = (name, body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake('curl', `case "$*" in
  *api.github.com*) [ -n "$FAKE_HEAD" ] && printf '%s' "$FAKE_HEAD" || exit 22 ;;
  *rulesync.jsonc*) printf '%s' "$FAKE_CONFIG" ;;
  *) exit 22 ;;
esac`);
  fake('rulesync', `echo "rulesync $*" >> "${calls}"
if [ "$1" = install ]; then mkdir -p .rulesync; exit "$FAKE_INSTALL_EXIT"; fi`);
  fake('claude', `echo "claude $*" >> "${calls}"; exit "$FAKE_PLUGIN_EXIT"`);
  return ({ head = A, config = '{}', installExit = 0, pluginExit = 0 } = {}) => {
    writeFileSync(calls, '');
    const run = spawnSync('bash', [SYNC], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH, HOME: home, FAKE_HEAD: head, FAKE_CONFIG: config,
        FAKE_INSTALL_EXIT: String(installExit), FAKE_PLUGIN_EXIT: String(pluginExit),
      },
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.ok(existsSync(join(home, '.aiglobal')));
    const log = readFileSync(calls, 'utf8');
    return {
      install: log.includes('rulesync install'),
      generate: log.includes('rulesync generate'),
      plugin: log.includes('claude plugin'),
    };
  };
}

const ALL = { install: true, generate: true, plugin: true };
const LOCAL_ONLY = { install: false, generate: true, plugin: false };

test('sin commits nuevos no reinstala, pero sigue generando', (t) => {
  const sync = machine(t);
  assert.deepEqual(sync(), ALL);
  assert.deepEqual(sync(), LOCAL_ONLY);
});

test('un commit nuevo en el canal reinstala todo', (t) => {
  const sync = machine(t);
  sync();
  assert.deepEqual(sync({ head: B }), ALL);
  assert.deepEqual(sync({ head: B }), LOCAL_ONLY);
});

test('un config distinto reinstala las skills', (t) => {
  const sync = machine(t);
  sync();
  assert.deepEqual(sync({ config: '{"x":1}' }), { install: true, generate: true, plugin: false });
});

test('si la API no contesta instala igual, y no olvida lo instalado', (t) => {
  const sync = machine(t);
  sync();
  assert.deepEqual(sync({ head: '' }), ALL);
  assert.deepEqual(sync(), LOCAL_ONLY);
});

test('lo que falló se reintenta en la próxima corrida', (t) => {
  const sync = machine(t);
  sync({ installExit: 1, pluginExit: 1 });
  assert.deepEqual(sync(), ALL);
  assert.deepEqual(sync(), LOCAL_ONLY);
});
