import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {resolveModel} from '../model-config.mjs';
import {resolveT3Model, t3ModelSelection} from '../t3-model.mjs';

const cli = fileURLToPath(new URL('../model.mjs', import.meta.url));
const bundled = fileURLToPath(new URL('../../config/models.json', import.meta.url));
const offline = options => resolveModel({configPath: bundled, profile: 'default', ...options});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-model-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('keeps the historical dispatch defaults, including the UI reviewer', () => {
  for (const harness of ['capy', 'pi-roam']) {
    assert.deepEqual(offline({harness, role: 'implementation'}), {model_id: 'custom/deepseek-v4-flash', reasoning_mode: null});
    for (const role of ['verifier', 'ui-auditor', 'architect']) {
      assert.deepEqual(offline({harness, role}), {model_id: 'anthropic/claude-opus-5-5', reasoning_mode: 'high'});
    }
  }
});

const models = {
  haiku: ['anthropic', 'claude-haiku-5-5', ['low', 'medium', 'medium']],
  sonnet: ['anthropic', 'claude-sonnet-5-6', ['medium', 'high', 'high']],
  opus: ['anthropic', 'claude-opus-5-5', ['high', 'high', 'high']],
  'opus-5-6': ['anthropic', 'claude-opus-5-6', ['high', 'high', 'high']],
  fable: ['anthropic', 'claude-fable-5-2', ['high', 'xhigh', 'xhigh']],
  helium: ['google', 'gemini-helium', ['low', 'medium', 'medium']],
  neon: ['google', 'gemini-4-neon', ['xhigh', 'xhigh', 'xhigh']],
  carbon: ['google', 'gemini-4-carbon', ['high', 'high', 'high']],
};
const roleIndex = {implementation: 0, verifier: 1, 'ui-auditor': 1, architect: 2, captain: 2};

test('uses native Claude and Gemini IDs and the platform effort across all roles', () => {
  for (const harness of ['capy', 'pi-roam']) {
    for (const [role, index] of Object.entries(roleIndex)) {
      for (const [profile, [provider, model, efforts]] of Object.entries(models)) {
        const reasoning_mode = harness === 'capy' && ['neon', 'fable'].includes(profile) ? 'high' : efforts[index];
        assert.deepEqual(offline({harness, role, profile}), {model_id: `${provider}/${model}`, reasoning_mode});
      }
    }
  }
});

test('uses per-role choices and host-specific Gemini IDs from a partial user config', t => {
  const configPath = join(fixture(t), 'models.json');
  writeFileSync(configPath, JSON.stringify({
    role_profiles: {implementation: 'helium', verifier: 'neon'},
    profiles: {
      helium: {targets: {'pi-roam': 'google/gemini-helium'}},
      neon: {
        targets: {capy: {model_id: 'custom/neon', reasoning_modes: ['high'], roles: {verifier: 'high'}}},
        roles: {'ui-auditor': null},
      },
    },
  }));
  for (const [harness, role, model_id, reasoning_mode] of [
    ['pi-roam', 'implementation', 'google/gemini-helium', 'low'],
    ['capy', 'verifier', 'custom/neon', 'high'],
    ['capy', 'ui-auditor', 'custom/neon', null],
    ['capy', 'architect', 'anthropic/claude-opus-5-5', 'high'],
  ]) {
    assert.deepEqual(resolveModel({configPath, profile: null, role, harness}), {model_id, reasoning_mode});
  }
  assert.deepEqual(resolveModel({configPath, profile: null, role: 'implementation', harness: 'capy'}), {
    model_id: 'google/gemini-helium', reasoning_mode: 'low',
  });
  assert.deepEqual(resolveModel({configPath, profile: null, role: 'verifier', harness: 'pi-roam'}), {
    model_id: 'google/gemini-4-neon', reasoning_mode: 'xhigh',
  });
});

test('supports explicit advertised IDs and rejects invalid model and effort values', () => {
  const base = {harness: 't3-code', role: 'architect', profile: 'neon'};
  assert.deepEqual(offline({...base, model: 'custom/gemini-4-neon'}), {
    model_id: 'custom/gemini-4-neon', reasoning_mode: null,
  });
  assert.throws(() => offline({...base, reasoning: 'minimal'}), /no admite/);
  assert.deepEqual(offline({...base, model: 'claude-sonnet-5-5', reasoning: 'max'}), {
    model_id: 'claude-sonnet-5-5', reasoning_mode: 'max',
  });
  assert.deepEqual(offline({...base, harness: 'pi-roam', profile: 'helium', reasoning: 'minimal'}), {
    model_id: 'google/gemini-helium', reasoning_mode: 'minimal',
  });
  assert.throws(() => offline({...base, model: '--other'}), /ID de modelo inválido/);
  assert.throws(() => offline({...base, profile: 'toString'}), /desconocido/);
});

