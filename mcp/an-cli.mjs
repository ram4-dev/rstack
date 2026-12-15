#!/usr/bin/env node

// packages/cli/dist/main.js
import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

// packages/core/dist/visual.js
var VISUAL_LIMITS = { max: 2, html: 5e3, title: 120 };
var VisualError = class extends Error {
};
var EXTERNAL = /(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//i;
function visualProblem(html) {
  if (EXTERNAL.test(html))
    return "no puede cargar nada de afuera: sin <script src>, sin CDN, sin fuentes ni im\xE1genes externas";
  if (/<iframe|<object|<embed/i.test(html))
    return "no puede incluir <iframe>, <object> ni <embed>";
  if (/<\/?(?:html|head|body)\b/i.test(html))
    return "va solo el fragmento: sin <html>, <head> ni <body>";
  if (/position\s*:\s*fixed/i.test(html))
    return "no uses position: fixed; el alto lo define el contenido";
  return void 0;
}
function parseVisuals(value) {
  if (value === void 0 || value === null || value === "")
    return [];
  if (!Array.isArray(value))
    throw new VisualError("visuals must be a list");
  if (value.length > VISUAL_LIMITS.max)
    throw new VisualError(`visuals has more than ${VISUAL_LIMITS.max} items`);
  return value.map((item, i) => {
    if (!item || typeof item !== "object")
      throw new VisualError(`visuals[${i}] must be an object with html`);
    const { html, title } = item;
    if (typeof html !== "string" || !html.trim())
      throw new VisualError(`visuals[${i}].html is required`);
    if (html.length > VISUAL_LIMITS.html)
      throw new VisualError(`visuals[${i}].html is longer than ${VISUAL_LIMITS.html} characters`);
    const problem = visualProblem(html);
    if (problem)
      throw new VisualError(`visuals[${i}].html ${problem}`);
    if (title !== void 0 && title !== null && title !== "") {
      if (typeof title !== "string")
        throw new VisualError(`visuals[${i}].title must be a string`);
      if (title.length > VISUAL_LIMITS.title)
        throw new VisualError(`visuals[${i}].title is longer than ${VISUAL_LIMITS.title} characters`);
      return { title: title.trim(), html: html.trim() };
    }
    return { html: html.trim() };
  });
}

// packages/core/dist/ask.js
var KINDS = ["question", "decision", "action"];
var PRIORITIES = ["p0", "p1", "p2", "p3"];
var LABEL_SAFE = /^[^\u0000-\u001f\u007f]*$/;
var ValidationError = class extends Error {
};
function str(value, field, max, required) {
  if (value === void 0 || value === null || value === "") {
    if (required)
      throw new ValidationError(`${field} is required`);
    return void 0;
  }
  if (typeof value !== "string")
    throw new ValidationError(`${field} must be a string`);
  const trimmed = value.trim();
  if (required && !trimmed)
    throw new ValidationError(`${field} is required`);
  if (trimmed.length > max)
    throw new ValidationError(`${field} is longer than ${max} characters`);
  return trimmed;
}
function labelValue(value, field) {
  if (value === void 0)
    return void 0;
  if (!LABEL_SAFE.test(value) || new TextEncoder().encode(value).length > 200)
    throw new ValidationError(`${field} must be one line under 200 bytes`);
  return value;
}
function oneOf(value, field, allowed, fallback) {
  if (value === void 0 || value === null || value === "")
    return fallback;
  if (typeof value !== "string" || !allowed.includes(value))
    throw new ValidationError(`${field} must be one of ${allowed.join(", ")}`);
  return value;
}
function list(value, field, maxItems, maxLength) {
  if (value === void 0 || value === null)
    return [];
  if (!Array.isArray(value))
    throw new ValidationError(`${field} must be a list of strings`);
  if (value.length > maxItems)
    throw new ValidationError(`${field} has more than ${maxItems} items`);
  return value.map((item, i) => str(item, `${field}[${i}]`, maxLength, true));
}
function validateAskInput(input) {
  if (!input || typeof input !== "object")
    throw new ValidationError("body must be a JSON object");
  const x = input;
  const context = str(x.context, "context", 6e3, true);
  const options = list(x.options, "options", 8, 200);
  const kind = oneOf(x.kind, "kind", KINDS, options.length ? "decision" : "question");
  if (kind === "decision" && options.length < 2)
    throw new ValidationError("decision requires at least 2 options");
  if (x.blocking !== void 0 && typeof x.blocking !== "boolean")
    throw new ValidationError("blocking must be true or false");
  const wake = labelValue(str(x.wake, "wake", 200, false), "wake");
  const problem = wakeProblem(wake);
  if (problem)
    throw new ValidationError(problem);
  let visuals;
  try {
    visuals = parseVisuals(x.visuals);
  } catch (error) {
    if (error instanceof VisualError)
      throw new ValidationError(error.message);
    throw error;
  }
  return {
    project: labelValue(str(x.project, "project", 80, true), "project"),
    title: str(x.title, "title", 300, true),
    context,
    kind,
    priority: oneOf(x.priority, "priority", PRIORITIES, "p2"),
    blocking: x.blocking === true,
    options,
    repo: labelValue(str(x.repo, "repo", 200, false), "repo"),
    links: list(x.links, "links", 10, 500),
    wake,
    visuals
  };
}
var PRIVATE_HOST = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1?\]|\[fd|\[fe80)/i;
function parseWake(wake) {
  const value = (wake ?? "").trim();
  if (!value)
    return { kind: "none" };
  const index = value.indexOf(":");
  const scheme = index < 0 ? value : value.slice(0, index);
  const target = index < 0 ? "" : value.slice(index + 1);
  if (scheme === "capy" && target)
    return { kind: "capy", threadId: target };
  if ((scheme === "http" || scheme === "https") && target)
    return { kind: "http", url: value };
  return { kind: "none", ref: value };
}
function wakeProblem(wake) {
  const parsed = parseWake(wake);
  if (parsed.kind !== "http")
    return void 0;
  let url;
  try {
    url = new URL(parsed.url);
  } catch {
    return "wake: esa URL no es v\xE1lida";
  }
  if (PRIVATE_HOST.test(url.hostname))
    return "wake: la URL apunta a una direcci\xF3n privada; us\xE1 un endpoint p\xFAblico";
  return void 0;
}

// packages/core/dist/chat.js
function projectName(value) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(value))
    throw new ValidationError("Proyecto inv\xE1lido: us\xE1 el identificador en min\xFAsculas.");
  return value;
}
function topicOf(input) {
  const project = projectName(input.project);
  const { repo, issue } = input;
  if (typeof repo !== "string" || !/^[\w-]{1,64}\/[\w.-]{1,100}$/.test(repo))
    throw new ValidationError("Indic\xE1 el repositorio como due\xF1o/repo.");
  if (typeof issue !== "number" || !Number.isSafeInteger(issue) || issue < 1)
    throw new ValidationError("Indic\xE1 un n\xFAmero de issue positivo.");
  return { project, repo: repo.toLowerCase(), issue };
}
function chatPost(raw) {
  if (!raw || typeof raw !== "object")
    throw new ValidationError("Falta el mensaje.");
  const { text, requestId } = raw;
  if (typeof text !== "string" || !text.trim() || text.length > 8e3)
    throw new ValidationError("El mensaje debe tener entre 1 y 8000 caracteres.");
  if (typeof requestId !== "string" || !/^[\w.-]{1,100}$/.test(requestId))
    throw new ValidationError("Indic\xE1 un requestId v\xE1lido para este env\xEDo.");
  return { ...topicOf(raw), text: text.trim(), requestId };
}

