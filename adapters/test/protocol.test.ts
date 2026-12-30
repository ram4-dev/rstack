// Los casos de `protocol/casos/`: los mismos que corre `factory/protocol_tests.blood`.
import legacy from "node:assert";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	type CommandEnvelope,
	COMMANDS,
	EFFECTS,
	EVENTS,
	EventEnvelope,
	Hello,
	PORTS,
	RequestEnvelope,
	REQUESTS,
	Sealed,
	type SealedEvent,
	type SealedRequest,
	ToAdapter,
} from "../protocol.ts";
import { acceptEvent, acceptRequest, greet, HARMLESS, MAY, maySend, react, wayOut } from "../rules.ts";
import { read, type Shape, Unreadable, write } from "../wire.ts";

type Case = {
	case: string;
	check: "read" | "greet" | "send" | "command" | "exit" | "event" | "request";
	/** Qué se lee, en `read`. */
	as?: keyof typeof SHAPES;
	/** Lo que ya se sabe de quien manda. */
	given?: any;
	/** El mensaje; o su línea tal cual, cuando importa cómo está escrita. */
	message?: any;
	line?: string;
	/** Lo que se vuelve a escribir, si no es la misma línea. */
	writes?: string;
	/** Vuelve el mismo valor, escrito de otra forma. */
	same?: "value";
	gives: unknown;
};
const SHAPES = { hello: Hello, to_adapter: ToAdapter, event: EventEnvelope, request: RequestEnvelope, sealed: Sealed };
const KINDS = { greet: "hello", send: "to_adapter", command: "to_adapter", event: "sealed", request: "sealed" } as const;

const root = new URL("../../protocol/casos/", import.meta.url);
const files = readdirSync(root).map((file) => ({
	file,
	lines: readFileSync(new URL(file, root), "utf8").trimEnd().split("\n"),
}));
const cases = files.flatMap(({ lines }) => lines.map((line) => JSON.parse(line) as Case));

function outcome({ check, given }: Case, message: unknown): unknown {
	switch (check) {
		case "read":
			return "ok";
		case "greet":
			return greet(message as Hello, given);
		case "send":
			return maySend(given, message as CommandEnvelope);
		case "exit":
			return wayOut(given.command, given.create);
		case "command":
			return react(given, message as CommandEnvelope);
		case "event":
			return acceptEvent(given, message as SealedEvent);
		case "request":
			return acceptRequest(message as SealedRequest);
	}
}

for (const { file, lines } of files)
	describe(file, () => {
		for (const text of lines) {
			const each = JSON.parse(text) as Case;
			it(each.case, () => {
				// El caso ya está escrito como se escribe un mensaje: comparar textos compara lo que viaja.
				assert.equal(JSON.stringify(each), text);
				if (each.check === "exit") {
					assert.equal(JSON.stringify(outcome(each, undefined)), JSON.stringify(each.gives));
					return;
				}
				const shape = SHAPES[each.check === "read" ? each.as! : KINDS[each.check]] as Shape<unknown>;
				const line = each.line ?? JSON.stringify(each.message);
				let message: unknown;
				try {
					message = read(shape, line);
				} catch (error) {
					if (!(error instanceof Unreadable)) throw error;
					assert.deepEqual({ unreadable: error.field }, each.gives);
					return;
				}
				assert.equal(JSON.stringify(outcome(each, message)), JSON.stringify(each.gives));
				const back = write(shape, message);
				// Sin `strict`: el orden de las claves no cuenta, y `-0` es `0`.
				if (each.same) legacy.deepEqual(JSON.parse(back), JSON.parse(line));
				else assert.equal(back, each.writes ?? line);
			});
		}
	});

