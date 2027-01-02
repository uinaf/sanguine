import { CoreTrapped } from "@sanguine.build/core";
import { type Edit, RefusalReason, type ServerMessageKind } from "@sanguine.build/proto/v1";
import { describe, expect, onTestFinished, test, vi } from "vite-plus/test";

import { bytesOf, entry, fieldSet, newCore, set, withEdit } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { lookMs, patience } from "../src/budget.ts";
import type { Kept, Tab } from "../src/client.ts";
import {
  answer,
  cannotTell,
  card,
  entries,
  type Line,
  listOf,
  newCores,
  newDevice,
  newPage,
  newTab,
  notInLog,
  pauseOf,
  refused,
  sees,
  sentOn,
  signed,
  sightsOf,
  type Store,
  unseen,
  welcome,
  wordsOf,
  work,
  clientOn,
  lineOf,
  keyFor,
  madeAs,
  tellFound,
} from "./harness.ts";

const move = (clientId: string, number: number, x: number): Edit => ({
  ...{ clientId, number, digest: new Uint8Array(32).fill(x) },
  changes: [set("card", "x", x)],
  run: 0,
  countsIn: "",
  ...madeAs(clientId, number),
});

const recordOf = (clientId: string, rest: Partial<Kept>): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: 9, edits: [], unseen: [] },
  ...rest,
});

const storeOf = (records: Record<string, Kept>): Store => ({
  records: new Map(Object.entries(records)),
  locks: new Set(),
});

const isKept = (kept: Kept): string =>
  [
    ...kept.edits.map(({ edit, state }) => `${edit.clientId}/${edit.number} ${state}`),
    ...kept.unseen.map(({ edit, how }) => `${edit.clientId}/${edit.number} ${how.state}`),
  ].join();

const recordsIn = ({ records }: Store) =>
  Object.fromEntries([...records].map(([name, kept]) => [name, isKept(kept)]));

function greet(line: Line, clientId: string, ...more: ReadonlyArray<Uint8Array>): void {
  line.tell(welcome(1 + more.length, clientId));
  line.tell(entries(0, card, ...more));
}

async function livePage(
  store: Store,
  device = newDevice(undefined, store),
  openCore?: Tab["openCore"],
) {
  const page = await newPage(store, device, openCore);
  let server = await page.line(0);

  greet(server, "N");
  await vi.waitFor(() => {
    const newest = page.lines.findLast((line) => line === server || clientOn(line) === "N");

    if (newest !== undefined && newest !== server) {
      server = newest;
      greet(server, "N");
    }

    if (page.client.picture().connection !== "live" || !page.clock.sleeping().includes(lookMs)) {
      throw new Error("the page is not live");
    }
  });

  return { ...page, server };
}

test("moves that closed tabs never sent wait for the person, from all tabs at once", async () => {
  const store = storeOf({
    one: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }),
    two: recordOf("B", { edits: [{ edit: move("B", 1, 2), state: "open" }] }),
    three: recordOf("C", {
      edits: [{ edit: move("C", 2, 3), state: "open" }],
      unseen: [{ edit: move("C", 1, 4), how: { state: "unknown" }, historyId: "history" }],
    }),
  });

  const page = await livePage(store);

  page.clock.pass(patience.longestPauseMs);
  await settle();
  expect(page.lines.map(clientOn), "who says hello").toEqual([""]);
  expect(page.lines.map(wordsOf), "what goes out by itself").toEqual([
    ["hello", "question", "question", "question"],
  ]);
  expect(listOf(page)).toEqual(["A/1 left", "B/1 left", "C/1 unknown", "C/2 left"]);
  expect(recordsIn(store)).toEqual({ own: "A/1 left,B/1 left,C/1 unknown,C/2 left" });
  expect(page.shows()).toEqual({ card: { x: 0 } });

  const retry = () => page.client.add(work([set("card", "x", 2)]), keyFor("B/1"));
  await expect(retry()).rejects.toThrow("not been confirmed absent");
  tellFound(page.server, notInLog, notInLog, notInLog);
  await settle();
  await retry();
  await page.client.seen(keyFor("A/1"));
  expect(listOf(page)).toEqual(["C/1 unknown", "C/2 left", "N/1 waiting"]);
  expect(recordsIn(store)).toEqual({ own: "N/1 sent,C/1 unknown,C/2 left" });
});

test.each(["the core stops", "the device is full", "the connection ends before its turn"])(
  "E5: a changed retry of a closed-tab edit stays on the list when %s",
  async (how) => {
    const original = move("A", 1, 1);

    const store = storeOf({ old: recordOf("A", { edits: [{ edit: original, state: "open" }] }) });
    const device = newDevice(undefined, store);
    let mustTrap = false;

    const page = await newPage(store, device, async () => {
      const core = await newCore();

      return {
        ...core,
        step: (input) => {
          if (mustTrap) {
            mustTrap = false;
            throw new CoreTrapped("planted");
          }

          return core.step(input);
        },
      };
    });

    const server = await page.line(0);
    const id = keyFor("A/1");
    const changed = work([set("card", "x", 2)]);
    const listed = () => page.client.picture().list;
    const isChecking = () => listed().map((item) => item.isChecking === true);
    const kept = { key: id, work: changed, state: "refused", reason: "not kept" };

    greet(server, "N");
    await sees(() => wordsOf(server), ["hello", "question"]);
    tellFound(server, notInLog);
    await sees(isChecking, [false]);

    const written = Promise.withResolvers<void>();

    if (how === "the core stops") {
      mustTrap = true;
    } else if (how === "the device is full") {
      device.isFull = true;
    } else {
      device.slow = written.promise;

      const before = device.asked;

      void page.client.add(work([set("card", "y", 5)]));
      await sees(() => device.asked, before + 1);
    }

    const retry = page.client.add(changed, id);

    if (how === "the connection ends before its turn") {
      server.cut();
      written.resolve();
    }

    await expect(retry).rejects.toThrow();
    device.isFull = false;
    expect(listed().filter(({ key }) => key === id)).toMatchObject([{ ...kept, isChecking: true }]);
    expect(device.kept?.unseen.map(({ edit }) => edit)).toEqual([original]);
    await expect(page.client.add(changed, id)).rejects.toThrow("not been confirmed absent");

    if (how !== "the device is full") {
      server.cut();
    }

    page.clock.pass(patience.longestPauseMs);

    const next = how === "the device is full" ? server : await page.line(1);

    if (next !== server) {
      if (how === "the core stops") {
        greet(next, "N");
      } else {
        next.tell(welcome(1, "N"));
      }

      await sees(() => wordsOf(next).includes("question"), true);
    }

    const { random } = original;

    next.tell({ case: "found", value: { editNumber: 1, random, outcome: notInLog } });
    await sees(() => listed().find(({ key }) => key === id)?.isChecking, undefined);
    expect(listed().filter(({ key }) => key === id)).toMatchObject([kept]);

    if (how === "the device is full") {
      const dropping = Promise.withResolvers<void>();
      const before = device.asked;

      device.slow = dropping.promise;
      const dropped = page.client.seen(id);
      await sees(() => device.asked, before + 1);
      expect(listed().filter(({ key }) => key === id)).toMatchObject([kept]);
      device.slow = Promise.resolve();
      dropping.reject(new Error("the device is full"));
      await expect(dropped).rejects.toThrow("the device did not take the change");
      expect(listed().filter(({ key }) => key === id)).toMatchObject([kept]);
      expect(device.kept?.unseen.map(({ edit }) => edit)).toEqual([original]);
    }

    await page.client.add(changed, id);
    expect(sentOn(next).at(-1)?.changes).toEqual(changed.kind === "changes" && changed.changes);
    expect(page.lines.flatMap(sentOn).map((each) => each.random)).not.toContainEqual(random);
    expect(listed().filter(({ key }) => key === id)).toEqual([]);
    expect(device.kept?.unseen).toEqual([]);
  },
);

