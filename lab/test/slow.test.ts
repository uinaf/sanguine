import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { number, object, parse } from "valibot";
import { afterEach, expect, test } from "vite-plus/test";

import {
  bytesOf,
  created,
  entry,
  fieldSet,
  set,
  withEdit,
} from "../../packages/core/test/words.ts";
import { openStorage } from "../storage.ts";
import { takes } from "../../packages/testing/src/takes.ts";
import { cleanUp, type Lab, later, namesIn, newLab } from "./lab.ts";
import { newDevice, openTab, type Tab, type TabDevice } from "./tab.ts";

afterEach(cleanUp);

const mbit = 1;
const edits = 10_000;
const deadlineMs = 60_000;
const people = Array.from({ length: 50 }, () => randomUUID());
const cards = Array.from({ length: 100 }, () => randomUUID());
const [first = ""] = cards;
const who = (at: number): string => people[at % people.length] ?? "";

function longLog(): Array<Uint8Array> {
  const clientId = randomUUID();

  return Array.from({ length: edits }, (_, index) => {
    const card = cards[index % cards.length] ?? "";
    const before = index - cards.length;

    const changes =
      before < 0
        ? [created(card, { x: index, y: index })]
        : [
            fieldSet(card, "x", index, before, who(before)),
            fieldSet(card, "y", index, before, who(before)),
          ];

    return bytesOf(withEdit(entry(`S${index + 1}/s`, who(index), changes), { clientId }));
  });
}

async function fill(lab: Lab, log: ReadonlyArray<Uint8Array>): Promise<void> {
  const { journal, close } = openStorage(join(lab.storage, "lab.db"), randomUUID);
  const { history, fence } = await takes(journal, "lab");

  for (let head = 0; head < log.length; head += 256) {
    const batch = { log: "", batchId: randomUUID(), entries: log.slice(head, head + 256) };

    expect(
      await journal.commit({ canvas: "lab", history, fence, expectedHead: head, ...batch }),
    ).toMatchObject({ tag: "stored" });
  }

  await journal.giveBack({ canvas: "lab", history, fence }, true);
  close();
}

async function newLink({ port }: Lab, bitsPerMs: number, cutAfter = Infinity) {
  const sockets = new Set<Socket>();
  let passed = 0;

  const drop = () => {
    for (const socket of sockets) {
      socket.destroy();
    }
  };

  const link = createServer((down) => {
    const up = connect(port, "127.0.0.1");
    let free = performance.now();

    for (const [one, other] of [
      [down, up],
      [up, down],
    ] as const) {
      sockets.add(one);
      one.on("error", () => {});
      one.on("close", () => {
        sockets.delete(one);
        other.destroy();
      });
    }

    down.pipe(up);
    up.on("data", (chunk) => {
      const wasBefore = passed < cutAfter;

      up.pause();
      passed += chunk.length;
      free = Math.max(free, performance.now()) + (chunk.length * 8) / bitsPerMs;

      setTimeout(
        () => {
          if (wasBefore && passed >= cutAfter) {
            drop();
          } else {
            down.write(chunk);
            up.resume();
          }
        },
        Math.max(0, free - performance.now()),
      );
    });
  }).listen(0, "127.0.0.1");

  later(() => {
    link.close();
    drop();
  });
  await once(link, "listening");

  return { drop, port: parse(object({ port: number() }), link.address()).port };
}

async function leaveEdit(lab: Lab): Promise<TabDevice> {
  const device = newDevice();
  const link = await newLink(lab, Infinity);
  const tab = await openTab(lab, device, link.port);

  await tab.isLive(deadlineMs);
  link.drop();
  await lab.kill();
  await tab.client.add({ kind: "changes", changes: [set(first, "x", -1)] });
  await tab.client.close();
  await lab.start();
  expect(
    device.kept?.edits.map(({ state }) => state),
    "the edit on the device",
  ).toEqual(["open"]);

  return newDevice(device.kept);
}

const isOpen = ({ client, shows }: Tab): boolean =>
  client.picture().connection === "live" && shows()[first]?.["x"] === -1;

const isInOrder = ({ loads }: Tab): boolean =>
  loads.every(([from], index) => from === (loads[index - 1]?.[1] ?? 0) + 1);

async function outcome(tab: Tab, connections: number): Promise<string> {
  const deadline = performance.now() + deadlineMs;

  while (!isOpen(tab) && tab.dials() <= connections && performance.now() < deadline) {
    await sleep(50);
  }

  const how = isInOrder(tab) ? "each entry once" : "entries again";

  return isOpen(tab)
    ? `open after ${tab.dials()} connections, ${how}`
    : `not open after ${tab.dials()} connections`;
}

test(
  "a canvas of 10,000 edits opens on a link of 1 Mbit/s",
  { timeout: 2 * deadlineMs },
  async () => {
    const lab = await newLab();
    const log = longLog();
    const bytes = log.reduce((sum, { length }) => sum + length, 0);

    await fill(lab, log);
    await lab.start();

    const device = await leaveEdit(lab);

    const opens = async (connections: number, kept?: TabDevice, cutAfter?: number) => {
      const link = await newLink(lab, mbit * 1000, cutAfter);

      return outcome(await openTab(lab, kept, link.port), connections);
    };

    const [fresh, unsaved, cut] = await Promise.all([
      opens(1),
      opens(1, device),
      opens(2, undefined, bytes / 2),
    ]);

    expect(fresh, "a new page").toBe("open after 1 connections, each entry once");
    expect(unsaved, "a page with an unsaved edit").toBe(
      "open after 1 connections, each entry once",
    );
    expect(cut, "a page that loses its connection half way").toBe(
      "open after 2 connections, each entry once",
    );
    expect(namesIn(lab).slice(edits), "what was saved after the long log").toEqual([
      `${device.kept?.clientId}/1`,
    ]);
  },
);
