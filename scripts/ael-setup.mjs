#!/usr/bin/env node
// Deja un repo listo para AEL en una corrida: `.ael/`, los firmantes, el hook de Git y el gate de CI.
// Es idempotente: lo que ya está bien no se toca, y lo ajeno no se pisa.
//
//   node scripts/ael-setup.mjs                      # en el repo actual, con tu clave de ~/.ssh/ael_design
//   node scripts/ael-setup.mjs --root ../otro        # en otro repo
//   node scripts/ael-setup.mjs --signer rama=~/.ssh/ael_design.pub --signer captain-tp=./captain-tp.pub
//   node scripts/ael-setup.mjs --generate rama       # crea la privada en ~/.ssh/ael_design
//   node scripts/ael-setup.mjs --generate captain-r4code=~/.ssh/ael_design.r4code
//                                                    # una clave por Captain, cada una con su principal
//   node scripts/ael-setup.mjs --check               # audita sin escribir: sale 1 si falta algo
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';

const ALLOWED = '.rstack/ael/allowed_signers';
const VERIFY = '.rstack/ael/verify.mjs';
const WORKFLOW = '.github/workflows/ael.yml';
const DEFAULT_PUBLIC = join(homedir(), '.ssh/ael_design.pub');

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = name => {
  const index = args.indexOf(`--${name}`);
  return index < 0 ? undefined : args[index + 1];
};
const all = name => args.reduce((out, arg, index) => (arg === `--${name}` && args[index + 1] ? [...out, args[index + 1]] : out), []);

