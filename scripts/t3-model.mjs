import {resolveModel, validEffortList} from './model-config.mjs';

const effortOptions = new Set(['thought_level', 'effort', 'reasoningEffort', 'reasoning_effort', 'thinking_level']);

export function resolveT3Model(options, catalog, instanceId) {
  let t3Driver;
  if (instanceId !== undefined && Array.isArray(catalog?.providers)) {
    const instances = catalog.providers.filter(provider => provider?.providerInstanceId === instanceId);
    if (instances.length > 1) throw new Error(`ID de instancia de T3 Code duplicado: ${instanceId}.`);
    t3Driver = instances[0]?.driverKind;
  }
  const selection = resolveModel({...options, t3Driver});
  return t3ModelSelection(selection, catalog, instanceId);
}

export function t3ModelSelection({model_id, reasoning_mode, driver_kind}, catalog, instanceId) {
  if (!Array.isArray(catalog?.providers)) throw new Error('El catálogo debe contener providers de orchestrator_capabilities.');

  if (instanceId !== undefined && (typeof instanceId !== 'string' || !instanceId.trim()))
    throw new Error('Indicá un ID de instancia válido con --instance.');

  const matches = catalog.providers.filter(provider =>
    (instanceId === undefined || provider?.providerInstanceId === instanceId)
    && (!driver_kind || provider?.driverKind === driver_kind)
    && Array.isArray(provider?.models) && provider.models.some(model => model?.id === model_id),
  );
  const candidates = matches.filter(provider => !provider.constraints?.includes('Provider instance is disabled.'));
  if (candidates.length === 0) {
    if (matches.length > 0) {
      const disabled = matches.map(provider => provider.providerInstanceId).join(', ');
      throw new Error(`Instancias de T3 Code deshabilitadas para ${model_id}: ${disabled}.`);
    }
    const route = driver_kind ? ` mediante ${driver_kind}` : '';
    throw new Error(`T3 Code no ofrece ${model_id}${route} en la instancia solicitada o habilitada.`);
  }
  if (candidates.length > 1) throw new Error(`Elegí --instance entre: ${candidates.map(provider => provider.providerInstanceId).join(', ')}.`);

  const provider = candidates[0];
  const id = provider.providerInstanceId;
  if (typeof id !== 'string' || !id.trim()) throw new Error('ID de instancia de T3 Code inválido.');
  if (catalog.providers.some(other => other !== provider && other?.providerInstanceId === id))
    throw new Error(`ID de instancia de T3 Code duplicado: ${id}.`);
  const models = provider.models.filter(entry => entry?.id === model_id);
  if (models.length !== 1) throw new Error(`ID de modelo ${model_id} duplicado en ${id}.`);
  const selection = {instanceId: id, model: model_id};
  if (reasoning_mode === null) return selection;

  const options = models[0].options ?? [];
  const error = `${model_id} no ofrece un ajuste inequívoco para el esfuerzo ${reasoning_mode} en ${selection.instanceId}.`;
  if (!Array.isArray(options)) throw new Error(error);
  const efforts = options.filter(option => effortOptions.has(option?.id));
  const keys = new Set(efforts.map(option => option.id));
  if (keys.size !== efforts.length || efforts.some(option => !validEffortList(option.values)))
    throw new Error(error);
  const supported = efforts.filter(option => option.values.includes(reasoning_mode));
  if (supported.length !== 1) throw new Error(error);
  return {...selection, options: {[supported[0].id]: reasoning_mode}};
}
