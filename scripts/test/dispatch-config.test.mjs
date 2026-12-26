import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {candidates, configPath, loadConfig, parseConfig, warnings} from '../dispatch-config.mjs';
import './tmp.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'dispatch-config.mjs');
const EXAMPLE = join(import.meta.dirname, '../../config/dispatch.example.json');
const parse = value => parseConfig(JSON.stringify(value));
const example = parseConfig(readFileSync(EXAMPLE, 'utf8'));
const names = (config, query) => candidates(config, query).map(machine => machine.name);
const home = () => mkdtempSync(join(tmpdir(), 'rstack-dispatch-'));
const cli = (env, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], {encoding: 'utf8', env: {PATH: process.env.PATH, ...env}});

test('the config is optional, but an explicit RSTACK_DISPATCH must exist', () => {
  const empty = home();
  assert.equal(loadConfig({}, empty), null);
  assert.throws(() => loadConfig({RSTACK_DISPATCH: join(empty, 'otra.json')}, empty), /No pude leer .*otra\.json: no existe/);
  assert.equal(configPath({RSTACK_DISPATCH: '~/mia.json'}, '/home/ana'), '/home/ana/mia.json');
});

test('the config is read from the user home', () => {
  const user = home();
  mkdirSync(join(user, '.config/rstack'), {recursive: true});
  writeFileSync(join(user, '.config/rstack/dispatch.json'), '{"machines": {"sola": {"roles": ["captain"]}}}');
  assert.deepEqual(names(loadConfig({}, user), {role: 'captain'}), ['sola']);
});

test('an invalid config reports every problem at once, with its place', () => {
  assert.throws(() => parseConfig('{'), /no es JSON/);
  assert.throws(() => parse({}), /machines: tiene que ser un objeto/);
  assert.throws(() => parse({machines: {}}), /al menos una/);
  assert.throws(() => parse({
    machines: {
      'Con Espacio': {roles: ['worker']},
      faro: {roles: ['captain'], maxSessions: 2},
      pantalla: {roles: ['validation'], maxSessions: 1},
      taller: {roles: ['obrero']},
      galpon: {roles: ['worker'], maxSession: 2},
      banco: {roles: ['worker'], maxSessions: 0},
    },
    minFree: {ramGb: '4'},
    verifier: {separateMachine: 'si'},
    repos: {tienda: {}, 'acme/a': {nadie: 'high'}, 'acme/b': {faro: 'high'}, 'acme/c': {galpon: 'enorme'}, 'Acme/C': {galpon: 'low'}},
  }), error => {
    for (const expected of [
      /machines\.Con Espacio: el nombre/, /faro\.maxSessions: solo aplica a los roles worker y verifier/, /pantalla\.maxSessions: solo aplica/, /taller\.roles: tiene que ser una lista/,
      /no conozco la clave "maxSession"/, /banco\.maxSessions: tiene que ser un entero/, /minFree\.ramGb/, /verifier\.separateMachine/,
      /repos\.tienda: el repo va como owner\/nombre/, /repos\.tienda: tiene que nombrar al menos una/, /"nadie" no está en machines/,
      /"faro" solo es captain/, /acme\/c\.galpon: la complejidad máxima/, /repos\.Acme\/C: está repetido/,
    ]) assert.match(error.message, expected);
    return true;
  });
});

test('free minimums, maximums and the queue have defaults, and a machine may have its own', () => {
  const machines = {uno: {roles: ['worker']}, dos: {roles: ['worker'], minFree: {ramGb: 4}, max: {swapPercent: 20}}};
  const plain = parse({machines});
  assert.deepEqual([plain.minFree, plain.max, plain.queue], [{ramGb: 'auto', diskGb: 3}, {swapPercent: 50, cpuWaitPercent: 60}, {hours: 24, pauseSeconds: 60}]);
  const set = parse({machines, minFree: {ramGb: 0, diskGb: 10}, max: {cpuWaitPercent: 80}, queue: {hours: 6}});
  assert.deepEqual(set.minFree, {ramGb: 0, diskGb: 10});
  assert.deepEqual(set.queue, {hours: 6, pauseSeconds: 60});
  // La de la máquina, sobre la general.
  assert.deepEqual(set.machines[1].minFree, {ramGb: 4, diskGb: 10});
  assert.deepEqual(set.machines[1].max, {swapPercent: 20, cpuWaitPercent: 80});
  assert.deepEqual(candidates(set, {role: 'worker'}), [
    {name: 'uno', maxSessions: null, maxComplexity: 'high'},
    {name: 'dos', minFree: {ramGb: 4, diskGb: 10}, maxSessions: null, maxComplexity: 'high'},
  ]);
  assert.throws(() => parse({machines: {uno: {roles: ['worker'], minFree: {ram: 1}}}, max: {swapPercent: 120}, queue: {hours: 0}}), error => {
    for (const expected of [/machines\.uno\.minFree: no conozco la clave "ram"/, /max\.swapPercent: tiene que ser un número de 0 a 100/, /queue\.hours: tiene que ser mayor a 0/]) assert.match(error.message, expected);
    return true;
  });
});