const standardLevels = ['low', 'medium', 'high'];
const geminiOptions = [{id: 'thought_level', values: [...standardLevels, 'xhigh'], default: 'high'}];
const claudeOptions = [{id: 'effort', values: [...standardLevels, 'xhigh', 'max'], default: 'medium'}];
const catalog = {
  providers: [
    {providerInstanceId: 'gemini-primary', driverKind: 'antigravity', constraints: [], models: [
      {id: 'gemini-4-neon', options: geminiOptions},
      {id: 'gemini-helium', options: geminiOptions},
      {id: 'gemini-4-carbon', options: [{id: 'thought_level', values: standardLevels}]},
      {id: 'claude-opus-5-5', options: [{id: 'thought_level', values: standardLevels}]},
      {id: 'claude-opus-5-6', options: geminiOptions},
    ]},
    {providerInstanceId: 'claude-primary', driverKind: 'claudeAgent', constraints: [], models:
      Object.values(models).filter(([provider]) => provider === 'anthropic')
        .map(([, id]) => ({id, options: claudeOptions})),
    },
    {providerInstanceId: 'gemini-disabled', driverKind: 'antigravity', constraints: ['Provider instance is disabled.'], models: [
      {id: 'gemini-helium', options: geminiOptions},
    ]},
  ],
};

test('builds native T3 Code payloads for all profiles and roles', () => {
  for (const [role, index] of Object.entries(roleIndex)) {
    for (const [profile, [provider, model, efforts]] of Object.entries(models)) {
      const choice = offline({harness: 't3-code', role, profile});
      const [instanceId, option] = provider === 'anthropic'
        ? ['claude-primary', 'effort'] : ['gemini-primary', 'thought_level'];
      assert.deepEqual(t3ModelSelection(choice, catalog), {instanceId, model, options: {[option]: efforts[index]}});
    }
  }
});

test('keeps Claude on the Claude connection, even when another driver advertises the same ID', () => {
  const opus = offline({harness: 't3-code', role: 'architect', profile: 'opus-5-6'});
  const disabledClaude = {providers: catalog.providers.map(provider => provider.driverKind === 'claudeAgent'
    ? {...provider, constraints: ['Provider instance is disabled.']} : provider)};
  assert.throws(() => t3ModelSelection(opus, disabledClaude), /deshabilitadas.*claude-primary/);
  assert.throws(() => t3ModelSelection(opus, catalog, 'gemini-primary'), /mediante claudeAgent/);
  assert.throws(() => resolveT3Model({
    configPath: bundled, harness: 't3-code', role: 'architect', profile: 'opus-5-6',
  }, catalog, 'gemini-primary'), /mediante claudeAgent/);
  assert.throws(() => offline({harness: 't3-code', role: 'architect', profile: 'carbon', reasoning: 'xhigh'}), /no admite/);
});

const opus = {configPath: bundled, harness: 't3-code', profile: 'opus'};

test('routes every Opus role through Antigravity only on explicit instance selection', () => {
  for (const role of Object.keys(roleIndex)) {
    assert.deepEqual(resolveT3Model({...opus, role}, catalog), {
      instanceId: 'claude-primary', model: 'claude-opus-5-5', options: {effort: 'high'},
    });
    assert.deepEqual(resolveT3Model({...opus, role}, catalog, 'claude-primary'), {
      instanceId: 'claude-primary', model: 'claude-opus-5-5', options: {effort: 'high'},
    });
    assert.deepEqual(resolveT3Model({...opus, role}, catalog, 'gemini-primary'), {
      instanceId: 'gemini-primary', model: 'claude-opus-5-5', options: {thought_level: 'high'},
    });
  }
  const options = {...opus, role: 'verifier'};
  const [antigravity, claude] = catalog.providers;
  assert.throws(() => resolveT3Model(options, {providers: [antigravity]}), /mediante claudeAgent/);
  assert.throws(() => resolveT3Model({...options, reasoning: 'xhigh'}, catalog, 'gemini-primary'), /no admite el nivel xhigh/);
  const native = resolveT3Model({...options, model: 'claude-opus-5-5'}, catalog, 'gemini-primary');
  assert.deepEqual(native, {instanceId: 'gemini-primary', model: 'claude-opus-5-5'});
  const duplicate = {...claude, providerInstanceId: antigravity.providerInstanceId};
  for (const providers of [[antigravity, duplicate], [duplicate, antigravity]]) {
    assert.throws(() => resolveT3Model(options, {providers}, 'gemini-primary'), /duplicado.*gemini-primary/);
  }
  const disabled = {...antigravity, constraints: ['Provider instance is disabled.']};
  const another = {...antigravity, providerInstanceId: 'another-antigravity'};
  assert.throws(() => resolveT3Model(options, {providers: [disabled, another, claude]}, 'gemini-primary'), /deshabilitadas.*gemini-primary/);
});

