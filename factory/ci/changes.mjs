#!/usr/bin/env node
// Dice si una PR toca la factory, y exige que un cambio de versión de Blood vaya solo.
//
//   node factory/ci/changes.mjs <base> <head>   # en el CI, HEAD^1 y HEAD del commit de merge
//
// Escribe `factory=true|false` en GITHUB_OUTPUT. Sale con 1 si la versión viene con otros cambios.
import {execFileSync, spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';

const FACTORY = /^(factory|adapters|protocol)\/|^docs\/issue-workflow\.md$|^\.github\/workflows\/factory\.yml$/;
const PIN = 'factory/ci/blood.json';
// Lo que mueve una versión: el pin, su lock, y lo que obliga a adaptar: código de Blood y quien lee su salida.
const BUMP = /^factory\/(ci\/blood\.(json|mjs)|ci\/test\/blood\.test\.mjs|package\.lock|.*\.blood)$/;

const [base, head] = process.argv.slice(2);
if (!base || !head) {
  console.error('uso: node factory/ci/changes.mjs <base> <head>');
  process.exit(2);
}
const files = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, head], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}).split('\0').filter(Boolean);
const factory = files.some(file => FACTORY.test(file));
console.log(factory ? 'Toca la factory: corre la batería.' : 'No toca la factory: la batería no corre.');
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `factory=${factory}\n`);

const pinned = spawnSync('git', ['cat-file', '-e', `${base}:${PIN}`], {stdio: 'ignore'}).status === 0;
const extra = pinned && files.includes(PIN) ? files.filter(file => !BUMP.test(file)) : [];
if (extra.length > 0) {
  const text = `Un cambio de versión de Blood va en una PR sola. Sacá de esta: ${extra.join(', ')}`;
  console.error(process.env.GITHUB_ACTIONS ? `::error::${text}` : text);
  process.exit(1);
}
