import { type MessagePort, parentPort, workerData } from "node:worker_threads";

import { openCore } from "@sanguine.build/core";
import { instance, number, object, parse } from "valibot";

const Given = object({ module: instance(WebAssembly.Module), coreBytes: number() });

const isTooLarge = (error: unknown): boolean =>
  Error.isError(error) && error.name === "CoreTooLarge";

const textOf = (error: unknown): string =>
  Error.isError(error) && error.cause !== undefined
    ? `${error.message}: ${error.cause}`
    : String(error);

async function answer(port: MessagePort): Promise<void> {
  const { module, coreBytes } = parse(Given, workerData);
  const core = await openCore(module, coreBytes);

  port.on("message", (input) => {
    try {
      port.postMessage(core.step(parse(instance(Uint8Array), input)));
    } catch (error) {
      port.postMessage({ why: isTooLarge(error) ? "memory" : "trap", message: textOf(error) });
    }
  });
}

if (parentPort !== null) {
  const port = parentPort;

  try {
    await answer(port);
  } catch (error) {
    // Node cannot copy every error into the thread of the server, and then it throws there.
    port.postMessage({ why: "gone", message: textOf(error) });
  }
}
