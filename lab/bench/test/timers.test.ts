import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test } from "vite-plus/test";

const run = promisify(execFile);

async function printed(program: string): Promise<string> {
  const { stdout } = await run(process.execPath, [
    "--input-type=module",
    "--eval",
    `
      import { setTimeout as sleep } from "node:timers/promises";
      import { takeTimers } from ${JSON.stringify(join(import.meta.dirname, "../timers.ts"))};

      const turn = () => new Promise((resolve) => setImmediate(resolve));
      const clock = takeTimers(0);
      const ended = [];
      const add = (word) => ended.push(word);
      ${program}
    `,
  ]);

  return stdout.trim();
}

test("a sleep of 0 ms is one turn of the event loop, and takes no simulated time", async () => {
  expect(
    await printed(`
      sleep(0, "0 ms").then(add);
      sleep(1, "1 ms").then(add);

      for (let job = 0; job < 100; job += 1) {
        await undefined;
      }

      add("the end of this turn");
      await turn();
      add("the end of the next turn");

      for (let more = 0; more < 10; more += 1) {
        await turn();
      }

      console.log(ended.join(", "), "at", clock.now());
    `),
  ).toBe("the end of this turn, 0 ms, the end of the next turn at 0");
});

test("a sleep of 0 ms can be stopped before it starts and before it ends", async () => {
  expect(
    await printed(`
      const stop = new AbortController();

      sleep(0, "ended", { signal: AbortSignal.abort("stopped before") }).then(add, add);
      sleep(0, "ended", { signal: stop.signal }).then(add, add);
      stop.abort("stopped after");
      await turn();
      await turn();
      console.log(ended.join(", "));
    `),
  ).toBe("stopped before, stopped after");
});
