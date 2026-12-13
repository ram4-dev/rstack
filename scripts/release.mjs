#!/usr/bin/env node
// Publica una versión de rstack: taggea el HEAD y mueve el canal vps-live. Idempotente.
//
//   node scripts/release.mjs              # publica la versión de plugin.json (o sube un patch si ya se usó)
//   node scripts/release.mjs --minor      # sube un minor antes de publicar
//   node scripts/release.mjs --major      # sube un major antes de publicar
//   node scripts/release.mjs --dry-run    # muestra qué haría
//
// Lo corre el workflow Release en cada merge a main, así que normalmente no hace falta a mano.
// A mano sirve para publicar sin esperar al CI, o desde una máquina sin Actions.
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const PLUGIN = join(ROOT, '.claude-plugin/plugin.json');
const CHANNEL = process.env.RSTACK_CHANNEL ?? 'vps-live';
const dryRun = process.argv.includes('--dry-run');
const forced = ['--major', '--minor'].find(flag => process.argv.includes(flag));

const git = (...args) => execFileSync('git', args, {cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
const say = message => console.log(message);
const plugin = () => JSON.parse(readFileSync(PLUGIN, 'utf8'));
const tag = version => `v${version}`;

const exists = name => {
  try {
    git('rev-parse', '--verify', `refs/tags/${name}`);
    return true;
  } catch {
    return false;
  }
};

const next = (version, kind) => {
  const [major, minor, patch] = version.split('.').map(Number);
  if (kind === '--major') return `${major + 1}.0.0`;
  if (kind === '--minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

const commitVersion = version => {
  const manifest = plugin();
  manifest.version = version;
  writeFileSync(PLUGIN, `${JSON.stringify(manifest, null, 2)}\n`);
  git('add', '.claude-plugin/plugin.json');
  git('commit', '-m', `chore(release): ${tag(version)}`);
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

let version = plugin().version;
let head = git('rev-parse', 'HEAD');

const publishedHere = exists(tag(version)) && git('rev-parse', `${tag(version)}^{commit}`) === head;
const taken = exists(tag(version));

if (publishedHere && !forced) {
  say(`${tag(version)} ya está publicado en ${head.slice(0, 7)}`);
  if (!dryRun) moveChannel(head);
  process.exit(0);
}

if (!publishedHere && (taken || forced)) {
  version = next(version, forced ?? '--patch');
  say(taken ? `${tag(plugin().version)} ya estaba usado; subiendo a ${tag(version)}` : `subiendo a ${tag(version)}`);
  if (!dryRun) {
    commitVersion(version);
    git('push', 'origin', 'HEAD:main');
    head = git('rev-parse', 'HEAD');
  }
}

if (dryRun) {
  say(`[dry-run] taggearía ${tag(version)} en ${head.slice(0, 7)} y movería ${CHANNEL}`);
  process.exit(0);
}

if (!exists(tag(version))) {
  git('tag', '-a', tag(version), '-m', tag(version));
  git('push', 'origin', tag(version));
  say(`tag ${tag(version)} publicado en ${head.slice(0, 7)}`);
}

moveChannel(head);

const sync = join(process.env.HOME ?? '', '.aiglobal/sync.sh');
if (!process.env.CI && existsSync(sync)) {
  say('sincronizando esta máquina');
  execFileSync('bash', [sync], {stdio: 'inherit', env: {...process.env, RSTACK_CHANNEL: CHANNEL}});
}