test("E5: an oversized changed retry only rejects, and never takes a row", async () => {
  const original = move("A", 1, 1);
  const store = storeOf({ old: recordOf("A", { edits: [{ edit: original, state: "open" }] }) });
  const device = newDevice(undefined, store);
  const page = await newPage(store, device);
  const server = await page.line(0);
  const id = keyFor("A/1");
  const tooLarge = work(Array.from({ length: 20 }, () => set("card", "x", "a".repeat(60_000))));
  const listed = () => page.client.picture().list;

  greet(server, "N");
  await sees(() => wordsOf(server), ["hello", "question"]);
  tellFound(server, notInLog);
  await sees(() => listed().map((item) => item.isChecking === true), [false]);

  await expect(page.client.add(tooLarge, id)).rejects.toThrow(
    "the change is not allowed: EditContent",
  );
  expect(listOf(page)).toEqual(["A/1 left"]);
  expect(listed().map(({ work }) => work)).not.toContainEqual(tooLarge);
  expect(device.kept?.unseen.map(({ edit }) => edit)).toEqual([original]);

  server.cut();
  page.clock.pass(patience.longestPauseMs);
  const next = await page.line(1);
  next.tell(welcome(1, "N"));
  await sees(() => wordsOf(next).includes("question"), true);
  tellFound(next, { case: "saved", value: { position: 1 } });
  await sees(() => listOf(page), ["A/1 saved"]);
  expect(listed().map(({ work }) => work)).not.toContainEqual(tooLarge);
  expect(listed().map(({ key }) => key)).toEqual([id]);
});

test.each(["before its reply", "after its reply"])(
  "E5: closing reports a changed retry that a full device did not keep, %s",
  async (when) => {
    const original = move("A", 1, 1);
    const store = storeOf({ old: recordOf("A", { edits: [{ edit: original, state: "open" }] }) });
    const device = newDevice(undefined, store);
    const page = await newPage(store, device);
    const server = await page.line(0);
    const id = keyFor("A/1");
    const changed = work([set("card", "x", 2)]);
    const listed = () => page.client.picture().list;

    greet(server, "N");
    await sees(() => wordsOf(server), ["hello", "question"]);
    tellFound(server, notInLog);
    await sees(() => listed().map((item) => item.isChecking === true), [false]);

    device.isFull = true;
    await expect(page.client.add(changed, id)).rejects.toThrow("the device did not keep");
    device.isFull = false;
    expect(device.kept?.unseen.map(({ edit }) => edit)).toEqual([original]);
    expect(listed().find(({ key }) => key === id)).toMatchObject({ work: changed });

    if (when === "after its reply") {
      await sees(() => wordsOf(server), ["hello", "question", "question"]);
      server.tell({
        case: "found",
        value: {
          editNumber: 1,
          random: original.random,
          outcome: { case: "saved", value: { position: 1 } },
        },
      });
      await sees(() => listed().find(({ key }) => key !== id)?.work, changed);
      expect(listed().find(({ key }) => key === id)).toMatchObject({ state: "saved" });
    }

    await page.client.close();
    expect(page.problems).toEqual([
      "the canvas is closed, and the device did not keep 1 changes: ",
    ]);
  },
);

test.each([
  { outcome: { case: "saved", value: { position: 1 } }, state: "saved", queued: false },
  { outcome: { case: "saved", value: { position: 1 } }, state: "saved", queued: true },
  { outcome: cannotTell, state: "unknown", queued: false },
  {
    outcome: { case: "refused", value: { reason: RefusalReason.objectMissing } },
    state: "refused",
    queued: false,
  },
] as const)(
  "E5: a changed retry stays separate when its original is $state, queued: $queued",
  async ({ outcome, state, queued }) => {
    const original = move("A", 1, 1);
    const store = storeOf({ old: recordOf("A", { edits: [{ edit: original, state: "open" }] }) });
    const device = newDevice(undefined, store);
    const page = await newPage(store, device);
    const server = await page.line(0);
    const id = keyFor("A/1");
    const changed = work([set("card", "x", 2)]);
    const listed = () => page.client.picture().list;

    greet(server, "N");
    await sees(() => wordsOf(server), ["hello", "question"]);
    tellFound(server, notInLog);
    await sees(() => listed().map((item) => item.isChecking === true), [false]);
    device.isFull = true;
    await expect(page.client.add(changed, id)).rejects.toThrow("the device did not keep");
    device.isFull = false;
    await sees(() => wordsOf(server), ["hello", "question", "question"]);

    const found = {
      case: "found",
      value: { editNumber: 1, random: original.random, outcome },
    } as const;

    if (queued) {
      const before = device.asked;
      const written = Promise.withResolvers<void>();
      device.slow = written.promise;
      const saving = page.client.add(work([set("card", "y", 5)]));
      await sees(() => device.asked, before + 1);
      server.tell(found);
      expect(listed().find(({ key }) => key === id)).toMatchObject({ work: changed });
      const dropped = page.client.seen(id);
      written.resolve();
      await Promise.all([saving, dropped]);
      expect(listed().find(({ key }) => key === id)).toMatchObject({ state });
      expect(listed().map(({ work }) => work)).not.toContainEqual(changed);

      return;
    }

    server.tell(found);
    await settle();
    const retry = listed().find(({ key }) => key !== id);
    expect(retry).toMatchObject({ work: changed, state: "refused", reason: "not kept" });
    expect(listed().find(({ key }) => key === id)).toMatchObject({ state });
    await page.client.seen(retry?.key ?? expect.fail("missing retry"));
    expect(listed().map(({ key }) => key)).toEqual([id]);
  },
);

