import {readFileSync} from 'node:fs';

const defaults = new URL('../config/models.json', import.meta.url);
const roles = ['implementation', 'verifier', 'ui-auditor', 'architect', 'captain'];
const harnesses = ['capy', 'pi-roam', 't3-code'];
const defaultProfile = 'default';

function validEffort(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
}

function modelTarget(target) {
  return typeof target === 'string' ? {model_id: target} : target;
}

export function validEffortList(values) {
  return Array.isArray(values) && values.every(validEffort);
}

export function resolveModel({
  role, harness, profile = process.env.RSTACK_MODEL_PROFILE,
  model, reasoning, configPath = process.env.RSTACK_MODELS_CONFIG, t3Driver,
}) {
  if (!roles.includes(role)) throw new Error(`Rol inválido: ${role}. Usá ${roles.join(', ')}.`);
  if (!harnesses.includes(harness))
    throw new Error(`Plataforma inválida: ${harness}.`);

  const bundled = JSON.parse(readFileSync(defaults, 'utf8'));
  const overrides = configPath ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  const config = {...bundled, ...overrides};
  const profiles = {...bundled.profiles, ...overrides.profiles};
  const source = role === 'ui-auditor' ? 'verifier' : role;
  const effortRole = role === 'captain' ? 'architect' : source;
  if (model !== undefined) profile = defaultProfile;
  profile ??= config.role_profiles?.[role] ?? config.role_profiles?.[source] ?? defaultProfile;
  const base = {...bundled[source], ...config[source], ...config[role]};
  const family = profile === defaultProfile || !Object.hasOwn(profiles, profile) ? undefined : {
    ...bundled.profiles[profile], ...profiles[profile],
    roles: {...bundled.profiles[profile]?.roles, ...profiles[profile].roles},
    targets: {...bundled.profiles[profile]?.targets, ...profiles[profile].targets},
  };
  if (profile !== defaultProfile && !family) throw new Error(`Perfil de modelo desconocido: ${profile}.`);

  const bundledTarget = bundled.profiles[profile]?.targets?.[harness];
  const target = modelTarget(family?.targets?.[harness]);
  const byDriver = target?.by_driver;
  const alternate = harness === 't3-code' && t3Driver !== undefined
    && byDriver && Object.hasOwn(byDriver, t3Driver);
  const route = alternate ? modelTarget(byDriver[t3Driver]) : target;

  let modelId = model;
  if (modelId === undefined) {
    if (family) {
      modelId = route?.model_id ?? (!alternate && harness === 't3-code' ? family.model_id : undefined);
      if (!modelId) {
        const path = `profiles.${profile}.targets.${harness}${alternate ? `.by_driver.${t3Driver}` : ''}`;
        throw new Error(`Configurá ${path} con el ID de esa plataforma, o pasalo con --model.`);
      }
    } else if (harness === 't3-code') {
      modelId = base.targets?.[harness];
      if (!modelId) throw new Error('Elegí un perfil o pasá con --model el ID del catálogo de T3 Code.');
    } else {
      modelId = base?.targets?.[harness] ?? base?.model_id;
    }
  }
  if (typeof modelId !== 'string' || !modelId.trim() || modelId.startsWith('-') || /\s/.test(modelId))
    throw new Error(`ID de modelo inválido para ${role} en ${harness}.`);

  // An explicit native ID keeps the runtime’s effort defaults unless the caller supplies an effort.
  let effort = reasoning;
  if (effort === undefined && model === undefined) {
    const roleEfforts = {
      ...family?.roles, ...bundledTarget?.roles, ...target?.roles, ...(alternate ? route.roles : undefined),
    };
    effort = family
      ? (Object.hasOwn(roleEfforts, role) ? roleEfforts[role] : roleEfforts[effortRole])
      : base.reasoning_mode;
  }
  if (effort === 'none') effort = null;
  if (effort != null && !validEffort(effort))
    throw new Error(`Esfuerzo inválido para ${role}: ${effort}.`);
  const levels = route?.reasoning_modes !== undefined ? route.reasoning_modes
    : target?.reasoning_modes !== undefined ? target.reasoning_modes : family?.reasoning_modes;
  if (family && effort != null && (!validEffortList(levels) || !levels.includes(effort)))
    throw new Error(`${profile} no admite el nivel ${effort} en rstack.`);

  const selection = {model_id: modelId, reasoning_mode: effort ?? null};
  if (alternate && route.driver_kind !== undefined && route.driver_kind !== t3Driver)
    throw new Error(`Tipo de proveedor T3 Code inválido para ${profile}.by_driver.${t3Driver}.`);
  const driverKind = alternate ? t3Driver : target?.driver_kind ?? bundledTarget?.driver_kind;
  if (harness === 't3-code' && driverKind !== undefined) {
    if (typeof driverKind !== 'string' || !driverKind.trim())
      throw new Error(`Tipo de proveedor T3 Code inválido para ${profile}.`);
    selection.driver_kind = driverKind;
  }
  return selection;
}

export function checkPortableCatalog({model_id, reasoning_mode}, catalog, harness) {
  if (!Array.isArray(catalog?.models)) throw new Error('El catálogo debe contener una lista models.');
  const models = catalog.models.filter(model => model?.id === model_id);
  if (!models.length) throw new Error(`${harness} no ofrece ${model_id} en el catálogo.`);
  if (models.length > 1) throw new Error(`ID de modelo ${model_id} duplicado en el catálogo de ${harness}.`);
  const levels = models[0].reasoning_modes;
  if (reasoning_mode !== null && (!validEffortList(levels) || !levels.includes(reasoning_mode)))
    throw new Error(`${model_id} no ofrece el esfuerzo ${reasoning_mode} en el catálogo de ${harness}.`);
}
