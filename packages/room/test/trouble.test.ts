import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { create, edit, newCore, readEdits, set } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  newTab,
  openWorld,
  passUntil,
  passesUntil,
  waits,
  type World,
  settle,
  type Tab,
} from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const failed: Answer = { tag: "failed", reason: "unavailable" };
const tooLarge: Answer = { tag: "failed", reason: "too_large" };

const hasSentGroup = (here: World): boolean =>
  here.batches.some(({ entries }) => entries.length > 1);

async function storedIn(here: World): Promise<Array<string>> {
  const reading = await here.journal.read({ canvas: "canvas", log: "", history: "history" }, 0);
  const entries = reading.tag === "entries" ? reading.entries.map(({ entry }) => entry) : [];

  return readEdits(entries).map(({ clientId, number }) => `${clientId}${number}`);
}

const answersIn = (heard: ReadonlyArray<string>): Array<string> =>
  heard.filter((line) => /^[AB]\d+ /u.test(line));

test("a connection that breaks is closed, and everyone else goes on", async () => {
  const here = openWorld();
  const bot = await joined(here, "B", { author: "bot" });
  const ann = await joined(here, "A");

  bot.breaks();
  ann.edit(card);
  await hears(ann, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
  expect(bot.connection()).toBe("closed");
  expect(here.problems, "the operator hears of it").not.toEqual([]);
});

test("a group that is too large keeps its place before the edits that came later", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();
  const last = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await first.promise;

    if (batch.entries.length === 1) {
      return really(batch);
    }

    await last.promise;

    return tooLarge;
  });
  ann.edit(card);
  ann.edit(edit("A2/x", "ann", [create("note")]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 1)]));
  first.resolve(undefined);
  await eventually("a batch with two entries", () => hasSentGroup(here));
  ann.edit(edit("A4/x", "ann", [set("note", "x", 2)]));
  last.resolve(undefined);
  await passUntil(here, ann, "A4 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved", "A2 saved", "A3 saved", "A4 saved"]);
});

test("a group that was too large once is split, also when the journal then fails", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();
  let tries = 0;

  here.answer(async (batch, really) => {
    await first.promise;

    if (batch.entries.length === 1) {
      return really(batch);
    }

    tries += 1;

    return tries === 1 ? tooLarge : failed;
  });
  ann.edit(card);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
  first.resolve(undefined);
  await passUntil(here, ann, "A3 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved", "A2 saved", "A3 saved"]);
});

test("an edit that is too large does not turn away the next one", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async (batch, really) => (here.batches.length === 1 ? tooLarge : really(batch)));
  ann.edit(card);
  await hears(ann, "A1 refused tooLarge");
  ann.edit(edit("A2/x", "ann", [create("card")]));
  await hears(ann, "A2 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 refused tooLarge", "A2 saved"]);
});

test("an edit is not refused when another owner has written, because it may be stored", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async () => ({ tag: "conflict", head: 1 }));
  ann.edit(card);
  await passUntil(here, ann, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
});

test("a batch with an edit that the log has is not sent again, and nothing is refused", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let sent = 0;

  here.answer(async () => {
    sent += 1;

    return { tag: "known", edits: [{ position: 1, digest: new Uint8Array(32) }] };
  });
  ann.edit(card);
  await passUntil(here, ann, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
  expect(sent).toBe(1);
});

test.for(["fenced", "conflict"] as const)(
  "an edit whose answer was lost is not refused when the journal then says %s",
  async (tag) => {
    const here = openWorld();
    const ann = await joined(here, "A");
    let isLost = false;

    here.answer(async (batch, really) => {
      if (isLost) {
        return tag === "fenced" ? really(batch) : { tag, head: 1 };
      }

      isLost = true;
      await really(batch);
      await here.another();
      throw new Error("the connection was cut");
    });
    ann.edit(card);
    await passUntil(here, ann, "reconnect");
    expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);

    const again = await joined(here, "A");

    again.edit(card);
    await hears(again, "A1 saved");
    expect(again.savedAt).toEqual(["A1 at 1"]);
  },
);

