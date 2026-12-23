#!/usr/bin/env node
// Publica una versión de rstack. El camino normal es un PR desde `release/`, que es lo único que
// dispara el workflow Release; este script arma ese PR y, con --merge, lo mergea.
//
//   node scripts/release.mjs              # sube un patch, crea release/vX.Y.Z y abre el PR
//   node scripts/release.mjs --minor      # lo mismo, subiendo un minor
//   node scripts/release.mjs --merge      # además espera el check `test`, mergea el PR, y ahí el CI publica
//   node scripts/release.mjs --tag-only   # lo que corre el CI: taggea HEAD y mueve el canal
//   node scripts/release.mjs --dry-run
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const PLUGIN = join(ROOT, '.claude-plugin/plugin.json');
const CHANNEL = process.env.RSTACK_CHANNEL ?? 'vps-live';
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const dryRun = flag('--dry-run');
const tagOnly = flag('--tag-only');
const merge = flag('--merge');
const kind = flag('--major') ? '--major' : flag('--minor') ? '--minor' : '--patch';

const git = (...rest) => execFileSync('git', rest, {cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
const say = message => console.log(message);
const tag = version => `v${version}`;
const version = () => JSON.parse(readFileSync(PLUGIN, 'utf8')).version;

const exists = name => {
  try {
    git('rev-parse', '--verify', `refs/tags/${name}`);
    return true;
  } catch {
    return false;
  }
};

const next = (current, how) => {
  const [major, minor, patch] = current.split('.').map(Number);
  if (how === '--major') return `${major + 1}.0.0`;
  if (how === '--minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

const moveChannel = head => {
  let lease = '';
  try {
    lease = git('rev-parse', `refs/remotes/origin/${CHANNEL}`);
  } catch {}
  if (lease === head) {
    say(`canal ${CHANNEL} ya apunta a ${head.slice(0, 7)}`);
    return;
  }
  git('push', `--force-with-lease=${CHANNEL}:${lease}`, 'origin', `HEAD:${CHANNEL}`);
  say(`canal ${CHANNEL} movido a ${head.slice(0, 7)}`);
};

git('fetch', '--tags', '--force', 'origin');

if (tagOnly) {
  const current = version();
  const head = git('rev-parse', 'HEAD');
  if (!exists(tag(current))) {
    if (dryRun) {
      say(`[dry-run] taggearía ${tag(current)} en ${head.slice(0, 7)}`);
      process.exit(0);
    }
    git('tag', '-a', tag(current), '-m', tag(current));
    git('push', 'origin', tag(current));
    say(`tag ${tag(current)} publicado en ${head.slice(0, 7)}`);
  } else if (git('rev-parse', `${tag(current)}^{commit}`) !== head) {
    console.error(`${tag(current)} ya existe en otro commit: la rama release/ tiene que subir la versión de plugin.json.`);
    process.exit(1);
  } else {
    say(`${tag(current)} ya estaba publicado en ${head.slice(0, 7)}`);
  }
  if (!dryRun) moveChannel(head);
  process.exit(0);
}

const target = next(version(), kind);
const branch = `release/${tag(target)}`;

if (exists(tag(target))) {
  console.error(`${tag(target)} ya existe. Probá con otra versión o revisá los tags.`);
  process.exit(1);
}

if (dryRun) {
  say(`[dry-run] rama ${branch}, bump ${version()} -> ${target}, PR${merge ? ' y merge' : ''}`);
  process.exit(0);
}

if (git('status', '--porcelain')) {
  console.error('El árbol tiene cambios sin commitear: commitealos o guardalos antes de publicar.');
  process.exit(1);
}

git('switch', '-c', branch);
const manifest = JSON.parse(readFileSync(PLUGIN, 'utf8'));
manifest.version = target;
writeFileSync(PLUGIN, `${JSON.stringify(manifest, null, 2)}\n`);
git('add', '.claude-plugin/plugin.json');
git('commit', '-m', `chore(release): ${tag(target)}`);
git('push', '-u', 'origin', branch);
say(`rama ${branch} pusheada con ${tag(target)}`);

const hasGh = (() => {
  try {
    execFileSync('gh', ['--version'], {stdio: 'ignore'});
    return true;
  } catch {
    return false;
  }
})();

if (!hasGh) {
  say(`Abrí el PR a mano desde ${branch}; el merge dispara el release.`);
  process.exit(0);
}

const body = `Publica ${tag(target)}. El merge dispara el workflow Release, que taggea el HEAD y mueve el canal \`${CHANNEL}\`; las VPS lo toman en su próxima corrida.`;
const url = execFileSync('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', `chore(release): ${tag(target)}`, '--body', body], {
  cwd: ROOT,
  encoding: 'utf8',
}).trim();
say(`PR abierto: ${url}`);

if (merge) {
  // El ruleset de main exige `test`, y el check tarda unos segundos en aparecer en un PR nuevo.
  const checkState = () => {
    try {
      const {statusCheckRollup} = JSON.parse(execFileSync('gh', ['pr', 'view', branch, '--json', 'statusCheckRollup'], {cwd: ROOT, encoding: 'utf8'}));
      const test = statusCheckRollup.find(({name}) => name === 'test');
      return test?.status === 'COMPLETED' ? test.conclusion : null;
    } catch {
      return null;
    }
  };
  say('esperando el check `test`…');
  const deadline = Date.now() + 15 * 60_000;
  let state = checkState();
  while (!state && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10_000));
    state = checkState();
  }
  if (state !== 'SUCCESS') {
    console.error(`No mergeo: \`test\` ${state ? `terminó en ${state}` : 'no terminó en 15 minutos'}. El PR queda abierto: ${url}`);
    process.exit(1);
  }
  execFileSync('gh', ['pr', 'merge', branch, '--squash', '--delete-branch'], {cwd: ROOT, stdio: 'inherit'});
  say('PR mergeado: el CI está publicando');
}
