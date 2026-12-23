import { parentPort, workerData } from "node:worker_threads";

import { array, boolean, object, optional, parse, string } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { plant } from "./plant.ts";
import { exitCodes } from "./verdict.ts";

const Values = object({
  ...{ stories: string(), from: string(), servers: string() },
  ...{ real: boolean(), all: boolean(), quick: boolean(), partial: boolean(), lenient: boolean() },
  ...{ counts: boolean(), json: boolean(), trace: boolean() },
  ...{ known: boolean(), breaks: boolean() },
  ...{ replay: optional(string()), core: optional(string()) },
  break: optional(array(string()), []),
});

async function work(): Promise<number> {
  const values = parse(Values, workerData);
  const planted = await plant(values.break);

  try {
    const { runCommand } = await import("./command.ts");

    return await runCommand({ ...values, core: values.core ?? planted.core }, (story) => {
      parentPort?.postMessage(story);
    });
  } finally {
    await planted.remove();
  }
}

try {
  parentPort?.postMessage(await work());
} catch (error) {
  if (!(error instanceof CouldNotRun)) {
    throw error;
  }

  console.error("could not run:", error.message);
  parentPort?.postMessage(exitCodes["could not run"]);
}
