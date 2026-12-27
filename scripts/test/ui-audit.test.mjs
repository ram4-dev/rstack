import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FIRST_LEVEL_IGNORED, audit, compileRoutePatterns, isUiFile, loadAuditConfig, parseAuditConfig} from '../ui-audit.mjs';
import './tmp.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'ui-audit.mjs');
const CONFIG = join(import.meta.dirname, '../../config/ui-audit.json');

function git(cwd, ...args) {
  const result = spawnSync('git', args, {cwd, encoding: 'utf8'});
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function newRepo(initial = {'README.md': 'base\n'}) {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-ui-audit-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFiles(dir, initial);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

function writeFiles(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(join(full, '..'), {recursive: true});
    writeFileSync(full, content);
  }
}

function commit(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

function withDiff(files, initial) {
  const dir = newRepo(initial);
  const base = git(dir, 'rev-parse', 'HEAD');
  writeFiles(dir, files);
  const head = commit(dir, 'cambio');
  return {dir, base, head};
}

const run = (cwd, args) => spawnSync(process.execPath, [SCRIPT, ...args], {cwd, encoding: 'utf8', env: process.env});
const json = result => {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};

test('the pinned config is valid and requires 40-character SHAs', () => {
  const config = loadAuditConfig(CONFIG);
  assert.deepEqual(config.sources.map(source => source.repo), ['jakubkrehel/skills', 'vercel-labs/agent-skills']);
  assert.equal(config.sources[0].commit.length, 40);
  assert.equal(config.sources[1].commit.length, 40);
  assert.ok(config.sources[0].paths.includes('skills/interface-review'));
  assert.ok(config.sources[1].paths.includes('skills/web-design-guidelines'));

  const source = {repo: 'a/b', commit: 'a'.repeat(40), paths: ['skills/x']};
  assert.doesNotThrow(() => parseAuditConfig(JSON.stringify({sources: [source]})));
  for (const commit of ['main', 'abc123', 'a'.repeat(39), 'g'.repeat(40)]) {
    assert.throws(
      () => parseAuditConfig(JSON.stringify({sources: [{...source, commit}]})),
      /commit: tiene que ser un SHA de 40 caracteres/,
      commit,
    );
  }
  assert.throws(() => parseAuditConfig(JSON.stringify({sources: [{...source, repo: 'sin-owner'}]})), /repo: tiene que ser owner\/nombre/);
  for (const repo of ['../b', 'a/..', './b', 'a/.']) {
    assert.throws(() => parseAuditConfig(JSON.stringify({sources: [{...source, repo}]})), /repo: tiene que ser owner\/nombre/, repo);
  }
  assert.throws(
    () => parseAuditConfig(JSON.stringify({sources: [source, {...source, paths: ['skills/y']}]})),
    /repo: "a\/b" está repetida \(ya está en sources\[0\]\)/,
  );
  assert.throws(
    () => parseAuditConfig(JSON.stringify({sources: [source, {...source, repo: 'A/B'}]})),
    /repetida/,
  );
  assert.throws(() => parseAuditConfig(JSON.stringify({sources: [{...source, paths: []}]})), /paths: tiene que ser una lista/);
  assert.throws(() => parseAuditConfig(JSON.stringify({sources: [{...source, paths: ['/abs']}]})), /ruta relativa/);
  assert.throws(() => parseAuditConfig(JSON.stringify({sources: [source], extra: true})), /no conozco la clave "extra"/);
  assert.throws(() => parseAuditConfig('{'), /no es JSON/);
});

test('the CLI checks the config and reports invalid config or refs as errors, never as "no UI"', () => {
  const ok = run(process.cwd(), ['--check']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^ok .*2 fuente\(s\)/);

  const dir = mkdtempSync(join(tmpdir(), 'rstack-ui-audit-config-'));
  const invalid = join(dir, 'ui-audit.json');
  writeFileSync(invalid, JSON.stringify({sources: [{repo: 'a/b', commit: 'main', paths: ['skills/x']}]}));
  const badConfig = run(dir, ['--check', '--config', invalid]);
  assert.notEqual(badConfig.status, 0);
  assert.equal(badConfig.stdout.trim(), '');
  assert.match(badConfig.stderr, /SHA de 40/);

  const {dir: repo, base, head} = withDiff({'src/App.tsx': 'export const App = () => null;\n'});
  const badConfigWithDiff = run(repo, ['--base', base, '--head', head, '--config', invalid]);
  assert.notEqual(badConfigWithDiff.status, 0);
  assert.equal(badConfigWithDiff.stdout.trim(), '');
  assert.match(badConfigWithDiff.stderr, /SHA de 40/);

  for (const [args, label] of [
    [['--base', 'no-existe', '--head', head], 'base'],
    [['--base', base, '--head', 'no-existe'], 'head'],
  ]) {
    const badRef = run(repo, args);
    assert.notEqual(badRef.status, 0);
    assert.equal(badRef.stdout.trim(), '');
    assert.match(badRef.stderr, new RegExp(`La ref ${label}`));
  }
});

test('--check rejects a repo with . or .. segments and repeated sources', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-ui-audit-config-'));
  const source = {repo: 'a/b', commit: 'a'.repeat(40), paths: ['skills/x']};
  const cases = [
    ['punto', {sources: [{...source, repo: '../b'}]}, /sin segmentos \. ni \.\./],
    ['repetida', {sources: [source, {...source, paths: ['skills/y']}]}, /repetida/],
  ];
  for (const [name, config, message] of cases) {
    const path = join(dir, `${name}.json`);
    writeFileSync(path, JSON.stringify(config));
    const result = run(dir, ['--check', '--config', path]);
    assert.equal(result.status, 2, name);
    assert.equal(result.stdout.trim(), '', name);
    assert.match(result.stderr, message, name);
  }
});

test('--repo names a folder that does not exist or is not a git repo', () => {
  const {dir: repo, base, head} = withDiff({'src/App.tsx': 'export const App = () => null;\n'});
  const missing = join(tmpdir(), 'rstack-ui-audit-no-existe');
  const notRepo = mkdtempSync(join(tmpdir(), 'rstack-ui-audit-no-git-'));
  for (const [folder, cause] of [
    [missing, /no existe/],
    [notRepo, /no es un repositorio git/],
  ]) {
    const result = run(repo, ['--base', base, '--head', head, '--repo', folder]);
    assert.equal(result.status, 2, folder);
    assert.equal(result.stdout.trim(), '', folder);
    assert.ok(result.stderr.includes(folder), result.stderr);
    assert.match(result.stderr, cause, folder);
    assert.doesNotMatch(result.stderr, /La ref base/, folder);
  }
});

test('a diff that touches a .tsx or a .css counts as UI, and lists the files', () => {
  for (const file of ['src/App.tsx', 'src/theme.css']) {
    const {dir, base, head} = withDiff({[file]: 'x\n'});
    const result = json(run(dir, ['--base', base, '--head', head]));
    assert.equal(result.tocaUI, true, file);
    assert.equal(result.modo, 'aviso');
    assert.deepEqual(result.archivos, [file]);
    assert.equal(result.base, base);
    assert.equal(result.head, head);
  }
  const all = withDiff({
    'src/a.jsx': 'x\n', 'src/b.vue': 'x\n', 'src/c.svelte': 'x\n', 'src/d.scss': 'x\n', 'src/e.html': 'x\n',
  });
  assert.deepEqual(json(run(all.dir, ['--base', all.base, '--head', all.head])).archivos, [
    'src/a.jsx', 'src/b.vue', 'src/c.svelte', 'src/d.scss', 'src/e.html',
  ]);
});

test('tests, generated files, docs and backend do not count as UI', () => {
  const {dir, base, head} = withDiff({
    'src/App.test.tsx': 'x\n',
    'src/App.spec.jsx': 'x\n',
    'src/__tests__/Button.tsx': 'x\n',
    'tests/page.tsx': 'x\n',
    'dist/theme.css': 'x\n',
    'packages/web/dist/theme.css': 'x\n',
    'packages/web/tests/page.tsx': 'x\n',
    'frontend/src/node_modules/pkg/App.tsx': 'x\n',
    'src/theme.min.css': 'x\n',
    'docs/guia.md': 'x\n',
    'src/server.ts': 'x\n',
  });
  const result = json(run(dir, ['--base', base, '--head', head]));
  assert.equal(result.tocaUI, false);
  assert.deepEqual(result.archivos, []);
  assert.match(result.motivo, /no toca archivos de UI/);
  assert.equal(isUiFile('src/theme.css'), true);
  assert.equal(isUiFile('src/theme.test.css'), false);
});

test('a deleted or renamed UI file also counts', () => {
  const deleted = newRepo({'src/Old.css': 'x\n'});
  const deletedBase = git(deleted, 'rev-parse', 'HEAD');
  rmSync(join(deleted, 'src/Old.css'));
  const deletedHead = commit(deleted, 'borrar');
  const gone = json(run(deleted, ['--base', deletedBase, '--head', deletedHead]));
  assert.equal(gone.tocaUI, true);
  assert.deepEqual(gone.archivos, ['src/Old.css']);

  const renamed = newRepo({'src/Button.tsx': 'export const Button = 1;\n'});
  const renamedBase = git(renamed, 'rev-parse', 'HEAD');
  renameSync(join(renamed, 'src/Button.tsx'), join(renamed, 'src/Button.ts'));
  const renamedHead = commit(renamed, 'renombrar');
  const moved = json(run(renamed, ['--base', renamedBase, '--head', renamedHead]));
  assert.equal(moved.tocaUI, true);
  assert.deepEqual(moved.archivos, ['src/Button.tsx']);

  const intoUi = newRepo({'src/Button.ts': 'export const Button = 1;\n'});
  const intoUiBase = git(intoUi, 'rev-parse', 'HEAD');
  renameSync(join(intoUi, 'src/Button.ts'), join(intoUi, 'src/Button.tsx'));
  const intoUiHead = commit(intoUi, 'a tsx');
  const becameUi = json(run(intoUi, ['--base', intoUiBase, '--head', intoUiHead]));
  assert.equal(becameUi.tocaUI, true);
  assert.deepEqual(becameUi.archivos, ['src/Button.tsx']);
});

test('non-ASCII, quoted and tab file names count as UI', () => {
  const files = {'src/ñandú.tsx': 'x\n', 'src/a"b.css': 'x\n', 'src/tab\tname.css': 'x\n'};
  const {dir, base, head} = withDiff(files);
  const result = json(run(dir, ['--base', base, '--head', head]));
  assert.equal(result.tocaUI, true);
  assert.deepEqual(result.archivos, ['src/a"b.css', 'src/tab\tname.css', 'src/ñandú.tsx']);
});

test('excluded folders table: root, package and frontend, first level and deeper, also through git diff', () => {
  const expected = new Map();
  const expectedNames = [
    'dist', 'build', 'out', 'coverage', 'cache', '.cache', '.next', '.nuxt', '.svelte-kit',
    '.output', '.turbo', 'vendor', 'generated', '__generated__',
    'test', 'tests', 'spec', 'specs', 'e2e', 'cypress', 'playwright',
  ];
  assert.deepEqual([...FIRST_LEVEL_IGNORED].sort(), [...expectedNames].sort());

  for (const name of expectedNames) {
    expected.set(`${name}/file.tsx`, false);
    expected.set(`src/${name}/file.tsx`, true);
    expected.set(`packages/web/${name}/file.tsx`, false);
    expected.set(`packages/web/src/${name}/file.tsx`, true);
    expected.set(`frontend/${name}/file.tsx`, true);
    expected.set(`frontend/src/${name}/file.tsx`, true);
  }
  for (const name of ['node_modules', '__tests__', '__test__']) {
    expected.set(`${name}/file.tsx`, false);
    expected.set(`src/${name}/file.tsx`, false);
    expected.set(`packages/web/${name}/file.tsx`, false);
    expected.set(`packages/web/src/${name}/file.tsx`, false);
    expected.set(`frontend/${name}/file.tsx`, false);
    expected.set(`frontend/src/${name}/file.tsx`, false);
  }
  for (const file of [
    'apps/web/app/coverage/page.tsx',
    'packages/ui/src/components/build/BuildBadge.tsx',
    'apps/web/src/features/test/TestRunner.tsx',
    'app/coverage/page.tsx',
    'src/components/build/BuildBadge.tsx',
    'src/build/Wizard.tsx',
    'src/out/Panel.tsx',
    'app/test/page.tsx',
    'src/test/test-utils.tsx',
    'frontend/src/test/test-utils.tsx',
    'frontend/dist/app.css',
    'client/build/static/main.css',
    'src/my-test.tsx',
    'src/generated/theme.css',
  ]) expected.set(file, true);
  for (const file of [
    'apps/web/coverage/page.tsx',
    'apps/web/tests/page.tsx',
    'packages/web/dist/theme.css',
    'packages/web/tests/page.tsx',
    'packages/web/generated/theme.css',
    'src/App.test.tsx',
    'src/App.spec.jsx',
    'src/__tests__/Button.tsx',
    'frontend/src/App.spec.jsx',
    'packages/web/src/styles.min.css',
    'packages/web/src/schema.generated.tsx',
  ]) expected.set(file, false);

  for (const [file, value] of expected) assert.equal(isUiFile(file), value, file);

  const files = Object.fromEntries([...expected.keys()].map(file => [file, 'x\n']));
  const {dir, base, head} = withDiff(files);
  const result = json(run(dir, ['--base', base, '--head', head]));
  assert.equal(result.tocaUI, true);
  const expectedUi = [...expected].filter(([, value]) => value).map(([file]) => file).sort();
  assert.deepEqual(result.archivos, expectedUi);
});

test('--rutas supports braces, case-insensitive, and explicit exclusions that win over everything', () => {
  assert.equal(isUiFile('app/views/a.erb', ['*.{erb,haml}']), true);
  assert.equal(isUiFile('app/views/a.HAML', ['*.{erb,haml}']), true);
  assert.equal(isUiFile('app/views/a.txt', ['*.{erb,haml}']), false);
  assert.equal(isUiFile('web/a.ERB', ['*.erb']), true);
  assert.equal(isUiFile('frontend/dist/app.css', ['!frontend/dist/**']), false);
  assert.equal(isUiFile('frontend/dist/app.css', ['frontend/dist/**', '!frontend/dist/**']), false);
  assert.equal(isUiFile('tests/visual/snap.png'), false);
  assert.equal(isUiFile('tests/visual/snap.png', ['tests/visual/**']), true);
  assert.equal(isUiFile('src/App.test.tsx', ['src/App.test.tsx']), true);
  assert.equal(isUiFile('src/test/test-utils.tsx', ['!src/test/**']), false);

  const {dir, base, head} = withDiff({
    'frontend/dist/app.css': 'x\n',
    'frontend/src/test/test-utils.tsx': 'x\n',
    'app/views/a.erb': '<h1>Hola</h1>\n',
    'app/views/b.haml': '%h1 Hola\n',
  });
  const filtered = json(run(dir, ['--base', base, '--head', head, '--rutas', '!frontend/dist/**, !frontend/src/test/**, *.{erb,haml}']));
  assert.equal(filtered.tocaUI, true);
  assert.deepEqual(filtered.archivos, ['app/views/a.erb', 'app/views/b.haml']);

  const onlyDist = withDiff({'frontend/dist/app.css': 'x\n'});
  assert.equal(json(run(onlyDist.dir, ['--base', onlyDist.base, '--head', onlyDist.head])).tocaUI, true);
  assert.equal(json(run(onlyDist.dir, ['--base', onlyDist.base, '--head', onlyDist.head, '--rutas', 'frontend/dist/**'])).tocaUI, true);
  assert.equal(json(run(onlyDist.dir, ['--base', onlyDist.base, '--head', onlyDist.head, '--rutas', 'frontend/dist/**, !frontend/dist/**'])).tocaUI, false);
  assert.equal(json(run(onlyDist.dir, ['--base', onlyDist.base, '--head', onlyDist.head, '--rutas', '!frontend/dist/**'])).tocaUI, false);
});

test('unsupported route patterns fail with a nonzero exit code and no JSON', () => {
  for (const pattern of ['*.{erb', '*.{erb,}', 'app/[id]/*.tsx', 'app/views/*.erb|app/views/*.haml', 'app/@(a|b)/*.tsx']) {
    assert.throws(() => compileRoutePatterns([pattern]), /patrón no soportado/);
  }
  const {dir, base, head} = withDiff({'app/views/a.erb': '<h1>Hola</h1>\n'});
  for (const pattern of ['*.{erb', 'app/[id]/*.tsx']) {
    const result = run(dir, ['--base', base, '--head', head, '--rutas', pattern]);
    assert.notEqual(result.status, 0, pattern);
    assert.equal(result.stdout.trim(), '', pattern);
    assert.match(result.stderr, /patrón no soportado/, pattern);
  }
  const emptyDiff = run(dir, ['--base', head, '--head', head, '--rutas', '*.{erb']);
  assert.notEqual(emptyDiff.status, 0);
  assert.equal(emptyDiff.stdout.trim(), '');
});

test('the mode no skips the audit, and custom paths add UI outside the defaults', () => {
  const react = withDiff({'src/App.tsx': 'x\n'});
  const off = json(run(react.dir, ['--base', react.base, '--head', react.head, '--modo', 'no']));
  assert.equal(off.tocaUI, false);
  assert.equal(off.modo, 'no');
  assert.deepEqual(off.archivos, []);
  assert.match(off.motivo, /es no/);

  const custom = withDiff({'web/views/home.erb': '<h1>Hola</h1>\n', 'src/server.ts': 'x\n'});
  const without = json(run(custom.dir, ['--base', custom.base, '--head', custom.head]));
  assert.equal(without.tocaUI, false);
  const withPath = json(run(custom.dir, ['--base', custom.base, '--head', custom.head, '--rutas', 'web/**, *.erb']));
  assert.equal(withPath.tocaUI, true);
  assert.deepEqual(withPath.archivos, ['web/views/home.erb']);
  const withPrefix = json(run(custom.dir, ['--base', custom.base, '--head', custom.head, '--rutas', 'web']));
  assert.equal(withPrefix.tocaUI, true);
  const withMode = json(run(custom.dir, ['--base', custom.base, '--head', custom.head, '--modo', 'frena', '--rutas', '*.erb']));
  assert.equal(withMode.modo, 'frena');
  assert.equal(withMode.tocaUI, true);
  assert.equal(audit({base: custom.base, head: custom.head, modo: 'aviso', rutas: ['web'], cwd: custom.dir}).tocaUI, true);
  assert.throws(() => audit({base: custom.base, head: custom.head, modo: 'otro', cwd: custom.dir}), /El modo es/);
  assert.equal(readFileSync(CONFIG, 'utf8').includes('0c1a63218beb7600046ab5e8b5bd6b6518468a36'), true);
});
