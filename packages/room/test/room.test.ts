import type { CoreInputKind, Proposal } from "@sanguine.build/core";
import type { Answer } from "@sanguine.build/journal";
import { ReconnectReason } from "@sanguine.build/proto/v1";
import { afterEach, expect, test } from "vite-plus/test";

import {
  asks,
  bytesOf,
  create,
  created,
  edit,
  entry,
  remove,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import { helloBytes, usualMemory, patience, silenceMs, unusedMs } from "../src/budget.ts";
import type { Host } from "../src/rooms.ts";
import { takes } from "../../testing/src/takes.ts";
import {
  pageOf,
  named,
  becomes,
  eventually,
  hears,
  joined,
  newTab,
  newWorld,
  passUntil,
  passesMs,
  pauses,
  reacts,
  trappingCore,
  until,
  type World,
  settle,
} from "./harness.ts";

const worlds: Array<World> = [];

afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.close()));
});

function world(changed?: Partial<Host>): World {
  const next = newWorld(changed);

  worlds.push(next);

  return next;
}

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const move = edit("B1/x", "bot", [set("card", "x", 64)]);
const failed: Answer = { tag: "failed", reason: "unavailable" };

test("a new client gets an id that is stored first, and everyone hears a saved edit", async () => {
  const here = world();
  const stranger = newTab(here);

  stranger.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: pageOf(""),
    },
  });
  await until(stranger.heard, "welcome ann as id-1 at 0");
  expect(here.clients).toEqual(new Map([["id-1", "ann"]]));

  const ann = await joined(here, "A");

  ann.edit(card);
  await until(ann.heard, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
  expect(stranger.heard).toEqual(["welcome ann as id-1 at 0", "entry 1 is A1"]);
});

test("an edit is saved when each save waits for the real disk, as in the shipped server", async () => {
  const here = world();

  here.database.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");

  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved", 60_000);
  expect(here.database.prepare("PRAGMA synchronous").get()).toEqual({ synchronous: 2 });
  expect(here.database.prepare("SELECT count(*) AS entries FROM entry").get()).toEqual({
    entries: 1,
  });
});

test("a client id that the server never gave out is not used", async () => {
  const here = world();
  const tab = newTab(here);

  tab.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "Z",
      historyId: "",
      position: 0,
      pass: "",
      page: pageOf("Z"),
    },
  });
  await until(tab.heard, "welcome ann as id-1 at 0");
});

test("nobody takes the connection of another person with the id of its client", async () => {
  const here = world();
  const ann = await joined(here, "A");

  const says = async (author: string, clientId: string): Promise<string | undefined> => {
    const tab = newTab(here, author);

    tab.say({
      case: "hello",
      value: {
        protocol: 7,
        clientId,
        historyId: "",
        position: 0,
        pass: "",
        page: new Uint8Array(16),
      },
    });
    await eventually("a welcome", () => tab.heard.length > 0);

    return tab.heard[0];
  };

  expect(await says("bob", "A"), "another person").toBe("welcome bob as id-1 at 0");
  expect(await says("ann 7/bob", "A"), "an agent with the name of the person").toBe(
    "welcome ann for bob as id-2 at 0",
  );
  expect(ann.connection()).toBe("open");
  ann.edit(card);
  await until(ann.heard, "A1 saved");
  expect(await says("ann 8/bob", "id-2"), "the same agent in its next run").toBe(
    "welcome ann for bob as id-2 at 1",
  );
  expect(await says("ann 8/carol", "id-2"), "the agent of another person").toBe(
    "welcome ann for carol as id-4 at 1",
  );
});

const far = (number: number, oldestOpenEdit: number) =>
  edit(`A${number}/x`, "ann", [create(`card ${number}`, {})], oldestOpenEdit);

test("a client keeps its connection only while its numbers stay near its oldest open edit", async () => {
  const here = world();
  const ann = await joined(here, "A");

  ann.edit(far(2000, 1));
  await until(ann.heard, "A2000 saved");
  ann.edit(far(2001, 2));
  await until(ann.heard, "A2001 saved");
  expect(ann.connection()).toBe("open");

  ann.edit(far(2003, 3));
  expect(ann.connection()).toBe("closed");
  expect(here.database.prepare("SELECT count(*) AS entries FROM entry").get()).toEqual({
    entries: 2,
  });

  const again = await joined(here, "A", { position: 2 });

  again.edit(far(2003, 2003));
  await until(again.heard, "A2003 saved");
});

