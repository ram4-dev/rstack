import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('../release.mjs', import.meta.url));

// Un remoto local con v1.8.0 publicada, y un clon que hace de main.
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-release-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const remote = join(dir, 'remote.git');
  const work = join(dir, 'work');
  const env = {
    PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  };
  const git = (...args) => execFileSync('git', args, {cwd: work, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  const put = (path, text) => {
    mkdirSync(dirname(join(work, path)), {recursive: true});
    writeFileSync(join(work, path), text);
  };
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], {env});
  execFileSync('git', ['clone', '-q', remote, work], {env, stdio: 'ignore'});
  git('switch', '-q', '-C', 'main');
  put('.claude-plugin/plugin.json', '{"name": "rstack", "version": "0.0.0-dev"}\n');
  mkdirSync(join(work, 'scripts'));
  copyFileSync(SCRIPT, join(work, 'scripts/release.mjs'));
  git('add', '.');
  git('commit', '-qm', 'chore(release): v1.8.0');
  git('tag', '-a', 'v1.8.0', '-m', 'v1.8.0');
  git('push', '-q', 'origin', 'main', 'v1.8.0', 'main:vps-live');

  let n = 0;
  return {
    remote,
    git,
    merge(message, path = 'algo.md') {
      git('switch', '-q', 'main');
      put(path, `${++n}\n`);
      git('add', '.');
      git('commit', '-qm', message);
      git('push', '-q', 'origin', 'main');
    },
    run(args, extra = {}) {
      const output = join(dir, 'output');
      writeFileSync(output, '');
      const {status, stdout} = spawnSync('node', ['scripts/release.mjs', ...args], {cwd: work, env: {...env, GITHUB_OUTPUT: output, ...extra}, encoding: 'utf8'});
      return {status, stdout, output: readFileSync(output, 'utf8').trim()};
    },
    // Lo que ve el mundo: los tags y a qué versión apunta el canal.
    published() {
      const show = (...args) => execFileSync('git', ['-C', remote, ...args], {env, encoding: 'utf8'}).trim();
      return {
        tags: show('tag', '--sort=v:refname').split('\n'),
        channel: show('log', '-1', '--format=%s', 'vps-live'),
        version: JSON.parse(show('show', 'vps-live:.claude-plugin/plugin.json')).version,
        main: show('rev-parse', 'main'),
      };
    },
  };
}

test('un fix sube patch, un feat sube minor, y varios merges salen en una sola versión', t => {
  const r = repo(t);
  r.merge('fix(vps): uno (#1)');
  assert.match(r.run([]).stdout, /Saldría v1\.8\.1/);
  r.merge('docs: dos (#2)');
  r.merge('feat(skills): tres (#3)');
  const plan = r.run([]);
  assert.match(plan.stdout, /Saldría v1\.9\.0/);
  assert.equal(plan.output, 'publica=true');
  assert.deepEqual(r.published().tags, ['v1.8.0'], 'sin --publicar no cambia nada');

  const main = r.published().main;
  assert.equal(r.run(['--publicar']).status, 0);
  const now = r.published();
  assert.deepEqual(now.tags, ['v1.8.0', 'v1.9.0']);
  assert.equal(now.version, '1.9.0');
  assert.equal(now.main, main, 'la release no toca main: no puede disparar otra');
  const notes = r.git('tag', '-l', '--format=%(contents)', 'v1.9.0');
  for (const line of ['- fix(vps): uno (#1)', '- docs: dos (#2)', '- feat(skills): tres (#3)']) assert.ok(notes.includes(line), notes);
});

test('volver a correr no publica dos veces, y la siguiente parte de la última', t => {
  const r = repo(t);
  r.merge('feat: uno');
  r.run(['--publicar']);
  r.git('switch', '-q', 'main');
  const again = r.run(['--publicar']);
  assert.equal(again.status, 0);
  assert.equal(again.output, 'publica=false');
  assert.equal(r.run(['--publicar', '--confirmar', 'v1.9.0']).status, 0);
  assert.deepEqual(r.published().tags, ['v1.8.0', 'v1.9.0']);
  r.merge('fix: dos');
  r.run(['--publicar']);
  assert.deepEqual(r.published().tags, ['v1.8.0', 'v1.9.0', 'v1.9.1']);
  assert.doesNotMatch(r.git('tag', '-l', '--format=%(contents)', 'v1.9.1'), /uno/);
});

