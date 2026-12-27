#!/usr/bin/env node
// Decide si una PR toca UI web, mirando los archivos del diff. No lo decide un agente.
//
//   node scripts/ui-audit.mjs --base origin/main --head <sha>
//   node scripts/ui-audit.mjs --base origin/main --head <sha> --modo frena --rutas "src/ui/**,*.mdx"
//   node scripts/ui-audit.mjs --check
//
// La clave `auditoría de UI` del perfil llega por `--modo` (aviso, frena o no) y `--rutas`.
// Sale 0 con JSON en stdout, o distinto de 0 con el error en stderr y nada en stdout.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CONFIG = resolve(ROOT, 'config/ui-audit.json');

export const MODES = ['aviso', 'frena', 'no'];
export const UI_EXTENSIONS = ['.tsx', '.jsx', '.vue', '.svelte', '.css', '.scss', '.html'];
const REPO = /^[\w.-]+\/[\w.-]+$/;
const SHA = /^[0-9a-f]{40}$/i;
const TEST_SEGMENTS = new Set(['__tests__', '__test__', 'test', 'tests', 'spec', 'specs', 'e2e', 'cypress', 'playwright']);
const GENERATED_SEGMENTS = new Set([
  'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.svelte-kit',
  '.output', '.cache', '.turbo', 'vendor', 'generated', '__generated__',
]);
const IGNORED_SEGMENTS = new Set([...TEST_SEGMENTS, ...GENERATED_SEGMENTS]);
const WORKSPACE_CONTAINERS = new Set(['packages', 'apps', 'libs', 'services', 'modules']);
const ALWAYS_IGNORED = new Set(['node_modules', '__tests__', '__test__', 'generated', '__generated__']);
const TEST_FILE = /(^|\.)(test|spec)\.[^.]+$/i;
const GENERATED_FILE = /\.(min|generated)\.[^.]+$/i;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Del texto a las fuentes fijadas, o un error con todos los problemas juntos.
export function parseAuditConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`no es JSON: ${error.message}`);
  }
  const problems = [];
  if (!isObject(raw)) throw new Error('tiene que ser un objeto');
  for (const key of Object.keys(raw)) {
    if (key !== 'sources') problems.push(`no conozco la clave "${key}" (va: sources)`);
  }
  if (!Array.isArray(raw.sources) || !raw.sources.length) {
    problems.push('sources: tiene que ser una lista con al menos una fuente');
  }
  const sources = [];
  for (const [index, source] of (Array.isArray(raw.sources) ? raw.sources : []).entries()) {
    const where = `sources[${index}]`;
    if (!isObject(source)) {
      problems.push(`${where}: tiene que ser un objeto`);
      continue;
    }
    for (const key of Object.keys(source)) {
      if (!['repo', 'commit', 'paths'].includes(key)) problems.push(`${where}: no conozco la clave "${key}" (van: repo, commit, paths)`);
    }
    const {repo, commit, paths} = source;
    if (typeof repo !== 'string' || !REPO.test(repo)) problems.push(`${where}.repo: tiene que ser owner/nombre`);
    if (typeof commit !== 'string' || !SHA.test(commit)) problems.push(`${where}.commit: tiene que ser un SHA de 40 caracteres`);
    if (!Array.isArray(paths) || !paths.length) problems.push(`${where}.paths: tiene que ser una lista con al menos una ruta`);
    else {
      for (const path of paths) {
        if (typeof path !== 'string' || !path.trim()) problems.push(`${where}.paths: cada ruta tiene que ser un texto no vacío`);
        else if (path.startsWith('/') || path.split('/').includes('..')) problems.push(`${where}.paths: "${path}" tiene que ser una ruta relativa dentro del repo`);
      }
    }
    if (typeof repo === 'string' && typeof commit === 'string' && Array.isArray(paths)) {
      sources.push({repo, commit, paths: paths.map(path => path.replace(/\/+$/, ''))});
    }
  }
  if (problems.length) throw new Error(problems.map(problem => `  - ${problem}`).join('\n'));
  return {sources};
}

export function loadAuditConfig(path = DEFAULT_CONFIG) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(`No pude leer ${path}: ${error.code === 'ENOENT' ? 'no existe' : error.message}.`);
  }
  try {
    return parseAuditConfig(text);
  } catch (error) {
    throw new Error(`${path} no es válido:\n${error.message}`);
  }
}

const normalize = path => path.replace(/\\/g, '/');

export function isTestOrGenerated(file) {
  const path = normalize(file);
  const segments = path.split('/');
  const dirs = segments.slice(0, -1).map(segment => segment.toLowerCase());
  const base = segments.at(-1) ?? '';
  if (TEST_FILE.test(base) || GENERATED_FILE.test(base) || /\.d\.ts$/i.test(base)) return true;
  if (dirs.some(segment => ALWAYS_IGNORED.has(segment))) return true;
  if (dirs.length && IGNORED_SEGMENTS.has(dirs[0])) return true;
  const inWorkspacePackage = WORKSPACE_CONTAINERS.has(dirs[0] ?? '') && dirs.length > 2;
  if (inWorkspacePackage && (IGNORED_SEGMENTS.has(dirs[1]) || dirs.slice(2).some(segment => IGNORED_SEGMENTS.has(segment)))) return true;
  return false;
}

