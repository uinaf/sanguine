import type { ChildProcess } from "node:child_process";
import { isUint8Array } from "node:util/types";

import type { Answer, Batch } from "@sanguine.build/journal";
import type { Proposal } from "@sanguine.build/core";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  asks,
  bytesOf,
  create,
  created,
  edit,
  endRun,
  entry,
  from,
  nameOfAuthor,
  readEntries,
  started,
  startRun,
  withEdit,
} from "../../core/test/words.ts";
import { startProcess } from "../../journal/test/second-process.ts";
import { steps } from "../../testing/src/steps.ts";
import { claims, clockMarginMs } from "../src/budget.ts";
import { openRooms } from "../src/rooms.ts";
import {
  becomes,
  joined,
  named,
  openWorld,
  passesMs,
  restore,
  type Tab,
  type World,
} from "./harness.ts";

const agent = { author: "bot for ann" };
const start = asks("B1/x", "bot for ann", startRun());
const first = edit("B2/x", "bot 1/ann", [create("first")]);
const late = edit("B3/x", "bot 1/ann", [create("late")]);
const stop = asks("A1/x", "ann", endRun(1, "stopped"));

function rowsIn({ database }: World, log: string): Array<Uint8Array> {
  return database
    .prepare("SELECT entry FROM entry WHERE canvas = 'canvas' AND log = ? ORDER BY position")
    .all(log)
    .map((row) => {
      if (!isUint8Array(row["entry"])) {
        throw new Error("a row of the log has no bytes");
      }

      return row["entry"];
    });
}

const linesIn = (here: World): Array<string> =>
  readEntries(rowsIn(here, "")).map(
    ({ kind, writers }) => `${kind.case} by ${writers.map(nameOfAuthor).join(", ")}`,
  );

const answersOf = ({ heard }: Tab): Array<string> =>
  heard.filter((line) => /^[A-Z]+\d+ /u.test(line));

async function answerTo(tab: Tab, asked: Proposal): Promise<string> {
  const before = answersOf(tab).length;

  tab.edit(asked);
  await becomes(() => answersOf(tab).length > before, true);

  return answersOf(tab).slice(before).join(", ");
}

const holdsAreOver = (here: World): Promise<void> =>
  passesMs(here, claims.lastsMs + clockMarginMs + 1000);

async function working() {
  const gone = new Set<number>();
  const onTheirWay: Array<() => Promise<Answer>> = [];

  const here = openWorld({}, undefined, {
    extend: (extend) => async (owners) => {
      if (owners.some(({ fence }) => gone.has(fence))) {
        throw new Error("the process is gone");
      }

      return extend(owners);
    },
  });

  here.answer(async (batch, really) => {
    if (!gone.has(batch.fence)) {
      return really(batch);
    }

    onTheirWay.push(() => really(batch));

    return new Promise<never>(() => {});
  });

  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", agent)];

  expect(await answerTo(bot, start)).toBe("B1 saved");
  expect(await answerTo(bot, first)).toBe("B2 saved");

  return {
    ...{ here, ann, bot, onTheirWay },
    dies: () => {
      for (const { fence } of here.batches) {
        gone.add(fence);
      }
    },
    takeover: async (): Promise<World> => {
      await passesMs(here, claims.lastsMs + 1000);

      const rooms = openRooms(here.host("the next server"));

      onTestFinished(() => rooms.stop());

      return { ...here, rooms };
    },
    lands: async (): Promise<Array<string>> => {
      const answers = await Promise.all(onTheirWay.map((send) => send()));

      return [...new Set(answers.map(({ tag }) => tag))];
    },
  };
}

test("after a takeover and a Stop, neither the batch of the dead server nor its agent saves", async () => {
  const { here, bot, onTheirWay, dies, takeover, lands } = await working();

  dies();
  bot.edit(late);
  await becomes(() => onTheirWay.length > 0, true);

  const next = await takeover();
  const ann = await joined(next, "A");

  expect(await answerTo(ann, stop)).toBe("A1 saved");

  const afterStop = ["runStarted by bot 1/ann", "edit by bot 1/ann", "runEnded by ann"];

  expect(linesIn(here), "when Stop has returned").toEqual(afterStop);
  expect(await lands()).toEqual(["fenced"]);
  expect(linesIn(here), "when the batch of the dead server has landed").toEqual(afterStop);

  await holdsAreOver(next);

  const again = await joined(next, "B", agent);

  expect(await answerTo(again, start), "the start that is in the log").toBe("B1 saved");
  expect(again.savedAt, "where it was").toEqual(["B1 at 1"]);
  expect(await answerTo(again, late), "the same edit").toBe("B3 refused runEnded");
  expect(await answerTo(again, edit("B4/x", "bot 1/ann", [create("new")]))).toBe(
    "B4 refused runEnded",
  );
  expect(linesIn(here), "nothing starts it again").toEqual(afterStop);

  expect(await answerTo(again, asks("B5/x", "bot for ann", startRun("next")))).toBe("B5 saved");
  expect(await answerTo(again, edit("B6/x", "bot 1/ann", [create("old")]))).toBe(
    "B6 refused runEnded",
  );
  expect(await answerTo(again, edit("B7/x", "bot 4/ann", [create("mine")]))).toBe("B7 saved");
  expect(linesIn(here)).toEqual([...afterStop, "runStarted by bot 4/ann", "edit by bot 4/ann"]);
});