test('one or several captain machines are listed, whatever the repo', () => {
  assert.deepEqual(names(example, {role: 'captain', repo: 'acme/tienda', complexity: 'high'}), ['faro']);
  const two = parse({machines: {norte: {roles: ['captain']}, sur: {roles: ['captain']}}});
  assert.deepEqual(names(two, {role: 'captain'}), ['norte', 'sur']);
});

test('a repo without an exception uses every worker machine', () => {
  assert.deepEqual(candidates(example, {role: 'worker', repo: 'acme/otro', complexity: 'high'}), [
    {name: 'taller', maxSessions: 4, maxComplexity: 'high'},
    {name: 'galpon', maxSessions: 2, maxComplexity: 'high'},
    {name: 'altillo', maxSessions: 1, maxComplexity: 'high'},
  ]);
});

test('a repo exception limits machines and complexity, ignoring the case of the repo', () => {
  assert.deepEqual(names(example, {role: 'worker', repo: 'acme/tienda', complexity: 'low'}), ['taller', 'galpon', 'altillo']);
  assert.deepEqual(names(example, {role: 'worker', repo: 'Acme/Tienda', complexity: 'medium'}), ['taller', 'galpon']);
  const only = parse({machines: {uno: {roles: ['worker']}, dos: {roles: ['worker']}}, repos: {'acme/tienda': {dos: 'medium'}}});
  assert.deepEqual(names(only, {role: 'worker', repo: 'acme/tienda'}), ['dos']);
  assert.deepEqual(names(only, {role: 'worker', repo: 'acme/tienda', complexity: 'high'}), []);
});

test('the verifier skips the worker machine only when the config asks for it', () => {
  assert.deepEqual(candidates(example, {role: 'verifier', worker: 'taller'}), [{name: 'galpon', maxSessions: 2, maxComplexity: 'high'}]);
  assert.deepEqual(names(example, {role: 'verifier', worker: 'altillo'}), ['taller', 'galpon']);
  assert.throws(() => candidates(example, {role: 'verifier'}), /decí en cuál corrió el worker/);
  const same = parse({machines: {sola: {roles: ['worker', 'verifier'], maxSessions: 1}}});
  assert.deepEqual(names(same, {role: 'verifier', worker: 'sola'}), ['sola']);
  assert.deepEqual(names(same, {role: 'verifier'}), ['sola']);
});

test('a repo exception limits the verifier too', () => {
  const config = parse({
    machines: {uno: {roles: ['worker']}, dos: {roles: ['verifier'], maxSessions: 1}, tres: {roles: ['verifier']}, cuatro: {roles: ['verifier']}},
    repos: {'acme/tienda': {uno: 'high', dos: 'medium', tres: 'high'}},
  });
  assert.deepEqual(names(config, {role: 'verifier', repo: 'acme/tienda', complexity: 'medium'}), ['dos', 'tres']);
  assert.deepEqual(names(config, {role: 'verifier', repo: 'acme/tienda', complexity: 'high'}), ['tres']);
});

test('a validation-only machine never takes a worker or a verifier', () => {
  for (const separateMachine of [true, false]) {
    const config = parse({
      machines: {obrador: {roles: ['worker']}, pantalla: {roles: ['validation']}, vidriera: {roles: ['validation']}},
      verifier: {separateMachine},
      repos: {'acme/tienda': {obrador: 'high', pantalla: 'high'}},
    });
    for (const repo of [undefined, 'acme/tienda', 'acme/otro']) {
      for (const complexity of [undefined, 'low', 'medium', 'high']) {
        assert.deepEqual(names(config, {role: 'worker', repo, complexity}), ['obrador']);
        assert.deepEqual(names(config, {role: 'verifier', repo, complexity, worker: 'obrador'}), []);
      }
    }
    // Se elige sin decir dónde corrió el worker: separateMachine no la toca.
    assert.deepEqual(candidates(config, {role: 'validation', repo: 'acme/tienda'}), [{name: 'pantalla', maxComplexity: 'high'}]);
    assert.throws(() => candidates(config, {role: 'validation', worker: 'obrador'}), /solo se usa/);
    // Y no cuenta como «otra máquina» para el verifier.
    assert.equal(warnings(config).length, separateMachine ? 2 : 0);
  }
});

