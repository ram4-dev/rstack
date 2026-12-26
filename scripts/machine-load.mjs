#!/usr/bin/env node
// Mide las máquinas que la config permite para un rol y las ordena por carga por núcleo.
//
//   node scripts/machine-load.mjs --role worker --repo acme/tienda --complexity medium --sessions taller=2,galpon=0
//   node scripts/machine-load.mjs --role verifier --repo acme/tienda --worker taller --sessions taller=2,galpon=0
//   node scripts/machine-load.mjs --probe                          # el comando que mide, para correrlo en la máquina
//   node scripts/machine-load.mjs … --result 'taller=rstack-load 8 0.50 12000000 90000000'
//
// Mide por ssh, con el nombre de la máquina en la config como alias. --result reemplaza esa medición
// donde no hay ssh. Las sesiones activas las cuenta quien despacha: dependen de la plataforma.
// Sale 0 si alguna máquina puede, 3 si ninguna, 1 si la config falta o está mal, y 2 si está mal el comando.
import {execFile} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {candidates, configPath, loadConfig, minRamFor} from './dispatch-config.mjs';

// Una línea: rstack-load <núcleos> <carga de 1 minuto> <RAM disponible en KiB> <disco libre del home en KiB> <RAM total en KiB>.
export const PROBE = `export LC_ALL=C
cores=$(getconf _NPROCESSORS_ONLN)
load=$(uptime | sed 's/.*load average[s]*: *//' | tr -d ',' | cut -d' ' -f1)
if [ -r /proc/meminfo ]; then ram=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
else ram=$(vm_stat | awk '/page size of/{size=$8} /^Pages (free|inactive|speculative)/{gsub(/[.]/,"",$NF); pages+=$NF} END{printf "%d", pages*size/1024}'); fi
disk=$(df -Pk "$HOME" | awk 'NR==2{print $4}')
if [ -r /proc/meminfo ]; then total=$(awk '/^MemTotal:/{print $2}' /proc/meminfo); else total=$(($(sysctl -n hw.memsize) / 1024)); fi
echo "rstack-load $cores $load $ram $disk $total"
`;

const GIB = 1024 ** 2;
const round = value => Math.round(value * 100) / 100;

// Lo que midió una máquina, o null si la salida no trae los cuatro números. El quinto, la RAM total, falta en las de antes.
export function parseLoad(output) {
  const match = /^rstack-load (\d+) (\d+(?:\.\d+)?) (\d+) (\d+)(?: (\d+))?$/m.exec(String(output ?? ''));
  if (!match) return null;
  const [cores, load, ram, disk] = match.slice(1).map(Number);
  const total = match[5] === undefined ? null : Number(match[5]) / GIB;
  return cores > 0 ? {cores, load, ramGb: ram / GIB, diskGb: disk / GIB, totalGb: total} : null;
}

// "taller=2,galpon=0" → Map. Un nombre que no es candidato se ignora; un número mal escrito, no.
export function parseSessions(text = '') {
  return new Map(text.split(',').filter(Boolean).map(pair => {
    const match = /^([^=\s]+)=(\d+)$/.exec(pair.trim());
    if (!match) throw new Error(`--sessions va como máquina=n,otra=n (recibí "${pair}").`);
    return [match[1], Number(match[2])];
  }));
}

// Las que pueden recibir una sesión, de la menos cargada a la más, y las demás con el motivo.
// `measured` trae null para la que no respondió.
export function rank(machines, {minFree, sessions, measured}) {
  const uncounted = machines.filter(({name, maxSessions}) => maxSessions !== null && !sessions.has(name));
  if (uncounted.length) throw new Error(`Falta contar las sesiones activas de ${uncounted.map(({name}) => name).join(', ')}: pasalas con --sessions, sumando las de todos los Captains.`);
  const available = [];
  const discarded = [];
  for (const {name, maxSessions, minFree: own} of machines) {
    const {ramGb: ram, diskGb: disk} = own ?? minFree;
    const load = measured.get(name);
    const least = ram === 'auto' ? minRamFor(load?.totalGb ?? null) : ram;
    const count = sessions.get(name);
    const reasons = [];
    if (maxSessions !== null && count >= maxSessions) reasons.push(`está en su tope: ${count} de ${maxSessions} sesiones`);
    if (!load) reasons.push('no respondió la medición');
    if (load && least !== null && load.ramGb < least) reasons.push(`le quedan ${round(load.ramGb)} GB de RAM y el mínimo es ${least}`);
    if (load && disk !== null && load.diskGb < disk) reasons.push(`le quedan ${round(load.diskGb)} GB de disco y el mínimo es ${disk}`);
    if (reasons.length) discarded.push({name, reasons});
    else available.push({name, loadPerCore: load.load / load.cores, cores: load.cores, ramGb: round(load.ramGb), diskGb: round(load.diskGb), sessions: count ?? null, maxSessions});
  }
  available.sort((a, b) => a.loadPerCore - b.loadPerCore);
  return {available: available.map(machine => ({...machine, loadPerCore: round(machine.loadPerCore)})), discarded};
}

const measure = name => new Promise(resolve => {
  const child = execFile('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', name, 'sh -s'], {timeout: 30_000}, (error, stdout) => resolve(error ? null : parseLoad(stdout)));
  child.stdin.on('error', () => {});
  child.stdin.end(PROBE);
});

async function main() {
  let values;
  let sessions;
  const given = new Map();
  try {
    ({values} = parseArgs({
      options: {
        probe: {type: 'boolean', default: false},
        role: {type: 'string'},
        repo: {type: 'string'},
        complexity: {type: 'string'},
        worker: {type: 'string'},
        sessions: {type: 'string'},
        result: {type: 'string', multiple: true},
      },
    }));
    if (values.probe) return process.stdout.write(PROBE);
    if (!['worker', 'verifier'].includes(values.role)) throw new Error('Usá --role worker o --role verifier, o --probe.');
    sessions = parseSessions(values.sessions);
    for (const result of values.result ?? []) {
      const [name, ...output] = result.split('=');
      const load = parseLoad(output.join('='));
      if (!load) throw new Error(`--result va como 'máquina=rstack-load …', con la línea que imprime --probe (recibí "${result}").`);
      given.set(name, load);
    }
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

  const {role, repo, complexity, worker} = values;
  let ranked;
  try {
    const machines = candidates(config, {role, repo, complexity, worker});
    // Antes de medir: un conteo que falta es un error del comando, no de la máquina.
    rank(machines, {minFree: config.minFree, sessions, measured: new Map()});
    const measured = new Map(await Promise.all(machines.map(async ({name}) => [name, given.get(name) ?? await measure(name)])));
    ranked = rank(machines, {minFree: config.minFree, sessions, measured});
  } catch (error) {
    exit(2, error.message);
  }
  console.log(JSON.stringify({role, repo, complexity, worker, ...ranked}, null, 2));
  if (!ranked.available.length) process.exitCode = 3;
}

function exit(code, message) {
  console.error(message);
  process.exit(code);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
