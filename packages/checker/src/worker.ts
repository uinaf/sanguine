import { type MessagePort, parentPort, workerData } from "node:worker_threads";

import { openCore } from "@sanguine.build/core";
import { instance, number, object, parse } from "valibot";

const Given = object({ module: instance(WebAssembly.Module), coreBytes: number() });

async function answer(port: MessagePort): Promise<void> {
  const { module, coreBytes } = parse(Given, workerData);
  const core = await openCore(module, coreBytes);

  port.on("message", (input) => {
    try {
      port.postMessage(core.step(parse(instance(Uint8Array), input)));
    } catch (error) {
      if (!Error.isError(error)) {
        throw error;
      }

      port.postMessage({
        why: error.name === "CoreTooLarge" ? "memory" : "trap",
        message: error.cause === undefined ? error.message : `${error.message}: ${error.cause}`,
      });
    }
  });
}

// Only in a thread: a tool may load every file of a package.
if (parentPort !== null) {
  await answer(parentPort);
}