test('checks the exact alternate ID, role effort and capabilities at the T3 CLI', t => {
  const configPath = join(fixture(t), 'models.json');
  const t3Target = {
    model_id: 'claude-opus-5-5',
    by_driver: {antigravity: {model_id: 'site-opus', roles: {'ui-auditor': 'low'}}},
  };
  writeFileSync(configPath, JSON.stringify({profiles: {opus: {targets: {'t3-code': t3Target}}}}));
  const args = [cli, '--role', 'ui-auditor', '--harness', 't3-code', '--profile', 'opus',
    '--catalog', '-', '--config', configPath, '--instance', 'gemini-primary'];
  const [antigravity, claude] = catalog.providers;
  const run = models => spawnSync(process.execPath, args, {encoding: 'utf8',
    input: JSON.stringify({providers: [{...antigravity, models}, claude]}),
  });
  const missing = run(antigravity.models);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no ofrece site-opus mediante antigravity/);
  assert.equal(missing.stdout, '');
  const incompatible = run([{id: 'site-opus', options: [{id: 'thought_level', values: ['high']}]}]);
  assert.equal(incompatible.status, 1);
  assert.match(incompatible.stderr, /esfuerzo low/);
  const success = run([{id: 'site-opus', options: [{id: 'thought_level', values: ['low']}]}]);
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout), {
    instanceId: 'gemini-primary', model: 'site-opus', options: {thought_level: 'low'},
  });
  delete t3Target.by_driver.antigravity.model_id;
  writeFileSync(configPath, JSON.stringify({profiles: {opus: {targets: {'t3-code': t3Target}}}}));
  const invalid = run(antigravity.models);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /profiles\.opus\.targets\.t3-code\.by_driver\.antigravity/);
});

test('uses the exact public DeepSeek IDs only for opt-in Capy profiles', () => {
  for (const [profile, model_id] of [
    ['deepseek-flash', 'deepseek/deepseek-v4.1-flash-1214'],
    ['deepseek-pro', 'deepseek/deepseek-v4-pro'],
  ]) {
    for (const role of Object.keys(roleIndex)) {
      assert.deepEqual(offline({profile, harness: 'capy', role}), {model_id, reasoning_mode: null});
    }
    for (const harness of ['pi-roam', 't3-code']) {
      assert.throws(() => offline({profile, harness, role: 'implementation'}),
        {message: `Configurá profiles.${profile}.targets.${harness} con el ID de esa plataforma, o pasalo con --model.`});
    }
  }
});

test('accepts configured DeepSeek IDs for Pi Roam and T3 Code', t => {
  const configPath = join(fixture(t), 'models.json');
  for (const profile of ['deepseek-flash', 'deepseek-pro']) {
    writeFileSync(configPath, JSON.stringify({profiles: {[profile]: {targets: {
      'pi-roam': 'site/pi-native-id',
      't3-code': {model_id: 'site/t3-native-id', driver_kind: 'pi'},
    }}}}));
    const options = {configPath, profile, role: 'implementation'};
    assert.deepEqual(resolveModel({...options, harness: 'pi-roam'}), {
      model_id: 'site/pi-native-id', reasoning_mode: null,
    });
    const providers = [{providerInstanceId: 'local', driverKind: 'pi', models: [{id: 'site/t3-native-id'}]}];
    assert.deepEqual(resolveT3Model({...options, harness: 't3-code'}, {providers}), {
      instanceId: 'local', model: 'site/t3-native-id',
    });
  }
});