test("a client with too many open edits gets further each time that it connects", async () => {
  const here = world();

  const count = () =>
    Number(here.database.prepare("SELECT count(*) AS entries FROM entry").get()?.["entries"]);

  const sendsAll = async (saved: number) => {
    const ann = await joined(here, "A", { position: saved });

    for (let number = saved + 1; number <= saved + 2100; number += 1) {
      ann.edit(far(number, saved + 1));
    }

    await eventually("the connection closes", () => ann.connection() === "closed");
    await eventually("more is saved", () => count() > saved);
  };

  await sendsAll(0);
  here.clock.pass(10_000);
  await sendsAll(count());
});

test("nobody hears anything before the batch is stored", async () => {
  const here = world();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  expect(here.rooms.state("canvas")).toBe("waiting");

  const late = await joined(here, "C");

  expect([ann, bot].flatMap(({ heard }) => heard.slice(1)).join(), "heard too early").toBe("");
  expect(late.heard).toEqual(["welcome ann as C at 0"]);
  stored.resolve(undefined);
  await until(ann.heard, "A1 saved");
  expect(here.rooms.state("canvas")).toBe("serving");
  expect(bot.heard).toEqual(["welcome bot as B at 0", "entry 1 is A1"]);
  expect(late.heard).toEqual(["welcome ann as C at 0", "entry 1 is A1"]);
});

test("edits that arrive while a batch is open go together into the next one", async () => {
  const decided: Array<string> = [];

  const here = worldWithTraps((kind) => {
    if (kind.case === "decide") {
      decided.push(kind.value.proposals.map((each) => nameOf(each)).join());
    }

    return false;
  });

  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  bot.edit(move);
  ann.edit(edit("A2/x", "ann", [remove("none")]));
  bot.edit(edit("B2/x", "bot", [set("card", "x", 128)]));
  stored.resolve(undefined);
  await hears(bot, "B2 saved");
  expect(decided, "nothing is decided while a batch is open").toEqual(["A1", "B1,A2,B2"]);
  expect(here.batches.map(({ expectedHead, entries }) => [expectedHead, entries.length])).toEqual([
    [0, 1],
    [1, 2],
  ]);
  expect(new Set(here.batches.map(({ batchId }) => batchId)).size).toBe(2);
  expect(ann.heard.slice(3), "the refusal comes after the entries before its decision").toEqual([
    "entry 2 is B1",
    "entry 3 is B2",
    "A2 refused objectMissing",
  ]);
  expect(
    bot.heard.filter((line) => line.endsWith("saved")),
    "each saved edit of one group is told",
  ).toEqual(["B1 saved", "B2 saved"]);
});

test("a lost answer is unknown: the same batch goes again and is saved once", async () => {
  const here = world();
  const ann = await joined(here, "A");
  let isLost = true;

  here.answer(async (batch, really) => {
    const answer = await really(batch);

    if (isLost) {
      isLost = false;

      return new Promise(() => {});
    }

    return answer;
  });
  ann.edit(card);
  await pauses(here, ann);
  expect(here.rooms.state("canvas")).toBe("waiting");
  here.clock.pass(patience.answerMs);
  await becomes(() => here.rooms.state("canvas"), "unsure");
  expect(here.rooms.state("canvas")).toBe("unsure");
  expect(ann.heard).toEqual(["welcome ann as A at 0"]);
  await pauses(here, ann);
  here.clock.pass(patience.betweenMs);
  await becomes(() => here.batches.length, 2);
  expect(here.batches[1]?.batchId, "the id when it goes again").toBe(here.batches[0]?.batchId);
  await until(ann.heard, "A1 saved");
  expect(here.batches).toHaveLength(2);
  expect(here.batches[1]).toEqual(here.batches[0]);
  expect(
    await here.journal.read({ canvas: "canvas", log: "", history: "history" }, 0),
  ).toMatchObject({ entries: { length: 1 } });
});

test("an edit is never refused while the journal does not answer at all", async () => {
  const here = world();
  const ann = await joined(here, "A");

  here.answer(() => new Promise(() => {}));
  ann.edit(card);

  for (let round = 0; round < 10; round += 1) {
    await pauses(here, ann);
    here.clock.pass(patience.answerMs);
    await pauses(here, ann);
    here.clock.pass(patience.longestBetweenMs);
  }

  await pauses(here, ann);
  expect(ann.heard).toEqual(["welcome ann as A at 0"]);
  expect(here.batches.length, "the times that the batch went").toBeGreaterThan(5);
});

