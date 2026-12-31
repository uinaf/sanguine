import { setImmediate } from "node:timers/promises";

import { maxBytes, ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { eachEntryBytes as journalEntryBytes, objectPartBytes } from "../../journal/src/budget.ts";
import {
  dragsMs,
  eachEntryBytes,
  leastMessageBytes,
  looks,
  openEdits,
  smallHost,
} from "../src/budget.ts";
import { relayDrags } from "../src/drags.ts";
import { newPending } from "../src/pending.ts";
import { newShares } from "../src/shares.ts";
import { becomes, joined, newClock, newTab, openWorld } from "./harness.ts";

const [KiB, MiB] = [1024, 1024 * 1024];
const { windows, memory, coreBytes } = smallHost;

const limit = 128_000_000;

test("the room subtotal leaves 12 MiB of 128 MB for agents, checks, JavaScript and other allocations", () => {
  const largestPage = objectPartBytes - 1 + maxBytes.entry + eachEntryBytes;
  expect(journalEntryBytes).toBe(eachEntryBytes);

  const most = {
    core: coreBytes,
    "edits without an answer": memory.connections * memory.placeBytes + memory.sharedBytes,
    "on the way to pages":
      memory.connections * windows.bytes +
      windows.openingPlaces * (windows.openingBytes - windows.bytes),
    "answers on the way to pages": memory.connections * openEdits * leastMessageBytes,
    "pieces for pages that are behind": memory.keptPieceBytes,
    "older entries from the journal": Math.max(memory.keptPieceBytes, largestPage),
    "a journal page on its way to the older entries": largestPage,
    "drags that were shown, 272 bytes each": memory.connections * memory.dragObjects * 272,
    "names of the newest edits, 256 bytes each": looks.kept * 256,
    "the newest entries": memory.keptLogBytes,
  };

  const inMiB = Object.entries(most).map(([name, bytes]) => [name, Math.round(bytes / MiB)]);

  expect(Object.fromEntries(inMiB)).toEqual({
    core: 64,
    "edits without an answer": 9,
    "on the way to pages": 14,
    "answers on the way to pages": 5,
    "pieces for pages that are behind": 2,
    "older entries from the journal": 4,
    "a journal page on its way to the older entries": 4,
    "drags that were shown, 272 bytes each": 3,
    "names of the newest edits, 256 bytes each": 1,
    "the newest entries": 4,
  });

  const together = Object.values(most).reduce((sum, bytes) => sum + bytes, 0);

  expect(Math.floor((limit - together) / MiB)).toBe(12);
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

test("drags that wait and messages that nobody has read yet share the places of all clients", async () => {
  const clock = newClock();
  const names = Array.from({ length: memory.connections }, (_, index) => `client ${index}`);
  const most = memory.connections * memory.placeBytes;
  let sent = 0;

  const reader = {
    client: "reader",
    canDragGroups: true,
    send: ({ length }: Uint8Array) => {
      sent += Math.max(length, leastMessageBytes);
    },
  };

  const shares = newShares(memory, (client) => {
    drags.makeRoom(client);
  });

  const drags = relayDrags(
    clock,
    new AbortController().signal,
    (error) => expect.fail(String(error)),
    () => [reader],
    newPending(),
    () => true,
    shares.left,
    memory.dragObjects,
  );

  const fillWithDrags = () => {
    for (const clientId of names) {
      for (let object = 0; object < 8; object += 1) {
        const value = { kind: { case: "text", value: "x".repeat(1900) } } as const;
        const drag = { objectId: `${object}`, fields: [{ name: "x", value }], nextEdit: 1 };

        drags.take({ sender: { id: "ann" }, clientId, drag }, 2000);
      }
    }
  };

  const waiting = async () => {
    sent = 0;

    while (clock.sleeping().length > 0) {
      clock.pass(dragsMs);
      await setImmediate();
    }

    return sent;
  };

  fillWithDrags();
  expect(await waiting(), "without unread messages").toBeGreaterThan(0.9 * most);

  fillWithDrags();

  const unread = 14 * KiB;

  expect(names.every((name) => shares.take(name, unread, true) !== undefined)).toBe(true);

  const places = await waiting();

  expect(places, "what still has room").toBeGreaterThan(0);
  expect(places + names.length * unread).toBeLessThanOrEqual(most);
});

test("a small host turns away the page above its number of connections", async () => {
  const here = openWorld({ memory: { ...memory, connections: 2 }, windows });

  await joined(here, "A");
  await joined(here, "B", { author: "bob" });

  const late = newTab(here);

  late.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  });
  await becomes(late.connection, "closed");
  expect(late.reason()).toBe(ReconnectReason.full);
});
