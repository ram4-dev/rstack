// Leer y escribir mensajes. Un mensaje se acepta entero o no se acepta: lo que no se entiende no se adivina.
// `factory/wire.blood` hace lo mismo; los casos de `protocol/casos/` los corren los dos.

/** El mayor entero que las dos puntas leen igual. */
export const MAX_NUMBER = Number.MAX_SAFE_INTEGER;
export const MAX_DEPTH = 32;

export class Unreadable extends Error {
	override readonly name = "Unreadable";
	/** El campo donde está el problema, sin su ruta. Vacío: el mensaje entero. */
	readonly field: string;
	constructor(field: string, expected: string) {
		super(field === "" ? `se esperaba ${expected}` : `${field}: se esperaba ${expected}`);
		this.field = field;
	}
}

/** Comprueba un valor y lo devuelve con sus campos en el orden del contrato. */
export type Shape<T> = (value: unknown, field: string) => T;
export type Infer<S> = S extends Shape<infer T> ? T : never;
type Optional<T> = { readonly optional: Shape<T> };
type Fields = Readonly<Record<string, Shape<unknown> | Optional<unknown>>>;
type Out<F extends Fields> = { [K in keyof F as F[K] extends Shape<unknown> ? K : never]: Infer<F[K]> } & {
	[K in keyof F as F[K] extends Shape<unknown> ? never : K]?: F[K] extends Optional<infer T> ? T : never;
};
type Flat<T> = { [K in keyof T]: T[K] };

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function readFields(value: Record<string, unknown>, fields: Fields, tag?: string): Record<string, unknown> {
	for (const key of Object.keys(value))
		if (key !== tag && !Object.hasOwn(fields, key)) throw new Unreadable(key, "un campo conocido");
	const read: Record<string, unknown> = tag === undefined ? {} : { [tag]: value[tag] };
	for (const [name, shape] of Object.entries(fields)) {
		const present = Object.hasOwn(value, name);
		if (typeof shape === "function") {
			if (!present) throw new Unreadable(name, "el campo, aunque sea null");
			read[name] = shape(value[name], name);
		} else if (present) read[name] = shape.optional(value[name], name);
	}
	return read;
}

export const object =
	<F extends Fields>(fields: F): Shape<Flat<Out<F>>> =>
	(value, field) => {
		if (!isObject(value)) throw new Unreadable(field, "un objeto");
		return readFields(value, fields) as Flat<Out<F>>;
	};
/** Uno de varios objetos: `tag` dice cuál. */
export const oneOf =
	<T extends string, V extends Readonly<Record<string, Fields>>>(
		tag: T,
		variants: V,
	): Shape<{ [K in keyof V]: Flat<{ [_ in T]: K } & Out<V[K]>> }[keyof V]> =>
	(value, field) => {
		if (!isObject(value)) throw new Unreadable(field, "un objeto");
		const which = value[tag];
		if (typeof which !== "string" || !Object.hasOwn(variants, which)) throw new Unreadable(tag, "uno conocido");
		return readFields(value, variants[which]!, tag) as never;
	};
/** El campo puede no estar. Todo otro campo está siempre. */
export const optional = <T>(shape: Shape<T>): Optional<T> => ({ optional: shape });
export const nullable =
	<T>(shape: Shape<T>): Shape<T | null> =>
	(value, field) =>
		value === null ? null : shape(value, field);
export const list =
	<T>(shape: Shape<T>): Shape<T[]> =>
	(value, field) => {
		if (!Array.isArray(value)) throw new Unreadable(field, "una lista");
		return value.map((each) => shape(each, field));
	};
export const word =
	<const W extends readonly string[]>(...words: W): Shape<W[number]> =>
	(value, field) => {
		if (typeof value !== "string" || !words.includes(value)) throw new Unreadable(field, words.join(" | "));
		return value;
	};
/** Exige algo más de lo que ya se leyó. `problem` nombra el campo, o nada si está bien. */
export const where =
	<T>(shape: Shape<T>, problem: (read: T) => string | undefined): Shape<T> =>
	(value, field) => {
		const read = shape(value, field);
		const wrong = problem(read);
		if (wrong !== undefined) throw new Unreadable(wrong, "algo que coincida");
		return read;
	};
