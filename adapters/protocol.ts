// El contrato de RStack Factory, versión 1: qué se dicen el host, los adaptadores y los clientes. Solo formas.
// Un mensaje por línea, en JSON. `factory/protocol.blood` tiene las mismas; se explican en `protocol/README.md`.
//
// Todo campo está siempre: `null` es «no se sabe» o «no hay», nunca cero ni vacío. Las excepciones son `ext` y los
// puertos que un adaptador no tiene. Todo número es un entero desde 0: `_milli` son milésimas de la unidad que dice el
// nombre, y `_micro`, millonésimas.

import { createHash } from "node:crypto";
import { extra, flag, fromOne, id, type Infer, list, nullable, object, one, oneOf, optional, sha, sha256, text, where, whole, word } from "./wire.ts";

// ─── Identidad ───────────────────────────────────────────────────────────────────────────────────────────────────

/** De un adaptador, opaco: se guarda y se devuelve igual, sin mirarlo. `adapter`: el nombre que le dijo `welcome`. */
export const Ref = object({ adapter: id, value: id });
export type Ref = Infer<typeof Ref>;
/** Quién pide o contesta. `agent`: uno que usa la factory. `attempt`: uno que abrió la factory, para una orden. */
export const Actor = object({ kind: word("person", "agent", "attempt"), id });
export type Actor = Infer<typeof Actor>;
/** Lo pone la factory: `orden/etapa/n`. */
const attempt = id;
/**
 * De qué factory es un mensaje: un id que se crea una sola vez, con su carpeta de estado. Las épocas, los `command_id`,
 * las marcas y los `question_id` son de cada una: dos que usan el mismo adaptador no se mezclan.
 */
const factory = id;

// ─── Saludo ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** La versión que se habla de cada puerto. Lo que rompe sube el primer número, solo en ese puerto. */
export const PORTS = {
	execution: { major: 1, minor: 0 },
	machines: { major: 1, minor: 0 },
	scm: { major: 1, minor: 0 },
	checks: { major: 1, minor: 0 },
	human: { major: 1, minor: 0 },
	usage: { major: 1, minor: 0 },
	triggers: { major: 1, minor: 0 },
} as const;
export type PortName = keyof typeof PORTS;

const port = <C extends readonly string[], F>(facts: (value: unknown, field: string) => F, ...capabilities: C) =>
	optional(object({ major: whole, minor: whole, capabilities: list(word(...capabilities)), facts }));
const noFacts = object({});

/** Los comandos que cambian algo. Los demás miran, y se hacen de nuevo cada vez. */
export const EFFECTS = [
	"session.create",
	"turn.submit",
	"turn.cancel",
	"session.archive",
	"issue.comment",
	"issue.label",
	"change.ready",
	"check.publish",
	"human.ask",
	"human.notify",
	"human.withdraw",
] as const;
/** Lo que un adaptador promete de un puerto. */
const promises = {
	/** Anota cada comando, por factory, antes de empezarlo y su resultado al terminar, y no lo pierde si se corta. */
	remembers: flag,
	/** Guarda la mayor época que vio de cada factory donde la ven todos los hosts que lo usan. Sin eso, nada frena a uno viejo. */
	shared_epoch: flag,
};
export const Facts = object(promises);
export const ExecutionFacts = object({
	/**
	 * Qué pasa si se repite un crear. `idempotent`: es la misma sesión. `inert`: puede ser otra, que no hace nada hasta
	 * su primer envío. `starts_work`: puede ser otra, que ya trabaja.
	 */
	create: word("idempotent", "inert", "starts_work"),
	/** Un envío repetido con la misma factory y el mismo `command_id` entra una sola vez. */
	submit_idempotent: flag,
	/** Sus agentes corren con otro usuario que el host: no pueden escribir su carpeta de estado. */
	separate_user: flag,
	...promises,
});
export type ExecutionFacts = Infer<typeof ExecutionFacts>;