async function pageWithEnded(state: "left" | "refused" | "unknown") {
  const original = await signed(move("A", 1, 1));
  const how = state === "refused" ? ({ state, reason: "not saved" } as const) : { state };

  const store = storeOf({
    old: recordOf("A", { unseen: [{ edit: original, how, historyId: "history" }] }),
  });

  const device = newDevice(undefined, store);
  const page = await newPage(store, device);
  const server = await page.line(0);
  const id = keyFor("A/1");
  const listed = () => page.client.picture().list;
  const rowOf = (key: string) => listed().find((item) => item.key === key);
  const { digest } = original;

  const saved = entries(
    1,
    bytesOf(withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), { digest })),
  );

  greet(server, "N");
  await sees(() => wordsOf(server), state === "unknown" ? ["hello"] : ["hello", "question"]);

  if (state !== "unknown") {
    tellFound(server, notInLog);
  }

  await sees(() => rowOf(id)?.state === state && rowOf(id)?.isChecking !== true, true);

  return { ...page, device, server, id, listed, rowOf, saved, original };
}

async function restoredPage(state: Parameters<typeof pageWithEnded>[0]) {
  const page = await pageWithEnded(state);
  const { client, clock, server, line, id, rowOf } = page;

  server.cut();
  await sees(() => client.picture().connection === "live", false);
  clock.pass(patience.longestPauseMs);

  const next = await line(1);

  next.tell(welcome(1, "N", "restored"));
  next.tell(entries(0, card));
  await sees(() => client.confirmed(), { historyId: "restored", position: 1 });

  if (state !== "unknown") {
    await sees(() => wordsOf(next).includes("question"), true);
    tellFound(next, notInLog);
  }

  await sees(() => rowOf(id)?.state === state && rowOf(id)?.isChecking !== true, true);
  expect(rowOf(id)).toMatchObject({ isFromBefore: true });

  return { ...page, next };
}

async function holdWrite({ client, device }: Awaited<ReturnType<typeof pageWithEnded>>) {
  const written = Promise.withResolvers<void>();
  const before = device.asked;

  onTestFinished(() => written.resolve());
  device.slow = written.promise;
  void client.add(work([set("card", "y", 5)]));
  await sees(() => device.asked, before + 1);
  device.slow = undefined;

  return written.resolve;
}

const sameMove = work([set("card", "x", 1)]);
const otherMove = work([set("card", "x", 2)]);

const oversizedMove = () =>
  work(Array.from({ length: 20 }, () => set("card", "x", "a".repeat(60_000))));

test("E5: a changed retry of an edit that is already saved is not lost", async () => {
  const { client, server, id, listed, rowOf, saved } = await pageWithEnded("refused");

  server.tell(saved);
  await sees(() => rowOf(id)?.state, "saved");
  await expect(client.add(otherMove, id)).rejects.toThrow();
  expect(rowOf(id)).toMatchObject({ state: "saved", work: sameMove });
  expect(listed().filter((item) => item.work === otherMove)).toMatchObject([
    { state: "refused", reason: "not kept" },
  ]);
  expect(sentOn(server)).toHaveLength(0);
});

test("E12: an unchanged retry of an edit that is already saved keeps its key", async () => {
  const { client, server, id, listed, rowOf, saved } = await pageWithEnded("refused");

  server.tell(saved);
  await sees(() => rowOf(id)?.state, "saved");
  expect(await client.add(sameMove, id)).toBe(id);
  expect(rowOf(id)).toMatchObject({ state: "saved", work: sameMove });
  expect(listed()).toHaveLength(1);
  expect(sentOn(server)).toHaveLength(0);
});