test("after one unknown, no number of failed answers refuses the edit", async () => {
  const here = world();
  const ann = await joined(here, "A");
  let calls = 0;

  here.answer(async (batch, really) => {
    calls += 1;

    if (calls === 2) {
      throw new Error("the connection was cut");
    }

    return calls < 40 ? failed : really(batch);
  });
  ann.edit(card);
  await passUntil(here, ann, "A1 saved");
  await until(ann.heard, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
  expect(new Set(here.batches.map(({ batchId }) => batchId)).size).toBe(1);
});

test("an edit is never refused while the journal cannot be reached, and is saved after it", async () => {
  const here = world();
  const ann = await joined(here, "A");

  here.answer((batch, really) =>
    here.batches.length <= 30 ? Promise.resolve(failed) : really(batch),
  );
  ann.edit(card);
  await passUntil(here, ann, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
  expect(here.batches, "the times that the batch went").toHaveLength(31);
  expect(new Set(here.batches.map(({ batchId }) => batchId)).size, "its ids").toBe(1);
});

test("a group that is too large is decided again, one edit at a time", async () => {
  const here = world();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    if (batch.expectedHead === 0) {
      await first.promise;

      return really(batch);
    }

    const size = batch.entries.reduce((sum, { length }) => sum + length, 0);

    return size > 1000 ? { tag: "failed", reason: "too_large" } : really(batch);
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  ann.edit(edit("A2/x", "ann", [set("card", "t", "t".repeat(600))]));
  ann.edit(edit("A3/x", "ann", [set("card", "u", "u".repeat(2000))]));
  ann.edit(edit("A4/x", "ann", [set("card", "v", "v".repeat(600))]));
  first.resolve(undefined);
  await passUntil(here, ann, "A4 saved");
  expect(ann.heard.filter((line) => line.startsWith("A"))).toEqual([
    "A1 saved",
    "A2 saved",
    "A3 refused tooLarge",
    "A4 saved",
  ]);
  expect(new Set(here.batches.map(({ batchId }) => batchId)).size).toBe(5);
});

test("a room knows an entry that the old owner stored just before it lost its claim", async () => {
  const here = world();
  const { history, fence } = await takes(here.journal, "canvas");
  const old = { canvas: "canvas", history, fence };

  here.beforeClaim(async () => {
    await here.journal.commit({
      ...{ ...old, log: "", expectedHead: 0, batchId: "old" },
      entries: [bytesOf(entry("S1/s", "ann", [created("card", { x: 0 })]))],
    });
    await here.journal.giveBack(old, true);
  });

  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [set("card", "x", 64)]));
  await until(ann.heard, "A1 saved");
  expect(ann.heard).toEqual([
    "welcome ann as A at 1",
    "entry 1 is S1",
    "entry 2 is A1",
    "A1 saved",
  ]);
});

test("a room that loses its claim halfway through a large group stops there", async () => {
  const here = world();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    if (batch.expectedHead === 0) {
      await first.promise;

      return really(batch);
    }

    return batch.entries.length > 1
      ? { tag: "failed", reason: "too_large" }
      : { tag: "fenced", fence: 9 };
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
  first.resolve(undefined);
  await passUntil(here, ann, "reconnect");
  await becomes(() => here.rooms.state("canvas"), "closed");
  expect(ann.heard.slice(1)).toEqual(["entry 1 is A1", "A1 saved", "reconnect"]);
  expect(here.problems).toEqual([]);
  expect(here.rooms.state("canvas")).toBe("closed");
});

