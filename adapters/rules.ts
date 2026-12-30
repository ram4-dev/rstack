// Lo que se comprueba de un mensaje ya leído, contra lo que se sabe de quien lo manda. No decide qué sigue.
// `factory/rules.blood` hace lo mismo.

import { createHash } from "node:crypto";
import {
	type Actor,
	Command,
	type CommandEnvelope,
	EFFECTS,
	EVENTS,
	type Event,
	type Hello,
	type ExecutionFacts,
	type Refusal,
	PORTS,
	type PortName,
	type Ref,
	type Request,
	type SealedEvent,
	type SealedRequest,
	type ToAdapter,
	type TurnState,
} from "./protocol.ts";

const PORT_NAMES = Object.keys(PORTS) as PortName[];

/** Si repetir ese comando con el mismo `command_id` no hace nada de más. Con los otros es inofensivo. */
const repeatable = (type: Command["type"], facts: Pick<ExecutionFacts, "create" | "submit_idempotent">) =>
	type === "session.create" ? facts.create !== "starts_work" : type === "turn.submit" ? facts.submit_idempotent : true;

/**
 * Lo que un adaptador ofrece y acá se habla: `execution/1`, `execution/1:continue`. Un puerto con otra versión mayor, o
 * con una menor más nueva que la de acá, no cuenta. `execution/1:repeats`: ahí todo comando se puede repetir.
 */
export function offers(hello: Hello): string[] {
	return PORT_NAMES.flatMap((name) => {
		const port = hello.ports[name];
		const { major, minor } = PORTS[name];
		if (port === undefined || port.major !== major || port.minor > minor) return [];
		const { facts } = port;
		const told: string[] = facts === null ? [] : ["facts"];
		if (facts !== null && "remembers" in facts) {
			if (facts.remembers) told.push("remembers");
			if (facts.shared_epoch) told.push("shared_epoch");
			if ("create" in facts && repeatable("session.create", facts) && repeatable("turn.submit", facts)) told.push("repeats");
		}
		return [`${name}/${major}`, ...[...told, ...port.capabilities].map((each) => `${name}/${major}:${each}`)];
	});
}

/** Los puertos con comandos que cambian algo. */
const CHANGES = ["execution/1", "scm/1", "checks/1", "human/1"];
/** Si una palabra de `offers` es de un puerto que la config le permite a ese adaptador. */
const permitted = (word: string, allowed: readonly PortName[]) => allowed.some((name) => word.startsWith(`${name}/`));

/**
 * Contesta el saludo. `needs`: lo que exigen los workflows configurados, con las palabras de `offers`. `allowed`: los
 * puertos que la config le permite; uno que ofrezca de más no cuenta. `real`: hay algo de verdad en juego, no una prueba.
 */
export function greet(
	hello: Hello,
	{ needs, allowed, real, host_epoch }: { needs: readonly string[]; allowed: readonly PortName[]; real: boolean; host_epoch: number },
): ToAdapter {
	const has = offers(hello).filter((word) => permitted(word, allowed));
	// Sin sus hechos no se sabe qué puede contestar tras un corte: hacen falta aunque nadie los pida.
	const ports = has.filter((word) => !word.includes(":"));
	const facts = ports.map((word) => `${word}:facts`);
	// Sin la época donde la vean todos, un host viejo sigue mandando.
	const guards = real ? ports.filter((word) => CHANGES.includes(word)).map((word) => `${word}:shared_epoch`) : [];
	// De un `unknown` se sale repitiendo: si no se puede, queda para una persona.
	if (real && has.includes("execution/1")) guards.push("execution/1:repeats");
	const missing = [...new Set([...needs, ...facts, ...guards])].filter((need) => !has.includes(need));
	return missing.length === 0 ? { type: "welcome", v: 1, host_epoch } : { type: "refused", v: 1, missing };
}