// packages/core/dist/client.js
var ApiError = class extends Error {
  status;
  constructor(message, status) {
    super(message);
    this.status = status;
  }
};
var Client = class _Client {
  #url;
  #key;
  #fetch;
  constructor(options) {
    if (!options.url)
      throw new Error("AN_URL is not set: the gateway URL, like https://agent-notifications.vercel.app");
    if (!options.key)
      throw new Error("AN_KEY is not set: this agent's API key");
    this.#url = options.url.replace(/\/+$/, "");
    this.#key = options.key;
    this.#fetch = options.fetch ?? fetch;
  }
  static fromEnv(env = process.env) {
    return new _Client({ url: env.AN_URL ?? "", key: env.AN_KEY ?? "" });
  }
  async #call(method, path, body) {
    const res = await this.#fetch(`${this.#url}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${this.#key}`, ...body === void 0 ? {} : { "content-type": "application/json" } },
      body: body === void 0 ? void 0 : JSON.stringify(body)
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok)
      throw new ApiError(json.error ?? `HTTP ${res.status}`, res.status);
    return json;
  }
  ask(input) {
    return this.#call("POST", "/asks", input).then((r) => r.ask);
  }
  get(id) {
    return this.#call("GET", `/asks/${encodeURIComponent(id)}`).then((r) => r.ask);
  }
  list(query = {}) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString();
    return this.#call("GET", `/asks${qs ? `?${qs}` : ""}`).then((r) => r.asks);
  }
  answers() {
    return this.list({ status: "answered" });
  }
  conversations(project, before) {
    const query = new URLSearchParams({ project: projectName(project) });
    if (before)
      query.set("before", before);
    return this.#call("GET", `/conversations?${query}`);
  }
  conversation(topic) {
    const { project, repo, issue } = topicOf(topic);
    return this.#call("GET", `/conversations?${new URLSearchParams({ project, repo, issue: String(issue) })}`);
  }
  postMessage(topic, text, requestId = crypto.randomUUID()) {
    return this.#call("POST", "/conversations", chatPost({ ...topic, text, requestId }));
  }
  ack(id) {
    return this.#call("POST", `/asks/${encodeURIComponent(id)}/ack`).then((r) => r.ask);
  }
  cancel(id, reason) {
    return this.#call("POST", `/asks/${encodeURIComponent(id)}/cancel`, { reason }).then((r) => r.ask);
  }
  answer(id, input) {
    return this.#call("POST", `/asks/${encodeURIComponent(id)}/answer`, input).then((r) => r.ask);
  }
  async wait(id, options = {}) {
    const deadline = Date.now() + (options.timeoutMs ?? 10 * 6e4);
    const interval = options.intervalMs ?? 5e3;
    for (; ; ) {
      const ask = await this.get(id);
      if (ask.status !== "open" || Date.now() >= deadline)
        return ask;
      await new Promise((r) => setTimeout(r, Math.min(interval, Math.max(0, deadline - Date.now()))));
    }
  }
};