describe.each(["left", "refused", "unknown"] as const)("a retry of an edit that is %s", (state) => {
  test("E5: a changed one that waits behind the saved original gets its own row", async () => {
    const page = await pageWithEnded(state);
    const { client, server, id, listed, rowOf, saved } = page;
    const release = await holdWrite(page);

    server.tell(saved);

    const retry = client.add(otherMove, id);

    release();
    await expect(retry).rejects.toThrow();
    expect(rowOf(id)).toMatchObject({ state: "saved", work: sameMove });

    const rows = listed().filter((item) => item.work === otherMove);

    expect(rows).toMatchObject([{ state: "refused", reason: "not kept" }]);
    expect(sentOn(server).map(({ changes }) => changes)).toEqual([[set("card", "y", 5)]]);
    await client.add(otherMove, rows[0]?.key);
    expect(sentOn(server).at(-1)?.changes).toEqual([set("card", "x", 2)]);
    expect(listed().filter((item) => item.state === "refused")).toEqual([]);
    expect(rowOf(id)).toMatchObject({ state: "saved" });
  });

  test("E5: a changed one that is on the list is there once when the original is saved", async () => {
    const page = await pageWithEnded(state);
    const { client, device, server, id, listed, rowOf, saved, problems } = page;

    device.isFull = true;
    await expect(client.add(otherMove, id)).rejects.toThrow("the device did not keep");
    device.isFull = false;

    if (state === "left") {
      await sees(() => wordsOf(server).filter((word) => word === "question").length, 2);
      server.tell({
        case: "found",
        value: { editNumber: 1, random: madeAs("A", 1).random, outcome: notInLog },
      });
    }

    await sees(() => listed().some((item) => item.isChecking), false);

    const release = await holdWrite(page);

    server.tell(saved);

    const retry = client.add(work([set("card", "x", 2)]), id);

    release();
    await expect(retry).rejects.toThrow();
    expect(rowOf(id)).toMatchObject({ state: "saved", work: sameMove });
    expect(listed().filter((item) => item.state === "refused")).toMatchObject([
      { work: otherMove, reason: "not kept" },
    ]);
    await client.close();
    expect(problems).toContain("the canvas is closed, and the device did not keep 1 changes: ");
  });

  test("E5: a full device leaves one row for each different content", async () => {
    const { client, device, id, listed } = await pageWithEnded(state);
    const rows = () => listed().flatMap((item) => ("reason" in item ? [item] : []));
    const notKept = () => rows().filter(({ reason }) => reason === "not kept");

    device.isFull = true;
    await expect(client.add(otherMove, id)).rejects.toThrow();
    await expect(client.add(work([set("card", "x", 2)]), id)).rejects.toThrow();
    expect(notKept()).toMatchObject([{ work: otherMove }]);

    if (state !== "left") {
      const third = work([set("card", "x", 3)]);

      await expect(client.add(third, id)).rejects.toThrow();
      expect(notKept()).toMatchObject([{ work: otherMove }, { work: third }]);
    }
  });

  test("E5: an oversized one takes no row and leaves the original on the list", async () => {
    const { client, id, listed, rowOf, device, original } = await pageWithEnded(state);

    const reused = oversizedMove();

    for (const each of [reused, reused, oversizedMove()]) {
      await expect(client.add(each, id)).rejects.toThrow("the change is not allowed: EditContent");
    }

    expect(listed()).toHaveLength(1);
    expect(rowOf(id)).toMatchObject({ state, work: sameMove });
    expect(device.kept?.unseen.map(({ edit }) => edit)).toEqual([original]);
  });

  test("E12: an unchanged one that waits behind the saved original gives its key", async () => {
    const page = await pageWithEnded(state);
    const { client, server, id, listed, rowOf, saved } = page;
    const release = await holdWrite(page);

    server.tell(saved);

    const retry = client.add(sameMove, id);

    release();
    expect(await retry).toBe(id);
    expect(rowOf(id)).toMatchObject({ state: "saved" });
    expect(listed().filter((item) => item.state === "refused")).toEqual([]);
    expect(sentOn(server)).toHaveLength(1);
  });

  test("E5: a changed one that a full device did not keep outlives the saved original", async () => {
    const { client, device, server, id, listed, rowOf, saved, problems } =
      await pageWithEnded(state);

    device.isFull = true;
    await expect(client.add(otherMove, id)).rejects.toThrow("the device did not keep");
    device.isFull = false;
    server.tell(saved);
    await sees(() => rowOf(id)?.state, "saved");
    expect(listed().filter((item) => item.work === otherMove)).toMatchObject([
      { state: "refused", reason: "not kept" },
    ]);
    await client.close();
    expect(problems).toContain("the canvas is closed, and the device did not keep 1 changes: ");
  });

  test("E12: the same work after a restore gives the key of the original in that log", async () => {
    const page = await restoredPage(state);
    const { client, next, id, listed, rowOf, saved } = page;
    const release = await holdWrite(page);

    next.tell(saved);

    const retry = client.add(sameMove, id);

    release();
    expect(await retry).toBe(id);
    expect(rowOf(id)).toMatchObject({ state: "saved" });
    expect(listed().filter((item) => item.state === "refused")).toEqual([]);
    expect(sentOn(next)).toHaveLength(1);
  });

  test("E12: the same work after a restore goes out when that log lacks the original", async () => {
    const { client, next, id, rowOf, original } = await restoredPage(state);
    const key = await client.add(sameMove, id);
    const [sent] = sentOn(next);

    expect(sentOn(next)).toHaveLength(1);
    expect(sent?.changes).toEqual(original.changes);
    expect(key === id, "the key of the original").toBe(state !== "unknown");
    expect(rowOf(key)).toMatchObject({ state: "waiting" });

    if (state === "unknown") {
      expect(sent?.random).not.toEqual(original.random);
      expect(rowOf(id)).toBeUndefined();
    } else {
      expect(sent).toMatchObject({ random: original.random, digest: original.digest });
    }
  });

  test("E11: the same change in a run of the restored canvas is another edit", async () => {
    const page = await restoredPage(state);
    const { client, next, id, listed, rowOf, saved } = page;
    const release = await holdWrite(page);

    next.tell(saved);

    const retry = client.add(sameMove, id, client.announced());

    release();
    await expect(retry).rejects.toThrow();
    expect(rowOf(id)).toMatchObject({ state: "saved" });

    const rows = listed().filter((item) => item.state === "refused");

    expect(rows).toMatchObject([{ work: sameMove, reason: "not kept" }]);
    expect(rows[0]?.key).not.toBe(id);
  });
});

describe.each([
  {
    state: "refused",
    outcome: { case: "refused", value: { reason: RefusalReason.objectMissing } },
  },
  { state: "unknown", outcome: cannotTell },
] as const)("a connection that ends before a queued retry, then $state", ({ state, outcome }) => {
  test.each([
    { content: "changed", retried: otherMove },
    { content: "unchanged", retried: sameMove },
  ])("E5, E12: $content", async ({ content, retried }) => {
    const page = await pageWithEnded("left");
    const { client, clock, device, server, id, listed, rowOf, line } = page;
    const release = await holdWrite(page);
    const retry = client.add(retried, id);

    server.cut();
    release();

    if (content === "changed") {
      await expect(retry).rejects.toThrow("not been confirmed absent");
    } else {
      expect(await retry).toBe(id);
    }

    clock.pass(patience.longestPauseMs);

    const next = await line(1);

    next.tell(welcome(1, "N"));
    await sees(() => wordsOf(next).includes("question"), true);
    tellFound(next, outcome);
    await sees(() => device.kept?.unseen.map(({ how }) => how.state), [state]);
    await sees(() => rowOf(id)?.work, sameMove);
    expect(rowOf(id)).toMatchObject({ state });
    expect(listed().filter((item) => item.work === otherMove)).toMatchObject(
      content === "changed" ? [{ state: "refused", reason: "not kept" }] : [],
    );
  });
});

