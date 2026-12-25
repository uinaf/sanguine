import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test } from "vite-plus/test";

const run = promisify(execFile);

test("a sleep of 0 ms ends while the simulated time stands still, and a longer one does not", async () => {
  const program = `
    import { setTimeout as sleep } from "node:timers/promises";
    import { takeTimers } from ${JSON.stringify(join(import.meta.dirname, "../timers.ts"))};

    const clock = takeTimers(0);
    const ended = [];

    void sleep(0, "0 ms").then((name) => ended.push(name));
    void sleep(1, "1 ms").then((name) => ended.push(name));

    for (let turn = 0; turn < 10; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    console.log(ended.join(", "), "at", clock.now());
  `;

  const { stdout } = await run(process.execPath, ["--input-type=module", "--eval", program]);

  expect(stdout.trim()).toBe("0 ms at 0");
});
