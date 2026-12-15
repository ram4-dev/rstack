// Reglas puras del setup del Captain en Agent Notifications: el nombre de su clave, las claves
// de los clientes de pve y la línea con la que le pregunta al dueño. captain-setup.mjs las
// conecta con la API, el vault y la máquina.

export const CLIENTS = ['claude', 'codex', 'opencode'];
export const NAME = /^[a-z][a-z0-9-]{0,31}$/;

export function checkAgentName(name) {
  const value = String(name ?? '').trim().toLowerCase();
  if (!NAME.test(value)) throw new Error(`${value || name} no sirve como nombre de clave: minúsculas, números y guiones, hasta 32 caracteres.`);
  return value;
}

export function agentName(project) {
  return checkAgentName(`captain-${String(project ?? '').trim().toLowerCase()}`);
}

export function clientAgent(client, host = 'pve') {
  return checkAgentName(`${String(client ?? '').trim().toLowerCase()}-${String(host ?? '').trim().toLowerCase()}`);
}

export function askHint({agent, project, thread}) {
  const wake = thread ? `capy:${thread}` : 'capy:<threadId>';
  return `AN_AGENT=${agent} ~/.local/bin/an ask "<pregunta>" --project ${project} --context "<contexto>" --wake ${wake} --kind decision --option "<opción A>" --option "<opción B>" --priority p2`;
}