test('checks exact IDs and selected effort in an optional portable Capy or Pi catalog', t => {
  const path = join(fixture(t), 'catalog.json');
  for (const harness of ['capy', 'pi-roam']) {
    const args = [cli, '--role', 'verifier', '--harness', harness, '--profile', 'helium', '--config', bundled];
    const run = (catalog, ...more) => {
      writeFileSync(path, JSON.stringify(catalog));
      return spawnSync(process.execPath, [...args, '--catalog', path, ...more], {encoding: 'utf8'});
    };
    const id = 'google/gemini-helium';
    const available = {id, reasoning_modes: ['medium']};
    const success = run({models: [available]});
    assert.equal(success.status, 0, success.stderr);
    assert.deepEqual(JSON.parse(success.stdout), {model_id: id, reasoning_mode: 'medium'});
    for (const [catalog, error] of [
      [{providers: []}, /lista models/],
      [{models: [{...available, id: 'google/gemini-helium-medium'}]}, /no ofrece google\/gemini-helium en/],
      [{models: [available, {id}]}, /duplicado/],
      [{models: [{id}]}, /esfuerzo medium/],
      [{models: [{id, reasoning_modes: ['high']}]}, /esfuerzo medium/],
      [{models: [{id, reasoning_modes: 'medium'}]}, /esfuerzo medium/],
    ]) {
      const failure = run(catalog);
      assert.equal(failure.status, 1);
      assert.match(failure.stderr, error);
      assert.equal(failure.stdout, '');
    }
    const noEffort = run({models: [{id}]}, '--reasoning', 'none');
    assert.equal(noEffort.status, 0, noEffort.stderr);
    assert.deepEqual(JSON.parse(noEffort.stdout), {model_id: id, reasoning_mode: null});
    const offline = spawnSync(process.execPath, args, {encoding: 'utf8'});
    assert.equal(offline.status, 0, offline.stderr);
    assert.deepEqual(JSON.parse(offline.stdout), {model_id: id, reasoning_mode: 'medium'});
  }
});

test('rejects missing models, disabled instances, ambiguous instances and invalid effort', () => {
  const choice = {model_id: 'gemini-helium', reasoning_mode: 'medium'};
  assert.throws(() => t3ModelSelection(choice, catalog, 'gemini-disabled'), /deshabilitadas.*gemini-disabled/);
  assert.throws(() => t3ModelSelection({...choice, model_id: 'gemini-helium-medium'}, catalog), /no ofrece/);
  assert.throws(() => t3ModelSelection({...choice, reasoning_mode: 'minimal'}, catalog), /esfuerzo minimal/);
  const duplicate = {providers: [...catalog.providers, {...catalog.providers[0], providerInstanceId: 'other'}]};
  assert.throws(() => t3ModelSelection(choice, duplicate), /--instance/);
  assert.deepEqual(t3ModelSelection({...choice, reasoning_mode: null}, duplicate, 'other'), {
    instanceId: 'other', model: 'gemini-helium',
  });
});

test('T3 CLI emits payloads from the catalog and preserves implicit effort', () => {
  const args = [cli, '--role', 'verifier', '--harness', 't3-code', '--catalog', '-', '--profile', 'neon', '--config', bundled];
  const options = {encoding: 'utf8', input: JSON.stringify(catalog)};
  const run = spawnSync(process.execPath, args, options);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    instanceId: 'gemini-primary', model: 'gemini-4-neon', options: {thought_level: 'xhigh'},
  });
  const nativeDefault = spawnSync(process.execPath, [...args, '--reasoning', 'none'], options);
  assert.deepEqual(JSON.parse(nativeDefault.stdout), {instanceId: 'gemini-primary', model: 'gemini-4-neon'});
  const missing = spawnSync(process.execPath, args, {...options, input: '{"providers":[]}'});
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no ofrece/);
  assert.equal(missing.stdout, '');
});

test('rejects duplicate model IDs within one T3 instance regardless of order or effort', () => {
  const model_id = 'gemini-4-neon';
  const variants = ['high', 'xhigh'].map(level => ({
    id: model_id, options: [{id: 'thought_level', values: [level]}],
  }));
  for (const models of [variants, variants.toReversed()]) {
    const duplicate = {providers: [{providerInstanceId: 'primary', models}]};
    for (const reasoning_mode of ['high', null]) {
      assert.throws(() => t3ModelSelection({model_id, reasoning_mode}, duplicate, 'primary'), /gemini-4-neon.*duplicado.*primary/);
    }
  }
});