test('docs, chore y test no salen solos, pero se pueden confirmar', t => {
  const r = repo(t);
  r.merge('docs: a');
  r.merge('chore: b');
  r.merge('test: c');
  assert.equal(r.run(['--publicar']).output, 'publica=false');
  assert.deepEqual(r.published().tags, ['v1.8.0']);
  assert.equal(r.run(['--publicar', '--confirmar', 'v1.8.1']).status, 0);
  assert.equal(r.published().version, '1.8.1');
});

for (const message of ['feat(perfil)!: cambia una clave', 'fix: algo\n\nBREAKING CHANGE: cambia una clave']) {
  test(`un cambio incompatible espera confirmación: ${message.split('\n')[0]}`, t => {
    const r = repo(t);
    r.merge(message);
    const held = r.run(['--publicar']);
    assert.equal(held.status, 1);
    assert.match(held.stdout, /confirmar=v2\.0\.0/);
    assert.equal(r.run(['--publicar', '--confirmar', 'v1.9.0']).status, 1, 'otra versión no vale');
    assert.deepEqual(r.published().tags, ['v1.8.0']);
    assert.equal(r.run(['--publicar', '--confirmar', 'v2.0.0']).status, 0);
    assert.equal(r.published().version, '2.0.0');
  });
}

for (const path of ['hooks/review-gate.mjs', 'scripts/ael-verify.mjs', 'scripts/architect.mjs', 'vps/sync.sh', '.github/workflows/ci.yml']) {
  test(`un cambio en ${path} espera confirmación, aunque venga con otros`, t => {
    const r = repo(t);
    r.merge('docs: disfrazado', path);
    r.merge('fix: otro');
    const held = r.run(['--publicar']);
    assert.equal(held.status, 1);
    assert.ok(held.stdout.includes(path));
    assert.deepEqual(r.published().tags, ['v1.8.0']);
  });
}

test('solo el dueño confirma o vuelve atrás', t => {
  const r = repo(t);
  r.merge('feat!: a');
  const as = actor => ({GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY_OWNER: 'ram4-dev', GITHUB_TRIGGERING_ACTOR: actor});
  assert.equal(r.run(['--publicar', '--confirmar', 'v2.0.0'], as('otro')).status, 1);
  assert.equal(r.run(['--volver', 'v1.8.0'], as('otro')).status, 1);
  assert.deepEqual(r.published().tags, ['v1.8.0']);
  assert.equal(r.run(['--publicar', '--confirmar', 'v2.0.0'], as('ram4-dev')).status, 0);
});

test('si el canal no se puede mover, el tag tampoco queda, y el reintento publica una vez', t => {
  const r = repo(t);
  r.merge('feat: a');
  const hook = join(r.remote, 'hooks/update');
  writeFileSync(hook, '#!/bin/sh\n[ "$1" != refs/heads/vps-live ]\n');
  chmodSync(hook, 0o755);
  assert.equal(r.run(['--publicar']).status, 1);
  assert.deepEqual(r.published().tags, ['v1.8.0']);
  assert.equal(r.published().channel, 'chore(release): v1.8.0');
  rmSync(hook);
  r.git('switch', '-q', 'main');
  assert.equal(r.run(['--publicar']).status, 0);
  assert.deepEqual(r.published().tags, ['v1.8.0', 'v1.9.0']);
});

test('volver a una versión mueve el canal y frena lo automático hasta confirmar', t => {
  const r = repo(t);
  r.merge('feat: malo');
  r.run(['--publicar']);
  assert.equal(r.run(['--volver', 'v0.0.1']).status, 1);
  assert.equal(r.run(['--volver', 'v1.8.0']).status, 0);
  assert.equal(r.published().channel, 'chore(release): v1.8.0');
  r.merge('Revert "feat: malo" (#9)');
  assert.equal(r.run(['--publicar']).status, 1);
  assert.equal(r.run(['--publicar', '--confirmar', 'v1.9.1']).status, 0);
  assert.equal(r.published().version, '1.9.1');
});