export const text: Shape<string> = (value, field) => {
	if (typeof value !== "string") throw new Unreadable(field, "un texto");
	return value;
};
const matching =
	(pattern: RegExp, expected: string): Shape<string> =>
	(value, field) => {
		if (typeof value !== "string" || !pattern.test(value)) throw new Unreadable(field, expected);
		return value;
	};
export const id = matching(/[^]/, "un texto que no esté vacío");
export const sha = matching(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "un commit entero, en minúsculas");
export const sha256 = matching(/^[0-9a-f]{64}$/, "un SHA-256, en minúsculas");
export const flag: Shape<boolean> = (value, field) => {
	if (typeof value !== "boolean") throw new Unreadable(field, "true o false");
	return value;
};
export const whole: Shape<number> = (value, field) => {
	if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Unreadable(field, "un entero desde 0");
	return value as number;
};
export const one: Shape<1> = (value, field) => {
	if (value !== 1) throw new Unreadable(field, "1");
	return value;
};
export const fromOne: Shape<number> = (value, field) => {
	if (whole(value, field) === 0) throw new Unreadable(field, "un entero desde 1");
	return value as number;
};
/** Lo de un tercero: se conserva y no se mira. */
export const extra: Shape<Record<string, unknown>> = (value, field) => {
	if (!isObject(value)) throw new Unreadable(field, "un objeto");
	return value;
};

/** Un número escrito, como sus cifras y su exponente: `1.50` y `15e-1` son iguales. */
function decimal(token: string): string {
	const [, sign, whole, part = "", exponent = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(token) ?? [];
	if (whole === undefined) return "";
	const digits = (whole + part).replace(/^0+/, "");
	const kept = digits.replace(/0+$/, "");
	return kept === "" ? "0" : `${sign}${kept}e${Number(exponent) - part.length + digits.length - kept.length}`;
}
/** Si las dos puntas pueden guardar ese número y volver a escribir el mismo. */
const survives = (token: string) => decimal(String(Number(token))) === decimal(token);

const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

/** Lo que `JSON.parse` deja pasar y otro lector entendería distinto. `line` ya es JSON. */
function scan(line: string): void {
	const open: { keys: Set<string>; key: string; ext: boolean }[] = [];
	let last = "";
	for (const [token] of line.matchAll(TOKENS)) {
		const at = open.at(-1);
		if (token === "{" || token === "[") {
			const key = token === "[" ? (at?.key ?? "") : "";
			open.push({ keys: new Set(), key, ext: at !== undefined && (at.ext || at.key === "ext") });
			if (open.length > MAX_DEPTH) throw new Unreadable("", `hasta ${MAX_DEPTH} niveles`);
		} else if (token === "}" || token === "]") open.pop();
		else if (token === ":" && at !== undefined) {
			if (at.keys.has(last)) throw new Unreadable(last, "el campo una sola vez");
			at.keys.add(last);
			at.key = last;
		} else if (token.startsWith('"')) {
			last = JSON.parse(token) as string;
			if (!last.isWellFormed()) throw new Unreadable("", "texto Unicode bien formado");
		} else if (/^[-\d]/.test(token)) {
			const fits = at?.ext === true ? survives(token) : /^\d+$/.test(token) && Number(token) <= MAX_NUMBER;
			if (!fits) throw new Unreadable(at?.key ?? "", at?.ext ? "un número que no pierda cifras" : "un entero desde 0");
		}
	}
}

/** El mensaje de una línea; tira `Unreadable`. */
export function read<T>(shape: Shape<T>, line: string): T {
	let value: unknown;
	try {
		value = JSON.parse(line);
	} catch {
		throw new Unreadable("", "JSON");
	}
	scan(line);
	return shape(value, "");
}

/** La línea de un mensaje, sin su fin de línea. Tira `Unreadable` antes de mandar algo que del otro lado no se lea. */
export function write<T>(shape: Shape<T>, message: T): string {
	const line = JSON.stringify(shape(message, ""));
	scan(line);
	return line;
}
