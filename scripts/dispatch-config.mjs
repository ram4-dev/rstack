#!/usr/bin/env node
// Dónde corre cada rol, según la config de cada usuario: ~/.config/rstack/dispatch.json, o la ruta
// de RSTACK_DISPATCH. El ejemplo está en config/dispatch.example.json y las claves, en el README
// («Dónde corre cada rol»).
//
//   node scripts/dispatch-config.mjs --check
//   node scripts/dispatch-config.mjs --role worker --repo acme/tienda --complexity medium
//   node scripts/dispatch-config.mjs --role verifier --repo acme/tienda --worker taller
//
// Solo dice qué máquinas pueden. No mide carga, no abre sesiones y no usa la red: eso lo hace quien
// despacha. Sale 1 si la config falta o está mal, y 2 si está mal el comando.
import {readFileSync, realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

export const ROLES = ['captain', 'worker', 'verifier', 'validation'];
// Los roles que abren sesiones de agente: comparten el tope y los mínimos de la máquina.
const SESSIONS = ['worker', 'verifier'];
export const COMPLEXITIES = ['low', 'medium', 'high'];
const MACHINE = /^[a-z0-9][a-z0-9-]*$/;
const REPO = /^[\w.-]+\/[\w.-]+$/;
// Los repos sin línea propia y el trabajo que no nombra ninguno.
const OTHERS = '*/*';
// Lo que vale si la config no lo dice: sin un mínimo, una máquina se queda sin memoria. Un 0 lo apaga.
// El de RAM sale del tamaño de cada máquina (`minRamFor`): acá queda como 'auto', porque este script no la mide.
export const MIN_FREE = {ramGb: 'auto', diskGb: 3};
// 1 GB hasta 8 de RAM y 1,5 desde ahí. Lo mismo en `heavy-turn` y en el balanceador de Pi Roam.
export const minRamFor = totalGb => totalGb !== null && totalGb <= 8 ? 1 : 1.5;
// Solo los usa el balanceador de Pi Roam, que mide el swap y la espera de CPU, y tiene cola.
export const MAX = {swapPercent: 50, cpuWaitPercent: 60};
export const QUEUE = {hours: 24, pauseSeconds: 60};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const byRole = (config, role) => config.machines.filter(machine => machine.roles.includes(role));

export function configPath(env = process.env, home = homedir()) {
  if (env.RSTACK_DISPATCH) return env.RSTACK_DISPATCH.replace(/^~(?=\/)/, home);
  return join(home, '.config/rstack/dispatch.json');
}

// null si no hay config, que es opcional. Una ruta puesta a mano en RSTACK_DISPATCH sí tiene que existir.
export function loadConfig(env = process.env, home = homedir()) {
  const path = configPath(env, home);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && !env.RSTACK_DISPATCH) return null;
    throw new Error(`No pude leer ${path}: ${error.code === 'ENOENT' ? 'no existe' : error.message}.`);
  }
  try {
    return parseConfig(text);
  } catch (error) {
    throw new Error(`${path} no es válido:\n${error.message}`);
  }
}

