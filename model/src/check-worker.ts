import { parentPort, workerData } from "node:worker_threads";

import { number, object, parse, string } from "valibot";

import { checkSources, nameOf } from "./check.ts";
import type { Source } from "./check.ts";
import type { Job, Message, Reply } from "./check-thread.ts";
import { loadCore } from "./load.ts";

const Settings = object({ core: string(), steps: number() });

const job: Job = parse(Settings, workerData);
const open = await loadCore(job.core);

const answer = async (source: Source): Promise<Reply> => {
  try {
    const { coverage, found } = await checkSources(open, [source], job.steps);

    return { source, broken: null, totals: coverage.totals(), found };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);

    return { source, broken: `${nameOf(source)} broke the comparison: ${why}` };
  }
};

const send = (message: Message): void => {
  parentPort?.postMessage(message);
};

parentPort?.on("message", (source: Source | null) => {
  if (source) {
    send({ started: source });
    void answer(source).then(send);
  } else {
    parentPort?.close();
  }
});
