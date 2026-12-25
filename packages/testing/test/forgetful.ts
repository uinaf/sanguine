import { setTimeout as sleep } from "node:timers/promises";

import { startApp } from "../src/testing.ts";

const { url } = await startApp(new URL("server.ts", import.meta.url));

process.stdout.write(`${url}\n`);

await sleep(200);

if (process.argv[2] === "throws") {
  throw new Error("a test that fails");
}

await sleep(60_000);
