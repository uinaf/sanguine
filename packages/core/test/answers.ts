import { parentPort, workerData } from "node:worker_threads";
import { array, instance, object, parse } from "valibot";

import { openCore } from "../src/core.ts";

const { module, inputs } = parse(
  object({ module: instance(WebAssembly.Module), inputs: array(instance(Uint8Array)) }),
  workerData,
);

const core = await openCore(module);

parentPort?.postMessage(inputs.map((input) => core.step(input)).at(-1));