test("a room that lost its claim refuses nothing, and the next one knows what was stored", async () => {
  const here = world();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  here.answer(async (batch, really) => {
    await really(batch);
    await here.another();

    return really(batch);
  });
  ann.edit(card);
  await until(ann.heard, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
  expect(bot.heard).toEqual(["welcome bot as B at 0", "reconnect"]);
  expect([ann.connection(), bot.connection()]).toEqual(["closed", "closed"]);
  here.answer((batch, really) => really(batch));

  const again = await joined(here, "A");

  again.edit(card);
  await until(again.heard, "A1 saved");
  expect(again.heard).toEqual(["welcome ann as A at 1", "entry 1 is A1", "A1 saved"]);
  expect(here.batches).toHaveLength(1);
});

const worldWithTraps = (isPoison: (input: CoreInputKind) => boolean): World =>
  world({ openCore: () => trappingCore(isPoison) });

const nameOf = ({ edit: { clientId, number } }: Proposal): string => `${clientId}${number}`;

const moveOf = (number: number): Proposal =>
  edit(`A${number}/x`, "ann", [set("card", "x", number)]);

test("an edit that traps the core is refused alone, and the room stops at most twice for it", async () => {
  const poison = edit("A2/x", "ann", [set("card", "t", "poison")]);

  const here = worldWithTraps(
    (kind) =>
      kind.case === "decide" &&
      kind.value.proposals.some(
        (each) =>
          nameOf(each) === "A2" && each.edit.digest.join() === named(poison.edit).digest.join(),
      ),
  );

  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  bot.edit(move);
  ann.edit(poison);
  stored.resolve(undefined);
  await until(bot.heard, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved", "reconnect"]);

  const again = await joined(here, "A", { position: 1 });

  again.edit(poison);
  await until(again.heard, "reconnect");
  expect(again.heard).toEqual(["welcome ann as A at 1", "reconnect"]);

  const [last, other] = [
    await joined(here, "A", { position: 1 }),
    await joined(here, "B", { author: "bot", position: 1 }),
  ];

  last.edit(poison);
  other.edit(move);
  await hears(last, "A2 refused trapped");
  expect(here.problems, "the times that the room stopped").toHaveLength(2);
  last.edit(edit("A2/y", "ann", [set("card", "y", 5)]));
  await hears(last, "A2 refused numberReused");
  expect(last.heard.filter((line) => line.startsWith("A2"))).toEqual([
    "A2 refused trapped",
    "A2 refused numberReused",
  ]);
  last.edit(poison);
  await hears(other, "B1 saved");
  here.clock.pass(60_000);
  await becomes(here.clock.sleeping, []);
  last.edit(edit("A3/x", "ann", [set("card", "y", 1)]));
  await until(last.heard, "A3 saved");
  expect(last.heard.filter((line) => line.startsWith("A"))).toEqual([
    "A2 refused trapped",
    "A2 refused numberReused",
    "A2 refused trapped",
    "A3 saved",
  ]);
  expect(other.heard).toContain("B1 saved");
  expect(here.problems).toHaveLength(2);
});

test("for a minute after a trap, only the new edits of its sender get no answer", async () => {
  let isPoison = true;
  const here = worldWithTraps((kind) => isPoison && kind.case === "decide");
  const ann = await joined(here, "A");

  ann.edit(card);
  await until(ann.heard, "reconnect");
  isPoison = false;

  const [again, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const later = edit("A2/x", "ann", [create("later")]);

  again.edit(later);
  again.edit(card);
  await hears(again, "A1 refused trapped");
  bot.edit(edit("B1/x", "bot", [create("card")]));
  await hears(bot, "B1 saved");
  here.clock.pass(59_999);
  again.edit(later);
  bot.edit(edit("B2/x", "bot", [set("card", "x", 1)]));
  await hears(bot, "B2 saved");
  expect(again.heard.filter((line) => line.startsWith("A"))).toEqual(["A1 refused trapped"]);
  expect(again.connection(), "the sender still sees everybody").toBe("open");
  here.clock.pass(1);
  await becomes(here.clock.sleeping, []);
  again.edit(later);
  expect(again.connection(), "after the minute").toBe("closed");

  const next = await joined(here, "A");

  next.edit(later);
  await hears(next, "A2 saved");
  expect(next.savedAt).toEqual(["A2 at 3"]);
  expect(here.problems, "the times that the room stopped").toHaveLength(1);
});

test("an edit that stopped the core does not stop it again after its canvas left the memory", async () => {
  const here = worldWithTraps((kind) => kind.case === "decide");
  const ann = await joined(here, "A");

  ann.edit(card);
  await until(ann.heard, "reconnect");
  await joined(here, "A").then((tab) => {
    tab.leaves();
  });
  await passesMs(here, unusedMs);
  await becomes(() => here.rooms.state("canvas"), "closed");

  const again = await joined(here, "A");

  again.edit(card);
  await hears(again, "A1 refused trapped");
  expect(here.problems, "the times that the room stopped").toHaveLength(1);
});

const later = (number: number) => edit(`A${number}/x`, "ann", [create(`card ${number}`)]);

test.each([
  { name: "the oldest of them again", first: 2 },
  { name: "a later one again", first: 4 },
  { name: "only a new one", first: 5 },
])(
  "after the minute, a connection with dropped edits ends when its client sends $name, and the next one saves all in order",
  async ({ first }) => {
    let isPoison = true;
    const here = worldWithTraps((kind) => isPoison && kind.case === "decide");
    const ann = await joined(here, "A");

    ann.edit(card);
    await until(ann.heard, "reconnect");
    isPoison = false;

    const again = await joined(here, "A");

    for (const number of [2, 3, 4]) {
      again.edit(later(number));
    }

    here.clock.pass(60_000);
    await becomes(here.clock.sleeping, []);
    expect(again.connection(), "before it sends something").toBe("open");
    again.edit(later(first));
    again.edit(later(5));
    expect(again.connection(), "after it").toBe("closed");

    const next = await joined(here, "A");

    for (const number of [2, 3, 4, 5]) {
      next.edit(later(number));
    }

    await hears(next, "A5 saved");
    expect(next.savedAt).toEqual(["A2 at 1", "A3 at 2", "A4 at 3", "A5 at 4"]);
    expect(next.connection(), "the next one").toBe("open");
  },
);

test("an undo waits for an earlier open edit of its client that has not arrived", async () => {
  const here = world();
  const ann = await joined(here, "A");
  const agent = await joined(here, "B", { author: "planner for ann" });

  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  await hears(agent, "B1 saved");

  ann.edit({ ...asks("A2/x", "ann", undoRun(1)), oldestOpenEdit: 1 });
  await settle();
  expect(
    ann.heard.filter((line) => line.startsWith("A2")),
    "before the earlier edit",
  ).toEqual([]);

  ann.edit({ ...edit("A1/x", "ann", [create("card", { x: 0 })]), oldestOpenEdit: 1 });
  await hears(ann, "A1 saved");
  await hears(ann, "A2 saved");
  expect(ann.savedAt).toEqual(["A1 at 2", "A2 at 3"]);
});

test("a stored edit that comes again in the minute does not hold back a new one after it", async () => {
  const here = worldWithTraps(
    (kind) => kind.case === "decide" && kind.value.proposals.some((each) => each.edit.number === 2),
  );

  const ann = await joined(here, "A");

  ann.edit(card);
  await hears(ann, "A1 saved");
  ann.edit(later(2));
  await until(ann.heard, "reconnect");

  const again = await joined(here, "A", { position: 1 });

  again.edit(card);
  here.clock.pass(60_000);
  await becomes(here.clock.sleeping, []);
  again.edit(later(3));
  expect(again.connection()).toBe("closed");

  const next = await joined(here, "A", { position: 1 });

  next.edit(later(3));
  next.edit(card);
  await hears(next, "A1 saved");
  expect(next.savedAt).toEqual(["A1 at 1", "A3 at 2"]);
});

test("the minute after a trap ends with the server", async () => {
  const here = worldWithTraps((kind) => kind.case === "decide");
  const ann = await joined(here, "A");

  ann.edit(card);
  await until(ann.heard, "reconnect");
  expect(here.clock.sleeping()).toEqual([60_000]);
  await here.stops();
  await becomes(here.clock.sleeping, []);
});

test("edits that trapped together are decided one at a time", async () => {
  const here = worldWithTraps((kind) => kind.case === "decide" && kind.value.proposals.length > 1);
  const ann = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();

  const edits = [
    edit("A2/x", "ann", [set("card", "x", 1)]),
    edit("A3/x", "ann", [set("card", "x", 2)]),
  ];

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);

  for (const each of edits) {
    ann.edit(each);
  }

  stored.resolve(undefined);
  await until(ann.heard, "reconnect");

  const again = await joined(here, "A", { position: 1 });

  for (const each of edits) {
    again.edit(each);
  }

  await until(again.heard, "A3 saved");
  expect(again.heard.filter((line) => line.startsWith("A"))).toEqual(["A2 saved", "A3 saved"]);
  expect(here.problems).toHaveLength(1);
});

test("an edit that is stored is never refused, also when the core traps on it", async () => {
  let poison: CoreInputKind["case"] | undefined = "stored";
  const here = worldWithTraps((kind) => kind.case === poison);
  const ann = await joined(here, "A");

  ann.edit(card);
  await until(ann.heard, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
  poison = "decide";

  const again = await joined(here, "A");

  again.edit(card);
  await until(again.heard, "A1 saved");
  expect(here.problems, "the core does not see a stored edit").toHaveLength(1);

  const other = edit("A1/y", "ann", [create("card")]);

  again.edit(other);
  await until(again.heard, "reconnect");

  const last = await joined(here, "A", { position: 1 });

  last.edit(card);
  last.edit(other);
  await until(last.heard, "A1 refused numberReused");
  expect(last.heard).toEqual(["welcome ann as A at 1", "A1 saved", "A1 refused numberReused"]);
  expect(here.problems, "the times that the room stopped").toHaveLength(2);
});

test("a number that a forgotten entry has and that trapped later still belongs to its saved edit (E3)", async () => {
  const other = edit("A1/y", "ann", [create("other")]);

  const here = world({
    memory: { keptLogBytes: 0 },
    openCore: () =>
      trappingCore(
        (kind) =>
          kind.case === "decide" &&
          kind.value.proposals.some(
            (each) => each.edit.digest.join() === named(other.edit).digest.join(),
          ),
      ),
  });

  const ann = await joined(here, "A");

  ann.edit(card);
  await hears(ann, "A1 saved");
  ann.edit(other);
  await until(ann.heard, "reconnect");

  const [again, bot] = [
    await joined(here, "A", { position: 1 }),
    await joined(here, "B", { author: "bot", position: 1 }),
  ];

  for (const number of [1, 2]) {
    bot.edit(edit(`B${number}/x`, "bot", [set("card", "x", number)]));
    await hears(bot, `B${number} saved`);
  }

  again.edit(other);
  await hears(again, "A1 refused trapped");
  again.edit(card);
  await hears(again, "A1 saved");
  expect(again.savedAt).toEqual(["A1 at 1"]);

  await here.rooms.reopen("canvas");

  const [last, third] = [
    await joined(here, "A", { position: 3 }),
    await joined(here, "B", { author: "bot", position: 3 }),
  ];

  third.edit(edit("B3/x", "bot", [set("card", "x", 3)]));
  await hears(third, "B3 saved");
  last.edit(card);
  await hears(last, "A1 saved");
  expect(last.savedAt).toEqual(["A1 at 1"]);
  expect(last.heard.filter((line) => line.includes("refused"))).toEqual([]);
});

test("an edit that traps with others stops the room at most once more, and only it is refused", async () => {
  const here = worldWithTraps(
    (kind) => kind.case === "decide" && kind.value.proposals.some((each) => nameOf(each) === "A4"),
  );

  const answers: Array<string> = [];
  let open = [card, moveOf(2), moveOf(3), moveOf(4)];

  for (let visit = 1; visit <= 6 && open.length > 0; visit += 1) {
    const stored = Promise.withResolvers<undefined>();
    const ann = await joined(here, "A");

    here.answer(async (batch, really) => {
      await stored.promise;

      return really(batch);
    });

    const [first, ...others] =
      visit === 1 ? open : [moveOf(10 + visit), ...open, moveOf(20 + visit)];

    for (const each of [first, ...others]) {
      if (each !== undefined) {
        ann.edit(each);
      }
    }

    const isAnswered = (each: Proposal): boolean =>
      ann.heard.some((line) => line.startsWith(`${nameOf(each)} `));

    const asked = open;

    stored.resolve(undefined);
    await eventually(
      "an answer to each edit, or the end of the connection",
      () => ann.connection() === "closed" || asked.every((each) => isAnswered(each)),
    );
    answers.push(...ann.heard.filter((line) => /^A[1-4] /u.test(line)));
    open = asked.filter((each) => !isAnswered(each));
  }

  const stops = here.problems.length;

  expect(stops <= 2 ? "at most twice" : `${stops} times`, "how often the room stopped").toBe(
    "at most twice",
  );
  expect(answers).toEqual(["A1 saved", "A2 saved", "A3 saved", "A4 refused trapped"]);
});

test("an edit that is stored is never refused, also when others were stored after it", async () => {
  let isPoison = false;
  const here = worldWithTraps((kind) => isPoison && kind.case === "decide");
  const ann = await joined(here, "A");

  ann.edit(card);
  await until(ann.heard, "A1 saved");
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  await until(ann.heard, "A2 saved");
  isPoison = true;

  const again = await joined(here, "A", { position: 2 });

  again.edit(card);
  await hears(again, "A1 saved");
  expect(again.heard).toEqual(["welcome ann as A at 2", "A1 saved"]);
  expect(here.problems, "the core does not see a stored edit").toEqual([]);
});

test("after a trap, a number still belongs to the edit that is stored under it", async () => {
  const other = edit("A1/y", "ann", [create("other")]);

  const here = worldWithTraps(
    (kind) =>
      kind.case === "decide" &&
      kind.value.proposals.some(
        (each) => each.edit.digest.join() === named(other.edit).digest.join(),
      ),
  );

  const ann = await joined(here, "A");

  ann.edit(card);
  ann.edit(moveOf(2));
  await until(ann.heard, "A2 saved");
  ann.edit(other);
  await until(ann.heard, "reconnect");

  const again = await joined(here, "A", { position: 2 });

  again.edit(other);
  await hears(again, "A1 refused numberReused");
  again.edit(card);
  await hears(again, "A1 saved");
  expect(again.heard).toEqual(["welcome ann as A at 2", "A1 refused numberReused", "A1 saved"]);
  expect(again.savedAt).toEqual(["A1 at 1"]);
});

test("an edit that trapped in one canvas is not refused in another", async () => {
  let isPoison = true;
  const here = worldWithTraps((kind) => isPoison && kind.case === "decide");
  const ann = await joined(here, "A", { canvas: "one" });

  ann.edit(card);
  await until(ann.heard, "reconnect");
  isPoison = false;

  const elsewhere = await joined(here, "A", { canvas: "two" });

  elsewhere.edit(card);
  await hears(elsewhere, "A1 saved");
  expect(elsewhere.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("a saved edit that comes again hears its first position, also beside a refusal", async () => {
  const here = world();
  const ann = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();

  ann.edit(card);
  await until(ann.heard, "A1 saved");
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(moveOf(2));
  ann.edit(card);
  ann.edit(edit("A3/x", "ann", [remove("none")]));
  stored.resolve(undefined);
  await becomes(() => ann.savedAt.length, 3);
  expect(ann.savedAt).toEqual(["A1 at 1", "A2 at 2", "A1 at 1"]);
  expect(ann.heard).toContain("A3 refused objectMissing");
});

test("saved goes only to the connection that sent the edit, never to another digest", async () => {
  const here = world();
  const older = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  older.edit(card);
  await becomes(() => here.batches.length, 1);

  const newer = await joined(here, "A");

  newer.edit(edit("A1/y", "ann", [create("other")]));
  stored.resolve(undefined);
  await until(newer.heard, "A1 refused numberReused");
  expect(newer.heard).toEqual([
    "welcome ann as A at 0",
    "entry 1 is A1",
    "A1 refused numberReused",
  ]);
  newer.edit(card);
  await until(newer.heard, "A1 saved");
  expect(older.heard).toEqual(["welcome ann as A at 0"]);
});

test("a drag keeps its connection open", async () => {
  const here = world();
  const ann = await joined(here, "A");

  ann.say({ case: "drag", value: { objectId: "card", fields: [], nextEdit: 1 } });
  ann.edit(card);
  await hears(ann, "A1 saved");
  expect(ann.connection()).toBe("open");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("a ping does not wait for an edit that is still being stored", async () => {
  const here = world();
  const ann = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(card);
  ann.say({ case: "ping", value: {} });
  expect(ann.heard).toEqual(["welcome ann as A at 0", "pong"]);
  stored.resolve(undefined);
  await hears(ann, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "pong", "entry 1 is A1", "A1 saved"]);
});

test("a ping before the welcome closes its connection", async () => {
  const here = world();
  const [early, joining] = [newTab(here), newTab(here)];

  early.say({ case: "ping", value: {} });
  joining.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: pageOf(""),
    },
  });
  joining.say({ case: "ping", value: {} });
  await becomes(
    () => [early, joining].map((tab) => [tab.connection(), ...tab.heard]),
    [["closed"], ["closed"]],
  );
});

test("a room that opens after the server closed welcomes nobody", async () => {
  const here = world();
  const opened = Promise.withResolvers<void>();
  let reads = 0;

  here.reads(async (from, after, really) => {
    reads += 1;
    await opened.promise;

    return really(from, after);
  });

  const early = newTab(here);

  const hello = {
    protocol: 7,
    clientId: "",
    historyId: "",
    position: 0,
    pass: "",
    page: pageOf(""),
  };

  early.say({ case: "hello", value: hello });
  await becomes(() => reads, 1);
  void here.rooms.stop();
  opened.resolve();
  await reacts(early);
  expect(early.heard).toEqual([]);
  expect(early.connection()).toBe("closed");
  expect(here.rooms.state("canvas")).toBe("closed");

  const late = newTab(here);

  late.say({ case: "hello", value: hello });
  await reacts(late);
  expect(late.connection()).toBe("closed");
  expect(reads).toBe(1);
});

test("a room that hears its log after the stop welcomes nobody, and leaves the canvas to the next server", async () => {
  const here = world();
  const log = Promise.withResolvers<void>();
  let reads = 0;

  here.reads(async (from, after, really) => {
    const reading = await really(from, after);

    reads += 1;
    await log.promise;

    return reading;
  });

  const early = newTab(here);

  early.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: pageOf(""),
    },
  });
  await becomes(() => reads, 1);
  await here.stops();

  const next = await here.journal.claim("canvas", "the next server", "next");

  if (next.tag !== "claimed") {
    throw new Error("the stop did not give the canvas back");
  }

  log.resolve();
  await reacts(early);
  await settle();
  expect(early.heard).toEqual([]);
  expect(early.connection()).toBe("closed");
  expect(here.rooms.state("canvas")).toBe("closed");

  const { history, fence } = next;

  expect(await here.journal.renew({ canvas: "canvas", history, fence })).toBe("held");
  expect(here.batches).toEqual([]);
});

test("while a room opens, a connection can leave one hello there and no more", async () => {
  const here = world();
  const opened = Promise.withResolvers<void>();

  const hello = {
    protocol: 7,
    clientId: "",
    historyId: "",
    position: 0,
    pass: "",
    page: pageOf(""),
  };

  here.beforeClaim(() => opened.promise);

  const [ann, large, second, other] = [newTab(here), newTab(here), newTab(here), newTab(here)];

  for (const tab of [ann, second]) {
    tab.say({ case: "hello", value: hello });
  }

  large.sayBytes(new Uint8Array(helloBytes + 1));
  other.say({ case: "ping", value: {} });
  second.say({ case: "hello", value: hello });
  expect([ann, large, second, other].map((tab) => tab.connection())).toEqual([
    "open",
    "closed",
    "closed",
    "closed",
  ]);
  opened.resolve();
  await becomes(() => ann.heard.length, 1);
  await settle();
  expect([ann, large, second, other].map(({ heard }) => heard.length)).toEqual([1, 0, 0, 0]);
});

test("the longest pass fits into a hello that waits while the room opens", async () => {
  const here = world();
  const opened = Promise.withResolvers<void>();
  const tab = newTab(here);
  const pass = "p".repeat(4096);

  here.beforeClaim(() => opened.promise);
  here.clients.set("A", "ann");
  tab.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "A",
      historyId: "",
      position: 0,
      pass,
      page: pageOf("A"),
    },
  });
  await settle();
  expect(tab.connection()).toBe("open");
  opened.resolve();
  await hears(tab, "welcome ann as A at 0");
});

