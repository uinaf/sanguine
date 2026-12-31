import type { Batch, ClaimingJournal, Finding } from "@sanguine.build/journal";
import type { ObjectStorage } from "@sanguine.build/journal/object";
import { encodeEntry, type Entry, RunEnd } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { Task, Weeks } from "../../server/test/planner.ts";
import { openIntents, operationsOf } from "../src/intents.ts";

const run = 3;
const who = { canvas: "weeks", agent: "Pip", person: "ann" };
const digest = new Uint8Array(32).fill(8);
const named = { clientId: "page", number: 1, oldestOpenEdit: 1, digest };
const { signal } = new AbortController();
const unused = async () => expect.fail("this test does not ask that");

const bytesOf = (writers: Entry["writers"], kind: Entry["kind"]): Uint8Array => {
  const encoded = encodeEntry({ format: 5, writers, savedAt: 1, kind });

  return encoded.ok ? encoded.bytes : expect.fail("the schema refuses it");
};

const start = bytesOf([{ id: "Pip", agent: { run, personId: "ann" } }], {
  case: "runStarted",
  value: { ...named, name: "Draw", plannedObjects: 0 },
});

const endOf = (ended: number) =>
  bytesOf([{ id: "ann" }], {
    case: "runEnded",
    value: { ...named, run: ended, reason: RunEnd.stopped },
  });

const found = (head: number, stored?: { position: number; digest: Uint8Array }): Finding => ({
  ...{ tag: "found", head, start: 1 },
  edits: [stored],
});

const stored = (value: string | number | Uint8Array | undefined) =>
  ArrayBuffer.isView(value) ? new Uint8Array(value).buffer : (value ?? "");

function newStorage(): Pick<ObjectStorage, "sql" | "sync" | "transactionSync"> {
  let row: Record<string, string | number | ArrayBuffer> | undefined;

  return {
    sql: {
      databaseSize: 0,
      exec: (query, ...values) => {
        if (query.startsWith("INSERT")) {
          const names = ["payload", "history", "fence", "made_at", "random", "digest"];

          row = Object.fromEntries(names.map((name, at) => [name, stored(values[at + 5])]));
        }

        if (query.startsWith("SELECT count")) {
          return [{ count: row === undefined ? 0 : 1 }];
        }

        return query.startsWith("SELECT *") && row !== undefined ? [row] : [];
      },
    },
    transactionSync: (work) => work(),
    sync: async () => {},
  };
}

type Story = {
  readonly looks: ReadonlyArray<Finding>;
  readonly entries: ReadonlyArray<Uint8Array>;
  readonly between?: Batch;
};

async function sent({ looks, entries, between }: Story) {
  let looked = 0;

  const journal: ClaimingJournal = {
    ...{ claim: unused, extend: unused, giveBack: unused },
    renew: async () => "held",
    commit: async ({ expectedHead, entries: more }) => ({
      ...{ tag: "stored", head: expectedHead + more.length },
    }),
    find: async () => {
      const answer = looks[looked] ?? expect.fail("nobody planned this look");

      looked += 1;

      if (looked === 1 && between !== undefined) {
        await watched.commit(between);
      }

      return answer;
    },
    read: async (_, after) => ({
      ...{ tag: "entries", head: run + entries.length - 1 },
      entries: entries
        .map((entry, at) => ({ position: run + at, entry }))
        .filter(({ position }) => position > after),
    }),
  };

  const watching = openIntents({ storage: newStorage(), journal, most: 1 });
  const watched: ClaimingJournal = watching.watchJournal(journal);

  const claims = watching.watchClaims({
    open: async () => ({
      claim: { history: "now", fence: 2, head: 4, earlier: [], wasFree: true },
      kept: {
        ...{ mayShow: () => true, leftMs: () => 1, agentsWaitMs: () => 0, mayHold: () => true },
        ...{ marginMs: 0, steady: () => 0, extending: () => () => {}, lost: signal },
        end: async () => {},
      },
    }),
    stop: async () => {},
  });

  await claims.open("weeks", signal);

  const tab = watching.watchTab(who, {
    ...{ openCore: unused, digest: unused, report: () => {}, random: () => 0 },
    clock: { now: () => 0, sleep: async () => {} },
    connect: () => expect.fail("this test has no connection"),
    newName: () => new Uint8Array(16).fill(7),
    device: { load: async () => undefined, keep: async () => {} },
  });

  const canvas = {
    edit: async () => {
      const edit = {
        ...{ clientId: "page", number: 1, changes: [], run, countsIn: "now", digest },
        ...{ madeIn: "now", madeAt: 3, random: tab.newName() },
      };

      await tab.device.keep({
        ...{ person: "ann", clientId: "page", historyId: "now", nextNumber: 2, unseen: [] },
        edits: [{ edit, state: "sent" }],
      });

      return { status: "undecided", id: "1", message: "It was closed.", next: "Look at it." };
    },
  };

  let generation = "";

  const agent = watching.watchAgent({
    ...{ name: "Pip", task: "Draw", canvas: Weeks },
    run: async (given) => {
      const operations = operationsOf(given) ?? expect.fail("no operations");
      const changes = Task.create({ title: "feather", week: 1 });

      generation = operations.generation;
      expect(await operations.editAs("one", "feather", changes)).toMatchObject({
        outcome: "unknown",
      });
    },
  });

  // @ts-expect-error -- The watcher needs only `edit` of a canvas.
  await agent.run(canvas, signal);

  return () => watching.intents.wasSaved({ ...who, generation }, "one", "feather");
}