/** Lo que hay que ofrecer para recibir ese comando. */
export function needsOf(command: Command): string[] {
	switch (command.type) {
		case "session.create":
			return command.workspace === null ? ["execution/1"] : ["execution/1", "execution/1:workspace"];
		case "turn.submit":
			return command.turn > 1 ? ["execution/1", "execution/1:continue"] : ["execution/1"];
		case "turn.inspect":
		case "turn.cancel":
			return ["execution/1"];
		case "session.archive":
			return ["execution/1", "execution/1:archive"];
		case "machines.observe":
			return ["machines/1"];
		case "issue.read":
		case "change.read":
			return ["scm/1"];
		case "issue.comment":
			return ["scm/1", "scm/1:comment"];
		case "issue.label":
			return ["scm/1", "scm/1:label"];
		case "change.ready":
			return ["scm/1", "scm/1:ready"];
		case "branch.read":
			return ["scm/1", "scm/1:rules"];
		case "check.publish":
			return ["checks/1"];
		case "human.ask":
			return [
				"human/1",
				...(command.options.length > 0 ? ["human/1:options"] : []),
				...(onlyPerson(command.kind) ? ["human/1:grant"] : []),
			];
		case "human.notify":
		case "human.withdraw":
			return ["human/1"];
	}
}

/** El contenido de un comando, resumido: con el mismo `command_id` no puede cambiar. */
export const fingerprint = (command: Command): string =>
	createHash("sha256").update(JSON.stringify(Command(command, ""))).digest("hex");

const isEffect = (type: Command["type"]) => (EFFECTS as readonly string[]).includes(type);

/** Por qué ese adaptador no puede hacerlo nunca, mirando solo el comando. */
function never(self: { adapter: string; offers: readonly string[] }, command: Command): "unsupported" | "invalid" | null {
	if (!needsOf(command).every((need) => self.offers.includes(need))) return "unsupported";
	const ref = "session" in command ? command.session : "machine" in command ? command.machine : null;
	return ref !== null && ref.adapter !== self.adapter ? "invalid" : null;
}

/** Un adaptador, ante un comando que le llega. */
export type Receiver = {
	adapter: string;
	offers: readonly string[];
	/** La mayor que le dio un host, aunque no haya sido este. */
	epoch: number;
	now_ms: number;
	/** De sus hechos. */
	create: ExecutionFacts["create"];
	submit_idempotent: boolean;
	/** Lo que anotó de este `command_id`. `null`: no tiene memoria. `sha256`: el `fingerprint` de lo que anotó. */
	record: { is: "never" } | { is: "started" | "finished"; sha256: string } | null;
	/** En un envío: anotó que ya no entra, porque se canceló el turno o porque contestó `absent`. */
	cancelled: boolean;
};
export type Reaction =
	/** Hacerlo, y contestar con lo que dé. `none` solo si es la primera vez, y con memoria; si no, `unknown`. */
	| { do: "start" }
	/** Contestar otra vez el resultado anotado. */
	| { do: "repeat" }
	/** Buscar cómo salió, sin volver a hacerlo. Si no aparece, `unknown`. */
	| { do: "look" }
	/** Contestar `unknown`, sin hacer nada. */
	| { do: "unknown" }
	/** Contestar `none` y, si cambia algo, anotarlo como terminado: ese comando no empieza nunca más. */
	| { do: "none"; why: Refusal }
	/** Ya se le mandó otra cosa con ese `command_id`. Es un error de quien manda: contestar `unknown` y avisar. */
	| { do: "conflict" };

/**
 * Qué hace un adaptador con un comando. Mira y anota en un solo paso, justo antes de empezar, y de a uno por
 * `command_id`. Los mensajes pueden llegar repetidos y en cualquier orden.
 */
