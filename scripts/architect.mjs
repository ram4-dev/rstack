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