// Del texto a la config normalizada, o un error con todos los problemas juntos.
export function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`  - no es JSON: ${error.message}`);
  }
  const problems = [];
  // Una clave desconocida es un error: un typo en un tope lo dejaría sin efecto en silencio.
  const object = (value, where, known) => {
    if (!isObject(value)) {
      problems.push(`${where}: tiene que ser un objeto`);
      return {};
    }
    for (const key of Object.keys(value)) {
      if (known && !known.includes(key)) problems.push(`${where}: no conozco la clave "${key}" (van: ${known.join(', ')})`);
    }
    return value;
  };
  // Los números de un objeto opcional; lo que no dice sale de `base`.
  const numbers = (value, where, base, most = Infinity) => {
    const given = object(value ?? {}, where, Object.keys(base));
    return Object.fromEntries(Object.entries(base).map(([key, usual]) => {
      const number = given[key];
      if (number === undefined) return [key, usual];
      if (typeof number !== 'number' || number < 0 || number > most) problems.push(`${where}.${key}: tiene que ser un número ${most === Infinity ? 'mayor o igual a 0' : `de 0 a ${most}`}`);
      return [key, number];
    }));
  };

  const root = object(raw, 'config', ['machines', 'minFree', 'max', 'queue', 'verifier', 'repos']);
  const minFree = numbers(root.minFree, 'minFree', MIN_FREE);
  const max = numbers(root.max, 'max', MAX, 100);
  const queue = numbers(root.queue, 'queue', QUEUE);
  if (queue.hours === 0) problems.push('queue.hours: tiene que ser mayor a 0');
  const machines = Object.entries(object(root.machines, 'machines')).map(([name, value]) => {
    const where = `machines.${name}`;
    const {roles, maxSessions, minFree: ownFree, max: ownMax} = object(value, where, ['roles', 'maxSessions', 'minFree', 'max']);
    if (!MACHINE.test(name)) problems.push(`${where}: el nombre lleva minúsculas, números y guiones`);
    const valid = Array.isArray(roles) && roles.length > 0 && roles.every(role => ROLES.includes(role));
    if (!valid) problems.push(`${where}.roles: tiene que ser una lista con ${ROLES.join(', ')}`);
    const machine = {
      name, roles: valid ? roles : [], maxSessions: maxSessions ?? null,
      ...(ownFree === undefined ? {} : {minFree: numbers(ownFree, `${where}.minFree`, minFree)}),
      ...(ownMax === undefined ? {} : {max: numbers(ownMax, `${where}.max`, max, 100)}),
    };
    if (maxSessions !== undefined) {
      if (!Number.isInteger(maxSessions) || maxSessions < 1) problems.push(`${where}.maxSessions: tiene que ser un entero mayor a 0`);
      if (valid && !roles.some(role => SESSIONS.includes(role))) problems.push(`${where}.maxSessions: solo aplica a los roles ${SESSIONS.join(' y ')}`);
    }
    return machine;
  });
  if (isObject(root.machines) && !machines.length) problems.push('machines: tiene que haber al menos una');

  const {separateMachine = false} = object(root.verifier ?? {}, 'verifier', ['separateMachine']);
  if (typeof separateMachine !== 'boolean') problems.push('verifier.separateMachine: tiene que ser true o false');

  // GitHub no distingue mayúsculas en owner/nombre: si acá importaran, una excepción podría no aplicar.
  const repos = new Map();
  for (const [repo, value] of Object.entries(object(root.repos ?? {}, 'repos'))) {
    const where = `repos.${repo}`;
    if (!REPO.test(repo) && repo !== OTHERS) problems.push(`${where}: el repo va como owner/nombre, o ${OTHERS} para todo lo demás`);
    if (repos.has(repo.toLowerCase())) problems.push(`${where}: está repetido`);
    const limits = new Map(Object.entries(object(value, where)));
    if (isObject(value) && !limits.size) problems.push(`${where}: tiene que nombrar al menos una máquina`);
    for (const [name, limit] of limits) {
      const machine = machines.find(one => one.name === name);
      if (!machine) problems.push(`${where}: la máquina "${name}" no está en machines`);
      else if (machine.roles.length && machine.roles.every(role => role === 'captain')) problems.push(`${where}: "${name}" solo es captain, y los Captains no se reparten por repo`);
      if (!COMPLEXITIES.includes(limit)) problems.push(`${where}.${name}: la complejidad máxima es ${COMPLEXITIES.join(', ')}`);
    }
    repos.set(repo.toLowerCase(), limits);
  }

  if (problems.length) throw new Error(problems.map(problem => `  - ${problem}`).join('\n'));
  return {machines, minFree, max, queue, separateMachine, repos};
}

