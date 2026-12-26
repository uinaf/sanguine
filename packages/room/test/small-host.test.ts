import { ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { leastMessageBytes, looks, openEdits, smallHost } from "../src/budget.ts";
import { newShares } from "../src/shares.ts";
import { becomes, joined, newTab, openWorld } from "./harness.ts";

const [KiB, MiB] = [1024, 1024 * 1024];
const { windows, memory, coreBytes } = smallHost;

const limit = 128_000_000;

test("the numbers of a small host leave 24 MiB of 128 MB for the log and JavaScript", () => {
  const most = {
    core: coreBytes,
    "edits without an answer": memory.connections * memory.placeBytes + memory.sharedBytes,
    "on the way to pages":
      memory.connections * windows.bytes +
      windows.openingPlaces * (windows.openingBytes - windows.bytes),
    "answers on the way to pages": memory.connections * openEdits * leastMessageBytes,
    "pieces for pages that are behind": memory.keptPieceBytes,
    "drags that were shown, 272 bytes each": memory.connections * memory.dragObjects * 272,
    "names of the newest edits, 256 bytes each": looks.kept * 256,
  };

  const inMiB = Object.entries(most).map(([name, bytes]) => [name, Math.round(bytes / MiB)]);

  expect(Object.fromEntries(inMiB)).toEqual({
    core: 64,
    "edits without an answer": 9,
    "on the way to pages": 14,
    "answers on the way to pages": 5,
    "pieces for pages that are behind": 2,
    "drags that were shown, 272 bytes each": 3,
    "names of the newest edits, 256 bytes each": 1,
  });

  const together = Object.values(most).reduce((sum, bytes) => sum + bytes, 0);

  expect(Math.floor((limit - together) / MiB)).toBe(24);
});

test("a small host keeps no more edits than it says, and takes an edit of 1 MiB", () => {
  const { take } = newShares(memory);
  let kept = 0;

  const fill = (client: string, bytes: number) => {
    while (kept < 64 * MiB && take(client, bytes) !== undefined) {
      kept += bytes;
    }
  };

  fill("large", MiB);
  expect(kept).toBe(4 * MiB);

  for (let client = 0; client < 2 * memory.connections; client += 1) {
    fill(`small ${client}`, KiB);
  }

  expect(kept).toBe(9 * MiB);
});

test("a small host turns away the page above its number of connections", async () => {
  const here = openWorld({ memory: { ...memory, connections: 2 }, windows });

  await joined(here, "A");
  await joined(here, "B", { author: "bob" });

  const late = newTab(here);

  late.say({
    case: "hello",
    value: { protocol: 5, clientId: "", historyId: "", position: 0, page: new Uint8Array(16) },
  });
  await becomes(late.connection, "closed");
  expect(late.reason()).toBe(ReconnectReason.full);
});