/** Lo primero que dice un adaptador. Hasta que se le contesta, no recibe nada. */
export const Hello = oneOf("type", {
	hello: {
		v: one,
		/** Cómo se llama a sí mismo. Es para mostrar: el nombre que vale se lo dice `welcome`. */
		adapter: text,
		build: text,
		ports: object({
			execution: port(
				/** `null`, en cualquier puerto: no los sabe, y así no entra. */
				nullable(ExecutionFacts),
				"archive",
				"continue",
				"workspace",
				/** Cuando un turno termina, no queda ningún proceso suyo suelto. */
				"cage",
				"foreign_inputs",
				"typed_failures",
				"push",
				"usage",
			),
			machines: port(noFacts, "occupancy", "identity"),
			scm: port(nullable(Facts), "comment", "label", "ready", "rules"),
			checks: port(nullable(Facts), "read_own"),
			human: port(nullable(Facts), "options", "grant"),
			usage: port(noFacts, "limits", "cost"),
			triggers: port(
				noFacts,
				"schedule",
				"label",
				"webhook",
				/** Guarda cada disparo y lo repite hasta que le acusan recibo. Sin esto, uno se puede perder. */
				"keep",
			),
		}),
		ext: optional(extra),
	},
});
export type Hello = Infer<typeof Hello>;

// ─── Resultados ──────────────────────────────────────────────────────────────────────────────────────────────────

const refusal = word(
	/** No declaró que sabe hacerlo. */
	"unsupported",
	/** Nombra algo de otro adaptador. */
	"invalid",
	/** Ese turno se canceló antes de que el envío entrara. */
	"cancelled",
	"policy",
	"permission",
	"capacity",
	"gone",
	/** El commit ya no es el que se nombró. */
	"moved",
);
export type Refusal = Infer<typeof refusal>;
type Reader<T> = (value: unknown, field: string) => T;
const effectOr = <T, W>(value: Reader<T>, why: Reader<W>) =>
	oneOf("effect", { done: { value }, none: { why, detail: text }, unknown: { detail: text } });
/**
 * `none`: no pasó, y ese comando ya no va a pasar. De uno que cambia algo, solo lo puede decir un adaptador con memoria.
 * `unknown`: no se sabe. No cierra nada: se repite el mismo comando.
 */
const effect = <T>(value: Reader<T>) => effectOr(value, refusal);
const nothing = object({});

// ─── execution: sesiones de agentes ──────────────────────────────────────────────────────────────────────────────

/**
 * Lo que se le dice a un rol. `sha256` es el de `{"template":…,"fields":…,"text":…}`, escrito como en un mensaje: ata
 * las tres cosas.
 */
export const Assignment = where(
	object({ template: id, fields: list(object({ name: id, value: text })), text, sha256 }),
	({ sha256: told, ...said }) => {
		if (new Set(said.fields.map(({ name }) => name)).size !== said.fields.length) return "fields";
		return createHash("sha256").update(JSON.stringify(said)).digest("hex") === told ? undefined : "sha256";
	},
);
export type Assignment = Infer<typeof Assignment>;

/** Cada cuenta que no se informe es `null`. */
export const Usage = object({
	input: nullable(whole),
	output: nullable(whole),
	cache_read: nullable(whole),
	cache_write: nullable(whole),
	cost_usd_micro: nullable(whole),
	estimated: flag,
});
export type Usage = Infer<typeof Usage>;

/**
 * Cuántas cosas que no mandó la factory pudo haber leído el agente hasta el final de ese turno: antes del primer envío,
 * entre turnos y durante. `null`: no se sabe, y no vale por cero.
 */
const foreign_inputs = nullable(whole);
export const TurnState = oneOf("is", {
	/**
	 * El envío no está. Con memoria es definitivo: tampoco va a entrar. Sin ella es solo lo que se ve ahora.
	 */
	absent: {},
	queued: {},
	running: {},
	// Los tres finales.
	answered: { text, usage: nullable(Usage), foreign_inputs },
	failed: {
		/** De quién es el fallo. Ante la duda es `unknown`, nunca `infrastructure`. */
		cause: word("agent", "model", "provider_limit", "infrastructure", "unknown"),
		/** En qué se apoya la causa: se lo dijeron, lo vio, o lo leyó en un texto. Qué fue va en `detail`. */
		basis: word("typed", "observed", "text"),
		detail: text,
		resets_at_ms: nullable(whole),
		foreign_inputs,
	},
	/** `factory`: lo pidió ella. */
	cancelled: { by: word("factory", "other"), foreign_inputs },
	/** Se pidió cancelar y no se frenó: lleva además trabajo ajeno. Sigue. */
	shared: { others: whole },
	/** El envío entró, o pudo haber entrado, y la sesión ya no se puede leer: volver a preguntar no sirve. */
	unreachable: { detail: text },
});
export type TurnState = Infer<typeof TurnState>;

