import { type MessagePort, parentPort, workerData } from "node:worker_threads";

import { openCore } from "@sanguine.build/core";
import { instance, number, object, parse } from "valibot";

const Given = object({ module: instance(WebAssembly.Module), coreBytes: number() });

const isTooLarge = (error: unknown): error is Error =>
  Error.isError(error) && error.name === "CoreTooLarge";

const textOf = (error: Error): string =>
  error.cause === undefined ? String(error) : `${error.message}: ${error.cause}`;

async function answer(port: MessagePort): Promise<void> {
  const { module, coreBytes } = parse(Given, workerData);
  const core = await openCore(module, coreBytes);

  port.on("message", (input) => {
    try {
      port.postMessage(core.step(parse(instance(Uint8Array), input)));
    } catch (error) {
      port.postMessage({
        why: isTooLarge(error) ? "memory" : "trap",
        message: Error.isError(error) ? textOf(error) : String(error),
      });
    }
  });
}

if (parentPort !== null) {
  const port = parentPort;

  try {
    await answer(port);
  } catch (error) {
    port.postMessage({
      why: "gone",
      message: Error.isError(error) ? textOf(error) : String(error),
    });
  }
}
