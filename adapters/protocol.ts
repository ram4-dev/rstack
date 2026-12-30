// El contrato de RStack Factory, versión 1: qué se dicen el host, los adaptadores y los clientes. Solo formas.
// Un mensaje por línea, en JSON. `factory/protocol.blood` tiene las mismas; se explican en `protocol/README.md`.
//
// Todo campo está siempre: `null` es «no se sabe» o «no hay», nunca cero ni vacío. Las excepciones son `ext` y los
// puertos que un adaptador no tiene. Todo número es un entero desde 0: `_milli` son milésimas de la unidad que dice el
// nombre, y `_micro`, millonésimas.

import { createHash } from "node:crypto";
import { extra, flag, fromOne, id, type Infer, list, nullable, object, one, oneOf, optional, sha, sha256, text, where, whole, word } from "./wire.ts";

// ─── Identidad ───────────────────────────────────────────────────────────────────────────────────────────────────

/** De un adaptador, opaco: se guarda y se devuelve igual, sin mirarlo. */
export const Ref = object({ adapter: id, value: id });
export type Ref = Infer<typeof Ref>;
/** Quién pide o contesta. `agent`: uno que usa la factory. `attempt`: uno que abrió la factory, para una orden. */
export const Actor = object({ kind: word("person", "agent", "attempt"), id });
export type Actor = Infer<typeof Actor>;
/** Lo pone la factory: `orden/etapa/n`. */
const attempt = id;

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

/** Los comandos que cambian algo, por puerto. Los demás solo miran, y repetirlos no hace daño. */
const EFFECTS_OF = {
	execution: ["session.create", "turn.submit", "turn.cancel", "session.archive"],
	scm: ["issue.comment", "issue.label", "change.ready"],
	checks: ["check.publish"],
	human: ["human.ask", "human.notify", "human.withdraw"],
} as const;
export const EFFECTS = Object.values(EFFECTS_OF).flat();
export type EffectName = (typeof EFFECTS)[number];
/** Lo que un adaptador promete de un puerto, y cambia qué puede contestar tras un corte. */
const promises = <E extends readonly string[]>(effects: E) => ({
	/** Anota cada comando antes de empezarlo y su resultado al terminar, y no lo pierde si se corta. */
	remembers: flag,
	/** Guarda la mayor época que vio donde la ven todos los hosts que lo usan. Sin eso, nada frena a uno viejo. */
	shared_epoch: flag,
	/** Los que, repetidos con el mismo `command_id`, entran una sola vez. Solo de ese puerto, y una vez cada uno. */
	idempotent: where(list(word(...effects)), (read) => (new Set(read).size === read.length ? undefined : "idempotent")),
});
const facts = <E extends readonly string[]>(effects: E) => nullable(object(promises(effects)));
export const ExecutionFacts = object({
	/** `inert`: una sesión creada no hace nada hasta su primer envío. `starts_work`: crear ya es trabajar. */
	create: word("inert", "starts_work"),
	...promises(EFFECTS_OF.execution),
});
export type ExecutionFacts = Infer<typeof ExecutionFacts>;

/** Lo primero que dice un adaptador. Hasta que se le contesta, no recibe nada. */
export const Hello = oneOf("type", {
	hello: {
		v: one,
		adapter: id,
		build: text,
		ports: object({
			execution: port(
				/** `null`, en cualquier puerto: no los sabe, y así no entra. */
				nullable(ExecutionFacts),
				"archive",
				"continue",
				"workspace",
				"cage",
				"typed_failures",
				"push",
				"usage",
			),
			machines: port(noFacts, "occupancy", "identity"),
			scm: port(facts(EFFECTS_OF.scm), "comment", "label", "ready", "rules"),
			checks: port(facts(EFFECTS_OF.checks), "read_own"),
			human: port(facts(EFFECTS_OF.human), "options", "grant"),
			usage: port(noFacts, "limits", "cost"),
			triggers: port(noFacts, "schedule", "label", "webhook"),
		}),
		ext: optional(extra),
	},
});
export type Hello = Infer<typeof Hello>;