export function react(self: Receiver, { host_epoch, expires_at_ms, command }: CommandEnvelope): Reaction {
	const why = never(self, command);
	// Una entrega vieja no se empieza. No dice nada de lo que pasó con las otras.
	const old = host_epoch < self.epoch || self.now_ms >= expires_at_ms;
	const { record } = self;
	if (!isEffect(command.type) || record?.is === "never") {
		if (why !== null) return { do: "none", why };
		if (old) return { do: "unknown" };
		return command.type === "turn.submit" && self.cancelled ? { do: "none", why: "cancelled" } : { do: "start" };
	}
	if (record === null) return { do: why !== null || old ? "unknown" : "start" };
	if (record.sha256 !== fingerprint(command)) return { do: "conflict" };
	if (record.is === "finished") return { do: "repeat" };
	if (why !== null || old) return { do: "unknown" };
	return { do: repeatable(command.type, self) && !self.cancelled ? "start" : "look" };
}

/** Un comando que se anotó para mandar, con lo que hace falta para repetirlo y reconocer su respuesta. */
export type Sent = {
	command_id: string;
	adapter: string;
	command: Command["type"];
	/** Su `fingerprint`. */
	sha256: string;
	/** Lo que ya contestó. Un `unknown` no se anota: no cierra nada. */
	result: "done" | "none" | null;
	/** Ya no se espera: se retiró, o se canceló la orden. */
	dropped: boolean;
	/** `answered`: ya la contestó quien podía. Que la pregunta haya llegado no la contesta. */
	question: { question_id: string; kind: QuestionKind; options: string[]; answered: boolean } | null;
};

/** Lo que mira el host antes de mandar un comando, la primera vez y cada vez que lo repite. Lo que no da `ok` no sale. */
export function maySend(
	self: { adapter: string; offers: readonly string[]; sent: readonly Sent[] },
	{ command_id, command }: CommandEnvelope,
): "ok" | "unnoted" | "conflict" | "closed" | "unsupported" | "invalid" {
	const noted = self.sent.find((each) => each.command_id === command_id);
	// Si se corta entre mandar y anotar, el que sigue no sabe que salió: puede usar otro id, y se hace dos veces.
	if (noted === undefined) return "unnoted";
	if (noted.adapter !== self.adapter || noted.sha256 !== fingerprint(command)) return "conflict";
	if (noted.dropped || noted.result !== null) return "closed";
	return never(self, command) ?? "ok";
}
type QuestionKind = Extract<Command, { type: "human.ask" }>["kind"];

/** Qué comandos contesta cada evento. Uno que no figura no contesta ninguno. */
const ANSWERS: { readonly [T in Event["type"]]?: readonly Command["type"][] } = {
	"session.created": ["session.create"],
	"turn.submitted": ["turn.submit"],
	"turn.state": ["turn.inspect", "turn.cancel"],
	"session.archived": ["session.archive"],
	"machines.observed": ["machines.observe"],
	"issue.seen": ["issue.read"],
	"change.seen": ["change.read"],
	"branch.seen": ["branch.read"],
	"scm.done": ["issue.comment", "issue.label", "change.ready"],
	"check.published": ["check.publish"],
	"human.done": ["human.ask", "human.notify", "human.withdraw"],
	"human.answered": ["human.ask"],
};

/** Quién puede cada pedido, y contestar cada tipo de pregunta. Un intento de la factory no puede ninguno. */
export const MAY: { readonly [T in Request["type"] | `answer.${QuestionKind}`]: readonly Actor["kind"][] } = {
	"order.submit": ["person", "agent"],
	"order.cancel": ["person", "agent"],
	"order.resume": ["person"],
	"scope.set": ["person"],
	"placement.request": ["person", "agent"],
	"placement.release": ["person", "agent"],
	"answer.decision": ["person", "agent"],
	/** Contestarla es retomar la orden. */
	"answer.blocked": ["person"],
	"answer.grant": ["person"],
};

/** Si solo una persona puede contestar: entonces el adaptador tiene que poder comprobar quién contesta. */
const onlyPerson = (kind: QuestionKind) => MAY[`answer.${kind}`].every((who) => who === "person");

export const acceptRequest = ({ actor, asked }: SealedRequest): "ok" | "not_allowed" =>
	MAY[asked.request.type].includes(actor.kind) ? "ok" : "not_allowed";

