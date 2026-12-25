import { parentPort, workerData } from "node:worker_threads";

import { CoreTooLarge, CoreTrapped, openCore } from "@sanguine.build/core";
import { instance, number, object, parse } from "valibot";

const { module, coreBytes } = parse(
  object({ module: instance(WebAssembly.Module), coreBytes: number() }),
  workerData,
);

const core = await openCore(module, coreBytes);

parentPort?.on("message", (input: unknown) => {
  try {
    parentPort?.postMessage(core.step(parse(instance(Uint8Array), input)));
  } catch (error) {
    if (!(error instanceof CoreTrapped || error instanceof CoreTooLarge)) {
      throw error;
    }

    parentPort?.postMessage({
      why: error instanceof CoreTooLarge ? "memory" : "trap",
      message: `${error.message}: ${String(error.cause)}`,
    });
  }
});
