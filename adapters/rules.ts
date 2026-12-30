// Lo que se comprueba de un mensaje ya leído, contra lo que se sabe de quien lo manda. No decide qué sigue.
// `factory/rules.blood` hace lo mismo.

import { createHash } from "node:crypto";
import {
	type Actor,
	Command,
	type CommandEnvelope,
	type EffectName,
	EFFECTS,
	EVENTS,
	type Event,
	type Hello,
	type Hindrance,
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

/**
 * Lo que un adaptador ofrece y acá se habla: `execution/1`, `execution/1:continue`. Un puerto con otra versión mayor, o
 * con una menor más nueva que la de acá, no cuenta.
 */
export function offers(hello: Hello): string[] {
	return PORT_NAMES.flatMap((name) => {
		const port = hello.ports[name];
		const { major, minor } = PORTS[name];
		if (port === undefined || port.major !== major || port.minor > minor) return [];
		const word = `${name}/${major}`;
		// Los que son sí o no, si son sí.
		const promised = Object.entries(port.facts ?? {}).flatMap(([fact, is]) => (is === true ? [fact] : []));
		const facts = port.facts === null ? [] : ["facts", ...promised];
		return [word, ...facts.map((each) => `${word}:${each}`), ...port.capabilities.map((each) => `${word}:${each}`)];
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
		case "comment.read":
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

/** Lo que no puede cambiar de un comando al repetirlo, resumido. */
export const fingerprint = ({ expires_at_ms, command }: CommandEnvelope): string =>
	createHash("sha256").update(`${expires_at_ms} ${JSON.stringify(Command(command, ""))}`).digest("hex");

const isEffect = (type: Command["type"]): type is EffectName => (EFFECTS as readonly string[]).includes(type);
/** Los que se pueden hacer dos veces sin daño: a lo sumo, un aviso repetido. */
export const HARMLESS: readonly Command["type"][] = ["session.archive", "human.ask", "human.notify", "human.withdraw"];

/** Un adaptador, ante un comando que le llega. */
export type Receiver = {
	adapter: string;
	offers: readonly string[];
	/** La mayor que le dio un host, aunque no haya sido este. */
	epoch: number;
	now_ms: number;
	/** De sus hechos. */
	idempotent: readonly Command["type"][];
	/** Lo que anotó de este `command_id`. `null`: no lleva registro. `sha256`: el `fingerprint` de lo que anotó. */
	record: { is: "never" } | { is: "started" | "finished"; sha256: string } | null;
};
export type Reaction =
	/**
	 * Hacerlo, y contestar con lo que dé. Si ya había empezado antes, o no se sabe, un fallo no prueba nada: `unknown`.
	 */
	| { do: "start" }
	/** Contestar otra vez el resultado anotado. */
	| { do: "repeat" }
	/** Empezó y no se sabe cómo salió: buscarlo, sin volver a hacerlo. Si no aparece, `unknown`. */
	| { do: "look" }
	/** Contestar `unknown`, sin hacer nada. */
	| { do: "unknown" }
	/** Contestar `none`, y anotarlo como terminado: dicho eso, ese comando no empieza nunca más. */
	| { do: "none"; why: Hindrance }
	/** Ya se le mandó otra cosa con ese `command_id`. Es un error de quien manda: contestar `unknown` y avisar. */
	| { do: "conflict" };

/** Por qué no se puede hacer, mirando solo el comando: hoy, antes y después da lo mismo. */
function lasting(self: Receiver, command: Command): Hindrance | null {
	if (!needsOf(command).every((need) => self.offers.includes(need))) return "unsupported";
	const ref = "session" in command ? command.session : "machine" in command ? command.machine : null;
	return ref !== null && ref.adapter !== self.adapter ? "invalid" : null;
}
/** Por qué no se puede empezar en este momento. No dice nada de lo que pasó antes. */
function passing(self: Receiver, { host_epoch, expires_at_ms }: CommandEnvelope): Hindrance | null {
	if (host_epoch < self.epoch) return "stale_epoch";
	return self.now_ms >= expires_at_ms ? "expired" : null;
}

/**
 * Qué hace un adaptador con un comando. Mira y anota en un solo paso, justo antes de empezar, y de a uno por
 * `command_id`. Los mensajes pueden llegar repetidos y en cualquier orden.
 */
export function react(self: Receiver, envelope: CommandEnvelope): Reaction {
	const { type } = envelope.command;
	const never = lasting(self, envelope.command);
	const why = never ?? passing(self, envelope);
	// Mirar no cambia nada: «no pasó nada» es verdad aunque se haya mirado antes.
	if (!isEffect(type)) return why === null ? { do: "start" } : { do: "none", why };
	const { record } = self;
	const safe = why === null && (HARMLESS.includes(type) || self.idempotent.includes(type));
	if (record === null) {
		if (never !== null) return { do: "none", why: never };
		// `again: false` no prueba que sea el primero en llegar: solo que vale la pena empezar.
		return safe || (why === null && !envelope.again) ? { do: "start" } : { do: "unknown" };
	}
	if (record.is === "never") return why === null ? { do: "start" } : { do: "none", why };
	if (record.sha256 !== fingerprint(envelope)) return { do: "conflict" };
	if (record.is === "finished") return { do: "repeat" };
	return { do: safe ? "start" : "look" };
}

/**
 * Cómo se sale de un `unknown`, una vez vencido el comando. Antes, se repite el mismo. `read`: mirar qué pasó.
 * `another`: mandar otro igual. `person`: no hay forma de averiguarlo.
 */
export type WayOut = { do: "read"; with: Command["type"] } | { do: "another" } | { do: "person" };
export function wayOut(command: EffectName, create: "inert" | "starts_work"): WayOut {
	switch (command) {
		case "session.create":
			return { do: create === "inert" ? "another" : "person" };
		case "turn.submit":
		case "turn.cancel":
			return { do: "read", with: "turn.inspect" };
		case "issue.comment":
			return { do: "read", with: "comment.read" };
		case "issue.label":
			return { do: "read", with: "issue.read" };
		case "change.ready":
		case "check.publish":
			return { do: "read", with: "change.read" };
		case "session.archive":
		case "human.ask":
		case "human.notify":
		case "human.withdraw":
			return { do: "another" };
	}
}

/** Un comando que se anotó para mandar, con lo que hace falta para repetirlo y reconocer su respuesta. */
export type Sent = {
	command_id: string;
	adapter: string;
	command: Command["type"];
	/** Su `fingerprint`. */
	sha256: string;
	/** Ya se mandó, o pudo haberse mandado. */
	told: boolean;
	/** Lo que ya contestó. Un `unknown` no se anota: no cierra nada. */
	result: "done" | "none" | null;
	/** Se retiró, o se mandó otro en su lugar. */
	replaced: boolean;
	/** `answered`: ya la contestó quien podía. Que la pregunta haya llegado no la contesta. */
	question: { question_id: string; kind: QuestionKind; options: string[]; answered: boolean } | null;
};

/** Lo que mira el host antes de mandar un comando. Lo que no da `ok` no sale. */
export function maySend(
	{ adapter, sent }: { adapter: string; sent: readonly Sent[] },
	envelope: CommandEnvelope,
): "ok" | "unnoted" | "conflict" | "closed" | "not_again" {
	const noted = sent.find((each) => each.command_id === envelope.command_id);
	// Si se corta entre mandar y anotar, el que sigue lo manda como nuevo, o con ese id manda otra cosa.
	if (noted === undefined) return "unnoted";
	if (noted.adapter !== adapter || noted.sha256 !== fingerprint(envelope)) return "conflict";
	if (noted.replaced || noted.result !== null) return "closed";
	return noted.told && !envelope.again ? "not_again" : "ok";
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
	"comment.seen": ["comment.read"],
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
	/** Una sesión que creó un comando que ya no se espera, y que no es la de ningún intento: hay que limpiarla. */
	| "lost"
	/** Contesta un comando que ya no se espera, o repite lo que ya dijo. */
	| "late"
	/** Había dicho `none` y pasó: vale este. Hay que avisar, porque ese adaptador mintió. */
	| "overrides"
	/** Dice `none` y ya había dicho que pasó: vale lo anterior. Hay que avisar, porque ese adaptador mintió. */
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
	if (state.is === "failed" && state.basis === "typed") return ["execution/1:typed_failures"];
	if (state.is !== "answered" || state.usage === null) return [];
	return ["execution/1:usage", ...(state.usage.cost_usd_micro === null ? [] : ["usage/1:cost"])];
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

/** Los motivos de un `none` que valen siempre. Los demás dependen del momento, y sin memoria no prueban nada. */
const LASTING: readonly Refusal[] = ["unsupported", "invalid"];

/**
 * Lo que mira el host, y otra vez el núcleo, antes de creerle a un evento. Lo que no da `ok` u `overrides` no cambia
 * una orden.
 */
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
		// Si se preguntó otra vez con otro comando, sigue siendo la misma pregunta.
		const open = known.sent.some(
			(each) =>
				each.adapter === adapter &&
				!each.replaced &&
				each.question?.question_id === event.question_id &&
				!each.question.answered,
		);
		if (!open) return "late";
		if (onlyPerson(question.kind) && !has.includes("human/1:grant")) return "undeclared";
		if (!MAY[`answer.${question.kind}`].includes(event.by.kind)) return "not_allowed";
		return event.option === null || question.options.includes(event.option) ? "ok" : "not_an_option";
	}
	const { result } = event;
	if (isEffect(sent.command)) {
		if (result.effect === "none" && !LASTING.includes(result.why) && !has.includes(`${port}/1:remembers`))
			return "undeclared";
		if (result.effect === "none" && sent.result === "done") return "contradicts";
	}
	// No frenarse contesta a un pedido de frenar: sin él, el turno está corriendo.
	if (event.type === "turn.state" && result.effect === "done" && event.result.effect === "done")
		if (event.result.value.is === "shared" && sent.command !== "turn.cancel") return "unasked";
	const closed = sent.replaced || sent.result !== null;
	if (event.type === "session.created" && event.result.effect === "done") {
		const own = sessionOf(event.result.value.session);
		// Una que ya se aceptó no está perdida, y limpiarla frenaría trabajo.
		if (own !== undefined) return closed ? "late" : "wrong_session";
		if (sent.result === "none") return "overrides";
		return closed ? "lost" : "ok";
	}
	if (isEffect(sent.command) && result.effect === "done" && sent.result === "none") return "overrides";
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
