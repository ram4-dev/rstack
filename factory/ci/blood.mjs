#!/usr/bin/env node
// El compilador fijado y la batería de la factory. El CI y las sesiones corren lo mismo.
//
//   node factory/ci/blood.mjs instalar    # baja Blood y las dependencias
//   node factory/ci/blood.mjs verificar   # toda la batería; no usa la red
//   node factory/ci/blood.mjs formal      # solo la exploración de los modelos; no usa la red
//   node factory/ci/blood.mjs actualizar  # después de cambiar la versión fijada: instala y rehace package.lock
//
// Blood queda en ~/.cache/rstack-blood, o en RSTACK_BLOOD_DIR: no toca el Blood ni el PATH de la máquina.
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, relative} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FACTORY = join(ROOT, 'factory');
const PIN = JSON.parse(readFileSync(new URL('blood.json', import.meta.url), 'utf8'));

export const platformOf = (os, arch) =>
  `${{darwin: 'macos'}[os] ?? os}-${{x64: 'x86_64'}[arch] ?? arch}`;

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function fetchTo(url, file) {
  const response = await fetch(url, {signal: AbortSignal.timeout(10 * 60_000)});
  if (!response.ok) throw new Error(`${url} contestó ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
}

/** Deja instalado el compilador de `pin` y devuelve su ruta. El hash del archivo se comprueba siempre, también si salió de la caché. */
export async function install({pin, platform, dir, download = fetchTo, log = console.log}) {
  const expected = pin.sha256[platform];
  if (!expected) throw new Error(`blood.json no fija un SHA-256 de Blood ${pin.version} para ${platform}.`);
  const name = `blood-${pin.version}-${platform}`;
  const archive = join(dir, 'archives', `${name}.tar.gz`);
  const home = join(dir, `${name}-${expected.slice(0, 16)}`);
  mkdirSync(join(dir, 'archives'), {recursive: true});
  const work = mkdtempSync(join(dir, 'tmp-'));
  try {
    if (existsSync(archive) && await sha256(archive) !== expected) {
      log(`${name}: el archivo de la caché no tiene el SHA-256 fijado; se baja de nuevo.`);
      rmSync(archive);
    }
    if (!existsSync(archive)) {
      const fresh = join(work, 'archive');
      await download(`https://github.com/${pin.repo}/releases/download/v${pin.version}/${name}.tar.gz`, fresh);
      const actual = await sha256(fresh);
      if (actual !== expected) throw new Error(`${name}: el SHA-256 no es el fijado.\n  fijado: ${expected}\n  bajado: ${actual}`);
      renameSync(fresh, archive);
    }
    if (!existsSync(home)) {
      const unpacked = join(work, 'blood');
      mkdirSync(unpacked);
      execFileSync('tar', ['-xzf', archive, '-C', unpacked]);
      const says = execFileSync(join(unpacked, 'blood'), ['--version'], {encoding: 'utf8', env: cleanEnv(process.env)}).trim();
      if (!says.startsWith(`blood ${pin.version} `)) throw new Error(`${name}: el binario dice «${says}».`);
      try {
        renameSync(unpacked, home);
      } catch (error) {
        if (!existsSync(home)) throw error; // otra sesión lo instaló mientras tanto
      }
    }
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
  return join(home, 'blood');
}

/** El entorno sin las BLOOD_* de la máquina, que cambian el compilador, `std` o la caché de resultados. */
export function cleanEnv(env) {
  const kept = Object.entries(env).filter(([key]) => !key.startsWith('BLOOD_') || ['BLOOD_CACHE_DIR', 'BLOOD_CC', 'BLOOD_JOBS'].includes(key));
  return {...Object.fromEntries(kept), BLOOD_TOOLCHAIN: 'local', BLOOD_NO_VERDICT_CACHE: '1'};
}

/** Por qué la exploración no vale, o null. `blood test` sale con 0 si todas están salteadas. */
export function formalProblem(result) {
  if (result.skipped > 0) return `${result.skipped} exploraciones salteadas: ninguna puede quedar afuera`;
  if (result.refused > 0) return 'Blood no pudo correrla';
  if (result.picked === 0) return 'no hay ninguna exploración con @tag("formal")';
  if (!result.ok || result.passed !== result.picked) return `cerraron ${result.passed} de ${result.picked}`;
  return null;
}