const turn = { attempt, turn: fromOne, session: Ref };
const executionCommands = {
	"session.create": {
		attempt,
		/** La que eligió la factory: el adaptador no la cambia. */
		machine: Ref,
		role: id,
		model: object({ id, reasoning: nullable(text) }),
		workspace: nullable(
			object({ repo: id, at: oneOf("is", { branch: { branch: id, from: id }, commit: { commit: sha } }) }),
		),
	},
	/** El turno 1 estrena la sesión; los demás la continúan. */
	"turn.submit": { ...turn, assignment: Assignment },
	"turn.inspect": turn,
	"turn.cancel": turn,
	"session.archive": { session: Ref },
};
const executionEvents = {
	"session.created": {
		command_id: id,
		result: effect(object({ session: Ref, workspace: word("ready", "making", "none") })),
	},
	/** Si el envío entró. Cómo va el turno lo dice `turn.state`. */
	"turn.submitted": { command_id: id, result: effect(nothing) },
	/**
	 * Contesta a `turn.inspect` y a `turn.cancel`. `unknown`: no se pudo preguntar, y más tarde quizá sí. `none` nunca
	 * dice cómo está el turno.
	 */
	"turn.state": { command_id: id, result: effectOr(TurnState, word("unsupported", "invalid")) },
	/** Un aviso que nadie pidió. */
	"turn.changed": { ...turn, state: TurnState },
	/** `done`: en esa sesión ya no corre ningún turno, ni puede entrar otro. De los procesos sueltos no dice nada. */
	"session.archived": { command_id: id, result: effect(nothing) },
};

// ─── machines: inventario y medición ─────────────────────────────────────────────────────────────────────────────

/** Cada dato que la máquina no diga es `null`. */
export const Measure = object({
	at_ms: whole,
	cores: nullable(whole),
	cpu_percent_milli: nullable(whole),
	load_per_core_milli: nullable(whole),
	cpu_wait_percent_milli: nullable(whole),
	ram_gb_milli: nullable(whole),
	ram_total_gb_milli: nullable(whole),
	swap_used_gb_milli: nullable(whole),
	swap_total_gb_milli: nullable(whole),
	memory_pressure: nullable(flag),
	disk_gb_milli: nullable(whole),
	/** Lo que comandos pesados reservaron y todavía no usan. */
	promised_gb_milli: nullable(whole),
});
export type Measure = Infer<typeof Measure>;
export const Machine = object({
	ref: Ref,
	name: text,
	/** Para reconocer una misma máquina con dos nombres. */
	identity: nullable(id),
	/** Cómo se llega. Texto para mostrar: nada se decide con él. */
	transport: text,
	access: word("usable", "denied", "offline"),
	measure: nullable(Measure),
	/**
	 * Todas las sesiones que trabajan ahí, de quien sean. `null`: no se sabe. `[]`: consta que no hay ninguna.
	 * `attempt: null`: no es de esta factory, o no lo sabe.
	 */
	occupancy: nullable(list(object({ session: Ref, attempt: nullable(attempt) }))),
});
export type Machine = Infer<typeof Machine>;
const machinesCommands = { "machines.observe": { max_age_ms: whole } };
const machinesEvents = { "machines.observed": { command_id: id, result: effect(object({ machines: list(Machine) })) } };

// ─── scm: issues, cambios y reglas del repo ──────────────────────────────────────────────────────────────────────

const issue = { repo: id, number: whole };
const change = { repo: id, number: whole };
/** No repite de qué issue es: lo dice el comando que contesta. */
export const Issue = object({
	author: id,
	state: word("open", "completed", "discarded"),
	labels: list(text),
	/** Los que todavía lo frenan, también de otro repo. Uno descartado sigue frenando. */
	blocked_by: list(object(issue)),
	body_sha256: sha256,
});
export type Issue = Infer<typeof Issue>;
export const Change = object({
	head: sha,
	base: id,
	draft: flag,
	state: word("open", "merged", "closed"),
	files: list(text),
	mergeable: word("yes", "no", "unknown"),
	checks: list(
		object({
			name: id,
			/** Quién lo publicó, por id: el nombre lo puede usar cualquiera. `null`: no se sabe. */
			publisher: nullable(id),
			head: sha,
			conclusion: word("success", "failure", "neutral", "pending", "other"),
			required: flag,
		}),
	),
});
export type Change = Infer<typeof Change>;
/** Los frenos de una rama que no dependen de un modelo. */
export const BranchRules = object({
	requires_change: flag,
	required_checks: list(object({ name: id, publisher: nullable(id) })),
	/** Si alguien puede saltearlos. `null`: no se sabe. */
	bypass: nullable(flag),
});
export type BranchRules = Infer<typeof BranchRules>;
const scmCommands = {
	"issue.read": issue,
	/** `mark` va escondida en el comentario, con la factory. Antes de comentar se busca: si ya está, es `done`. */
	"issue.comment": { ...issue, mark: id, text },
	"issue.label": { ...issue, add: list(id), remove: list(id) },
	"change.read": change,
	"change.ready": { ...change, expect_head: sha, ready: flag },
	"branch.read": { repo: id, branch: id },
};
const scmEvents = {
	"issue.seen": { command_id: id, result: effect(Issue) },
	"change.seen": { command_id: id, result: effect(Change) },
	"branch.seen": { command_id: id, result: effect(BranchRules) },
	/** Contesta a los que escriben. */
	"scm.done": { command_id: id, result: effect(object({ url: nullable(text) })) },
};

