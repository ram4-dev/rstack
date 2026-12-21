import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {candidates, configPath, loadConfig, parseConfig, warnings} from '../dispatch-config.mjs';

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
      taller: {roles: ['obrero']},
      galpon: {roles: ['worker'], maxSession: 2},
      banco: {roles: ['worker'], maxSessions: 0},
    },
    worker: {minFreeRamGb: '4'},
    verifier: {separateMachine: 'si'},
    repos: {tienda: {}, 'acme/a': {nadie: 'high'}, 'acme/b': {faro: 'high'}, 'acme/c': {galpon: 'enorme'}, 'Acme/C': {galpon: 'low'}},
  }), error => {
    for (const expected of [
      /machines\.Con Espacio: el nombre/, /faro\.maxSessions: solo aplica al rol worker/, /taller\.roles: tiene que ser una lista/,
      /no conozco la clave "maxSession"/, /banco\.maxSessions: tiene que ser un entero/, /worker\.minFreeRamGb/, /verifier\.separateMachine/,
      /repos\.tienda: el repo va como owner\/nombre/, /repos\.tienda: tiene que nombrar al menos una/, /"nadie" no está en machines/,
      /"faro" no es worker ni validation/, /acme\/c\.galpon: la complejidad máxima/, /repos\.Acme\/C: está repetido/,
    ]) assert.match(error.message, expected);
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
  ]);
});

test('a repo exception limits machines and complexity, ignoring the case of the repo', () => {
  assert.deepEqual(names(example, {role: 'worker', repo: 'acme/tienda', complexity: 'low'}), ['taller', 'galpon']);
  assert.deepEqual(names(example, {role: 'worker', repo: 'Acme/Tienda', complexity: 'medium'}), ['taller']);
  const only = parse({machines: {uno: {roles: ['worker']}, dos: {roles: ['worker']}}, repos: {'acme/tienda': {dos: 'medium'}}});
  assert.deepEqual(names(only, {role: 'worker', repo: 'acme/tienda'}), ['dos']);
  assert.deepEqual(names(only, {role: 'worker', repo: 'acme/tienda', complexity: 'high'}), []);
});

test('the verifier skips the worker machine only when the config asks for it', () => {
  assert.deepEqual(names(example, {role: 'validation', worker: 'taller'}), ['banco']);
  assert.deepEqual(names(example, {role: 'validation', worker: 'galpon'}), ['taller', 'banco']);
  assert.throws(() => candidates(example, {role: 'validation'}), /decí en cuál corrió el worker/);
  const same = parse({machines: {sola: {roles: ['worker', 'validation']}}});
  assert.deepEqual(names(same, {role: 'validation', worker: 'sola'}), ['sola']);
  assert.deepEqual(names(same, {role: 'validation'}), ['sola']);
});

test('a query with a typo fails instead of skipping a limit', () => {
  assert.throws(() => candidates(example, {role: 'obrero'}), /El rol es/);
  assert.throws(() => candidates(example, {role: 'worker', repo: 'tienda'}), /owner\/nombre/);
  assert.throws(() => candidates(example, {role: 'worker', complexity: 'enorme'}), /La complejidad es/);
  assert.throws(() => candidates(example, {role: 'validation', worker: 'faro'}), /no es una máquina worker/);
  assert.throws(() => candidates(example, {role: 'worker', worker: 'taller'}), /solo se usa/);
});

test('warnings cover a shared captain and worker machine, and a verifier with nowhere to go', () => {
  assert.deepEqual(warnings(example), []);
  const [shared, ...rest] = warnings(parse({machines: {sola: {roles: ['captain', 'worker']}}}));
  assert.match(shared, /sola es captain y worker: .*clave privada de diseño/);
  assert.deepEqual(rest, []);
  const stuck = parse({
    machines: {uno: {roles: ['worker', 'validation']}, dos: {roles: ['worker', 'validation']}},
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
  assert.match(check.stdout, /^ok .*4 máquina/);
  const query = cli(env, '--role', 'worker', '--repo', 'acme/tienda', '--complexity', 'medium');
  assert.deepEqual(JSON.parse(query.stdout), {
    role: 'worker', repo: 'acme/tienda', complexity: 'medium', minFreeRamGb: 4, minFreeDiskGb: 20,
    machines: [{name: 'taller', maxSessions: 4, maxComplexity: 'high'}],
  });
  assert.equal(cli(env).status, 2);
  assert.equal(cli(env, '--role', 'obrero').status, 2);
  const absent = cli({HOME: home()}, '--check');
  assert.equal(absent.status, 1);
  assert.match(absent.stderr, /No hay config en /);

  const shared = join(home(), 'dispatch.json');
  writeFileSync(shared, '{"machines": {"sola": {"roles": ["captain", "worker"]}}}');
  const warned = cli({RSTACK_DISPATCH: shared}, '--check');
  assert.equal(warned.status, 0);
  assert.match(warned.stderr, /^aviso sola es captain y worker/);
});
