// Lo que se comprueba de un mensaje ya leído, contra lo que se sabe de quien lo manda. No decide qué sigue.
// `factory/rules.blood` hace lo mismo.

import {
	type Actor,
	type Command,
	type CommandEnvelope,
	EFFECTS,
	EVENTS,
	type Event,
	type Hello,
	type Hindrance,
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
		return [word, ...(port.facts === null ? [] : [`${word}:facts`]), ...port.capabilities.map((each) => `${word}:${each}`)];
	});
}

/** Si una palabra de `offers` es de un puerto que la config le permite a ese adaptador. */
const permitted = (word: string, allowed: readonly PortName[]) => allowed.some((name) => word.startsWith(`${name}/`));

/**
 * Contesta el saludo. `needs`: lo que exigen los workflows configurados, con las palabras de `offers`. `allowed`: los
 * puertos que la config le permite; uno que ofrezca de más no cuenta.
 */
export function greet(
	hello: Hello,
	{ needs, allowed, host_epoch }: { needs: readonly string[]; allowed: readonly PortName[]; host_epoch: number },
): ToAdapter {
	const has = offers(hello).filter((word) => permitted(word, allowed));
	// Sin sus hechos no se sabe qué puede contestar tras un corte: hacen falta aunque nadie los pida.
	const facts = has.filter((word) => !word.includes(":")).map((word) => `${word}:facts`);
	const missing = [...new Set([...needs, ...facts])].filter((need) => !has.includes(need));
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
				...(command.kind === "grant" ? ["human/1:grant"] : []),
			];
		case "human.notify":
		case "human.withdraw":
			return ["human/1"];
	}
}

/** Un adaptador, ante un comando que le llega. */
export type Receiver = {
	adapter: string;
	offers: readonly string[];
	/** La mayor que le dio un host, aunque no haya sido este. */
	epoch: number;
	now_ms: number;
	/** De sus hechos. */
	idempotent: readonly Command["type"][];
	/** Lo que le consta de este `command_id`. `null`: nada, porque no lleva registro. */
	record: "never" | "started" | "finished" | null;
};
export type Reaction =
	/** Hacerlo, y contestar con lo que dé. Con un comando repetido, otra vez con el mismo `command_id`. */
	| { do: "start" }
	/** Contestar otra vez el resultado anotado. */
	| { do: "repeat" }
	/** Empezó y no se sabe cómo salió: buscarlo, sin volver a hacerlo. Si no aparece, `unknown`. */
	| { do: "look" }
	/** Contestar `unknown`, sin hacer nada. */
	| { do: "unknown" }
	/** Contestar `none`, sin hacer nada: consta que no empezó. */
	| { do: "none"; why: Hindrance };

/** Qué impide empezarlo ahora. */
function hindrance(self: Receiver, { host_epoch, expires_at_ms, command }: CommandEnvelope): Hindrance | null {
	if (host_epoch < self.epoch) return "stale_epoch";
	if (self.now_ms >= expires_at_ms) return "expired";
	if (!needsOf(command).every((need) => self.offers.includes(need))) return "unsupported";
	const ref = "session" in command ? command.session : "machine" in command ? command.machine : null;
	return ref !== null && ref.adapter !== self.adapter ? "invalid" : null;
}

/** Qué hace un adaptador con un comando. Se mira justo antes de empezar: en una cola, el tiempo pasa. */
export function react(self: Receiver, envelope: CommandEnvelope): Reaction {
	const { type } = envelope.command;
	const why = hindrance(self, envelope);
	const start: Reaction = why === null ? { do: "start" } : { do: "none", why };
	// Mirar no cambia nada: «no pasó nada» es verdad aunque se haya mirado antes.
	if (!(EFFECTS as readonly string[]).includes(type)) return start;
	// La primera vez que se manda, a cualquiera le consta que no empezó.
	const record = self.record ?? (envelope.again ? null : "never");
	if (record === "never") return start;
	if (record === "finished") return { do: "repeat" };
	if (why === null && self.idempotent.includes(type)) return { do: "start" };
	return { do: record === "started" ? "look" : "unknown" };
}

/** Un comando que se mandó, con lo que hace falta para reconocer su respuesta. */
export type Sent = {
	command_id: string;
	adapter: string;
	command: Command["type"];
	/** Ya no se espera: ya se contestó, se retiró o se mandó otro en su lugar. */
	replaced: boolean;
	question: { question_id: string; kind: QuestionKind; options: string[] } | null;
};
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

export const acceptRequest = ({ actor, asked }: SealedRequest): "ok" | "not_allowed" =>
	MAY[asked.request.type].includes(actor.kind) ? "ok" : "not_allowed";

export type Verdict =
	| "ok"
	/** Una sesión que creó un comando que ya no se espera, y que no es la de ningún intento: hay que limpiarla. */
	| "lost"
	/** Contesta un comando que ya no se espera. */
	| "late"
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

/** Una sesión que se aceptó, de qué intento es y cuál fue el último turno que se le mandó. */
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

/** Lo que mira el host, y otra vez el núcleo, antes de creerle a un evento. Lo que no da `ok` no cambia una orden. */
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
		return own?.attempt === event.attempt && event.turn >= 1 && event.turn <= own.turn ? "ok" : "wrong_session";
	}
	if (!("command_id" in event)) return "ok";
	const sent = known.sent.find((each) => each.command_id === event.command_id && each.adapter === adapter);
	if (sent === undefined || !ANSWERS[event.type]!.includes(sent.command)) return "unasked";
	if (event.type === "session.created" && event.result.effect === "done") {
		const own = sessionOf(event.result.value.session);
		// Una que ya se aceptó no está perdida, y limpiarla frenaría trabajo.
		if (sent.replaced) return own === undefined ? "lost" : "late";
		return own === undefined ? "ok" : "wrong_session";
	}
	if (sent.replaced) return "late";
	if (event.type === "turn.state" && event.result.effect === "done")
		// No frenarse contesta a un pedido de frenar: sin él, el turno está corriendo.
		return event.result.value.is === "shared" && sent.command !== "turn.cancel" ? "unasked" : "ok";
	if (event.type === "machines.observed" && event.result.effect === "done") {
		const there = event.result.value.machines.flatMap(({ occupancy }) => occupancy ?? []);
		const wrong = there.some(({ session, attempt }) => {
			const own = sessionOf(session);
			return own !== undefined && attempt !== null && own.attempt !== attempt;
		});
		return wrong ? "wrong_session" : "ok";
	}
	if (event.type !== "human.answered") return "ok";
	const { question } = sent;
	if (question === null || question.question_id !== event.question_id) return "unasked";
	if (question.kind === "grant" && !has.includes("human/1:grant")) return "undeclared";
	if (!MAY[`answer.${question.kind}`].includes(event.by.kind)) return "not_allowed";
	return event.option === null || question.options.includes(event.option) ? "ok" : "not_an_option";
}
