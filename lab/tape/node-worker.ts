import { parentPort, workerData } from "node:worker_threads";
import { instance, object, parse } from "valibot";
import { play } from "./player.ts";

const { module, tape } = parse(
  object({ module: instance(WebAssembly.Module), tape: instance(Uint8Array) }),
  workerData,
);

const start = performance.now();
const result = await play(module, tape);

parentPort?.postMessage({ ...result, seconds: (performance.now() - start) / 1000 });