test('only accepts exact T3 effort values in an array', () => {
  const choice = {model_id: 'gemini-4-neon', reasoning_mode: 'high'};
  for (const values of ['xhigh', 'high', ['xhigh'], {}, null]) {
    const model = {id: choice.model_id, options: [{id: 'thought_level', values}]};
    const invalid = {providers: [{providerInstanceId: 'primary', models: [model]}]};
    assert.throws(() => t3ModelSelection(choice, invalid), /esfuerzo high/);
  }
});

for (const capy of ['custom/neon', {model_id: 'custom/neon'}, {model_id: 'custom/neon', roles: {implementation: 'low'}}]) {
  test(`keeps Capy role defaults with target ${JSON.stringify(capy)}`, t => {
    const configPath = join(fixture(t), 'models.json');
    writeFileSync(configPath, JSON.stringify({profiles: {neon: {targets: {capy}}}}));
    for (const role of Object.keys(roleIndex)) {
      const choice = resolveModel({configPath, profile: 'neon', harness: 'capy', role});
      const reasoning_mode = role === 'implementation' && capy.roles ? 'low' : 'high';
      assert.deepEqual(choice, {model_id: 'custom/neon', reasoning_mode});
    }
  });
}

test('requires exact effort lists in both profile and platform config', t => {
  const configPath = join(fixture(t), 'models.json');
  const choice = {configPath, profile: 'neon', harness: 'capy', role: 'verifier'};
  for (const reasoning_modes of ['xhigh', ['xhigh'], ['high', 1], ['high', 'bad level'], null, {}]) {
    for (const neon of [{reasoning_modes}, {targets: {capy: {model_id: 'custom/neon', reasoning_modes}}}]) {
      writeFileSync(configPath, JSON.stringify({profiles: {neon}}));
      assert.throws(() => resolveModel(choice), /no admite el nivel high/);
    }
  }
});

const high = {model_id: 'gemini-4-neon', reasoning_mode: 'high'};

test('rejects repeated effort IDs before matching levels and validates every effort list', () => {
  const valid = {id: 'thought_level', values: ['high']};
  for (const other of [
    {id: 'thought_level', values: ['xhigh']},
    {id: 'effort', values: ['low', false]},
    {id: 'effort', values: 'low'},
    {id: 'effort', values: ['bad level']},
  ]) {
    const model = {id: high.model_id, options: [valid, other]};
    const invalid = {providers: [{providerInstanceId: 'primary', models: [model]}]};
    assert.throws(() => t3ModelSelection(high, invalid), /esfuerzo high/);
  }
});

test('requires nonblank string IDs for both catalog and requested instances', () => {
  for (const id of ['', '  ', null, false, 0, {}]) {
    const providers = [{...catalog.providers[0], providerInstanceId: id}];
    assert.throws(() => t3ModelSelection(high, {providers}), /instancia/);
    assert.throws(() => t3ModelSelection(high, catalog, id), /--instance/);
  }
});

test('rejects duplicate instance IDs even across different drivers and model lists', () => {
  const [gemini, claude] = catalog.providers;
  const providers = [gemini, {...claude, providerInstanceId: gemini.providerInstanceId}];
  for (const instance of [undefined, gemini.providerInstanceId]) {
    assert.throws(() => t3ModelSelection({...high, driver_kind: gemini.driverKind}, {providers}, instance), /duplicad/);
  }
});

test('an empty --instance never falls back to automatic selection', () => {
  for (const harness of ['capy', 't3-code']) {
    const args = [cli, '--role', 'verifier', '--harness', harness, '--profile', 'neon', '--config', bundled, '--instance='];
    if (harness === 't3-code') args.push('--catalog', '-');
    const run = spawnSync(process.execPath, args, {encoding: 'utf8', input: JSON.stringify(catalog)});
    assert.equal(run.status, 1);
    assert.match(run.stderr, /--instance/);
    assert.equal(run.stdout, '');
  }
});

test('accepts a unique effort match alongside distinct options and unrelated settings', () => {
  const options = [
    {id: 'thought_level', values: ['high']},
    {id: 'effort', values: ['low']},
    {id: 'fast', values: [true, false]},
  ];
  const providers = [{providerInstanceId: 'primary', models: [{id: high.model_id, options}]}];
  assert.deepEqual(t3ModelSelection(high, {providers}), {
    instanceId: 'primary', model: high.model_id, options: {thought_level: 'high'},
  });
});