describe("two people at one computer", () => {
  const ofBob = recordOf("B", {
    person: "bob",
    edits: [
      { edit: move("B", 1, 1), state: "sent" },
      { edit: move("B", 2, 2), state: "open" },
    ],
  });

  const ofNobody = recordOf("C", {
    ...{ person: "", edits: [{ edit: move("C", 1, 1), state: "open" }] },
  });

  test("what somebody else left in a closed tab stays there, and nobody sees it", async () => {
    const store = storeOf({
      ...{ bob: ofBob, nobody: ofNobody },
      ann: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }),
    });

    const page = await livePage(store);

    expect(listOf(page)).toEqual(["A/1 left"]);
    expect(page.client.picture().hasMore).toBe(false);
    expect(page.lines.map(clientOn), "who says hello").toEqual([""]);
    expect(store.records.get("bob")).toBe(ofBob);
    expect(store.records.get("nobody")).toBe(ofNobody);
  });

  test.each([
    ["somebody else", ofBob],
    ["nobody knows whom", ofNobody],
  ])("a tab with the work of %s sends nothing of it, and starts a new record", async (_, old) => {
    const store = storeOf({});
    const page = await newPage(store, newDevice(old, store));

    const first = await page.line(0);

    greet(first, old.clientId);
    await settle();
    expect(wordsOf(first), "what the server gets of the old record").toEqual(["hello"]);
    greet(await page.line(1), "N");
    await sees(() => page.client.picture().connection, "live");
    expect(listOf(page)).toEqual([]);
    expect(page.shows()).toEqual({ card: { x: 0 } });
    await page.client.add(work([set("card", "x", 3)]));

    expect(page.lines.map(clientOn), "who says hello").toEqual([old.clientId, ""]);
    expect(page.lines.map(wordsOf)).toEqual([["hello"], ["hello", "edit 1"]]);
    expect(store.records.get("own")).toBe(old);
    expect(store.records.get("own again")).toMatchObject({ person: "ann", clientId: "N" });
  });

  test("an open page lets go of everything when somebody else signs in", async () => {
    const store = storeOf({
      ann: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "sent" }] }),
    });

    const page = await livePage(store);
    const helper = await lineOf(page, "A");

    await page.client.add(work([set("card", "x", 3)]));
    expect(listOf(page)).toEqual(["N/1 waiting", "A/1 waiting"]);

    const before = page.lines.length;

    page.server.cut();
    page.clock.pass(patience.longestPauseMs);
    (await lineOf(page, "N", before)).tell(welcome(1, "N", "history", "bob"));

    const next = await lineOf(page, "", before);

    next.tell(welcome(1, "M", "history", "bob"));
    await sees(() => page.client.picture().connection, "live");
    expect(listOf(page)).toEqual([]);
    expect(page.shows()).toEqual({ card: { x: 0 } });
    expect(helper.state).toBe("closed");
    expect(page.lines.slice(before).flatMap(wordsOf), "sent by the new person").not.toContain(
      "edit 1",
    );
    expect(recordsIn(store)).toEqual({ ...{ ann: "A/1 sent", own: "N/1 sent" }, "own again": "" });
    await sees(() => [...store.locks], ["own again"], "what the page still holds");
  });

  test("a record that arrives after somebody else has signed in stays where it is", async () => {
    const store = storeOf({
      ann: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }),
    });

    const [asked, given] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];

    store.before = async (_name, step) => {
      if (step === "take") {
        asked.resolve();
        await given.promise;
      }
    };

    const page = await newPage(store);
    const server = await page.line(0);

    greet(server, "N");
    await asked.promise;
    await sees(() => page.client.picture().connection, "live");

    const before = page.lines.length;

    server.cut();
    page.clock.pass(patience.longestPauseMs);
    (await lineOf(page, "N", before)).tell(welcome(1, "N", "history", "bob"));
    (await lineOf(page, "", before)).tell(welcome(1, "M", "history", "bob"));
    await sees(() => page.client.picture().connection, "live");
    given.resolve();

    for (let looks = 0; looks < 3; looks += 1) {
      await settle();
      page.clock.pass(lookMs);
    }

    await settle();
    expect(listOf(page)).toEqual([]);
    expect(recordsIn(store)).toMatchObject({ ann: "A/1 open", "own again": "" });
    expect([...store.locks], "what the page still holds").toEqual(["own again"]);
  });

  test("a device that cannot start a new record asks once a minute for its person", async () => {
    const store = storeOf({});
    const { startAnew: _, ...device } = newDevice(recordOf("A", {}), store);
    const page = await newTab(device);

    (await page.line(0)).tell(welcome(1, "A", "history", "bob"));
    await sees(() => page.client.picture().connection, "offline");
    expect(page.lines[0]).toMatchObject({ state: "closed", returns: false });
    page.clock.pass(patience.otherPersonMs - 1);
    await settle();
    expect(page.lines, "within the minute").toHaveLength(1);
    page.clock.pass(1);
    greet(await page.line(1), "A");
    await sees(() => page.client.picture().connection, "live");
    expect(page.problems).toEqual([
      "somebody else is signed in, and this device cannot start a new record: ",
    ]);
  });

  test("a connection that drops while the new record starts is replaced by one", async () => {
    const store = storeOf({});
    const device = newDevice(undefined, store);
    const [asked, given] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];

    const page = await livePage(store, {
      ...device,
      load: device.load,
      keep: device.keep,
      startAnew: async () => {
        asked.resolve();
        await given.promise;
        await device.startAnew?.();
      },
    });

    const before = page.lines.length;

    page.server.cut();
    page.clock.pass(patience.longestPauseMs);

    const last = await lineOf(page, "N", before);

    last.tell(welcome(1, "N", "history", "bob"));
    await asked.promise;
    last.cut();
    given.resolve();
    (await lineOf(page, "", before)).tell(welcome(1, "M", "history", "bob"));
    page.clock.pass(patience.longestPauseMs);
    await settle();
    expect(page.lines.slice(before).map(clientOn), "who says hello").toEqual(["N", ""]);
  });
});

const large = (clientId: string): Kept =>
  recordOf(clientId, {
    edits: Array.from({ length: 300 }, (_, at) => ({
      ...{ edit: move(clientId, at + 1, 1), state: "open" as const },
    })),
  });

const cannotRead = ({ client }: Awaited<ReturnType<typeof livePage>>): boolean =>
  client.picture().isClosedTabUnreadable;

describe("work that this version cannot read", () => {
  test("is told also while another closed tab waits for room", async () => {
    const store = storeOf({ one: large("A"), two: large("B") });
    const page = await livePage(store);

    await sees(() => page.client.picture().isClosedTabTooLarge, true);
    expect(cannotRead(page)).toBe(false);
    store.unreadableOf = new Set(["ann"]);
    await sees(() => page.clock.sleeping().includes(lookMs), true);
    page.clock.pass(lookMs);
    await sees(() => cannotRead(page), true);
  });

  test("is not told to somebody who signs in while the page looks", async () => {
    const store = storeOf({});
    const page = await livePage(store);
    const [asked, given] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];

    store.unreadableOf = new Set(["ann"]);

    store.before = async (_name, step) => {
      if (step === "look") {
        asked.resolve();
        await given.promise;
      }
    };

    page.clock.pass(lookMs);
    await asked.promise;

    const before = page.lines.length;

    page.server.cut();
    page.clock.pass(patience.longestPauseMs);
    (await lineOf(page, "N", before)).tell(welcome(1, "N", "history", "bob"));
    (await lineOf(page, "", before)).tell(welcome(1, "M", "history", "bob"));
    await sees(() => page.client.picture().connection, "live");
    given.resolve();
    await settle();
    expect(cannotRead(page)).toBe(false);
  });
});