test('a query with a typo fails instead of skipping a limit', () => {
  assert.throws(() => candidates(example, {role: 'obrero'}), /El rol es/);
  assert.throws(() => candidates(example, {role: 'worker', repo: 'tienda'}), /owner\/nombre/);
  assert.throws(() => candidates(example, {role: 'worker', complexity: 'enorme'}), /La complejidad es/);
  assert.throws(() => candidates(example, {role: 'verifier', worker: 'faro'}), /no es una máquina worker/);
  assert.throws(() => candidates(example, {role: 'worker', worker: 'taller'}), /solo se usa/);
});

test('warnings cover a captain machine shared with agent sessions, and a verifier with nowhere to go', () => {
  assert.deepEqual(warnings(example), []);
  for (const roles of [['worker'], ['verifier'], ['worker', 'verifier']]) {
    const [shared, ...rest] = warnings(parse({machines: {sola: {roles: ['captain', ...roles]}}}));
    assert.ok(shared.startsWith(`sola es captain y también ${roles.join(' y ')}: `), shared);
    assert.match(shared, /clave privada de diseño/);
    assert.deepEqual(rest, []);
  }
  assert.deepEqual(warnings(parse({machines: {sola: {roles: ['captain', 'validation']}}})), []);
  const stuck = parse({
    machines: {uno: {roles: ['worker', 'verifier']}, dos: {roles: ['worker', 'verifier']}},
    verifier: {separateMachine: true},
    repos: {'acme/tienda': {uno: 'high', dos: 'low'}},
  });
  assert.equal(warnings(stuck).length, 1);
  assert.match(warnings(stuck)[0], /acme\/tienda: si el worker corre en uno con complejidad high/);
});

test('the CLI validates and prints candidates as JSON', () => {
  const env = {RSTACK_DISPATCH: EXAMPLE};
  const check = cli(env, '--check');
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /^ok .*5 máquina/);
  const query = cli(env, '--role', 'worker', '--repo', 'acme/tienda', '--complexity', 'medium');
  assert.deepEqual(JSON.parse(query.stdout), {
    role: 'worker', repo: 'acme/tienda', complexity: 'medium', minFree: {ramGb: 4, diskGb: 20},
    machines: [{name: 'taller', maxSessions: 4, maxComplexity: 'high'}, {name: 'galpon', maxSessions: 2, maxComplexity: 'high'}],
  });
  const verifier = cli(env, '--role', 'verifier', '--worker', 'taller');
  assert.deepEqual(JSON.parse(verifier.stdout), {
    role: 'verifier', worker: 'taller', minFree: {ramGb: 4, diskGb: 20},
    machines: [{name: 'galpon', maxSessions: 2, maxComplexity: 'high'}],
  });
  assert.deepEqual(JSON.parse(cli(env, '--role', 'validation').stdout), {role: 'validation', machines: [{name: 'banco', maxComplexity: 'high'}]});
  assert.equal(cli(env).status, 2);
  assert.equal(cli(env, '--role', 'obrero').status, 2);
  const absent = cli({HOME: home()}, '--check');
  assert.equal(absent.status, 1);
  assert.match(absent.stderr, /No hay config en /);

  const shared = join(home(), 'dispatch.json');
  writeFileSync(shared, '{"machines": {"sola": {"roles": ["captain", "worker"]}}}');
  const warned = cli({RSTACK_DISPATCH: shared}, '--check');
  assert.equal(warned.status, 0);
  assert.match(warned.stderr, /^aviso sola es captain y también worker/);
});

test('*/* keeps a machine for the repos that name it', () => {
  const config = parse({
    machines: {taller: {roles: ['worker', 'verifier']}, galpon: {roles: ['worker', 'verifier']}, mac: {roles: ['worker', 'validation']}},
    verifier: {separateMachine: true},
    repos: {'acme/tienda': {mac: 'high', taller: 'high'}, '*/*': {taller: 'high', galpon: 'medium'}},
  });
  assert.deepEqual(names(config, {role: 'worker', repo: 'acme/tienda'}), ['taller', 'mac']);
  assert.deepEqual(names(config, {role: 'worker', repo: 'acme/otro'}), ['taller', 'galpon']);
  assert.deepEqual(names(config, {role: 'worker'}), ['taller', 'galpon']);
  assert.deepEqual(names(config, {role: 'worker', complexity: 'high'}), ['taller']);
  assert.deepEqual(names(config, {role: 'validation'}), []);
  assert.ok(warnings(config).every(line => !line.includes('*/*')));
});
