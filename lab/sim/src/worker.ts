import { parentPort, workerData } from "node:worker_threads";

import { array, boolean, object, optional, parse, string } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { commandFor } from "./again.ts";
import { plant } from "./plant.ts";
import { exitCodes } from "./verdict.ts";

const Values = object({
  ...{ stories: string(), from: string(), servers: string() },
  ...{ minutes: optional(string()), least: string(), "counts-to": optional(string()) },
  "no-fixed": optional(boolean(), false),
  undo: optional(boolean(), false),
  ...{ real: boolean(), all: boolean(), quick: boolean(), partial: boolean(), lenient: boolean() },
  ...{ counts: boolean(), json: boolean(), trace: boolean() },
  patience: string(),
  known: boolean(),
  ...{ replay: optional(string()), promise: optional(string()), core: optional(string()) },
  break: optional(array(string()), []),
});

async function work(): Promise<number> {
  const values = parse(Values, workerData);
  const planted = await plant(values.break);

  try {
    const { runCommand } = await import("./command.ts");

    return await runCommand(
      { ...values, planted: planted.core, again: (token) => commandFor(values, token) },
      (story) => {
        parentPort?.postMessage({ story });
      },
    );
  } finally {
    await planted.remove();
  }
}

try {
  parentPort?.postMessage({ code: await work() });
} catch (error) {
  if (!Error.isError(error) || error.name !== CouldNotRun.name) {
    throw error;
  }

  console.error("could not run:", error.message);
  parentPort?.postMessage({ code: exitCodes["could not run"] });
}