// ─── checks: publicar lo que la factory ya decidió ───────────────────────────────────────────────────────────────

const conclusion = word("success", "failure", "neutral");
const proof = { gate: id, head: sha, holds: flag };
/** `machine`: la comprobó un programa, y dice cuál y cómo. `attested`: la afirmó un agente, y dice en qué intento. */
export const Proof = oneOf("class", {
	machine: { ...proof, by: id, how: id },
	attested: { ...proof, attempt },
});
export type Proof = Infer<typeof Proof>;
const checksCommands = {
	"check.publish": {
		repo: id,
		head: sha,
		name: id,
		conclusion,
		evidence: object({ attempt, verdict_id: id, summary: text, proofs: list(Proof) }),
	},
};
const checksEvents = {
	/** `earlier`: lo que ya había con ese nombre en ese commit. `null`: no lo puede ver. */
	"check.published": { command_id: id, result: effect(object({ earlier: nullable(list(conclusion)) })) },
};

// ─── human: preguntas acotadas a una orden ───────────────────────────────────────────────────────────────────────

const questionKind = word("decision", "blocked", "grant");
const humanCommands = {
	"human.ask": {
		/** Preguntar otra vez con el mismo no muestra otra pregunta, y trae la respuesta si ya la hay. */
		question_id: id,
		order: id,
		issue: nullable(object(issue)),
		kind: questionKind,
		text,
		options: list(object({ id, label: text })),
		/** Pasado ese tiempo se recuerda. La orden sigue bloqueada: el silencio nunca es un sí. */
		remind_after_ms: whole,
	},
	"human.notify": { order: id, text },
	"human.withdraw": { question_id: id },
};
const humanEvents = {
	/** Si la pregunta, el aviso o el retiro llegaron. Que haya llegado no cierra una pregunta. */
	"human.done": { command_id: id, result: effect(nothing) },
	/**
	 * `command_id`: el de la pregunta. Se guarda hasta que le acusan recibo o la pregunta se cierra, y si se repite
	 * `human.ask` se vuelve a decir. `by`: quién contestó, comprobado por el adaptador. De un agente dice su sesión: si es
	 * un intento de la factory lo decide el host.
	 */
	"human.answered": {
		command_id: id,
		question_id: id,
		option: nullable(id),
		text,
		by: oneOf("kind", { person: { id }, agent: { session: Ref } }),
	},
};

// ─── usage y triggers: solo cuentan ──────────────────────────────────────────────────────────────────────────────

const usageEvents = {
	"limits.seen": {
		account: id,
		provider: id,
		windows: list(object({ minutes: whole, percent_milli: whole, resets_at_ms: nullable(whole) })),
	},
};
const triggersEvents = {
	/** El tiempo también es un dato: el núcleo no lee ningún reloj. */
	"clock.tick": {},
	"trigger.fired": { trigger: id, by: word("schedule", "label", "webhook"), fired_for_ms: whole },
};

// ─── Sobres ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const COMMANDS = {
	execution: executionCommands,
	machines: machinesCommands,
	scm: scmCommands,
	checks: checksCommands,
	human: humanCommands,
	usage: {},
	triggers: {},
};
export const EVENTS = {
	execution: executionEvents,
	machines: machinesEvents,
	scm: scmEvents,
	checks: checksEvents,
	human: humanEvents,
	usage: usageEvents,
	triggers: triggersEvents,
};
export const Command = where(
	oneOf("type", {
		...executionCommands,
		...machinesCommands,
		...scmCommands,
		...checksCommands,
		...humanCommands,
	}),
	// Una prueba de otro commit no prueba nada de este.
	(read) =>
		read.type === "check.publish" && read.evidence.proofs.some(({ head }) => head !== read.head) ? "head" : undefined,
);
export type Command = Infer<typeof Command>;
export const Event = oneOf("type", {
	...executionEvents,
	...machinesEvents,
	...scmEvents,
	...checksEvents,
	...humanEvents,
	...usageEvents,
	...triggersEvents,
});
export type Event = Infer<typeof Event>;