test("an end that came after the look says nothing about an edit that landed between them", async () => {
  const ask = await sent({
    looks: [found(4), found(6, { position: 5, digest })],
    entries: [start, endOf(1), endOf(1), endOf(run)],
    between: {
      ...{ canvas: "weeks", history: "now", fence: 2, log: "", expectedHead: 4, batchId: "both" },
      entries: [endOf(1), endOf(run)],
    },
  });

  expect(await ask()).toBe("unknown");
  expect(await ask()).toBe("saved");
});

test("other content under the same edit id does not count as saved", async () => {
  const ask = await sent({
    looks: [found(4, { position: 4, digest: new Uint8Array(32).fill(9) })],
    entries: [start, endOf(1)],
  });

  expect(await ask()).toBe("unknown");
});

test("a commit to an artifact cannot confirm an edit of the canvas", async () => {
  const ask = await sent({
    looks: [found(5, { position: 5, digest })],
    entries: [start, endOf(1), endOf(1)],
    between: {
      ...{ canvas: "weeks", history: "now", fence: 2, log: "artifact", expectedHead: 8 },
      ...{ batchId: "other", entries: [endOf(1)] },
    },
  });

  expect(await ask()).toBe("unknown");
});

async function endAfterRefusal(issue: () => undefined): Promise<void> {
  const later = Promise.withResolvers<void>();
  const landed: Array<{ random: Uint8Array; position: number; digest: Uint8Array }> = [];
  let names = 0;
  let ended: Promise<void> | undefined;

  const journal: ClaimingJournal = {
    ...{ claim: unused, extend: unused, giveBack: unused, commit: unused, read: unused },
    renew: async () => "held",
    find: async (_, ids) => ({
      tag: "found",
      ...{ head: 5, start: 1 },
      edits: ids.map(({ random }) =>
        landed.find((each) => Buffer.compare(each.random, random) === 0),
      ),
    }),
  };

  const watching = openIntents({ storage: newStorage(), journal, most: 1 });

  const claims = watching.watchClaims({
    open: async () => ({
      claim: { history: "now", fence: 2, head: 5, earlier: [], wasFree: true },
      kept: {
        ...{ mayShow: () => true, leftMs: () => 1, agentsWaitMs: () => 0, mayHold: () => true },
        ...{ marginMs: 0, steady: () => 0, extending: () => () => {}, lost: signal },
        end: async () => {},
      },
    }),
    stop: async () => {},
  });

  await claims.open("weeks", signal);

  const tab = watching.watchTab(who, {
    ...{ openCore: unused, digest: unused, report: () => {}, random: () => 0 },
    clock: { now: () => 0, sleep: async () => {} },
    connect: () => expect.fail("this test has no connection"),
    newName: () => {
      names += 1;

      return new Uint8Array(16).fill(names);
    },
    device: { load: async () => undefined, keep: async () => {} },
  });

  const content = {
    ...{ clientId: "page", number: 1, changes: [], run, countsIn: "now", digest },
    ...{ madeIn: "now", madeAt: 4 },
  };

  const end = {
    ...content,
    request: { kind: { case: "endRun", value: { run, reason: RunEnd.stopped } } },
  } as const;

  async function keepEdit(made: typeof content | typeof end): Promise<void> {
    const edit = { ...made, random: tab.newName() };

    await tab.device.keep({
      ...{ person: "ann", clientId: "page", historyId: "now", nextNumber: 2, unseen: [] },
      edits: [{ edit, state: "open" }],
    });
    landed.push({ random: edit.random, position: 5, digest });
  }

  const canvas = {
    edit: async () => {
      if (ended === undefined) {
        ended = later.promise.then(() => keepEdit(end));

        return {
          ...{ status: "refused", id: null, code: "invalid" },
          ...{ message: "No.", next: "Correct it." },
        };
      }

      await keepEdit(content);

      return { status: "saved", nodes: [] };
    },
  };

  const agent = watching.watchAgent({
    ...{ name: "Pip", task: "Draw", canvas: Weeks },
    run: async (given) => {
      const operations = operationsOf(given) ?? expect.fail("no operations");
      const { generation } = operations;
      const changes = Task.create({ title: "feather", week: 1 });

      const ask = (payload: string) =>
        watching.intents.wasSaved({ ...who, generation }, "one", payload);

      expect(await operations.editAs("one", "feather", changes, issue)).toMatchObject({
        outcome: "not_sent",
      });
      later.resolve();
      await expect(ended, "the end of the run is kept").resolves.toBeUndefined();
      expect(await ask("feather"), "the end of the run is not this operation").toBe("unknown");
      expect(await operations.editAs("one", "wing", changes), "its name is free").toMatchObject({
        outcome: "saved",
      });
      expect(await ask("wing")).toBe("saved");
    },
  });

  // @ts-expect-error -- The watcher needs only `edit` of a canvas.
  await agent.run(canvas, signal);
}

test("the end of a run is never kept as an operation that was not sent", async () => {
  let issued = 0;

  await endAfterRefusal(() => {
    issued += 1;
  });
  expect(issued, "nothing was issued for an operation that was not sent").toBe(0);
});

test("an operation that was not sent cannot refuse the end of its run", async () => {
  await endAfterRefusal(() => {
    throw new Error("the permission is gone");
  });
});
