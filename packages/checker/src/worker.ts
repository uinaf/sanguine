import { parentPort, workerData } from "node:worker_threads";

import { openCore } from "@sanguine.build/core";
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
    if (!Error.isError(error)) {
      throw error;
    }

    parentPort?.postMessage({
      why: error.name === "CoreTooLarge" ? "memory" : "trap",
      message: error.cause === undefined ? error.message : `${error.message}: ${error.cause}`,
    });
  }
});