test("a journal that fails for one second costs nobody an edit", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let isFailing = true;

  here.answer(async (batch, really) => (isFailing ? failed : really(batch)));
  ann.edit(card);
  await waits(here, ann, 1000);
  isFailing = false;
  await waits(here, ann, 5000);
  await hears(ann, "A1 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
});

test("ten seconds after an outage of 13 seconds, the edit is saved", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let isDown = true;

  here.answer(async (batch, really) => {
    if (isDown) {
      throw new Error("the connection was cut");
    }

    return really(batch);
  });
  ann.edit(card);
  await waits(here, ann, 13_000);
  isDown = false;
  await waits(here, ann, 10_000);
  await hears(ann, "A1 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
});

test("after 25 unknown answers, the room still tries", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async (batch, really) =>
    here.batches.length <= 25 ? { tag: "unknown" } : really(batch),
  );
  ann.edit(card);
  await passUntil(here, ann, "A1 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
  expect(here.batches).toHaveLength(26);
});

test("a room that ended tries no more", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async () => failed);
  ann.edit(card);
  await becomes(here.clock.sleeping, [patience.betweenMs]);
  await here.stops();
  await becomes(here.clock.sleeping, []);

  const { length } = here.batches;

  here.clock.pass(60_000);
  await settle();
  expect(here.batches).toHaveLength(length);
});

test("a problem names its canvas, also when no room is open there", async () => {
  const here = openWorld();
  const bot = await joined(here, "B", { author: "bot", canvas: "one" });
  const ann = await joined(here, "A", { canvas: "one" });

  bot.breaks();
  ann.edit(card);
  await hears(ann, "A1 saved");
  here.beforeClaim(async () => {
    throw new Error("the database does not answer");
  });

  const late = newTab(here, "ann", "two");

  await passesUntil(here, () => late.connection() === "closed");
  expect(here.problems.map(({ canvas }) => canvas)).toEqual(["one", "two"]);
});

test.each([75, 4000, patience.answerMs - 1])(
  "the room waits for a journal that needs %i ms for each answer",
  async (ms) => {
    const here = openWorld();
    const ann = await joined(here, "A");
    const { signal } = new AbortController();

    here.answer(async (batch, really) => {
      const answer = await really(batch);

      await here.clock.sleep(ms, signal);

      return answer;
    });
    ann.edit(card);
    await waits(here, ann, 10_000);
    await hears(ann, "A1 saved");
    expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
    expect(here.batches).toHaveLength(1);
  },
);

test("an edit that arrived is stored, also when its sender left before its turn", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await first.promise;

    return really(batch);
  });
  ann.edit(card);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.leaves();
  first.resolve(undefined);
  await becomes(() => storedIn(here), ["A1", "A2"]);
});

test("many large edits at once reach the core in groups of at most 8 MiB", async () => {
  const groups: Array<number> = [];

  const here = openWorld({
    openCore: async () => {
      const core = await newCore();

      return {
        ...core,
        step: (bytes) => {
          groups.push(bytes.length);

          return core.step(bytes);
        },
      };
    },
  });

  const ann = await joined(here, "A");
  const others: Array<Tab> = [];
  const first = Promise.withResolvers<undefined>();
  const text = "t".repeat(65_536);
  const large = Array.from({ length: 15 }, (_, index) => set("none", `f${index}`, text));

  for (const name of "BCDEFGHIJKLMNOP") {
    others.push(await joined(here, name, { author: `person-${name}` }));
  }

  here.answer(async (batch, really) => {
    await first.promise;

    return really(batch);
  });
  ann.edit(card);

  for (const [index, name] of Array.from("BCDEFGHIJKLMNOP").entries()) {
    others[index]?.edit(edit(`${name}1/x`, `person-${name}`, large));
  }

  await settle();
  first.resolve(undefined);

  for (const [index, name] of Array.from("BCDEFGHIJKLMNOP").entries()) {
    await becomes(() => others[index]?.heard.includes(`${name}1 refused objectMissing`), true);
  }

  const largest = Math.max(...groups) / 1024 ** 2;

  expect(largest <= 8 ? "at most 8 MiB" : `${Math.round(largest)} MiB`).toBe("at most 8 MiB");
  expect(here.problems).toEqual([]);
});