/** Los tests de TypeScript y JavaScript de los adaptadores. Código sin ningún test es un error. */
export function testFiles(root) {
  const files = ['adapters', 'protocol'].filter(dir => existsSync(join(root, dir))).flatMap(dir =>
    readdirSync(join(root, dir), {recursive: true, withFileTypes: true})
      .filter(entry => entry.isFile() && !entry.parentPath.includes('node_modules'))
      .map(entry => relative(root, join(entry.parentPath, entry.name)))
      .filter(file => /\.(ts|mjs|js)$/.test(file)));
  const tests = files.filter(file => /\.test\.(ts|mjs|js)$/.test(file)).sort();
  if (files.length > 0 && tests.length === 0) throw new Error('adapters/ tiene código y ningún *.test.ts.');
  return tests;
}

function battery(bin, only) {
  const env = cleanEnv(process.env);
  const run = (command, args, cwd) => {
    const {status, error} = spawnSync(command, args, {cwd, env, stdio: 'inherit'});
    return error ? error.message : status === 0 ? null : `salió con ${status}`;
  };
  const blood = (...args) => run(bin, ['--frozen', ...args], FACTORY);
  const node = files => run(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', ...files], ROOT);

  const formal = () => {
    const {stdout, stderr, error} = spawnSync(bin, ['--frozen', '--json', 'test', '--tag', 'formal'], {cwd: FACTORY, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024});
    let result;
    try {
      result = JSON.parse(stdout);
    } catch {
      return `Blood no contestó un resultado: ${error?.message ?? (stderr || stdout)}`;
    }
    for (const {name, observation} of result.choices) console.log(`${observation.stop === 'Complete' ? 'cerró' : 'FALLÓ'}  ${name}\n${observation.detail}`.trimEnd());
    for (const {name, why} of [...result.exclusions, ...result.refusals]) console.log(`no corrió  ${name}: ${why}`);
    return formalProblem(result);
  };
  const adapters = () => {
    const files = testFiles(ROOT);
    return files.length > 0 ? node(files) : null;
  };
  const written = ['adapters', 'protocol'].some(dir => existsSync(join(ROOT, dir)));
  const steps = [
    ['Tipos y propiedad', () => blood('check')],
    ['Lint', () => blood('lint')],
    ['Tests de Blood', () => blood('test', '--skip-tag', 'formal')],
    ['Exploración de los modelos', formal],
    ...(written ? [['Tests de los adaptadores', adapters]] : []),
    ['Tests del CI de la factory', () => node(readdirSync(join(FACTORY, 'ci/test')).map(file => join('factory/ci/test', file)))],
  ].filter(([, step]) => !only || step === formal);

  // Corre todo aunque algo falle: un cambio de versión se decide con la batería entera.
  const rows = steps.map(([name, step]) => {
    console.log(`\n== ${name}`);
    let problem;
    try {
      problem = step();
    } catch (error) {
      problem = error.message;
    }
    if (problem) console.log(`FALLA: ${problem}`);
    return {name, problem};
  });
  const platform = platformOf(process.platform, process.arch);
  const table = [
    `Blood ${PIN.version} · ${platform} · SHA-256 \`${PIN.sha256[platform]}\``,
    '',
    '| Control | Resultado |',
    '|---|---|',
    ...rows.map(({name, problem}) => `| ${name} | ${problem ? `**falla**: ${problem.split('\n')[0]}` : 'pasa'} |`),
    ...(written || only ? [] : ['| Tests de los adaptadores | no hay: todavía no existen |']),
  ].join('\n');
  console.log(`\n${table}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
  return rows.every(({problem}) => !problem);
}

async function main([command]) {
  const packages = {instalar: 'fetch', actualizar: 'update'}[command];
  if (!packages && !['verificar', 'formal'].includes(command)) throw new Error('uso: node factory/ci/blood.mjs instalar|verificar|formal|actualizar');
  const dir = process.env.RSTACK_BLOOD_DIR || join(homedir(), '.cache/rstack-blood');
  const options = {pin: PIN, platform: platformOf(process.platform, process.arch), dir};
  if (packages) {
    const bin = await install(options);
    execFileSync(bin, ['pkg', packages], {cwd: FACTORY, env: cleanEnv(process.env), stdio: 'inherit'});
    console.log(bin);
    return;
  }
  const bin = await install({...options, download: async () => {
    throw new Error('Falta el Blood fijado. Corré antes: node factory/ci/blood.mjs instalar');
  }});
  if (!battery(bin, command === 'formal')) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(process.env.GITHUB_ACTIONS ? `::error::${error.message.replaceAll('\n', '%0A')}` : error.message);
    process.exitCode = 1;
  });
}