test("a move that a closed tab sent goes on with its number, and its refusal stays", async () => {
  const store = storeOf({
    one: recordOf("A", {
      edits: [
        { edit: move("A", 1, 1), state: "sent" },
        { edit: move("A", 2, 2), state: "open" },
      ],
    }),
  });

  const page = await livePage(store);
  const other = await lineOf(page, "A");

  expect(other.said[0]?.kind).toMatchObject({ value: { clientId: "A" } });
  expect(recordsIn(store)).toEqual({ one: "A/1 sent", own: "A/2 left" });
  greet(other, "A");
  await settle();
  expect(wordsOf(other)).toEqual(["hello", "edit 1"]);
  expect(listOf(page)).toEqual(["A/2 left", "A/1 waiting"]);
  other.tell(refused(1, "unavailable"));
  await settle();
  expect(listOf(page)).toEqual(["A/2 left", "A/1 refused"]);
  expect(other.state).toBe("closed");
  expect(recordsIn(store)).toEqual({ own: "A/2 left,A/1 refused" });

  await page.client.close();
  store.locks.clear();

  const next = await livePage(store, newDevice(undefined, store, "next"));

  expect(unseen(next.client).map(({ key }) => key)).toEqual([keyFor("A/2"), keyFor("A/1")]);
});

test("an edit of a closed tab that trapped holds back that tab, and not the page", async () => {
  const store = storeOf({
    one: recordOf("A", {
      edits: [
        { edit: move("A", 1, 1), state: "sent" },
        { edit: move("A", 2, 2), state: "sent" },
      ],
    }),
  });

  const page = await livePage(store);
  const other = await lineOf(page, "A");
  const closed = () => (page.client.picture().isClosedTabPaused ? "the closed tab waits" : "sends");

  greet(other, "A");
  await settle();
  expect(closed(), "before the trap").toBe("sends");
  other.tell(refused(1, "trapped"));
  await settle();
  expect(closed(), "after the trap").toBe("the closed tab waits");
  expect(pauseOf(page.client), "the page itself").toBe("sends");

  const own = await page.line(0);

  await page.client.add(work([set("card", "x", 3)]));
  expect(wordsOf(own).at(-1), "the last word of the page").toBe("edit 1");
});

test("a move that a closed tab sent says saved only when its entry is there", async () => {
  const edit = move("A", 1, 1);
  const store = storeOf({ one: recordOf("A", { edits: [{ edit, state: "sent" }] }) });
  const page = await livePage(store);
  const other = await lineOf(page, "A");

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), { digest: edit.digest }),
  );

  expect(listOf(page)).toEqual(["A/1 waiting"]);
  greet(other, "A", mine);
  await settle();
  expect(listOf(page)).toEqual(["A/1 saved"]);
  expect(recordsIn(store)).toEqual({ own: "" });
  await page.client.seen(keyFor("A/1"));
  expect(listOf(page)).toEqual([]);
});

const savedMove = bytesOf(
  withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), {
    digest: move("A", 1, 1).digest,
  }),
);

async function pageWithSavedMove(more: Partial<Kept> = {}, openCore?: Tab["openCore"]) {
  const edits = [{ edit: move("A", 1, 1), state: "sent" as const }];
  const store = storeOf({ one: recordOf("A", { edits, ...more }) });
  const page = await livePage(store, undefined, openCore);

  return { ...page, store, other: await lineOf(page, "A") };
}

type SavedMove = Awaited<ReturnType<typeof pageWithSavedMove>>;

async function comesBack(page: SavedMove, history: string, ...log: ReadonlyArray<Uint8Array>) {
  const { length } = page.lines;

  page.server.cut();
  page.clock.pass(patience.longestPauseMs);

  const again = await lineOf(page, "N", length);

  again.tell(welcome(1 + log.length, "N", history));
  again.tell(history === "history" ? entries(1, ...log) : entries(0, card, ...log));
  await sees(() => page.client.confirmed(), { historyId: history, position: 1 + log.length });

  return again;
}

test("a restore takes the note that a move of a closed tab is saved", async () => {
  const page = await pageWithSavedMove();

  greet(page.other, "A", savedMove);
  await sees(() => listOf(page), ["A/1 saved"]);

  const server = await comesBack(page, "history", savedMove);

  expect(listOf(page), "after a cut").toEqual(["A/1 saved"]);
  await comesBack({ ...page, server }, "restored");
  expect(listOf(page), "after a restore").toEqual([]);
});

test("a closed tab that says saved only after the restore of its page is not believed", async () => {
  const page = await pageWithSavedMove();

  await comesBack(page, "restored");

  const { length } = page.lines;

  greet(page.other, "A", savedMove);
  await settle();
  expect(listOf(page), "while the closed tab is in the old history").toEqual(["A/1 waiting"]);
  expect(page.client.picture().mayUndo, "the move has its entry in the old log").toBe("yes");
  page.other.cut();
  page.clock.pass(patience.longestPauseMs);

  const again = await lineOf(page, "A", length);

  again.tell(welcome(1, "A", "restored"));
  again.tell(entries(0, card));
  await sees(() => listOf(page), [], "once it is there too");
  page.clock.pass(lookMs);
  await sees(() => recordsIn(page.store), { own: "" });
});

test("a closed tab keeps its saved answer in the old history while the restore waits for a write", async () => {
  const page = await pageWithSavedMove();

  greet(page.other, "A");
  await settle();
  page.other.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await sees(() => listOf(page), ["A/1 saved"]);
  await comesBack(page, "restored");
  expect(listOf(page)).toEqual(["A/1 waiting"]);

  const { length } = page.lines;

  page.other.cut();
  page.clock.pass(patience.longestPauseMs);

  const again = await lineOf(page, "A", length);
  const writing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();

  page.store.before = async (name, step) => {
    if (name === "one" && step === "keep") {
      writing.resolve();
      await release.promise;
    }
  };

  again.tell(welcome(1, "A", "restored"));
  await writing.promise;

  try {
    expect(listOf(page)).toEqual(["A/1 waiting"]);
  } finally {
    release.resolve();
  }
});

test("a closed tab that is in the restored canvas before its page says saved once both are", async () => {
  const page = await pageWithSavedMove();

  page.other.tell(welcome(2, "A", "restored"));
  page.other.tell(entries(0, card, savedMove));
  await settle();
  expect(listOf(page)).toEqual(["A/1 waiting"]);
  await comesBack(page, "restored", savedMove);
  expect(listOf(page)).toEqual(["A/1 saved"]);
});

