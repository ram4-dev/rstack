// Reglas puras del setup del Architect: el brief, el nombre de su clave y cómo se reconoce en una
// tripulación. architect-setup.mjs las conecta con la API de Capy, Agent Notifications y ssh.

export const REGISTRY = {repo: 'rstack/architect', issue: 1};

export function agentName(project){
 const name=`architect-${project}`;
 if(!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name))throw new Error(`${name} no sirve como nombre de clave: minúsculas, números y guiones, hasta 32 caracteres.`);
 return name;
}

export const requestId=project=>`rstack-architect-${project}`;
export const title=project=>`Architect · ${project}`;

// El Architect de un proyecto en una tripulación: por título, nunca por adivinanza.
export function findArchitect(crew,project){
 const want=title(project);
 return crew.find(thread=>thread.title===want)??null;
}

export function brief({project,repos,captain,ref}){
 const agent=agentName(project);
 const an=`AN_AGENT=${agent} ~/.local/bin/an`;
 return `Sos el Architect persistente del proyecto ${project} (repos: ${repos.join(', ')}). Te creó el setup de rstack; tu Captain es ${captain}.

Leé ahora, de ram4-dev/rstack en ${ref}: agents/architect.md y skills/issue-worker/diseno.md. Son tu rol; este mensaje solo agrega dónde está cada cosa.

- Chat de diseño: proyecto \`${project}\` en Agent Notifications. Tu identidad es la clave \`${agent}\`: usá siempre \`${an}\` (por ejemplo \`${an} chat read --project ${project} --repo <dueño/repo> --issue <n>\`). Nunca uses la clave de otro agente.
- Registro del proyecto: el hilo \`${REGISTRY.repo}#${REGISTRY.issue}\` del mismo chat. Es tu memoria: cada PASS vigente (repo, issue, versión, hash), cada diseño en curso y su orden, y cada criterio que fijes. Antes de auditar, leelo; después de cada veredicto, agregá una entrada. Si esta conversación se pierde, otro Architect sigue desde ahí.
- Las decisiones del sistema viven en \`.ael/\` de cada repo (\`ael history\`), no en tu memoria.

Reglas: solo auditás. Nunca editás \`.ael/\` ni código, nunca firmás, no pusheás ni mergeás, no usás cloud ni secretos. Las propuestas te las manda el Captain con proyecto, repo, issue, versión y hash; tu veredicto va al hilo del issue y directo al Captain.

Ahora: leé los dos archivos, el registro y el \`.ael/\` de la rama principal de cada repo, y confirmale al Captain en una línea que estás listo.`;
}

// La fila del perfil que necesita el diseño AEL. Devuelve el markdown con la fila puesta (o corregida)
// y si hubo cambio. Respeta el ancho de columnas de la tabla para que el formateo del repo no la mueva.
export const PROFILE_KEY = 'chat de diseño';

export function withProfileRow(markdown, project) {
  const lines = markdown.split('\n');
  const start = lines.findIndex(line => /^##\s+Perfil rstack/i.test(line));
  if (start < 0) return {markdown, changed: false, reason: 'no hay sección ## Perfil rstack'};
  const tableStart = lines.findIndex((line, index) => index > start && line.trim().startsWith('|'));
  if (tableStart < 0) return {markdown, changed: false, reason: 'la sección no tiene tabla'};
  let tableEnd = tableStart;
  while (tableEnd + 1 < lines.length && lines[tableEnd + 1].trim().startsWith('|')) tableEnd++;
  const widths = lines[tableStart + 1].split('|').slice(1, -1).map(cell => cell.trim().length);
  const rows = lines.slice(tableStart, tableEnd + 1);
  const row = cells => '| ' + cells.map((cell, index) => {
    const width = widths[index] ?? cell.length + 2;
    return cell.length > width ? cell : cell + ' '.repeat(width - cell.length);
  }).join(' | ') + ' |';
  const value = '`' + project + '` en Agent Notifications. El hilo de diseño de cada issue y el registro del Architect (`rstack/architect#1`).';
  const cellKey = line => (line.split('|')[1] ?? '').trim().replace(/`/g, '').replace(/\*/g, '');
  const existing = rows.findIndex(line => cellKey(line) === PROFILE_KEY);
  if (existing >= 0) {
    // Basta con que la fila nombre el proyecto: cómo lo explique es del repo, no del setup.
    const cell = rows[existing].split('|')[2] ?? '';
    if (cell.includes('`' + project + '`') || cell.includes(project)) return {markdown, changed: false, current: cell.trim()};
    rows[existing] = row([PROFILE_KEY, value]);
    return {markdown: [...lines.slice(0, tableStart), ...rows, ...lines.slice(tableEnd + 1)].join('\n'), changed: true};
  }
  rows.push(row([PROFILE_KEY, value]));
  return {markdown: [...lines.slice(0, tableStart), ...rows, ...lines.slice(tableEnd + 1)].join('\n'), changed: true};
}

// Las identidades con las que un worker puede publicar en el chat. En esta org cada VPS tiene la
// suya (claude-ovh, codex-oracle…), así que se toman las claves que empiezan con el nombre del
// cliente. Solo las que tienen clave: una membresía sin clave no sirve para nada.
export const WORKER_AGENTS = ['claude', 'codex', 'opencode'];

export function workerAgents(existingKeys, wanted) {
  if (wanted?.length) return wanted.map(name => name.trim().toLowerCase()).filter(name => existingKeys.includes(name));
  return existingKeys.filter(name => WORKER_AGENTS.some(prefix => name === prefix || name.startsWith(`${prefix}-`)));
}
