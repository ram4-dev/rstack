// Los casos de `protocol/casos/`: los mismos que corre `factory/protocol_tests.blood`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	type CommandEnvelope,
	COMMANDS,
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
import { acceptCommand, acceptEvent, acceptRequest, greet, MAY } from "../rules.ts";
import { read, type Shape, Unreadable, write } from "../wire.ts";

type Case = {
	case: string;
	check: "read" | "greet" | "command" | "event" | "request";
	/** Qué se lee, en `read`. */
	as?: keyof typeof SHAPES;
	/** Lo que ya se sabe de quien manda. */
	given?: any;
	/** El mensaje; o su línea tal cual, cuando importa cómo está escrita. */
	message?: any;
	line?: string;
	/** Lo que se vuelve a escribir, si no es la misma línea. */
	writes?: string;
	gives: unknown;
};
const SHAPES = { hello: Hello, to_adapter: ToAdapter, event: EventEnvelope, request: RequestEnvelope, sealed: Sealed };
const KINDS = { greet: "hello", command: "to_adapter", event: "sealed", request: "sealed" } as const;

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
			return greet(message as Hello, given.needs, given.host_epoch);
		case "command":
			return acceptCommand(given, message as CommandEnvelope);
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
				assert.equal(write(shape, message), each.writes ?? line);
			});
		}
	});

describe("los casos alcanzan", () => {
	const good = cases.filter(({ gives }) => gives === "ok").map(({ message }) => message ?? {});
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

it("los tipos del núcleo no nombran ningún harness, servicio ni producto", () => {
	const named = /\b(roam|pi|github|gitlab|gh|durable|collie|captain|balancer|rebaño|claude|codex|opencode|agentbase|pr)\b/i;
	// Con guiones bajos y mayúsculas adentro también: `roamSession`, `github_id`.
	const words = (text: string) => text.replaceAll(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
	const names = (text: string) => named.exec(words(text))?.[0];
	// El borrador nombraba uno en `transport`.
	assert.equal(names('transport: "roam" | "ssh"'), "roam");
	assert.equal(names("githubId: string"), "github");
	assert.equal(names("roam_session: Id"), "roam");
	const repo = new URL("../../", import.meta.url);
	for (const file of ["protocol", "wire", "rules"])
		for (const path of [`factory/${file}.blood`, `adapters/${file}.ts`])
			assert.equal(names(readFileSync(new URL(path, repo), "utf8")), undefined, path);
});