test("while a room opens, 512 connections wait for it, and one more hears that the canvas is full", async () => {
  const here = world();
  const opened = Promise.withResolvers<void>();

  const hello = {
    protocol: 7,
    clientId: "",
    historyId: "",
    position: 0,
    pass: "",
    page: pageOf(""),
  };

  here.beforeClaim(() => opened.promise);

  const [gone = expect.fail(), ...others] = Array.from({ length: usualMemory.connections }, () =>
    newTab(here),
  );

  const more = newTab(here);

  await becomes(more.connection, "closed");
  expect(more.reason()).toBe(ReconnectReason.full);
  gone.leaves();

  const waiting = [...others, newTab(here)];

  for (const tab of waiting) {
    tab.say({ case: "hello", value: { ...hello, page: pageOf("") } });
  }

  opened.resolve();
  await becomes(
    () => waiting.filter(({ heard }) => heard.length === 1).length,
    usualMemory.connections,
  );
  expect(waiting.every((tab) => tab.connection() === "open")).toBe(true);
});

test("while a room opens, a connection that says no hello for 10 seconds ends", async () => {
  const here = world();
  const opened = Promise.withResolvers<void>();

  here.reads(async (from, after, really) => {
    await opened.promise;

    return really(from, after);
  });

  const [ann, silent] = [newTab(here), newTab(here)];

  ann.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: pageOf(""),
    },
  });
  await settle();
  here.clock.pass(silenceMs);
  await becomes(silent.connection, "closed");
  expect(ann.connection()).toBe("open");
  opened.resolve();
  await becomes(() => ann.heard.length, 1);
});