function globToRegExp(glob) {
  let out = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    if (char === '*') {
      if (glob[index + 1] === '*') {
        while (glob[index + 1] === '*') index++;
        if (glob[index + 1] === '/') {
          index++;
          out += '(?:.*/)?';
        } else out += '.*';
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

export function matchesOwnPath(file, patterns) {
  const path = normalize(file);
  const lowerPath = path.toLowerCase();
  const base = path.split('/').at(-1) ?? '';
  const lowerBase = base.toLowerCase();
  return patterns.some(rawPattern => {
    const pattern = normalize(String(rawPattern)).trim().replace(/^\.\//, '').replace(/\/+$/, '');
    if (!pattern) return false;
    const lowerPattern = pattern.toLowerCase();
    if (/[*?]/.test(pattern)) {
      const regex = globToRegExp(pattern);
      return regex.test(path) || (!pattern.includes('/') && regex.test(base));
    }
    if (lowerPath === lowerPattern || lowerPath.startsWith(`${lowerPattern}/`)) return true;
    if (pattern.startsWith('.') && !pattern.includes('/') && lowerPath.endsWith(lowerPattern)) return true;
    return lowerBase === lowerPattern;
  });
}

export function isUiFile(file, ownPaths = []) {
  const path = normalize(file);
  if (matchesOwnPath(path, ownPaths)) return true;
  if (isTestOrGenerated(path)) return false;
  const lower = path.toLowerCase();
  return UI_EXTENSIONS.some(extension => lower.endsWith(extension));
}

export function changedPaths({base, head, cwd = process.cwd()}) {
  const resolve = (ref, label) => {
    if (typeof ref !== 'string' || !ref.trim()) throw new Error(`Falta ${label}.`);
    try {
      return execFileSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], {
        cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch {
      throw new Error(`La ref ${label} "${ref}" no existe o no es un commit.`);
    }
  };
  const baseSha = resolve(base, 'base');
  const headSha = resolve(head, 'head');
  let output;
  try {
    output = execFileSync('git', ['diff', '-z', '--name-status', '--find-renames', '--find-copies', `${baseSha}...${headSha}`], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = String(error.stderr ?? '').trim() || error.message;
    throw new Error(`No pude comparar ${base} con ${head}: ${detail}`);
  }
  const tokens = output.split('\0');
  const paths = [];
  for (let index = 0; index < tokens.length;) {
    const status = tokens[index++];
    if (!status) continue;
    const code = status[0];
    if (code === 'R' || code === 'C') {
      paths.push(tokens[index++], tokens[index++]);
    } else {
      paths.push(tokens[index++]);
    }
  }
  const unique = [...new Set(paths.filter(Boolean).map(normalize))].sort();
  return {baseSha, headSha, paths: unique};
}

export function audit({base, head, modo = 'aviso', rutas = [], cwd = process.cwd()} = {}) {
  if (!MODES.includes(modo)) throw new Error(`El modo es ${MODES.join(', ')}.`);
  const {baseSha, headSha, paths} = changedPaths({base, head, cwd});
  const files = paths.filter(path => isUiFile(path, rutas));
  const tocaUI = modo !== 'no' && files.length > 0;
  const motivo = modo === 'no'
    ? 'la clave auditoría de UI es no'
    : files.length
      ? `${files.length} archivo(s) de UI en el diff`
      : 'el diff no toca archivos de UI';
  return {
    base: baseSha,
    head: headSha,
    modo,
    tocaUI,
    archivos: tocaUI ? files : [],
    motivo,
  };
}

function main() {
  let values;
  try {
    ({values} = parseArgs({
      options: {
        check: {type: 'boolean', default: false},
        base: {type: 'string'},
        head: {type: 'string'},
        modo: {type: 'string', default: 'aviso'},
        rutas: {type: 'string', multiple: true},
        config: {type: 'string'},
        repo: {type: 'string'},
      },
    }));
    if (values.check && (values.base || values.head)) throw new Error('Usá --check, o --base y --head.');
    if (!values.check && (!values.base || !values.head)) throw new Error('Faltan --base y --head, o usá --check.');
  } catch (error) {
    exit(2, error.message);
  }

  const configPath = values.config ? resolve(values.config) : DEFAULT_CONFIG;
  let config;
  try {
    config = loadAuditConfig(configPath);
  } catch (error) {
    exit(2, error.message);
  }
  if (values.check) {
    console.log(`ok    ${configPath}: ${config.sources.length} fuente(s)`);
    return;
  }

  try {
    const rutas = (values.rutas ?? []).flatMap(value => value.split(',')).map(value => value.trim()).filter(Boolean);
    const result = audit({base: values.base, head: values.head, modo: values.modo, rutas, cwd: values.repo ? resolve(values.repo) : process.cwd()});
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    exit(2, error.message);
  }
}

function exit(code, message) {
  console.error(`ui-audit: ${message}`);
  process.exit(code);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
