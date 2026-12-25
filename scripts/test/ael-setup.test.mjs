import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import './tmp.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'ael-setup.mjs');

// Un `ael` de mentira: anota lo que le piden y hace lo mínimo de cada subcomando.
function fakeAel(bin) {
  mkdirSync(bin, {recursive: true});
  const file = join(bin, 'ael');
  writeFileSync(
    file,
    `#!/bin/sh
echo "$@" >> "${bin}/calls"
case "$1" in
  --version) echo "ael 0.2.0" ;;
  setup) mkdir -p "$5/.ael" 2>/dev/null; mkdir -p .ael; printf 'name = "x"\\n' > .ael/kcl.mod ;;
  hook) mkdir -p .git/hooks; printf '#!/bin/sh\\nael check\\n' > .git/hooks/pre-commit; chmod +x .git/hooks/pre-commit ;;
esac
`,
  );
  chmodSync(file, 0o755);
  return file;
}

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-setup-'));
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  return dir;
}

function workspace() {
  const home = mkdtempSync(join(tmpdir(), 'rstack-home-'));
  const bin = join(home, 'bin');
  fakeAel(bin);
  return {home, bin};
}

function setup(dir, {home, bin}, args = []) {
  return spawnSync(process.execPath, [SCRIPT, '--root', dir, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: {...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`},
  });
}

function publicKey(home, name = 'design') {
  const path = join(home, `${name}`);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', path]);
  return `${path}.pub`;
}

test('leaves a repo ready and is idempotent', () => {
  const dir = repo();
  const env = workspace();
  const pub = publicKey(env.home);
  mkdirSync(join(env.home, '.ssh'), {recursive: true});
  writeFileSync(join(env.home, '.ssh/ael_design.pub'), readFileSync(pub));

  const first = setup(dir, env);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(existsSync(join(dir, '.ael/kcl.mod')));
  assert.match(readFileSync(join(dir, '.rstack/ael/allowed_signers'), 'utf8'), /^rama ssh-ed25519 /m);
  const workflow = readFileSync(join(dir, '.github/workflows/ael.yml'), 'utf8');
  assert.match(workflow, /ael check --yes --strict --base/);
  assert.match(workflow, /--fail-on-breaking/);
  // La primera PR que adopta `.ael/` no tiene base contra la que comparar: el gate no puede fallar por eso.
  assert.match(workflow, /cat-file -e "\$TARGET:\.ael\/kcl\.mod"/);
  assert.match(workflow, /Este PR adopta \.ael\//);
  // Un cambio breaking aprobado no puede trabar el CI: la firma ya se verificó antes y el diff solo queda registrado.
  assert.ok(workflow.indexOf('verify.mjs') < workflow.indexOf('--fail-on-breaking'));
  // El verificador se corre desde la base cuando la base lo tiene.
  assert.match(workflow, /git show "\$TARGET:\.rstack\/ael\/verify\.mjs" > "\$CHECKS\/verify\.mjs"/);
  assert.match(workflow, /node "\$CHECKS\/verify\.mjs" --base "\$TARGET"/);
  assert.match(workflow, /if \[ "\$STATUS" -eq 0 \]; then exit 0; fi/);
  assert.match(workflow, /if \[ "\$STATUS" -ne 1 \]; then exit "\$STATUS"; fi/);
  assert.match(workflow, /la aceptación firmada lo cubre/);
  assert.ok(existsSync(join(dir, '.rstack/ael/verify.mjs')));
  assert.ok(readFileSync(join(dir, '.git/hooks/pre-commit'), 'utf8').includes('ael'));

  const second = setup(dir, env);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /ya existe/);
  assert.equal(readFileSync(join(dir, '.rstack/ael/allowed_signers'), 'utf8').trim().split('\n').length, 1);
});

test('accepts more than one signer and keeps them apart', () => {
  const dir = repo();
  const env = workspace();
  const one = publicKey(env.home, 'one');
  const two = publicKey(env.home, 'two');
  const result = setup(dir, env, ['--signer', `rama=${one}`, '--signer', `captain-tp=${two}`]);
  assert.equal(result.status, 0, result.stderr);
  const lines = readFileSync(join(dir, '.rstack/ael/allowed_signers'), 'utf8').trim().split('\n');
  assert.deepEqual(lines.map(line => line.split(' ')[0]), ['rama', 'captain-tp']);
});

test('--check reports what is missing without writing', () => {
  const dir = repo();
  const env = workspace();
  const result = setup(dir, env, ['--check']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Falta `\.ael\/`/);
  assert.match(result.stderr, /Falta el gate de CI/);
  assert.equal(existsSync(join(dir, '.ael')), false);
  assert.equal(existsSync(join(dir, '.github')), false);
});

test('a missing public key is a problem, not a silent success', () => {
  const dir = repo();
  const env = workspace();
  const result = setup(dir, env, ['--signer', 'rama=/no/existe.pub']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Falta la pública de `rama`/);
});

test('refuses to run outside a git repo or without ael', () => {
  const plain = mkdtempSync(join(tmpdir(), 'rstack-plain-'));
  const env = workspace();
  const outside = spawnSync(process.execPath, [SCRIPT, '--root', plain], {encoding: 'utf8', env: {...process.env, HOME: env.home, PATH: `${env.bin}:${process.env.PATH}`}});
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /no es un repo git/);

  const dir = repo();
  const noAel = spawnSync(process.execPath, [SCRIPT, '--root', dir], {encoding: 'utf8', env: {...process.env, HOME: env.home, PATH: '/usr/bin:/bin'}});
  assert.equal(noAel.status, 2);
  assert.match(noAel.stderr, /Falta el CLI de AEL/);
});

test('--generate creates one key per Captain and registers each with its principal', () => {
  const dir = repo();
  const env = workspace();
  const keys = join(env.home, '.ssh', 'ael');
  const result = setup(dir, env, [
    '--generate', `rama=${join(keys, 'rama')}`,
    '--generate', `captain-r4code=${join(keys, 'r4code')}`,
    '--generate', `captain-tp=${join(keys, 'tp')}`,
  ]);
  assert.equal(result.status, 0, result.stderr);
  for (const name of ['rama', 'r4code', 'tp']) assert.ok(existsSync(join(keys, name)), name);
  const lines = readFileSync(join(dir, '.rstack/ael/allowed_signers'), 'utf8').trim().split('\n');
  assert.deepEqual(lines.map(line => line.split(' ')[0]), ['rama', 'captain-r4code', 'captain-tp']);
  assert.equal(new Set(lines.map(line => line.split(/\s+/)[2])).size, 3);

  const again = setup(dir, env, ['--generate', `captain-r4code=${join(keys, 'r4code')}`]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /ya está/);
});

test('an existing workflow written by an older rstack gets updated, one written by hand is left alone', () => {
  const dir = repo();
  const env = workspace();
  mkdirSync(join(dir, '.github/workflows'), {recursive: true});
  writeFileSync(join(dir, '.github/workflows/ael.yml'), '# Generado por rstack (scripts/ael-setup.mjs): vieja\nname: AEL\n');
  const updated = setup(dir, env, []);
  assert.match(updated.stdout, /\.github\/workflows\/ael\.yml actualizado/);
  assert.match(readFileSync(join(dir, '.github/workflows/ael.yml'), 'utf8'), /--fail-on-breaking/);
  writeFileSync(join(dir, '.github/workflows/ael.yml'), 'name: AEL\n# de otro\n');
  const kept = setup(dir, env, []);
  assert.match(kept.stdout, /no lo escribió rstack: no se pisa/);
  assert.equal(readFileSync(join(dir, '.github/workflows/ael.yml'), 'utf8'), 'name: AEL\n# de otro\n');
});
