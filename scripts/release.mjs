#!/usr/bin/env node
// Publica rstack. Lo corre el workflow Release en cada push a main; a mano solo muestra qué saldría.
//
//   node scripts/release.mjs                                  # qué saldría ahora; no cambia nada
//   node scripts/release.mjs --publicar [--confirmar vX.Y.Z]  # lo que corre el CI, con RELEASE_KEY
//   node scripts/release.mjs --volver vX.Y.Z                  # devuelve el canal a una versión anterior
//
// La versión sale de los tags y de los commits. El commit de release no va a main: cuelga de él, con el
// tag y el canal, y los dos se mueven en un solo push. Por eso no dispara otra release ni queda a medias.
import {execFileSync} from 'node:child_process';
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = '.claude-plugin/plugin.json';
const CHANNEL = 'vps-live';
// La misma lista de CONTRIBUTING.md: lo que mergea el dueño y nunca un agente.
const ENFORCEMENT = /^(hooks\/|scripts\/(ael-[^/]*|architect-setup|architect|release)\.mjs$|vps\/sync\.sh$|\.github\/workflows\/)/;
const VERSION = /^v(\d+)\.(\d+)\.(\d+)$/;

const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] ?? '' : null);
const confirmed = option('--confirmar');
const back = option('--volver');

const git = (...rest) => execFileSync('git', rest, {cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']}).trim();
const commitOf = ref => git('rev-parse', `${ref}^{commit}`);
const report = text => {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
};
const output = publishes => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publica=${publishes}\n`);
};
const fail = text => {
  report(text);
  if (process.env.GITHUB_ACTIONS) console.log(`::error::${text.split('\n')[0]}`);
  process.exit(1);
};

git('fetch', '--quiet', '--tags', '--force', 'origin', `+refs/heads/${CHANNEL}:refs/remotes/origin/${CHANNEL}`);
const tags = git('tag', '--list', '--sort=-v:refname', 'v*').split('\n').filter(name => VERSION.test(name));
const last = tags[0];
if (!last) fail('No hay ningún tag vX.Y.Z del que partir.');
const channel = commitOf(`refs/remotes/origin/${CHANNEL}`);
const push = (...refs) => git('push', '--atomic', `--force-with-lease=refs/heads/${CHANNEL}:${channel}`, 'origin', ...refs);

if ((confirmed || back) && process.env.GITHUB_ACTIONS && process.env.GITHUB_TRIGGERING_ACTOR !== process.env.GITHUB_REPOSITORY_OWNER) {
  fail('Solo el dueño del repo puede confirmar una versión o volver a una anterior.');
}

if (back !== null) {
  if (!tags.includes(back)) fail(`${back || 'Sin versión'}: no es una versión publicada.`);
  push(`+${commitOf(back)}:refs/heads/${CHANNEL}`);
  report(`El canal \`${CHANNEL}\` volvió a ${back}. No sale nada más hasta que confirmes una versión.`);
  process.exit(0);
}

if (confirmed && tags.includes(confirmed)) {
  report(`${confirmed} ya está publicada: no hay nada que hacer.`);
  process.exit(0);
}

const commits = git('log', '--no-merges', '--reverse', '--format=%s%x1f%b%x1e', `${last}..HEAD`)
  .split('\x1e')
  .map(entry => entry.trim())
  .filter(Boolean)
  .map(entry => {
    const [subject, body = ''] = entry.split('\x1f');
    const [, type = '', bang] = /^(\w+)(?:\([^)]*\))?(!)?:/.exec(subject) ?? [];
    if (bang || /^BREAKING[ -]CHANGE:/m.test(body)) return {subject, level: 'major'};
    if (type === 'feat') return {subject, level: 'minor'};
    if (type === 'fix' || /^revert\b/i.test(subject)) return {subject, level: 'patch'};
    return {subject, level: null};
  });
const has = level => commits.some(commit => commit.level === level);
const level = ['major', 'minor', 'patch'].find(has);

if (commits.length === 0 || (!level && !confirmed)) {
  output(false);
  report(commits.length ? `Nada para publicar solo desde ${last}: los cambios que hay salen con la próxima.` : `Todo lo que hay en main ya salió en ${last}.`);
  process.exit(0);
}

const [major, minor, patch] = VERSION.exec(last).slice(1).map(Number);
const target = {major: `v${major + 1}.0.0`, minor: `v${major}.${minor + 1}.0`}[level] ?? `v${major}.${minor}.${patch + 1}`;

const section = (title, wanted) => {
  const lines = commits.filter(commit => commit.level === wanted).map(commit => `- ${commit.subject}`);
  return lines.length ? `${title}\n\n${lines.join('\n')}` : null;
};
const notes = [section('Cambios incompatibles', 'major'), section('Nuevo', 'minor'), section('Arreglos', 'patch'), section('Otros', null)]
  .filter(Boolean)
  .join('\n\n');

const guarded = git('diff', '--name-only', '--no-renames', '-z', last, 'HEAD').split('\0').filter(path => ENFORCEMENT.test(path));
const reasons = [
  level === 'major' && 'Trae un cambio incompatible.',
  guarded.length && `Cambia archivos que solo mergea el dueño: ${guarded.join(', ')}.`,
  channel !== commitOf(last) && `El canal \`${CHANNEL}\` no está en ${last}: alguien volvió a una versión anterior.`,
].filter(Boolean);

if (confirmed && confirmed !== target) fail(`Confirmaste ${confirmed}, pero la versión que sigue es ${target}.\n\n${notes}`);
if (reasons.length && !confirmed) {
  output(false);
  fail(`${target} espera la confirmación del dueño. No se publicó nada.

${reasons.map(reason => `- ${reason}`).join('\n')}

Para publicarla: \`gh workflow run release.yml -f confirmar=${target}\`

${notes}`);
}

if (!args.includes('--publicar')) {
  output(true);
  report(`Saldría ${target}.\n\n${notes}`);
  process.exit(0);
}

git('switch', '--quiet', '--detach');
const manifest = JSON.parse(readFileSync(join(ROOT, PLUGIN), 'utf8'));
manifest.version = target.slice(1);
writeFileSync(join(ROOT, PLUGIN), `${JSON.stringify(manifest, null, 2)}\n`);
git('commit', '--quiet', '-m', `chore(release): ${target}`, '--', PLUGIN);
git('tag', '-a', '--cleanup=verbatim', target, '-m', `${target}\n\n${notes}\n`);
try {
  push(`refs/tags/${target}`, `+HEAD:refs/heads/${CHANNEL}`);
} catch {
  git('tag', '-d', target);
  fail(`No se pudo publicar ${target}: el tag y el canal quedaron como estaban. Volvé a correr el workflow.`);
}
report(`Publicada ${target}. Las VPS la toman solas en su próxima corrida, cada 15 minutos.\n\n${notes}`);
