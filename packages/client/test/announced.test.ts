import type { Edit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, entryOf, set } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import {
  card,
  entries,
  type Line,
  newCores,
  newDevice,
  newPage,
  newTab,
  sees,
  sentOn,
  type Store,
  taken,
} from "./harness.ts";

const start = { kind: "start", name: "Tidy up", plannedObjects: 0 } as const;
const change = { kind: "changes", changes: [set("card", "x", 1)], run: 2 } as const;
const finish = { kind: "end", target: 2, reason: "finished", run: 2 } as const;
const isOver = { name: "RunIsOver" };

type Log = ReadonlyArray<Uint8Array>;

function welcomeTo(line: Line, clientId: string, historyId: string, position: number): void {
  line.tell({
    case: "welcome",
    value: {
      you: { id: "bot", agent: { personId: "ann" } },
      ...{ clientId, historyId, position, unreadUpTo: 0 },
    },
  });
}

function greet(line: Line, clientId: string, historyId: string, log: Log): void {
  welcomeTo(line, clientId, historyId, log.length);
  line.tell(entries(0, ...log));
}

const startOf = ({ clientId, number, digest }: Edit): Uint8Array =>
  bytesOf(
    entryOf("A1/x", "bot 2/ann", () => ({
      case: "runStarted",
      value: {
        ...{ clientId, number, digest, oldestOpenEdit: 1 },
        ...{ name: "Tidy up", plannedObjects: 0 },
      },
    })),
  );

async function working(kind: "client" | "page" = "client") {
  const store: Store = { records: new Map(), locks: new Set() };
  const device = newDevice(undefined, store);
  const cores = newCores();

  const tab =
    kind === "page"
      ? await newPage(store, device, cores.openCore)
      : await newTab(device, cores.openCore);

  const { client, clock, lines, line } = tab;
  const server = await line(0);

  greet(server, "A", "history", [card]);
  await sees(() => client.picture().connection, "live");

  const began = client.announced();

  await client.add(start, undefined, began);

  const [sent = expect.fail("the start did not go out")] = sentOn(server);
  const log = [card, startOf(sent)];

  server.tell(entries(1, ...log.slice(1)));
  await sees(() => client.confirmed().position, 2);
  await taken(tab);

  const nextLine = () => {
    const { length } = lines;

    clock.pass(patience.longestPauseMs);

    return line(length);
  };

  async function restore(how: "opens" | "fails to open") {
    lines.at(-1)?.cut();

    const opening = how === "opens" ? undefined : cores.holdNext();
    const next = await nextLine();

    greet(next, "B", "restored", [card]);

    if (opening === undefined) {
      await sees(() => [client.history(), client.picture().connection], ["restored", "live"]);
      next.cut();
    } else {
      await opening.reached;
      opening.fail();
      await sees(() => next.state, "closed");
    }
  }

  async function backToFirst(clientId: string) {
    const old = await nextLine();

    greet(old, clientId, "history", log);
    await sees(
      () => [client.history(), client.announced().id, client.picture().connection],
      ["history", "history", "live"],
    );
    await taken(tab);

    return old;
  }

  return {
    ...{ client, device, server, cores, began, nextLine, restore, backToFirst },
    traces: () => ({ writes: device.asked, sent: lines.flatMap(sentOn).length }),
    refused: () => client.picture().list.filter(({ state }) => state === "refused"),
  };
}

test.each([
  ["client", "opens"],
  ["client", "fails to open"],
  ["page", "opens"],
  ["page", "fails to open"],
] as const)(
  "a run of a %s stays over at the old server after a restored canvas that %s",
  async (kind, how) => {
    const { client, began, restore, backToFirst, traces, refused } = await working(kind);

    await restore(how);

    const old = await backToFirst(how === "opens" ? "C" : "A");
    const before = traces();

    expect(client.announced(), "the same id, announced again").toEqual({ id: "history" });

    for (const work of [change, finish, start]) {
      await expect(client.add(work, undefined, began), work.kind).rejects.toMatchObject(isOver);
    }

    expect(traces(), "on the device and on the wire").toEqual(before);
    expect(refused(), "on the list of the person").toEqual([]);

    await client.add(start, undefined, client.announced());
    expect(sentOn(old), "a new run can begin").toMatchObject([
      { madeIn: "history", request: { kind: { case: "startRun" } } },
    ]);
  },
);

test("work of a run that waits for its turn when a restore arrives does not reach the device", async () => {
  const { client, server, cores, began, nextLine, traces, refused } = await working();

  server.cut();

  const opening = cores.holdNext();
  const next = await nextLine();
  const before = traces();

  greet(next, "B", "restored", [card]);
  expect(client.announced(), "the page has not read the welcome yet").toBe(began);

  const late = expect(client.add(change, undefined, began)).rejects.toMatchObject(isOver);

  await opening.reached;
  opening.fail();
  await late;
  expect(traces()).toEqual(before);
  expect(refused()).toEqual([]);
  expect(client.history(), "the page still shows the first one").toBe("history");
  expect(client.announced()).toEqual({ id: "restored" });
});

test("a run goes on after a reconnect in the same history", async () => {
  const { client, server, began, nextLine } = await working();

  server.cut();

  const next = await nextLine();

  welcomeTo(next, "A", "history", 2);
  await sees(() => client.picture().connection, "live");
  expect(client.announced()).toBe(began);
  expect(began).toEqual({ id: "history" });
  expect(Object.isFrozen(began)).toBe(true);

  await client.add(change, undefined, began);
  expect(sentOn(next)).toMatchObject([{ run: 2, countsIn: "history" }]);
});

test("work that a full device did not keep names the history of its run by its id", async () => {
  const { client, device, began, refused } = await working();

  device.isFull = true;
  await expect(client.add(change, undefined, began)).rejects.toThrow();
  expect(refused()).toMatchObject([
    { reason: "not kept", work: { ...change, countsIn: "history" } },
  ]);
});

test("a caller that gives only the id of a history is turned away only while another one is announced", async () => {
  const { client, restore, backToFirst, traces } = await working();
  const before = traces();

  await restore("fails to open");
  await expect(client.add(change, undefined, "history")).rejects.toMatchObject(isOver);
  expect(traces()).toEqual(before);

  const old = await backToFirst("A");

  await client.add(change, undefined, "history");
  expect(sentOn(old)).toMatchObject([{ run: 2, countsIn: "history" }]);
});