// ─── Resultados ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que impide empezar un comando, sin haber mirado nada. */
const HINDRANCES = ["stale_epoch", "expired", "unsupported", "invalid"] as const;
const hindrance = word(...HINDRANCES);
export type Hindrance = Infer<typeof hindrance>;
const refusal = word(
	...HINDRANCES,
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
 * `none`: consta que no pasó nada, y que ese comando ya no va a empezar. `unknown`: no se sabe. No cierra el comando.
 */
const effect = <T>(value: Reader<T>) => effectOr(value, refusal);
const nothing = object({});

// ─── execution: sesiones de agentes ──────────────────────────────────────────────────────────────────────────────

/** Lo que se le dice a un rol. `sha256` es el de `text`: con la plantilla y los campos se comprueba qué se mandó. */
export const Assignment = where(
	object({ template: id, fields: list(object({ name: id, value: text })), text, sha256 }),
	(read) => {
		if (new Set(read.fields.map(({ name }) => name)).size !== read.fields.length) return "fields";
		return createHash("sha256").update(read.text).digest("hex") === read.sha256 ? undefined : "sha256";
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

/** Mensajes de otros que entraron en el turno. `null`: no se sabe, y no vale por cero. */
const foreign_inputs = nullable(whole);
export const TurnState = oneOf("is", {
	/** Consta que el envío no entró y ya no puede entrar. */
	absent: {},
	queued: {},
	running: {},
	// Los tres finales.
	answered: { text, usage: nullable(Usage), foreign_inputs },
	failed: {
		/** De quién es el fallo. */
		cause: word("agent", "model", "provider_limit", "infrastructure", "unknown"),
		/** En qué se apoya la causa. */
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
	 * Contesta a `turn.inspect` y a `turn.cancel`. `unknown`: no se pudo preguntar, y más tarde quizá sí. `none`: algo
	 * impidió empezar; nunca dice cómo está el turno.
	 */
	"turn.state": { command_id: id, result: effectOr(TurnState, hindrance) },
	/** Un aviso que nadie pidió. */
	"turn.changed": { ...turn, state: TurnState },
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
	 * `attempt: null`: no es de la factory, o no lo sabe.
	 */
	occupancy: nullable(list(object({ session: Ref, attempt: nullable(attempt) }))),
});
export type Machine = Infer<typeof Machine>;
const machinesCommands = { "machines.observe": { max_age_ms: whole } };
const machinesEvents = { "machines.observed": { command_id: id, result: effect(object({ machines: list(Machine) })) } };

// ─── scm: issues, cambios y reglas del repo ──────────────────────────────────────────────────────────────────────

const issue = { repo: id, number: whole };
const change = { repo: id, number: whole };
export const Issue = object({
	...issue,
	author: id,
	state: word("open", "completed", "discarded"),
	labels: list(text),
	/** Los que todavía lo frenan, también de otro repo. Uno descartado sigue frenando. */
	blocked_by: list(object(issue)),
	body_sha256: sha256,
});
export type Issue = Infer<typeof Issue>;
export const Change = object({
	...change,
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
	/** `mark` va escondida en el comentario: con ella se ve si ya está. */
	"issue.comment": { ...issue, mark: id, text },
	/** Busca un comentario por su marca. */
	"comment.read": { ...issue, mark: id },
	"issue.label": { ...issue, add: list(id), remove: list(id) },
	"change.read": change,
	"change.ready": { ...change, expect_head: sha, ready: flag },
	"branch.read": { repo: id, branch: id },
};
const scmEvents = {
	"issue.seen": { command_id: id, result: effect(Issue) },
	"change.seen": { command_id: id, result: effect(Change) },
	"branch.seen": { command_id: id, result: effect(BranchRules) },
	"comment.seen": { command_id: id, result: effect(object({ found: flag, url: nullable(text) })) },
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
		/** Preguntar otra vez con el mismo no muestra otra pregunta. */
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
	/** Si la pregunta, el aviso o el retiro llegaron. */
	"human.done": { command_id: id, result: effect(nothing) },
	/** `command_id`: el de la pregunta. `by`: quién contestó, comprobado por el adaptador. */
	"human.answered": { command_id: id, question_id: id, option: nullable(id), text, by: Actor },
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
export const Command = oneOf("type", {
	...executionCommands,
	...machinesCommands,
	...scmCommands,
	...checksCommands,
	...humanCommands,
});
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
	/** Se repite con el mismo hasta que un evento lo cierra. Solo cambian `again` y `host_epoch`. */
	command_id: id,
	/** Ya se mandó antes, o pudo haberse mandado. */
	again: flag,
	/** Quién manda sobre la carpeta de estado: crece con cada host. */
	host_epoch: whole,
	/** Desde ese momento ya no se empieza. No dice que no haya empezado antes. */
	expires_at_ms: whole,
	command: Command,
	ext: optional(extra),
};
const eventEnvelope = {
	v: one,
	/** Dicho otra vez es el mismo. Con otro `event` es un error, no una corrección. */
	event_id: id,
	/** La que le dio el host. Cuál es la vigente lo sabe el host, no este campo. */
	host_epoch: whole,
	at_ms: whole,
	event: Event,
	ext: optional(extra),
};

/** Lo que recibe un adaptador. `refused`: lo que falta para lo que está configurado; esa parte no arranca. */
export const ToAdapter = oneOf("type", {
	welcome: { v: one, host_epoch: whole, ext: optional(extra) },
	refused: { v: one, missing: list(id), ext: optional(extra) },
	command: commandEnvelope,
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
