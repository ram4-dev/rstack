import '../../../scripts/test/tmp.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cleanEnv, formalProblem, install, platformOf, testFiles} from '../blood.mjs';

const FACTORY = fileURLToPath(new URL('../../', import.meta.url));
const PIN = JSON.parse(readFileSync(join(FACTORY, 'ci/blood.json'), 'utf8'));
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

// Un compilador de mentira, empaquetado como los de verdad: `blood` en la raíz del archivo.
function release(version = '9.9.9') {
  const dir = mkdtempSync(join(tmpdir(), 'blood-'));
  const pack = (name, says) => {
    const source = join(dir, name);
    mkdirSync(source);
    writeFileSync(join(source, 'blood'), `#!/bin/sh\necho "blood ${says} (#0)"\n`, {mode: 0o755});
    execFileSync('tar', ['-czf', join(dir, `${name}.tar.gz`), '-C', source, 'blood']);
    return join(dir, `${name}.tar.gz`);
  };
  const good = pack('good', version);
  const other = pack('other', '6.6.6');
  const downloads = [];
  const from = file => async (url, to) => {
    downloads.push(url);
    copyFileSync(file, to);
  };
  const pin = {version, repo: 'o/r', sha256: {'linux-x86_64': sha256(good)}};
  return {good, other, downloads, from, options: {pin, platform: 'linux-x86_64', dir: join(dir, 'cache'), log: () => {}}};
}

test('instala el compilador fijado y no lo vuelve a bajar', async () => {
  const {good, downloads, from, options} = release();
  const bin = await install({...options, download: from(good)});
  assert.match(execFileSync(bin, {encoding: 'utf8'}), /^blood 9\.9\.9 /);
  assert.equal(await install({...options, download: from(good)}), bin);
  assert.deepEqual(downloads, ['https://github.com/o/r/releases/download/v9.9.9/blood-9.9.9-linux-x86_64.tar.gz']);
});

test('un compilador con otro hash no se instala ni queda en la caché', async () => {
  const {good, other, from, options} = release();
  await assert.rejects(install({...options, download: from(other)}), error =>
    error.message.includes(sha256(other)) && error.message.includes(sha256(good)));
  assert.equal(existsSync(join(options.dir, 'archives/blood-9.9.9-linux-x86_64.tar.gz')), false);
});

test('si cambia el hash fijado, el que ya estaba instalado no sirve', async () => {
  const {good, from, options} = release();
  await install({...options, download: from(good)});
  const pin = {...options.pin, sha256: {'linux-x86_64': '0'.repeat(64)}};
  await assert.rejects(install({...options, pin, download: from(good)}), /SHA-256/);
});

test('una caché alterada se descarta y se baja de nuevo', async () => {
  const {good, other, downloads, from, options} = release();
  await install({...options, download: from(good)});
  copyFileSync(other, join(options.dir, 'archives/blood-9.9.9-linux-x86_64.tar.gz'));
  const bin = await install({...options, download: from(good)});
  assert.match(execFileSync(bin, {encoding: 'utf8'}), /9\.9\.9/);
  assert.equal(downloads.length, 2);
});

test('una versión que no es la que dice el archivo no se acepta', async () => {
  const {other, from, options} = release();
  const pin = {...options.pin, sha256: {'linux-x86_64': sha256(other)}};
  await assert.rejects(install({...options, pin, download: from(other)}), /6\.6\.6/);
});

test('sin hash fijado para la plataforma, no instala', async () => {
  const {good, from, options} = release();
  await assert.rejects(install({...options, platform: 'linux-arm64', download: from(good)}), /linux-arm64/);
  assert.equal(platformOf('linux', 'x64'), 'linux-x86_64');
  assert.equal(platformOf('linux', 'arm64'), 'linux-arm64');
  assert.equal(platformOf('darwin', 'arm64'), 'macos-arm64');
});

test('la exploración solo cuenta si corrió entera', () => {
  const ran = {ok: true, picked: 2, passed: 2, failed: 0, skipped: 0, refused: 0};
  assert.equal(formalProblem(ran), null);
  assert.match(formalProblem({...ran, ok: false, passed: 1, failed: 1}), /1 de 2/);
  // Con todas salteadas, `blood test` sale con 0.
  assert.match(formalProblem({...ran, picked: 0, passed: 0, skipped: 2}), /saltead/);
  assert.match(formalProblem({...ran, skipped: 1}), /saltead/);
  assert.match(formalProblem({...ran, picked: 0, passed: 0}), /ninguna/);
});

test('los adaptadores sin tests no pasan por probados', () => {
  const root = mkdtempSync(join(tmpdir(), 'adapters-'));
  assert.deepEqual(testFiles(root), []);
  mkdirSync(join(root, 'adapters/host'), {recursive: true});
  writeFileSync(join(root, 'adapters/protocol.ts'), '');
  assert.throws(() => testFiles(root), /adapters/);
  writeFileSync(join(root, 'adapters/host/bomba.test.ts'), '');
  assert.deepEqual(testFiles(root), [join('adapters/host/bomba.test.ts')]);
});

test('una variable BLOOD_* de la máquina no cambia lo que se prueba', () => {
  const env = cleanEnv({PATH: '/bin', BLOOD_STD_STORE: '/otro', BLOOD_TOOLCHAIN: '0.0.28', BLOOD_CACHE_DIR: '/cache'});
  assert.equal(env.BLOOD_STD_STORE, undefined);
  assert.equal(env.BLOOD_TOOLCHAIN, 'local');
  assert.equal(env.BLOOD_CACHE_DIR, '/cache');
  assert.equal(env.PATH, '/bin');
});

test('la versión de Blood dice lo mismo en los tres lugares, y linux tiene sus dos hashes', () => {
  const manifest = readFileSync(join(FACTORY, 'package.blood'), 'utf8');
  const lock = readFileSync(join(FACTORY, 'package.lock'), 'utf8');
  assert.equal(/toolchain: "([^"]+)"/.exec(manifest)?.[1], PIN.version);
  const refs = [...lock.matchAll(/ref: "refs\/tags\/v([^"]+)"/g)].map(match => match[1]);
  assert.ok(refs.length > 0);
  assert.deepEqual([...new Set(refs)], [PIN.version]);
  for (const platform of ['linux-x86_64', 'linux-arm64']) assert.match(PIN.sha256[platform], /^[0-9a-f]{64}$/);
});
