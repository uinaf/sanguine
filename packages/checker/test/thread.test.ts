import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { expect, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { threadLimits } from "../src/budget.ts";
import { isLost, type Lost } from "../src/lost.ts";
import { openThread } from "../src/thread.ts";
import { type Habit, tinyCore } from "./tiny-core.ts";

const whyLost = (answer: Promise<unknown>): Promise<string> =>
  answer.then(
    () => "an answer",
    (error: unknown) => (isLost(error) ? error.why : String(error)),
  );

test.each<[Habit, Lost["why"]]>([
  ["stops", "trap"],
  ["takes 512 MiB", "memory"],
  ["never answers", "silence"],
])("a core that %s is lost, and this thread goes on", async (habit, why) => {
  await using core = openThread(await tinyCore(habit), { ...threadLimits, answerMs: 2000 });
  let turns = 0;

  const turning = setInterval(() => {
    turns += 1;
  }, 1);

  expect(await whyLost(core.step(new Uint8Array(1)))).toBe(why);
  clearInterval(turning);
  expect(turns, "what this thread did in between").toBeGreaterThan(1);
  expect(await whyLost(core.step(new Uint8Array(1))), "asked again").toBe(why);
});

test("a thread that is let go gives up its question", async () => {
  const core = openThread(await tinyCore("never answers"));
  const answer = whyLost(core.step(new Uint8Array(1)));

  await core[Symbol.asyncDispose]();
  expect(await answer).toBe("gone");
});

test("a server ends while a core never answers", async () => {
  const child = spawn(process.execPath, [join(import.meta.dirname, "hanging.ts")], {
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 20_000,
  });

  const said = text(child.stdout);
  const [code, signal]: Array<unknown> = await once(child, "exit");

  expect({ said: await said, code, signal }).toEqual({ said: "it asks", code: 0, signal: null });
});