const root = resolve(value('root') ?? process.cwd());
const audit = flag('--check');
const dry = audit || flag('--dry-run');
const done = [];
const problems = [];
const write = (path, content) => {
  if (dry) return;
  mkdirSync(dirname(join(root, path)), {recursive: true});
  writeFileSync(join(root, path), content);
};
const shown = path => path.replace(homedir(), '~');
const skip = message => done.push(`= ${message}`);
const did = message => done.push(`+ ${message}`);
const missing = message => {
  problems.push(message);
  done.push(`- ${message}`);
};
const git = (...rest) => {
  try {
    return execFileSync('git', ['-C', root, ...rest], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
  } catch {
    return null;
  }
};
const works = (command, rest) => {
  try {
    execFileSync(command, rest, {stdio: 'ignore'});
    return true;
  } catch {
    return false;
  }
};

if (!git('rev-parse', '--is-inside-work-tree')) {
  console.error(`\`${root}\` no es un repo git: AEL compara \`.ael/\` contra una base y lo necesita.`);
  process.exit(2);
}
if (!works('ael', ['--version'])) {
  console.error('Falta el CLI de AEL: `npm i -g @0xff-ai/ael`, y volvé a correr esto.');
  process.exit(2);
}
skip(`repo y \`ael\` ${execFileSync('ael', ['--version'], {encoding: 'utf8'}).trim()}`);

if (existsSync(join(root, '.ael/kcl.mod'))) skip('`.ael/` ya existe');
else if (dry) missing('Falta `.ael/`: corré sin --check para crearlo.');
else {
  try {
    execFileSync('ael', ['setup', '--yes', '--skills', 'none', '--no-serve', '--root', root], {stdio: ['ignore', 'pipe', 'pipe']});
    did('`.ael/` creado con `ael setup`');
  } catch (error) {
    missing(`\`ael setup\` falló: ${String(error.stderr ?? error.message).trim().split('\n').pop()}`);
  }
}

// Firmantes: las públicas viajan en el repo, las privadas no. Sin `--signer`, el default es tu clave.
// `--generate` acepta `principal` o `principal=ruta`, para tener una clave por Captain en su máquina.
const signers = all('signer').map(entry => {
  const [principal, path = ''] = entry.split('=');
  return {principal, path};
});
for (const entry of all('generate')) {
  const [principal, path = ''] = entry.split('=');
  const key = path ? resolve(path.replace(/^~(?=\/)/, homedir())) : join(homedir(), '.ssh/ael_design');
  if (!principal) {
    missing('Un --generate vino sin nombre: usá principal o principal=<ruta>.');
    continue;
  }
  if (existsSync(`${key}.pub`)) skip(`la clave de \`${principal}\` ya está en ${shown(key)}`);
  else if (dry) missing(`Falta la clave de \`${principal}\` en ${shown(key)}.`);
  else {
    mkdirSync(dirname(key), {recursive: true});
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', principal, '-f', key], {stdio: ['ignore', 'ignore', 'inherit']});
    did(`clave de \`${principal}\` en ${shown(key)}: ponele una passphrase con \`ssh-keygen -p -f ${shown(key)}\``);
  }
  signers.push({principal, path: `${key}.pub`});
}
if (!signers.length && !existsSync(join(root, ALLOWED))) signers.push({principal: 'rama', path: ''});

const lines = existsSync(join(root, ALLOWED))
  ? readFileSync(join(root, ALLOWED), 'utf8').split('\n').filter(line => line.trim() && !line.startsWith('#'))
  : [];
for (const {principal, path} of signers) {
  if (!principal) {
    missing('Un --signer vino sin nombre: usá principal=<ruta.pub>.');
    continue;
  }
  if (lines.some(line => line.split(/\s+/)[0] === principal)) {
    skip(`\`${principal}\` ya está en ${ALLOWED}`);
    continue;
  }
  const source = path ? resolve(path.replace(/^~(?=\/)/, homedir())) : DEFAULT_PUBLIC;
  if (!existsSync(source)) {
    missing(`Falta la pública de \`${principal}\` en ${shown(source)}: pasá --signer ${principal}=<ruta.pub>.`);
    continue;
  }
  const key = readFileSync(source, 'utf8').trim().split(/\s+/).slice(0, 2).join(' ');
  if (!/^(ssh-|ecdsa-|sk-)/.test(key.split(' ')[0] ?? '')) {
    missing(`\`${shown(source)}\` no es una clave pública de SSH.`);
    continue;
  }
  lines.push(`${principal} ${key}`);
  if (dry) missing(`\`${principal}\` falta en ${ALLOWED}.`);
  else did(`\`${principal}\` agregado a ${ALLOWED}`);
}
if (!lines.length) missing(`Nadie puede firmar: ${ALLOWED} quedaría vacío.`);
else if (!dry) write(ALLOWED, `${lines.join('\n')}\n`);

const hookPath = join(root, '.git/hooks/pre-commit');
if (existsSync(hookPath) && readFileSync(hookPath, 'utf8').includes('ael')) skip('el hook de Git ya está');
else if (dry) missing('Falta el pre-commit de AEL.');
else if (works('ael', ['hook', 'install', 'git-pre-commit', '--root', root])) did('pre-commit instalado');
else missing('No pude instalar el pre-commit: corré `ael hook install git-pre-commit`.');

// Lo que escribió este setup lleva MARCA: si existe y coincide, no se toca; si tiene la marca y otra
// versión de rstack la mejoró, se actualiza; si no tiene la marca, es de otro y no se pisa.
const MARCA = 'Generado por rstack (scripts/ael-setup.mjs)';
// Versiones anteriores de rstack no marcaban lo que escribían. El gate viejo se reconoce por sus
// pasos, así un repo que ya lo tiene se actualiza sin que nadie edite el archivo a mano.
function ours(current, file) {
  if (file === WORKFLOW) return current.includes('GITHUB_STEP_SUMMARY') && current.includes('--fail-on-breaking') && current.includes('ael check --yes --strict');
  return current.includes("const RECEIPT = '.rstack/ael/accept.json'") && current.includes("const NAMESPACE = 'rstack-ael'");
}

function generated(file, source, absent, created) {
  if (!existsSync(join(root, file))) {
    if (dry) return missing(absent);
    write(file, source);
    return did(created);
  }
  const current = readFileSync(join(root, file), 'utf8');
  if (current === source) return skip(`${file} ya está en la versión de este rstack`);
  if (!current.includes(MARCA) && !ours(current, file)) return skip(`${file} ya existe y no lo escribió rstack: no se pisa`);
  if (dry) return missing(`${file} es de una versión anterior de rstack: corré el setup para actualizarlo.`);
  write(file, source);
  did(`${file} actualizado`);
}
generated(WORKFLOW, workflow(), `Falta el gate de CI en ${WORKFLOW}.`, `gate de CI en ${WORKFLOW}`);
generated(VERIFY, verifySource(), `Falta ${VERIFY}.`, `${VERIFY} escrito`);

const PROFILE = 'docs/issue-workflow.md';
const profile = existsSync(join(root, PROFILE)) ? readFileSync(join(root, PROFILE), 'utf8') : '';
const outside = [
  ...(/^\|\s*`?chat de diseño`?\s*\|/m.test(profile) ? [] : [`El perfil (${PROFILE}) no declara \`chat de diseño\`: sin eso, un issue que pasa por diseño no tiene dónde discutirse.`]),
  'El Architect del proyecto lo crea el Captain si todavía no existe (README de rstack → Poner un repo en marcha).',
];

console.log('');
for (const line of done) console.log(`${dry && !audit ? '(seco) ' : ''}${line}`);
console.log(`\nFuera de estos archivos:\n${outside.map(line => `  - ${line}`).join('\n')}`);
if (problems.length) {
  console.error(`\n${problems.length} cosa(s) por resolver:\n${problems.map(problem => `  - ${problem}`).join('\n')}`);
  process.exit(1);
}
console.log(
  audit
    ? '\nTodo en orden.'
    : `\nRepo listo. Cada cambio de \`.ael/\` lo firma el Captain o el dueño desde su máquina (rstack: \`node hooks/ael-accept.mjs sign --base origin/main\`), y el recibo se commitea con el cambio: ver skills/issue-worker/diseno.md.`,
);

function workflow() {
  return `# ${MARCA}: no lo edites a mano, se actualiza solo al correr el setup.
name: AEL

on:
  pull_request:
  push:
    branches: [main]

jobs:
  spec:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm i -g @0xff-ai/ael@0.2.0
      - name: Base de comparación
        id: base
        run: |
          if [ -n "\$GITHUB_BASE_REF" ]; then REF="origin/\$GITHUB_BASE_REF"; else REF="HEAD^"; fi
          TARGET="$(git merge-base "\$REF" HEAD)" || exit 1
          echo "target=\$TARGET" >> "\$GITHUB_OUTPUT"
          if git cat-file -e "\$TARGET:.ael/kcl.mod" 2>/dev/null; then echo "adopts=false" >> "\$GITHUB_OUTPUT"; else echo "adopts=true" >> "\$GITHUB_OUTPUT"; fi
      - name: La aceptación del spec cierra
        run: |
          # El verificador sale de la base, no del PR: un PR no puede editar el que lo juzga.
          TARGET="\${{ steps.base.outputs.target }}"
          if git cat-file -e "\$TARGET:${VERIFY}" 2>/dev/null; then
            CHECKS="\$(mktemp -d)"
            git show "\$TARGET:${VERIFY}" > "\$CHECKS/verify.mjs"
            node "\$CHECKS/verify.mjs" --base "\$TARGET"
          else
            node ${VERIFY} --base "\$TARGET"
          fi
      - name: El código respeta .ael/
        if: steps.base.outputs.adopts != 'true'
        run: ael check --yes --strict --base "\${{ steps.base.outputs.target }}"
      - name: Qué cambió en el diseño
        if: steps.base.outputs.adopts != 'true'
        run: |
          TARGET="\${{ steps.base.outputs.target }}"
          set +e
          ael diff --base "\$TARGET" HEAD --fail-on-breaking >> "\$GITHUB_STEP_SUMMARY"
          STATUS=\$?
          set -e
          if [ "\$STATUS" -eq 0 ]; then exit 0; fi
          # Un cambio que rompe el spec no bloquea cuando la aceptación firmada lo cubre: el paso
          # anterior ya verificó el recibo contra allowed_signers y contra este mismo .ael/.
          if [ "\$STATUS" -ne 1 ]; then exit "\$STATUS"; fi
          echo "" >> "\$GITHUB_STEP_SUMMARY"
          echo "El cambio rompe el spec y la aceptación firmada lo cubre: no bloquea. Revisalo arriba; el diff completo del diseño va abajo." >> "\$GITHUB_STEP_SUMMARY"
          echo "" >> "\$GITHUB_STEP_SUMMARY"
          ael diff --base "\$TARGET" HEAD >> "\$GITHUB_STEP_SUMMARY"
      - name: Este PR adopta .ael/
        if: steps.base.outputs.adopts == 'true'
        run: |
          echo "La base todavía no tiene .ael/: este PR lo adopta, así que no hay diseño previo que romper ni deriva que medir." >> "\$GITHUB_STEP_SUMMARY"
          ael check --yes --strict
`;
}

// Vive en el repo para que el gate siga en pie aunque rstack no esté instalado en el runner. El cuerpo
// está en scripts/ael-verify.mjs; acá se le pone la marca y el encabezado.
function verifySource() {
  const body = readFileSync(new URL('./ael-verify.mjs', import.meta.url), 'utf8').split('\n').slice(1).join('\n');
  return `#!/usr/bin/env node\n// ${MARCA}: no lo edites a mano, se actualiza solo al correr el setup.\n${body}`;
}