const commandEnvelope = {
	v: one,
	factory,
	/** Se repite con el mismo, y el mismo `command`, hasta que un evento lo cierra. */
	command_id: id,
	/** Quién manda sobre esa carpeta de estado: crece con cada host. */
	host_epoch: whole,
	/** De esta entrega, no del comando: si llega más tarde, no se empieza. Es para no hacer algo viejo, nada más. */
	expires_at_ms: whole,
	command: Command,
	ext: optional(extra),
};
const eventEnvelope = {
	v: one,
	/** A cuál le habla. */
	factory,
	/** Repetido con el mismo, aunque cambie la época, no cuenta dos veces. */
	event_id: id,
	/**
	 * La que le dio el host, al entregarlo: no la de cuando pasó. Cuál es la vigente lo sabe el host, no este campo.
	 */
	host_epoch: whole,
	/** Cuándo pasó. */
	at_ms: whole,
	event: Event,
	ext: optional(extra),
};

/** Lo que recibe un adaptador. `refused`: lo que falta para lo que está configurado; esa parte no arranca. */
export const ToAdapter = oneOf("type", {
	/** `adapter`: el nombre que le da la config. Es el que va en cada `Ref`. */
	welcome: { v: one, adapter: id, factory, host_epoch: whole, ext: optional(extra) },
	refused: { v: one, missing: list(id), ext: optional(extra) },
	command: commandEnvelope,
	/** Acuse de recibo: ese evento quedó anotado, y no hace falta repetirlo. */
	received: { v: one, factory, host_epoch: whole, event_id: id, ext: optional(extra) },
});
export type ToAdapter = Infer<typeof ToAdapter>;
export type CommandEnvelope = Extract<ToAdapter, { type: "command" }>;
/** Lo que dice un adaptador después del saludo. No dice quién es: eso lo pone el host. */
export const EventEnvelope = oneOf("type", { event: eventEnvelope });
export type EventEnvelope = Infer<typeof EventEnvelope>;

// ─── Pedidos de clientes: otro canal ─────────────────────────────────────────────────────────────────────────────

const size = word("low", "medium", "high");
export const REQUESTS = {
	"order.submit": {
		order: id,
		workflow: id,
		repo: id,
		issue: nullable(whole),
		brief: text,
		priority: word("normal", "high"),
		complexity: size,
		ram_gb_milli: nullable(whole),
	},
	"order.cancel": { order: id },
	/** Una persona miró una orden bloqueada y la deja seguir. */
	"order.resume": { order: id },
	/** `draining`: no toma nada nuevo y termina lo que tiene. */
	"scope.set": { repo: id, authority: word("factory", "draining", "external") },
	/** Una máquina sin workflow. */
	"placement.request": {
		ticket: id,
		role: id,
		repo: nullable(id),
		complexity: nullable(size),
		ram_gb_milli: nullable(whole),
		avoid: nullable(attempt),
	},
	"placement.release": { ticket: id },
};
export const Request = oneOf("type", REQUESTS);
export type Request = Infer<typeof Request>;
/** Lo que manda un cliente. No dice quién es: eso lo pone el host. */
export const RequestEnvelope = oneOf("type", {
	request: { v: one, request_id: id, request: Request, ext: optional(extra) },
});
export type RequestEnvelope = Infer<typeof RequestEnvelope>;

// ─── Sellos del host: lo único que lee el núcleo ─────────────────────────────────────────────────────────────────

export const Sealed = oneOf("type", {
	/** `adapter`: el nombre que le da la config, no el que él diga. */
	"sealed.event": { v: one, adapter: id, seen_at_ms: whole, told: EventEnvelope },
	"sealed.request": { v: one, actor: Actor, seen_at_ms: whole, asked: RequestEnvelope },
});
export type Sealed = Infer<typeof Sealed>;
export type SealedEvent = Extract<Sealed, { type: "sealed.event" }>;
export type SealedRequest = Extract<Sealed, { type: "sealed.request" }>;