// packages/cli/dist/adapters.js
function answerText(ask) {
  return [
    `Rama respondi\xF3 tu pregunta #${ask.id} (${ask.project}): "${ask.title}"`,
    ask.answer?.choice ? `Eligi\xF3: ${ask.answer.choice}` : "",
    `Respuesta: ${ask.answer?.text ?? ""}`
  ].filter(Boolean).join("\n");
}
function commandFor(ask, env = process.env) {
  const wake = parseWake(ask.wake);
  if (wake.kind === "capy" || wake.kind === "http")
    return null;
  const text = answerText(ask);
  const scheme = (ask.wake ?? "").includes(":") ? ask.wake.slice(0, ask.wake.indexOf(":")) : "";
  const target = ask.wake?.slice(scheme.length + 1) ?? "";
  if (scheme === "codex" && target)
    return { file: "codex", args: ["queue", "--thread", target, "--message", text, "--resume"], note: `codex ${target}` };
  if (scheme === "opencode" && target) {
    const attach = env.AN_OPENCODE_SERVER;
    return {
      file: "opencode",
      args: ["run", ...attach ? ["--attach", attach] : [], "-s", target, "--", text],
      background: true,
      note: `opencode ${target}${attach ? ` v\xEDa ${attach}` : ""}`
    };
  }
  if (scheme === "pi" && target)
    return { file: "pi", args: ["--session", target, "-p", text], background: true, note: `pi ${target}` };
  if (scheme === "claude" && target)
    return { file: "claude", args: ["--resume", target, "-p", text], background: true, note: `claude ${target}` };
  if (scheme === "shell" && target)
    return {
      file: "/bin/sh",
      args: ["-lc", target],
      env: {
        AN_ASK_ID: ask.id,
        AN_ASK_PROJECT: ask.project,
        AN_ASK_TITLE: ask.title,
        AN_ANSWER: ask.answer?.text ?? "",
        AN_ANSWER_CHOICE: ask.answer?.choice ?? "",
        AN_ANSWER_TEXT: text
      },
      note: "shell"
    };
  return null;
}

