#!/usr/bin/env node
// Reemplaza prosa por checks: lo que un documento pide y un test puede verificar, vive acá.
//   node scripts/check-docs.mjs        # falla con la lista de problemas
//   node scripts/check-docs.mjs --fix  # no hace nada: esto es read-only a propósito
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const problems = [];
const fail = (file, message) => problems.push(`${file}: ${message}`);
const rel = path => relative(ROOT, path);

const tracked = execFileSync('git', ['ls-files'], {cwd: ROOT, encoding: 'utf8'}).trim().split('\n').filter(Boolean);
const read = (file = '') => readFileSync(join(ROOT, file), 'utf8');

// 1. Cada skill tiene frontmatter con su nombre y una descripción.
for (const dir of readdirSync(join(ROOT, 'skills'), {withFileTypes: true})) {
  if (!dir.isDirectory()) continue;
  const file = `skills/${dir.name}/SKILL.md`;
  if (!existsSync(join(ROOT, file))) {
    fail(file, 'falta SKILL.md');
    continue;
  }
  const text = read(file);
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!frontmatter) {
    fail(file, 'sin frontmatter');
    continue;
  }
  const name = /^name:\s*(.*)$/m.exec(frontmatter[1]);
  const description = /^description:\s*(.*)$/m.exec(frontmatter[1]);
  if (!name) fail(file, 'sin name');
  else if (name[1].trim().replace(/^["']|["']$/g, '') !== dir.name) fail(file, `name "${name[1].trim()}" no coincide con el directorio "${dir.name}"`);
  const body = description?.[1].trim() ?? '';
  if (!description || !(body || /^description:\s*[>|]/.test(frontmatter[1]))) fail(file, 'sin description');
}

// 2. Cada link relativo apunta a algo que existe.
const LINKED = ['README.md', 'NOTICE.md', 'vps', 'agents', 'factory', 'skills', 'docs'];
const walk = path => {
  const full = join(ROOT, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [path];
  return readdirSync(full, {withFileTypes: true}).flatMap(entry => walk(join(path, entry.name)));
};
for (const file of LINKED.flatMap(walk).filter(path => path.endsWith('.md'))) {
  const text = read(file);
  for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const path = target.split('#')[0];
    if (!path) continue;
    if (!existsSync(resolve(ROOT, dirname(file), path))) fail(file, `link roto: ${target}`);
  }
}

// 3. La config de las VPS nombra skills y reglas que existen.
const config = read('vps/rulesync.jsonc');
for (const [, skill] of config.matchAll(/"skills":\s*\[([\s\S]*?)\]/g)) {
  for (const [, name] of skill.matchAll(/"([^"]+)"/g)) {
    if (!existsSync(join(ROOT, 'skills', name, 'SKILL.md'))) fail('vps/rulesync.jsonc', `skill inexistente: ${name}`);
  }
}
for (const [, rulesPath] of config.matchAll(/"rulesPath":\s*"([^"]+)"/g)) {
  if (!existsSync(join(ROOT, rulesPath))) fail('vps/rulesync.jsonc', `rulesPath inexistente: ${rulesPath}`);
}

// 4. Nada de capturas ni carpetas de planes commiteadas: el historial es el archivo.
for (const file of tracked) {
  if (/\.(png|jpe?g|webp|gif)$/i.test(file)) fail(file, 'captura commiteada');
  if (/(^|\/)(plans?|\.plans?)\//.test(file)) fail(file, 'carpeta de planes commiteada');
}

// 5. El lock y el árbol coinciden, y lo que el sync descarta no está en disco.
const lock = JSON.parse(read('pstack.lock.json'));
for (const file of lock.files) if (!existsSync(join(ROOT, file))) fail(file, 'está en pstack.lock.json pero no en disco');
const sync = read('scripts/sync-pstack.mjs');
const drop = [...sync.matchAll(/^\s*(\/\^[^\n]*?\/),?$/gm)].map(([, pattern]) => pattern);
for (const pattern of drop) {
  const regex = new RegExp(pattern.slice(1, -1));
  for (const file of tracked) if (regex.test(file)) fail(file, `el sync lo descarta (${pattern})`);
}

if (problems.length) {
  console.error(`check-docs: ${problems.length} problema(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`check-docs: ${tracked.length} archivos trackeados, nada que reportar`);