test.each(["opens late", "fails to open at first"])(
  "a saved move of a closed tab waits for its page when the restored canvas %s",
  async (how) => {
    const cores = newCores();
    const page = await pageWithSavedMove({}, cores.openCore);
    const opening = cores.holdNext();
    const isLate = how === "opens late";

    const comeBack = async () => {
      const { length } = page.lines;

      page.clock.pass(patience.longestPauseMs);

      const line = await lineOf(page, "N", length);

      line.tell(welcome(2, "N", "restored"));
      line.tell(entries(0, card, savedMove));

      return line;
    };

    page.server.cut();

    const own = await comeBack();

    await opening.reached;

    if (!isLate) {
      opening.fail();
      await sees(() => own.state, "closed");
    }

    page.other.tell(welcome(2, "A", "restored"));
    page.other.tell(entries(0, card, savedMove));
    page.other.tell({ case: "mark", value: { bytes: new Uint8Array(8) } });
    await sees(
      () => page.other.state === "closed" || wordsOf(page.other).includes("mark"),
      true,
      "the closed tab has read its entry",
    );
    expect(page.client.confirmed().historyId).toBe("history");
    expect(listOf(page), "while the page shows the old canvas").toEqual(["A/1 waiting"]);

    if (isLate) {
      opening.open();
    } else {
      await comeBack();
    }

    await sees(() => page.client.confirmed(), { historyId: "restored", position: 2 });
    await sees(() => listOf(page), ["A/1 saved"]);
    await sees(() => page.clock.sleeping().includes(lookMs), true);
    page.clock.pass(lookMs);
    await sees(() => recordsIn(page.store), { own: "" });
    expect(listOf(page), "once the page has taken it over").toEqual(["A/1 saved"]);
  },
);

test("a move that a closed tab saved in the restored canvas stays on the list", async () => {
  const page = await pageWithSavedMove();

  await comesBack(page, "restored");
  page.other.tell(welcome(2, "A", "restored"));
  page.other.tell(entries(0, card, savedMove));
  await sees(() => listOf(page), ["A/1 saved"]);
  await sees(() => recordsIn(page.store), { own: "" });
  expect(listOf(page), "once the page has taken it over").toEqual(["A/1 saved"]);
});

test("a restore keeps what a closed tab left without an answer", async () => {
  const how = { state: "unknown" } as const;
  const lost = { edit: move("A", 2, 2), how, historyId: "history" };
  const page = await pageWithSavedMove({ unseen: [lost] });

  greet(page.other, "A", savedMove);
  await sees(() => listOf(page).toSorted(), ["A/1 saved", "A/2 unknown"]);
  await comesBack(page, "restored");
  expect(listOf(page)).toEqual(["A/2 unknown"]);
});

test("a saved move of a closed tab leaves the device once it has room", async () => {
  const edit = move("A", 1, 1);
  const store = storeOf({ one: recordOf("A", { edits: [{ edit, state: "sent" }] }) });
  const page = await livePage(store);
  const other = await lineOf(page, "A");

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), { digest: edit.digest }),
  );

  store.isFull = true;
  greet(other, "A", mine);
  await settle();
  expect(listOf(page)).toEqual(["A/1 saved"]);
  expect(recordsIn(store), "while the device is full").toEqual({ one: "A/1 sent", own: "" });
  store.isFull = false;
  page.clock.pass(lookMs);
  await settle();
  expect(recordsIn(store)).toEqual({ own: "" });
  expect(listOf(page)).toEqual(["A/1 saved"]);
});

test("E12: a closed tab can arrive after the page read its saved entry", async () => {
  const store = storeOf({});
  const page = await newPage(store);
  const server = await page.line(0);
  greet(server, "N", savedMove);
  await sees(() => page.shows(), { card: { x: 1 } });
  store.records.set("old", recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }));

  for (const _ of [1, 2]) {
    page.clock.pass(lookMs);
    await settle();
  }

  const id = keyFor("A/1");
  const retry = () => page.client.add(work([set("card", "x", 1)]), id);
  expect(page.client.picture().list).toMatchObject([{ key: id, isChecking: true }]);
  await expect(retry()).rejects.toThrow("not been confirmed absent");
  tellFound(server, { case: "saved", value: { position: 2 } });
  await sees(() => listOf(page), ["A/1 saved"]);
  await page.client.seen(id);
  await expect(retry()).rejects.toThrow("no such edit");
  expect(wordsOf(server)).toEqual(["hello", "question"]);
});

test("a page asks about what a closed tab calls refused, and does not read the log again", async () => {
  const edit = move("A", 1, 1);

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), { digest: edit.digest }),
  );

  const store = storeOf({});
  const page = await newPage(store);

  const server = await page.line(0);

  greet(server, "N", mine);
  await settle();
  store.records.set(
    "one",
    recordOf("A", {
      unseen: [
        {
          ...{ edit, historyId: "history" },
          how: { state: "refused", reason: RefusalReason.objectMissing },
        },
      ],
    }),
  );

  for (const _ of [1, 2]) {
    page.clock.pass(lookMs);
    await settle();
  }

  expect(listOf(page)).toEqual(["A/1 refused"]);
  page.clock.pass(patience.longestPauseMs);
  await settle();
  expect(page.lines.map(wordsOf)).toEqual([["hello", "question"]]);
  tellFound(server, { case: "saved", value: { position: 2 } });
  await settle();
  expect(listOf(page)).toEqual(["A/1 saved"]);
  expect(recordsIn(store)).toEqual({ own: "" });
  expect(page.shows()).toEqual({ card: { x: 1 } });
});

test("a page says that a closed tab left work until the device took it over", async () => {
  const store = storeOf({});
  const device = newDevice(undefined, store);
  const page = await livePage(store, device);

  const says = () => (page.client.picture().hasMore ? "a closed tab left work" : "nothing");

  expect(says()).toBe("nothing");
  store.records.set("one", recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }));
  device.isFull = true;

  for (const round of [1, 2, 3]) {
    page.clock.pass(lookMs);
    await settle();
    expect(says(), `look ${round}`).toBe("a closed tab left work");
  }

  expect(recordsIn(store)).toEqual({ own: "", one: "A/1 open" });
  device.isFull = false;
  page.clock.pass(lookMs);
  await settle();
  expect(says()).toBe("nothing");
  expect(listOf(page)).toEqual(["A/1 left"]);
  expect(recordsIn(store)).toEqual({ own: "A/1 left" });
});

const turnedDown = (clientId: string, editNumber: number): ServerMessageKind => ({
  case: "answer",
  value: {
    ...{ clientId, editNumber },
    outcome: { case: "refused", value: { reason: RefusalReason.unavailable } },
  },
});