// packages/cli/dist/main.js
var HELP = `an: preguntas de agentes para Rama

  an ask <t\xEDtulo> --project <p> --context <texto>|--context - [--kind question|decision|action]
         [--priority p0|p1|p2|p3] [--blocking] [--option <o>]... [--repo <r>] [--link <url>]... [--wake <ref>]
         [--html <archivo|->]...
                         publica una pregunta y muestra su id. El t\xEDtulo, el contexto y
                         (si es decision) al menos dos --option son obligatorios
  an answers             respuestas que llegaron y todav\xEDa no le\xEDste
  an chat list --project <p> [--before <cursor>]
  an chat read --project <p> --repo <due\xF1o/repo> --issue <n>
  an chat post <texto|-> --project <p> --repo <due\xF1o/repo> --issue <n> [--request-id <id>]
  an ack <id>            marca una respuesta como le\xEDda
  an get <id>            una pregunta, con su respuesta si la hay
  an list [--status s] [--project p]
  an wait <id> [--timeout 10m]
                         espera la respuesta (solo si de verdad no pod\xE9s seguir)
  an cancel <id> [--reason <texto>]
  an watch               queda escuchando y entrega cada respuesta al harness que
                         la pregunta nombr\xF3 en --wake: codex:<sesi\xF3n>, opencode:<sesi\xF3n>,
                         pi:<sesi\xF3n>, claude:<sesi\xF3n> o shell:<comando>

Entorno: AN_URL (el gateway) y AN_KEY (la key de este agente).
--wake: c\xF3mo despertarte cuando llegue la respuesta, por ejemplo capy:<threadId>.
--html: un fragmento HTML autocontenido (SVG o CSS), sin recursos externos, para
        mostrar un gr\xE1fico junto a la pregunta. Hasta 2, 5 KB cada uno. El <title>
        del archivo, si lo tiene, es el t\xEDtulo del gr\xE1fico.
--json imprime JSON.`;
function duration(text) {
  const m = /^(\d+)(s|m|h)?$/.exec(text);
  if (!m)
    throw new Error(`duraci\xF3n inv\xE1lida: ${text}`);
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5 }[m[2] ?? "s"];
}
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin)
    chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
