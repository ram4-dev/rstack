// Importing this gives the process, and those it starts, a TMPDIR of their own that goes away on exit: pass, fail or stopped.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-tests-"));
process.env.TMPDIR = dir;
process.on("exit", () =>
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] satisfies NodeJS.Signals[])
  process.on(signal, () => process.exit(128 + os.constants.signals[signal]));