test("a server that takes over knows a Stop that the dead one had stored", async () => {
  const { here, ann, dies, takeover } = await working();

  expect(await answerTo(ann, stop)).toBe("A1 saved");
  dies();

  const next = await takeover();

  await joined(next, "A");
  await holdsAreOver(next);

  const again = await joined(next, "B", agent);

  expect(await answerTo(again, start)).toBe("B1 saved");
  expect(await answerTo(again, late)).toBe("B3 refused runEnded");
  expect(await answerTo(again, edit("B4/x", "bot 1/ann", [create("new")]))).toBe(
    "B4 refused runEnded",
  );
  expect(linesIn(here)).toEqual([
    "runStarted by bot 1/ann",
    "edit by bot 1/ann",
    "runEnded by ann",
  ]);
});

test("after a takeover and a Stop, an artifact save of the dead server does not land", async () => {
  const { here, onTheirWay, dies, takeover, lands } = await working();
  const door = await here.rooms.door("canvas");

  dies();
  void door.send({
    ...{ log: "page", expectedHead: 0, entry: new Uint8Array([1]) },
    edit: {
      ...{ madeAt: 0, random: new Uint8Array(16).fill(1), position: 1 },
      digest: new Uint8Array(32).fill(1),
    },
  });
  await becomes(() => onTheirWay.length > 0, true);

  const ann = await joined(await takeover(), "A");

  expect(await answerTo(ann, stop)).toBe("A1 saved");

  const answers = await lands();

  expect({ answers, saved: rowsIn(here, "page").length }).toEqual({
    answers: ["fenced"],
    saved: 0,
  });
});

test("a restore that takes a Stop back does not open its run again", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", agent)];

  expect(await answerTo(bot, start)).toBe("B1 saved");
  expect(await answerTo(bot, first)).toBe("B2 saved");
  expect(await answerTo(ann, stop)).toBe("A1 saved");
  await here.rooms.reopen("canvas");
  restore(here, 2);
  here.database.exec("DELETE FROM entry WHERE position > 2; UPDATE log SET head = 2");
  expect(linesIn(here), "the Stop is gone").toEqual([
    "runStarted by bot 1/ann",
    "edit by bot 1/ann",
  ]);

  const again = await joined(here, "B", agent);

  await holdsAreOver(here);
  expect(await answerTo(again, late)).toBe("B3 refused runEnded");
  expect(
    await answerTo(again, from("restored", edit("B4/x", "bot 1/ann", [create("lie")]))),
    "it names the new history",
  ).toBe("B4 refused runEnded");
  expect(await answerTo(again, asks("B5/x", "bot for ann", startRun("next")))).toBe("B5 saved");
  expect(
    await answerTo(again, edit("B6/x", "bot 3/ann", [create("old")])),
    "the number of the new run, from the old history",
  ).toBe("B6 refused runEnded");
  expect(linesIn(here)).toEqual([
    "runStarted by bot 1/ann",
    "edit by bot 1/ann",
    "runStarted by bot 3/ann",
  ]);
});

const lost = edit("B2/x", "bot 1/ann", [create("lost")]);

test.each(steps.map((step) => ({ step, isStored: step === "after the commit" })))(
  "a process that is killed $step saves nothing after the Stop on the next server",
  async ({ step, isStored }) => {
    const here = openWorld();
    const children = new Set<ChildProcess>();

    onTestFinished(() => {
      for (const child of children) {
        child.kill("SIGKILL");
      }
    });

    const file = here.database.location() ?? expect.fail("the journal is not in a file");

    await here.another();

    const dead = await startProcess("writer.ts", [file], children);
    const { history, fence } = await dead.claims("canvas");
    const owner = { canvas: "canvas", log: "", history, fence };

    expect(
      await dead.commits([
        {
          ...{ ...owner, expectedHead: 0, batchId: "the start" },
          entries: [bytesOf(started("B1/x", "bot 1/ann"))],
        },
      ]),
    ).toEqual([{ tag: "stored", head: 1 }]);

    const { madeAt, random, digest } = named(lost.edit);

    const batch: Batch = {
      ...{ ...owner, expectedHead: 1, batchId: "the last one" },
      entries: [bytesOf(withEdit(entry("B2/x", "bot 1/ann", [created("lost")]), { digest }))],
      edits: [{ madeAt, random, digest, position: 2 }],
    };

    expect(await dead.endsAt(batch, step)).toBe("SIGKILL");
    here.database.prepare("UPDATE canvas SET extended = ?").run(here.clock.now() - claims.lastsMs);

    const ann = await joined(here, "A");

    expect(await answerTo(ann, stop)).toBe("A1 saved");

    const afterStop = [
      "runStarted by bot 1/ann",
      ...(isStored ? ["edit by bot 1/ann"] : []),
      "runEnded by ann",
    ];

    expect(linesIn(here), "when Stop has returned").toEqual(afterStop);

    const courier = await startProcess("writer.ts", [file], children);

    expect(await courier.commits([batch]), "the same bytes, from another process").toEqual([
      { tag: "fenced", fence: fence + 1 },
    ]);
    await holdsAreOver(here);

    const bot = await joined(here, "B", agent);

    expect(await answerTo(bot, lost)).toBe(isStored ? "B2 saved" : "B2 refused runEnded");
    expect(bot.savedAt).toEqual(isStored ? ["B2 at 2"] : []);
    expect(await answerTo(bot, late)).toBe("B3 refused runEnded");
    expect(linesIn(here)).toEqual(afterStop);
  },
);
