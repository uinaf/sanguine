import { setTimeout as sleep } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { ask, freePort, isSaved, openTab, sees } from "../../server/test/harness.ts";
import { startCloudflare } from "./harness.ts";

type Tab = Awaited<ReturnType<typeof openTab>>;

const idsOf = (tab: Tab): Array<string> => [...tab.picture().objects.keys()].toSorted();

const add = (tab: Tab, objectId: string, length = 1) =>
  tab.add({
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: {
          case: "create",
          value: {
            ...{ objectId, type: "task" },
            place: { parentId: "", order: Uint8Array.of(128) },
            point: { x: 0, y: 0 },
            fields: [
              { name: "title", value: { kind: { case: "text", value: "x".repeat(length) } } },
            ],
          },
        },
      },
    ],
  });

test("an object that is nearly full stays up and can be read, and saves everything once there is space", async () => {
  const port = await freePort();

  const host = await startCloudflare(port, "full-worker.ts", { flags: ["experimental"] });

  const starts = () => host.said().match(/the object starts/gu)?.length ?? 0;
  const says = (words: string) => host.said().split(words).length - 1;
  const ann = await openTab(port);
  const reader = await openTab(port);

  await sees(() => [ann.picture().connection, reader.picture().connection], ["live", "live"]);
  await add(ann, "small");
  await sees(() => isSaved(ann), true);
  await ask({ port, path: "/fill?leave=100000" });
  expect(says("The object has only 8 MB of 16 MB left."), "before the next save").toBe(0);
  await add(ann, "middle");
  await sees(() => isSaved(ann), true);
  await sees(() => says("The object has only 8 MB of 16 MB left."), 1);
  expect((await ask({ port, path: "/save-many" })).text, "a save that needs the reserve").toBe(
    "stored, far above the line",
  );
  await add(ann, "large", 30_000);

  for (let look = 0; look < 40; look += 1) {
    expect([ann.picture().connection, reader.picture().connection]).toEqual(["live", "live"]);
    await sleep(100);
  }

  expect(starts(), "starts of the object when an edit does not fit").toBe(1);
  expect(isSaved(ann), "an edit that does not fit").toBe(false);

  expect(ann.picture().whyLate, "the page says why").toBe("storage_full");
  expect(says("The object is nearly full."), "the operator hears it once").toBe(1);
  expect(says("The object has only"), "and once before that").toBe(1);
  expect(says('set "objectBytes" higher'), "both name the number to set").toBe(2);

  const late = await openTab(port);

  await sees(() => idsOf(late), ["middle", "small"]);
  await host.kill();
  await host.start();
  await sees(() => ann.picture().connection, "live");
  expect(isSaved(ann), "after a kill").toBe(false);
  await sees(() => says("The object is nearly full."), 1);
  await ask({ port, path: "/empty" });
  await sees(() => isSaved(ann), true);

  const wanted = ["large", "middle", "small"];

  for (const tab of [ann, reader, late, await openTab(port)]) {
    await sees(() => idsOf(tab), wanted);
  }

  expect(starts(), "starts after the kill").toBe(1);
  await sees(() => says("There is space again."), 1);
});
