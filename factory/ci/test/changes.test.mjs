import '../../../scripts/test/tmp.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('../changes.mjs', import.meta.url));
const pin = version => JSON.stringify({version});

// Una PR: lo que había en la base, y lo que cambia (null borra el archivo).
function pr(base, change) {
  const dir = mkdtempSync(join(tmpdir(), 'changes-'));
  const env = {
    PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  };
  const git = (...args) => execFileSync('git', args, {cwd: dir, env, stdio: 'ignore'});
  const commit = files => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) { rmSync(join(dir, path)); continue; }
      mkdirSync(dirname(join(dir, path)), {recursive: true});
      writeFileSync(join(dir, path), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'x');
  };
  git('init', '-q');
  commit({'README.md': 'hola', ...base});
  commit(change);
  const output = join(dir, '.git/output');
  writeFileSync(output, '');
  const {status, stdout, stderr} = spawnSync('node', [SCRIPT, 'HEAD^1', 'HEAD'], {cwd: dir, env: {...env, GITHUB_OUTPUT: output}, encoding: 'utf8'});
  return {status, text: stdout + stderr, output: readFileSync(output, 'utf8').trim()};
}

test('una PR que no toca la factory no corre la batería', () => {
  for (const path of ['README.md', 'hooks/gate.mjs', 'docs/factory.md', 'skills/factory/SKILL.md', '.github/workflows/ci.yml']) {
    const {status, output} = pr({}, {[path]: 'otra cosa'});
    assert.deepEqual({path, status, output}, {path, status: 0, output: 'factory=false'});
  }
});

test('una PR que toca la factory corre la batería', () => {
  for (const path of ['factory/state.blood', 'adapters/fake.ts', 'protocol/casos/uno.json', 'docs/issue-workflow.md', '.github/workflows/factory.yml', 'factory/casos/ñandú.json']) {
    const {status, output} = pr({}, {[path]: 'x'});
    assert.deepEqual({path, status, output}, {path, status: 0, output: 'factory=true'});
  }
});

test('borrar un archivo de la factory, o moverlo afuera, también cuenta', () => {
  assert.equal(pr({'factory/a.blood': 'algo largo'}, {'factory/a.blood': null}).output, 'factory=true');
  assert.equal(pr({'factory/a.blood': 'algo largo'}, {'factory/a.blood': null, 'a.blood': 'algo largo'}).output, 'factory=true');
});

test('un cambio de versión de Blood va solo, con lo que esa versión obliga a adaptar', () => {
  const base = {'factory/ci/blood.json': pin('0.0.26'), 'factory/package.blood': 'v26', 'factory/package.lock': 'v26', 'factory/state.blood': 'x'};
  const bump = {'factory/ci/blood.json': pin('0.0.28'), 'factory/package.blood': 'v28', 'factory/package.lock': 'v28'};
  assert.equal(pr(base, bump).status, 0);
  assert.equal(pr(base, {...bump, 'factory/state.blood': 'adaptado'}).status, 0);

  const mixed = pr(base, {...bump, 'adapters/fake.ts': 'nuevo', 'README.md': 'otro'});
  assert.equal(mixed.status, 1);
  assert.match(mixed.text, /adapters\/fake\.ts/);
  assert.match(mixed.text, /README\.md/);
});

test('la PR que fija Blood por primera vez no es un cambio de versión', () => {
  assert.equal(pr({}, {'factory/ci/blood.json': pin('0.0.26'), 'adapters/fake.ts': 'x', 'README.md': 'y'}).status, 0);
});