// Las máquinas que pueden tomar un rol, en el orden de la config. Un repo sin excepción usa
// las de `*/*` o, si no está, todas. Los Captains no se reparten por repo: su lista no depende de `repo` ni de `complexity`.
export function candidates(config, {role, repo, complexity, worker} = {}) {
  if (!ROLES.includes(role)) throw new Error(`El rol es ${ROLES.join(', ')}.`);
  if (repo !== undefined && !REPO.test(repo)) throw new Error('El repo va como owner/nombre.');
  if (complexity !== undefined && !COMPLEXITIES.includes(complexity)) throw new Error(`La complejidad es ${COMPLEXITIES.join(', ')}.`);
  if (worker !== undefined && role !== 'verifier') throw new Error('La máquina del worker solo se usa para elegir la del verifier.');
  if (worker !== undefined && !byRole(config, 'worker').some(machine => machine.name === worker)) throw new Error(`"${worker}" no es una máquina worker de la config.`);
  if (role === 'verifier' && config.separateMachine && worker === undefined) throw new Error('El verifier va en otra máquina que el worker: decí en cuál corrió el worker.');

  const limits = role === 'captain' ? undefined : config.repos.get(repo?.toLowerCase()) ?? config.repos.get(OTHERS);
  return byRole(config, role)
    .filter(machine => !limits || limits.has(machine.name))
    .filter(machine => !limits || !complexity || COMPLEXITIES.indexOf(complexity) <= COMPLEXITIES.indexOf(limits.get(machine.name)))
    .filter(machine => !(role === 'verifier' && config.separateMachine && machine.name === worker))
    .map(({name, maxSessions, minFree}) => ({
      name,
      // El suyo, si lo tiene; si no, vale el de la config.
      ...(SESSIONS.includes(role) && minFree ? {minFree} : {}),
      ...(SESSIONS.includes(role) ? {maxSessions} : {}),
      ...(role === 'captain' ? {} : {maxComplexity: limits?.get(name) ?? 'high'}),
    }));
}

// Lo que es válido pero conviene saber antes de despachar.
export function warnings(config) {
  const out = byRole(config, 'captain')
    .map(({name, roles}) => ({name, shared: SESSIONS.filter(role => roles.includes(role))}))
    .filter(({shared}) => shared.length)
    .map(({name, shared}) => `${name} es captain y también ${shared.join(' y ')}: esas sesiones podrían alcanzar la clave privada de diseño y firmar un spec. Si podés, separalos.`);
  if (config.separateMachine) {
    for (const repo of [undefined, ...[...config.repos.keys()].filter(name => name !== OTHERS)]) {
      for (const {name, maxComplexity} of candidates(config, {role: 'worker', repo})) {
        if (!candidates(config, {role: 'verifier', repo, complexity: maxComplexity, worker: name}).length)
          out.push(`${repo ?? 'repos sin excepción'}: si el worker corre en ${name} con complejidad ${maxComplexity}, no queda otra máquina para el verifier.`);
      }
    }
  }
  return out;
}

function main() {
  let values;
  try {
    ({values} = parseArgs({
      options: {
        check: {type: 'boolean', default: false},
        role: {type: 'string'},
        repo: {type: 'string'},
        complexity: {type: 'string'},
        worker: {type: 'string'},
      },
    }));
    if (values.check === Boolean(values.role)) throw new Error('Usá --check, o --role <rol> con --repo, --complexity y --worker opcionales.');
  } catch (error) {
    exit(2, error.message);
  }

  let config;
  try {
    config = loadConfig();
  } catch (error) {
    exit(1, error.message);
  }
  if (!config) exit(1, `No hay config en ${configPath()}. Copiá config/dispatch.example.json y poné tus máquinas.`);

  if (values.check) {
    for (const line of warnings(config)) console.error(`aviso ${line}`);
    return console.log(`ok    ${configPath()}: ${config.machines.length} máquina(s)`);
  }
  const {role, repo, complexity, worker} = values;
  let machines;
  try {
    machines = candidates(config, {role, repo, complexity, worker});
  } catch (error) {
    exit(2, error.message);
  }
  console.log(JSON.stringify({role, repo, complexity, worker, ...(SESSIONS.includes(role) ? {minFree: config.minFree} : {}), machines}, null, 2));
}

function exit(code, message) {
  console.error(message);
  process.exit(code);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