export type Verdict =
	| "ok"
	/** Una sesión de más: el comando ya se contestó con otra, o ya no se espera. Hay que limpiarla. */
	| "lost"
	/** Contesta un comando que ya no se espera, o repite lo que ya dijo. */
	| "late"
	/** Un `done` y un `none` del mismo comando. Vale el `done`, y hay que avisar: ese adaptador mintió. */
	| "contradicts"
	/** No ofreció ese puerto, o la config no se lo permite. */
	| "wrong_port"
	| "stale_epoch"
	/** Dice una época que este host todavía no dio. No prueba que haya otro: eso lo mira el host por su cuenta. */
	| "future_epoch"
	/** Nombra algo de otro adaptador. */
	| "foreign_ref"
	/** Esa sesión no es la de ese intento, o no se le mandó ese turno. */
	| "wrong_session"
	/** Da un dato que no declaró que sabe dar. Lo que no sabe va en `null`. */
	| "undeclared"
	/** Nadie le mandó ese comando a ese adaptador, o eso no se contesta así. */
	| "unasked"
	| "not_allowed"
	| "not_an_option";

/** Todo lo que un evento dice que es de su adaptador. */
function refsOf(event: Event): Ref[] {
	if (event.type === "turn.changed") return [event.session];
	if (event.type === "session.created" && event.result.effect === "done") return [event.result.value.session];
	if (event.type === "machines.observed" && event.result.effect === "done")
		return event.result.value.machines.flatMap(({ ref, occupancy }) => [
			ref,
			...(occupancy ?? []).map(({ session }) => session),
		]);
	return [];
}

/** Lo que hay que haber declarado para dar los datos que un evento da. */
function claimsOf(event: Event): string[] {
	if (event.type === "limits.seen") return ["usage/1:limits"];
	if (event.type === "trigger.fired") return [`triggers/1:${event.by}`];
	if (event.type === "turn.changed") return ["execution/1:push", ...claimsOfTurn(event.state)];
	if (!("result" in event) || event.result.effect !== "done") return [];
	switch (event.type) {
		case "session.created":
			return event.result.value.workspace === "none" ? [] : ["execution/1:workspace"];
		case "turn.state":
			return claimsOfTurn(event.result.value);
		case "machines.observed":
			return event.result.value.machines.flatMap(({ identity, occupancy }) => [
				...(identity === null ? [] : ["machines/1:identity"]),
				...(occupancy === null ? [] : ["machines/1:occupancy"]),
			]);
		case "check.published":
			return event.result.value.earlier === null ? [] : ["checks/1:read_own"];
		default:
			return [];
	}
}
function claimsOfTurn(state: TurnState): string[] {
	const claims: string[] = [];
	if ("foreign_inputs" in state && state.foreign_inputs !== null) claims.push("execution/1:foreign_inputs");
	if (state.is === "failed" && state.basis === "typed") claims.push("execution/1:typed_failures");
	if (state.is === "answered" && state.usage !== null) {
		claims.push("execution/1:usage");
		if (state.usage.cost_usd_micro !== null) claims.push("usage/1:cost");
	}
	return claims;
}

/** Una sesión que se aceptó, de qué intento es y cuál fue el último turno que se le mandó: 0 si ninguno. */
export type Session = { session: Ref; attempt: string; turn: number };
const same = (a: Ref, b: Ref) => a.adapter === b.adapter && a.value === b.value;

/** Lo que el host sabe de un adaptador por su cuenta. Nada de esto sale de un mensaje suyo, salvo `offers`. */
export type Known = {
	/** Lo que dijo en su saludo. */
	offers: readonly string[];
	/** Los puertos que la config le permite. */
	allowed: readonly PortName[];
	/** La vigente. */
	epoch: number;
	sent: readonly Sent[];
	sessions: readonly Session[];
};

