import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Change } from "@sanguine.build/proto/v1";
import { afterEach, expect, test } from "vite-plus/test";

import { sees } from "../../packages/client/test/harness.ts";
import { create, set } from "../../packages/core/test/words.ts";
import { countSyncs } from "../bench/syncs.ts";
import { cleanUp, later, newLab } from "./lab.ts";
import { openTab } from "./tab.ts";

afterEach(cleanUp);

const slowerMs = 200;

test("nobody hears saved before the disk has the edit", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-slow-disk-"));

  later(() => rm(folder, { recursive: true, force: true }));

  const { env, read } = await countSyncs(folder, slowerMs);
  const lab = await newLab(undefined, undefined, env);

  await lab.start();
  expect(read() === 0 ? "no sync is seen" : "syncs are seen").toBe("syncs are seen");

  const { client, shows } = await openTab(lab);

  async function whenIsItSaved(change: Change): Promise<string> {
    const before = read();
    const start = performance.now();

    await client.change([change]);
    await sees(() => client.picture().list.filter(({ state }) => state === "waiting"), []);


    const isEarly = performance.now() - start < slowerMs;

    await sleep(slowerMs);

    if (read() === before) {
      return "without a sync";
    }

    return isEarly ? "before the disk has it" : "after the disk has it";
  }

  const edits = [create("card", { x: 0 }), ...[1, 2, 3, 4].map((x) => set("card", "x", x))];
  const answers: Array<string> = [];

  for (const edit of edits) {
    answers.push(await whenIsItSaved(edit));
  }

  const expected = "after the disk has it";

  expect(answers.find((answer) => answer !== expected) ?? expected).toBe(expected);
  expect(shows()).toEqual({ card: { x: 4 } });
}, 60_000);
