import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {chmodSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PROBE, parseLoad, parseSessions, rank} from '../machine-load.mjs';
import './tmp.mjs';

const GB = 1024 ** 2;
const SCRIPT = fileURLToPath(new URL('../machine-load.mjs', import.meta.url));
const line = (cores, load, ramGb, diskGb) => `rstack-load ${cores} ${load} ${ramGb * GB} ${diskGb * GB}`;
const machine = (name, maxSessions = null) => ({name, maxSessions});
const measured = entries => new Map(Object.entries(entries).map(([name, output]) => [name, parseLoad(output)]));
const none = {ramGb: null, diskGb: null};

test('the probe runs on this machine and its output parses', () => {
  const load = parseLoad(execFileSync('sh', ['-s'], {input: PROBE, encoding: 'utf8'}));
  assert.ok(load.cores > 0 && load.ramGb > 0 && load.diskGb > 0 && load.totalGb >= load.ramGb);
});

test('finds the measurement after a login banner and refuses anything incomplete', () => {
  assert.deepEqual(parseLoad(`Bienvenido\n${line(8, '1.50', 12, 90)}\n`), {cores: 8, load: 1.5, ramGb: 12, diskGb: 90, totalGb: null});
  for (const output of ['', undefined, 'rstack-load 8 1.5 12', 'rstack-load  1.5 12 90', 'rstack-load 0 1 12 90']) assert.equal(parseLoad(output), null, output);
});

test('ranks by load per core, not by raw load', () => {
  const {available} = rank([machine('chica'), machine('grande')], {minFree: none, sessions: new Map(), measured: measured({chica: line(2, 1, 8, 50), grande: line(16, 2, 8, 50)})});
  assert.deepEqual(available.map(({name, loadPerCore}) => [name, loadPerCore]), [['grande', 0.13], ['chica', 0.5]]);
});

test('discards a machine that is full, short on RAM or disk, or silent, and says why', () => {
  const {available, discarded} = rank([machine('llena', 2), machine('ram'), machine('disco'), machine('muda'), machine('ok', 2)], {
    minFree: {ramGb: 4, diskGb: 20},
    sessions: parseSessions('llena=2,ok=1'),
    measured: measured({llena: line(8, 0, 16, 90), ram: line(8, 0, 3, 90), disco: line(8, 0, 16, 10), muda: '', ok: line(8, 4, 4, 20)}),
  });
  assert.deepEqual(available.map(({name}) => name), ['ok']);
  assert.deepEqual(discarded.map(({name}) => name), ['llena', 'ram', 'disco', 'muda']);
  assert.match(discarded[0].reasons[0], /2 de 2/);
  assert.match(discarded[3].reasons[0], /no respondió/);
});

test('a machine with its own minimum is held to it', () => {
  const {available, discarded} = rank([{...machine('grande'), minFree: {ramGb: 8, diskGb: 3}}, machine('chica')], {
    minFree: {ramGb: 1.5, diskGb: 3},
    sessions: new Map(),
    measured: measured({grande: line(8, 0, 6, 90), chica: line(8, 0, 6, 90)}),
  });
  assert.deepEqual(available.map(({name}) => name), ['chica']);
  assert.match(discarded[0].reasons[0], /quedan 6 GB de RAM y el mínimo es 8/);
});

test('with no minimum set, a machine keeps 1 GB free up to 8 of RAM, and 1.5 from there', () => {
  const at = (total, ram) => `${line(8, 0, ram, 90)} ${total * GB}`;
  const {available, discarded} = rank(['chica', 'chica-llena', 'grande', 'antes'].map(name => machine(name)), {
    minFree: {ramGb: 'auto', diskGb: 3},
    sessions: new Map(),
    measured: measured({chica: at(7.5, 1.25), 'chica-llena': at(8, 0.75), grande: at(16, 1.25), antes: line(8, 0, 1.25, 90)}),
  });
  assert.deepEqual(available.map(({name}) => name), ['chica']);
  assert.deepEqual(discarded.map(({reasons}) => reasons[0].match(/mínimo es (.*)$/)[1]), ['1', '1.5', '1.5']);
});

test('a machine with a limit needs its sessions counted', () => {
  assert.throws(() => rank([machine('taller', 4)], {minFree: none, sessions: new Map(), measured: new Map()}), /taller/);
  assert.throws(() => parseSessions('taller=dos'), /--sessions/);
});

test('the CLI measures over ssh, takes a result by hand and exits 3 when nothing fits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-load-'));
  const config = join(dir, 'dispatch.json');
  writeFileSync(config, JSON.stringify({
    machines: {taller: {roles: ['worker', 'verifier'], maxSessions: 2}, galpon: {roles: ['worker', 'verifier']}},
    verifier: {separateMachine: true},
  }));
  // Un ssh de mentira: solo galpon responde, y comprueba que le llegue la medición por stdin.
  writeFileSync(join(dir, 'ssh'), `#!/bin/sh\ncase "$*" in *galpon*) grep -q rstack-load && echo "${line(4, 2, 8, 50)}";; *) exit 255;; esac\n`);
  chmodSync(join(dir, 'ssh'), 0o755);
  const run = (...args) => {
    const {status, stdout, stderr} = spawnSync(process.execPath, [SCRIPT, ...args], {encoding: 'utf8', env: {...process.env, RSTACK_DISPATCH: config, PATH: dir + delimiter + process.env.PATH}});
    return {status, stderr, out: stdout ? JSON.parse(stdout) : null};
  };
  const byHand = `taller=${line(4, 0, 8, 50)}`;

  const ssh = run('--role', 'worker', '--sessions', 'taller=0');
  assert.deepEqual([ssh.status, ssh.out.available.map(m => m.name), ssh.out.discarded.map(m => m.name)], [0, ['galpon'], ['taller']]);
  const both = run('--role', 'worker', '--sessions', 'taller=0', '--result', byHand);
  assert.deepEqual(both.out.available.map(m => m.name), ['taller', 'galpon']);
  const verifier = run('--role', 'verifier', '--worker', 'galpon', '--sessions', 'taller=2', '--result', byHand);
  assert.deepEqual([verifier.status, verifier.out.available], [3, []]);
  const uncounted = run('--role', 'worker');
  assert.equal(uncounted.status, 2);
  assert.match(uncounted.stderr, /sesiones activas de taller/);
  assert.equal(run('--role', 'captain').status, 2);
});