/** Lo que mira el host, y otra vez el núcleo, antes de creerle a un evento. */
export function acceptEvent(known: Known, { adapter, told }: SealedEvent): Verdict {
	const { event } = told;
	const has = known.offers.filter((word) => permitted(word, known.allowed));
	const port = PORT_NAMES.find((name) => event.type in EVENTS[name])!;
	if (!has.includes(`${port}/${PORTS[port].major}`)) return "wrong_port";
	if (told.host_epoch < known.epoch) return "stale_epoch";
	if (told.host_epoch > known.epoch) return "future_epoch";
	if (refsOf(event).some((ref) => ref.adapter !== adapter)) return "foreign_ref";
	if (!claimsOf(event).every((claim) => has.includes(claim))) return "undeclared";
	const sessionOf = (ref: Ref) => known.sessions.find(({ session }) => same(session, ref));
	if (event.type === "turn.changed") {
		// Avisa cómo va un turno que se mandó. Lo demás solo se dice cuando se pregunta.
		if (event.state.is === "absent" || event.state.is === "shared") return "unasked";
		const own = sessionOf(event.session);
		return own?.attempt === event.attempt && event.turn <= own.turn ? "ok" : "wrong_session";
	}
	if (!("command_id" in event)) return "ok";
	const sent = known.sent.find((each) => each.command_id === event.command_id && each.adapter === adapter);
	if (sent === undefined || !ANSWERS[event.type]!.includes(sent.command)) return "unasked";
	if (event.type === "human.answered") {
		const { question } = sent;
		if (question === null || question.question_id !== event.question_id) return "unasked";
		if (sent.dropped || question.answered) return "late";
		if (onlyPerson(question.kind) && !has.includes("human/1:grant")) return "undeclared";
		if (!MAY[`answer.${question.kind}`].includes(event.by.kind)) return "not_allowed";
		return event.option === null || question.options.includes(event.option) ? "ok" : "not_an_option";
	}
	const { effect } = event.result;
	if (isEffect(sent.command)) {
		// Sin memoria no puede saber que no pasó.
		if (effect === "none" && !has.includes(`${port}/1:remembers`)) return "undeclared";
		if (effect !== "unknown" && sent.result !== null && sent.result !== effect) return "contradicts";
	}
	// No frenarse contesta a un pedido de frenar: sin él, el turno está corriendo.
	if (event.type === "turn.state" && event.result.effect === "done")
		if (event.result.value.is === "shared" && sent.command !== "turn.cancel") return "unasked";
	const closed = sent.dropped || sent.result !== null;
	if (event.type === "session.created" && event.result.effect === "done") {
		const own = sessionOf(event.result.value.session);
		// Una que ya se aceptó no está perdida, y limpiarla frenaría trabajo.
		if (own !== undefined) return closed ? "late" : "wrong_session";
		return closed ? "lost" : "ok";
	}
	if (closed) return "late";
	if (event.type === "machines.observed" && event.result.effect === "done") {
		const there = event.result.value.machines.flatMap(({ occupancy }) => occupancy ?? []);
		const wrong = there.some(({ session, attempt }) => {
			const own = sessionOf(session);
			return own !== undefined && attempt !== null && own.attempt !== attempt;
		});
		return wrong ? "wrong_session" : "ok";
	}
	return "ok";
}

/**
 * Si con ese evento el turno ya no corre ni puede correr. Recién ahí la máquina queda libre: que la orden se haya
 * cancelado no la libera.
 */
export function endsTurn(known: Known, sealed: SealedEvent): boolean {
	if (acceptEvent(known, sealed) !== "ok") return false;
	const { event } = sealed.told;
	if (event.type === "session.archived") return event.result.effect === "done";
	const state =
		event.type === "turn.changed"
			? event.state
			: event.type === "turn.state" && event.result.effect === "done"
				? event.result.value
				: null;
	// Sin memoria, que el envío no esté no dice que no vaya a entrar.
	if (state?.is === "absent") return known.offers.includes("execution/1:remembers");
	return state !== null && ["answered", "failed", "cancelled"].includes(state.is);
}