async function pageWithTwoClosedTabs() {
  const store = storeOf({
    one: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "sent" }] }),
    two: recordOf("B", { edits: [{ edit: move("B", 1, 2), state: "sent" }] }),
  });

  const page = await livePage(store);
  const [first, other] = [await lineOf(page, "A"), await lineOf(page, "B")];

  greet(first, "A");
  greet(other, "B");
  await sees(
    () => [first, other].map(wordsOf),
    [
      ["hello", "edit 1"],
      ["hello", "edit 1"],
    ],
  );

  return { ...page, first, other };
}

test("a closed tab that waits for its answer does not hold back the end of another one", async () => {
  const page = await pageWithTwoClosedTabs();

  page.other.tell(turnedDown("B", 1));
  await sees(() => listOf(page), ["B/1 refused", "A/1 waiting"]);
});

test("the page hears of every end of a closed tab, and shows each move once", async () => {
  const page = await pageWithTwoClosedTabs();
  const sights = sightsOf(page);

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), {
      digest: move("A", 1, 1).digest,
    }),
  );

  page.other.tell(turnedDown("B", 1));
  await sees(() => sights.at(-1), "B/1 refused, A/1 waiting", "after a refusal");
  page.first.tell(entries(1, mine));
  await sees(() => sights.at(-1), "B/1 refused, A/1 saved", "after an entry");
  await page.client.seen(keyFor("A/1"));
  await sees(() => sights.at(-1), "B/1 refused", "once the person has seen it");
  expect(sights.filter((sight) => sight.split(keyFor("B/1")).length > 2)).toEqual([]);
});

async function looks({ clock }: Awaited<ReturnType<typeof livePage>>): Promise<void> {
  clock.pass(lookMs);
  await sees(() => (clock.sleeping().includes(lookMs) ? "it looked" : "it looks"), "it looked");
}

test("a tab that only loads again keeps its own questions", async () => {
  const store = storeOf({});
  const page = await livePage(store);

  store.records.set("one", recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }));
  await looks(page);
  expect(recordsIn(store), "while the other tab loads").toEqual({ own: "", one: "A/1 open" });
  store.locks.add("one");
  await looks(page);
  expect(recordsIn(store), "once it is there again").toEqual({ own: "", one: "A/1 open" });
  expect(page.client.picture().hasMore).toBe(false);
});

test("the developer hears of a closed tab that cannot be taken over", async () => {
  const store = storeOf({});
  const device = newDevice(undefined, store);
  const page = await livePage(store, device);

  store.records.set("one", recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }));
  device.isFull = true;
  await looks(page);
  page.clock.pass(lookMs);
  await sees(
    () => page.problems,
    ["the work of a closed tab is not on the list: the device did not take the change of the list"],
  );
  device.isFull = false;
  page.clock.pass(lookMs);
  await sees(() => listOf(page), ["A/1 left"]);
});

test("a page takes over a closed tab only when nothing writes its record any more", async () => {
  const store = storeOf({
    one: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "sent" }] }),
  });

  const page = await livePage(store);
  const closed = await lineOf(page, "A");
  const write = Promise.withResolvers<void>();
  const isWriting = Promise.withResolvers<void>();
  let writes = 0;

  greet(closed, "A");
  await sees(() => wordsOf(closed), ["hello", "edit 1"]);
  await looks(page);
  store.before = async (name, step) => {
    if (name === "one" && step === "load") {
      await isWriting.promise;
    } else if (name === "one") {
      writes += 1;

      if (writes === 2) {
        isWriting.resolve();
        await write.promise;
      }
    }
  };

  const { digest } = move("A", 1, 1);

  closed.tell(turnedDown("A", 1));
  closed.tell(
    entries(
      1,
      bytesOf(withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), { digest })),
    ),
  );
  await sees(() => writes, 2);
  await looks(page);
  write.resolve();
  await sees(() => listOf(page), ["A/1 saved"]);
  await looks(page);
  expect(recordsIn(store)).toEqual({ own: "" });
});

const steps = async (count: number) => {
  for (let step = 0; step < count; step += 1) {
    await Promise.resolve();
  }
};

test("each call explains the whole picture, however a closed tab and an entry meet", async () => {
  const unexplained: Array<string> = [];
  const reach = 40;

  for (let offset = -reach; offset <= reach; offset += 1) {
    const store = storeOf({});
    const page = await livePage(store);
    const { objects } = page.client.picture();
    const copy = new Map(objects);
    let calls = 0;

    page.watchers.push(({ changed, appeared, went }) => {
      calls += 1;

      for (const id of [...changed, ...appeared]) {
        const now = objects.get(id);

        if (now !== undefined) {
          copy.set(id, now);
        }
      }

      for (const id of went) {
        copy.delete(id);
      }

      if (copy.get("card") !== objects.get("card")) {
        unexplained.push(`entry ${offset} steps after the look`);
      }
    });

    store.records.set("late", recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "open" }] }));

    const looks = steps(Math.max(0, -offset)).then(() => {
      page.clock.pass(lookMs);
    });

    const hears = steps(Math.max(0, offset)).then(() => {
      page.server.tell(
        entries(1, bytesOf(entry("B1/x", "bob", [fieldSet("card", "x", 7, 0, "ann")]))),
      );
    });

    await Promise.all([looks, hears]);
    await settle();
    expect(page.shows(), `offset ${offset}`).toEqual({ card: { x: 7 } });
    expect(calls, `calls at offset ${offset}`).toBeGreaterThan(1);
    await page.client.close();
  }

  expect(unexplained).toEqual([]);
});

test("a closed tab that finishes while a start or an undo goes on is no problem", async () => {
  const store = storeOf({
    one: recordOf("A", { edits: [{ edit: move("A", 1, 1), state: "sent" }] }),
  });

  const page = await livePage(store);
  const helper = await lineOf(page, "A");
  const edit = move("A", 1, 1);

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 1, 0, "ann")]), { digest: edit.digest }),
  );

  greet(helper, "A");
  await sees(() => wordsOf(helper), ["hello", "edit 1"]);

  const paused = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let loads = 0;

  store.before = async (name, step) => {
    if (name === "one" && step === "load") {
      loads += 1;

      if (loads === 2) {
        paused.resolve();
        await release.promise;
      }
    }
  };

  const oldUndo: Edit = {
    ...move("B", 3, 3),
    request: { kind: { case: "undoRun", value: { run: 1 } } },
  };

  try {
    helper.tell(entries(1, mine));
    await paused.promise;
    store.records.set(
      "two",
      recordOf("B", {
        unseen: [{ edit: oldUndo, how: { state: "asked" }, historyId: "history" }],
      }),
    );
    page.clock.pass(lookMs);
    await settle();
    expect(page.problems).toEqual([]);
  } finally {
    release.resolve();
  }

  await settle();
  await page.client.close();
});