describe("los casos alcanzan", () => {
	const good = cases
		.filter(({ gives }) => gives === "ok" || (gives as { do?: string }).do === "start")
		.map(({ message }) => message ?? {});
	const types = (group: object) => Object.values(group).flatMap((port) => Object.keys(port));
	it("cada comando, evento y pedido tiene uno que se acepta", () => {
		const seen = new Set(good.map((m) => (m.command ?? m.told?.event ?? m.asked?.request)?.type));
		for (const type of [...types(COMMANDS), ...types(EVENTS), ...Object.keys(REQUESTS)])
			assert.ok(seen.has(type), `falta uno de ${type}`);
	});
	it("cada puerto rechaza un evento de quien no lo ofreció, y uno de una época vieja", () => {
		for (const port of Object.keys(PORTS) as (keyof typeof PORTS)[]) {
			const verdicts = cases
				.filter(({ check, message }) => check === "event" && message.told.event.type in EVENTS[port])
				.map(({ gives }) => gives);
			assert.ok(verdicts.includes("wrong_port"), port);
			assert.ok(verdicts.includes("stale_epoch"), port);
		}
	});
	it("cada comando tiene sus casos en cada momento de una entrega, con memoria y sin ella", () => {
		const moments = [
			"antes de empezar",
			"empezado y sin respuesta",
			"terminado y sin respuesta",
			"repetido, y la primera vez no llegó",
			"repetido y vencido",
			"repetido por un host nuevo",
			"repetido por un host viejo",
			"la primera copia llega última, y vencida",
			"la primera copia llega última, y de un host viejo",
		];
		const names = cases.map((each) => each.case);
		for (const type of types(COMMANDS))
			for (const moment of moments)
				for (const who of ["con memoria", "sin memoria"])
					assert.ok(
						names.some((name) => name.startsWith(`${type} · ${moment} · ${who}`)),
						`falta ${type} · ${moment} · ${who}`,
					);
	});
	it("sin memoria, ningún «no pasó nada» de algo que cambia depende del momento", () => {
		for (const { case: name, check, given, message, gives } of cases) {
			const { do: does, why } = gives as { do?: string; why?: string };
			if (check !== "command" || does !== "none" || !(EFFECTS as readonly string[]).includes(message.command.type)) continue;
			if (given.record === null) assert.ok(why === "unsupported" || why === "invalid", name);
			else assert.equal(given.record.is, "never", name);
		}
	});
	it("de cada comando que cambia algo se sabe cómo salir de un unknown, y el README lo dice", () => {
		const readme = readFileSync(new URL("../../protocol/README.md", import.meta.url), "utf8");
		for (const type of EFFECTS) {
			const row = readme.split("\n").find((line) => line.startsWith("|") && line.includes(`\`${type}\``) && line.includes("→"));
			assert.ok(row, `falta la salida de ${type}`);
			const way = wayOut(type, "inert");
			assert.equal(way.do === "another", HARMLESS.includes(type) || type === "session.create", type);
			assert.ok(row.includes(way.do === "read" ? `\`${way.with}\`` : "→ Mandar otro"), `${type}: ${row}`);
		}
	});
	it("cada fila de quién puede qué tiene uno que puede y uno que no", () => {
		for (const row of Object.keys(MAY)) {
			const kind = row.startsWith("answer.") ? row.slice("answer.".length) : undefined;
			const verdicts = cases
				.filter(({ check, given, message }) =>
					kind === undefined
						? check === "request" && message.asked.request.type === row
						: check === "event" && given.sent[0]?.question?.kind === kind,
				)
				.map(({ gives }) => gives);
			assert.ok(verdicts.includes("ok") && verdicts.includes("not_allowed"), row);
		}
	});
});

it("no se escribe algo que del otro lado no se lee", () => {
	const good = cases.find((each) => each.case === "un evento")!.message;
	const refuses = (message: unknown, field: string) =>
		assert.throws(() => write(EventEnvelope, message as EventEnvelope), (error) => error instanceof Unreadable && error.field === field);
	write(EventEnvelope, good);
	refuses({ ...good, color: "rojo" }, "color");
	refuses({ ...good, at_ms: 1.5 }, "at_ms");
	refuses({ ...good, event_id: "\ud83d" }, "");
	refuses({ ...good, ext: { a: 0.1, b: { c: [[[]]], d: "\ud83d" } } }, "");
	let deep: unknown = 1;
	for (let i = 0; i < 40; i++) deep = [deep];
	refuses({ ...good, ext: { deep } }, "");
});

it("los tipos del núcleo no nombran ningún harness, servicio ni producto", () => {
	// Los largos se buscan en cualquier parte y sin separadores: `gitHubId`, `git_hub`, `roamSession`.
	const long = /roam|github|gitlab|agentbase|opencode|codex|claude|collie|captain|balancer|durable/i;
	// Los cortos, como palabra entera: en el texto tal cual, y con `_` y las mayúsculas de adentro separadas.
	const short = /\b(?:pi|gh|prs?)\b/i;
	const names = (text: string) =>
		long.exec(text.replaceAll(/[_-]/g, ""))?.[0] ??
		short.exec(text)?.[0] ??
		short.exec(text.replaceAll(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " "))?.[0];
	// El borrador nombraba uno en `transport`.
	for (const text of [
		'transport: "roam" | "ssh"',
		"GitHub",
		"AgentBase",
		"las PRs",
		"una PR",
		"githubId: string",
		"git_hub",
		"roam_session: Id",
		"piSession",
		"PI_HOME",
		"gh_token",
	])
		assert.ok(names(text), text);
	for (const text of ["copiar", "api", "sprint", "tapia", "high"]) assert.equal(names(text), undefined, text);
	const repo = new URL("../../", import.meta.url);
	for (const file of ["protocol", "wire", "rules"])
		for (const path of [`factory/${file}.blood`, `adapters/${file}.ts`])
			assert.equal(names(readFileSync(new URL(path, repo), "utf8")), undefined, path);
});
