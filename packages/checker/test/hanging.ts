import { setTimeout as sleep } from "node:timers/promises";

import { openThread } from "../src/thread.ts";
import { tinyCore } from "./tiny-core.ts";

const core = openThread(await tinyCore("never answers"));

core.step(new Uint8Array(1)).catch(() => {});

await sleep(500);

process.stdout.write("it asks");