function logFile(id) {
  const dir = join(homedir(), ".agent-notifications", "logs");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${id}.log`);
}
function deliver(ask, out = console.log) {
  if (ask.status !== "answered" || !ask.answer)
    return "none";
  const wake = parseWake(ask.wake);
  if (wake.kind === "capy" || wake.kind === "http")
    return "skip";
  const command = commandFor(ask);
  if (!command) {
    out(`${ask.id} sin wake reconocido (${ask.wake ?? "ninguno"}): lo lee el agente con an answers`);
    return "skip";
  }
  run(command, ask.id, out);
  return "sent";
}
function run(command, id, out) {
  const log = logFile(id);
  const child = spawn(command.file, command.args, {
    detached: command.background,
    stdio: command.background ? ["ignore", openSync(log, "a"), openSync(log, "a")] : ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...command.env }
  });
  if (command.background) {
    child.unref();
    out(`${id} entregada a ${command.note}; log en ${log}`);
    return;
  }
  let errors = "";
  child.stderr?.on("data", (chunk) => {
    errors += String(chunk);
  });
  child.on("exit", (code) => {
    out(code === 0 ? `${id} entregada a ${command.note}` : `${id} fall\xF3 en ${command.note} (${code}): ${errors.trim().split("\n").slice(-2).join(" ")}`);
  });
}
function format(ask) {
  const lines = [`${ask.id}  [${ask.project}] ${ask.status}  ${ask.priority}  ${ask.title}`];
  if (ask.answer)
    lines.push(`  respuesta: ${ask.answer.choice ? `(${ask.answer.choice}) ` : ""}${ask.answer.text}`);
  return lines.join("\n");
}
async function main(argv, client, out = console.log) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      project: { type: "string" },
      issue: { type: "string" },
      before: { type: "string" },
      "request-id": { type: "string" },
      context: { type: "string" },
      kind: { type: "string" },
      priority: { type: "string" },
      blocking: { type: "boolean" },
      option: { type: "string", multiple: true },
      repo: { type: "string" },
      link: { type: "string", multiple: true },
      wake: { type: "string" },
      html: { type: "string", multiple: true },
      status: { type: "string" },
      timeout: { type: "string" },
      reason: { type: "string" },
      once: { type: "boolean" },
      interval: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });
  const [command, ...rest] = positionals;
  if (!command || values.help || command === "help") {
    out(HELP);
    return 0;
  }
  const api = client ?? Client.fromEnv();
  const show = (x) => out(values.json ? JSON.stringify(x, null, 2) : Array.isArray(x) ? x.map(format).join("\n") || "Nada." : format(x));
  const id = () => {
    if (!rest[0])
      throw new Error(`falta el id: an ${command} <id>`);
    return rest[0];
  };
  switch (command) {
    case "chat": {
      const [action, ...words] = rest;
      const topic = { project: values.project ?? "", repo: values.repo ?? "", issue: Number(values.issue) };
      if (action === "list") {
        const page = await api.conversations(topic.project, values.before);
        const lines = page.conversations.map((c) => `${c.repo}#${c.issue} \xB7 ${c.count} mensajes \xB7 ${c.last?.text.slice(0, 90) ?? ""}`);
        if (page.older)
          lines.push(`M\xE1s: --before ${page.older}`);
        out(values.json ? JSON.stringify(page) : lines.join("\n") || "Sin conversaciones.");
      } else if (action === "read") {
        const result = await api.conversation(topic);
        out(values.json ? JSON.stringify(result) : result.messages.map((m) => `${m.createdAt} \xB7 ${m.author}
${m.text}`).join("\n\n") || "Sin mensajes.");
      } else if (action === "post") {
        const result = await api.postMessage(topic, words.join(" ") === "-" ? await readStdin() : words.join(" "), values["request-id"]);
        out(values.json ? JSON.stringify(result) : result.message.id);
      } else
        throw new Error("Us\xE1 an chat list, read o post.");
      return 0;
    }
    case "ask": {
      const title = rest.join(" ");
      const context = values.context === "-" ? await readStdin() : values.context;
      const visuals = await Promise.all((values.html ?? []).map(async (file) => {
        const html = file === "-" ? await readStdin() : await readFile(file, "utf8");
        const caption = /<title>([^<]{1,120})<\/title>/i.exec(html)?.[1]?.trim();
        return caption ? { title: caption, html } : { html };
      }));
      const ask = await api.ask(validateAskInput({
        project: values.project ?? "",
        title,
        context,
        kind: values.kind,
        priority: values.priority,
        blocking: values.blocking,
        options: values.option,
        repo: values.repo,
        links: values.link,
        wake: values.wake,
        ...visuals.length ? { visuals } : {}
      }));
      if (values.json)
        show(ask);
      else
        out(ask.id);
      return 0;
    }
    case "answers":
      show(await api.answers());
      return 0;
    case "ack":
      show(await api.ack(id()));
      return 0;
    case "get":
      show(await api.get(id()));
      return 0;
    case "list":
      show(await api.list({ status: values.status, project: values.project }));
      return 0;
    case "wait": {
      const ask = await api.wait(id(), { timeoutMs: values.timeout ? duration(values.timeout) : void 0 });
      show(ask);
      return ask.status === "open" ? 2 : 0;
    }
    case "cancel":
      show(await api.cancel(id(), values.reason));
      return 0;
    case "watch": {
      const seconds = Math.max(1, Number(values.interval ?? 5));
      const seen = /* @__PURE__ */ new Set();
      for (; ; ) {
        const waiting = await api.answers();
        for (const ask of waiting) {
          if (seen.has(ask.id))
            continue;
          const delivery = deliver(ask, out);
          if (delivery === "skip")
            continue;
          if (delivery === "sent")
            await api.ack(ask.id);
          seen.add(ask.id);
        }
        if (values.once)
          return 0;
        await new Promise((resolve) => setTimeout(resolve, seconds * 1e3));
      }
    }
    default:
      throw new Error(`comando desconocido: ${command}. Prob\xE1 an help`);
  }
}

// packages/cli/dist/an.js
main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
  console.error(`an: ${error.message}`);
  process.exit(1);
});