test("the newest connection of a client counts, and the older one is closed", async () => {
  const here = world();
  const older = await joined(here, "A");
  const newer = await joined(here, "A");

  expect(older.connection(), "the older connection").toBe("closed");
  older.edit(edit("A1/y", "ann", [create("other")]));
  newer.edit(card);
  await hears(newer, "A1 saved");
  expect(newer.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
  expect(older.heard).toEqual(["welcome ann as A at 0"]);
});

test("a message that a client may not send closes its connection and changes nothing", async () => {
  const here = world();
  const ann = await joined(here, "A");

  const impostor = await joined(here, "B");
  const garbage = await joined(here, "C");
  const [early, ahead, newer] = [newTab(here), newTab(here), newTab(here)];

  impostor.edit(card);
  garbage.sayBytes(new Uint8Array([255, 255]));
  early.edit(card);
  ahead.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "A",
      historyId: "history",
      position: 9,
      pass: "",
      page: pageOf("A"),
    },
  });
  newer.say({
    case: "hello",
    value: {
      protocol: 1,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: pageOf(""),
    },
  });
  await becomes(
    () => ({
      ...{ impostor: impostor.connection(), garbage: garbage.connection() },
      ...{ early: early.connection(), ahead: ahead.connection(), newer: newer.connection() },
    }),
    {
      ...{ impostor: "closed", garbage: "closed" },
      ...{ early: "closed", ahead: "closed", newer: "closed" },
    },
  );
  expect(here.batches).toHaveLength(0);
  expect(ann.connection()).toBe("open");
  ann.edit(card);
  await until(ann.heard, "A1 saved");
});
