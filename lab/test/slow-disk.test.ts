import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, expect, test } from "vite-plus/test";

import { sees } from "../../packages/client/test/harness.ts";
import { create, set } from "../../packages/core/test/words.ts";
import { countSyncs } from "../bench/syncs.ts";
import { cleanUp, later, namesIn, newLab } from "./lab.ts";
import { openTab } from "./tab.ts";

afterEach(cleanUp);

const slowerMs = 200;
const startLimitMs = 60_000;
const waitLimitMs = 15_000;

test("nobody hears saved before the disk has the edit", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-slow-disk-"));
  const disk = join(folder, "disk");

  later(() => rm(folder, { recursive: true, force: true }));
  await mkdir(disk);

  const { env } = await countSyncs(folder, { slowerMs, disk });
  const lab = await newLab(startLimitMs, undefined, env);

  await lab.start();
  expect(existsSync(join(disk, "lab.db")) ? "syncs are seen" : "no sync is seen").toBe(
    "syncs are seen",
  );

  async function isOnDisk(edit: string): Promise<boolean> {
    const storage = await mkdtemp(join(folder, "power-cut-"));

    for (const name of ["lab.db", "lab.db-wal"]) {
      await cp(join(disk, name), join(storage, name));
    }

    return namesIn({ storage }).includes(edit);
  }

  const { client, device, isLive, shows } = await openTab(lab);

  await isLive(waitLimitMs);

  const edits = [create("card", { x: 0 }), ...[1, 2, 3, 4].map((x) => set("card", "x", x))];
  const expected = "after the disk has it";
  let answer = expected;

  for (const edit of edits) {
    const number = await client.change([edit]);
    const name = `${device.kept?.clientId}/${number}`;

    await sees(() => client.picture().list.filter(({ state }) => state === "waiting"), []);

    if (!(await isOnDisk(name))) {
      const deadline = performance.now() + waitLimitMs;

      while (performance.now() < deadline && !(await isOnDisk(name))) {
        await sleep(50);
      }

      answer = (await isOnDisk(name)) ? "before the disk has it" : "but the disk never has it";
      break;
    }
  }

  expect(answer).toBe(expected);
  expect(shows()).toEqual({ card: { x: 4 } });
});
