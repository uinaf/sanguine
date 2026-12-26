import type { Batch } from "@sanguine.build/journal";
import type { Edit } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import { keepWithTimer } from "../src/rooms.ts";
import {
  becomes,
  hears,
  joined,
  named,
  newWorld,
  openWorld,
  settle,
  type Tab,
  withDigest,
  type World,
} from "./harness.ts";

const old = named(edit("A1/x", "ann", [create("old", { x: 0 })]).edit);
const early = named(edit("A2/x", "ann", [create("card")]).edit);
const card = withDigest({ ...named(edit("A2/x", "ann", [create("card")]).edit), madeAt: 1 });
const move = withDigest({ ...named(edit("A2/x", "ann", [set("card", "x", 1)]).edit), madeAt: 1 });

const numbers = [
  ["the same number", 2],
  ["a new number", 3],
] as const;

const send = (tab: Tab, value: Edit, number = value.number): void => {
  tab.say({ case: "edit", value: { ...value, number } });
};

const asks = (tab: Tab, { digest, madeIn, madeAt, random }: Edit, editNumber: number): void => {
  tab.say({ case: "question", value: { editNumber, digest, madeIn, madeAt, random } });
};

const about = ({ heard }: Tab): Array<string> =>
  heard.filter((line) => /^(?:A|found )[23]\b/u.test(line));

const placesOf = ({ database }: World, { digest }: Edit): Array<unknown> =>
  database
    .prepare("SELECT position FROM edit WHERE digest = ? ORDER BY position")
    .all(digest)
    .map(({ position }) => position);

const entriesIn = ({ database }: World): number =>
  database.prepare("SELECT position FROM entry").all().length;

let servers = 1;

function openSecond(first: World): World & { holdBatches: () => () => void } {
  const { journal, clock } = first;
  const problems: World["problems"] = [];
  const name = `server ${(servers += 1)}`;
  let gate = Promise.withResolvers<void>();
  let ids = 0;

  gate.resolve();

  const second = newWorld({
    clock,
    newId: () => `${name}, id ${(ids += 1)}`,
    journal: {
      ...journal,
      commit: async (batch) => {
        await gate.promise;

        return journal.commit(batch);
      },
    },
    claims: keepWithTimer({
      ...{ journal, clock, steady: clock.now, address: name },
      newId: () => `${name}, attempt ${(ids += 1)}`,
      mayLiveAt: () => true,
    }),
    report: (problem) => {
      problems.push(problem);
    },
  });

  onTestFinished(async () => {
    gate.resolve();

    const passing = setInterval(() => {
      clock.pass(1000);
    });

    await second.close();
    clearInterval(passing);
  });

  return {
    ...second,
    problems,
    holdBatches: () => {
      gate = Promise.withResolvers();

      return gate.resolve;
    },
  };
}

const runOut = ({ database }: World): void => {
  database.exec("UPDATE canvas SET extended = NULL");
};

async function withOld(): Promise<{ here: World; ann: Tab }> {
  const here = openWorld();
  const ann = await joined(here, "A");

  send(ann, old);
  await hears(ann, "A1 saved");

  return { here, ann };
}

function holdBatches(here: World): { sent: Array<Batch>; letGo: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>();
  const sent: Array<Batch> = [];

  here.answer(async (batch, really) => {
    sent.push(batch);
    await promise;

    return really(batch);
  });

  return { sent, letGo: resolve };
}

test.for(numbers)(
  "1: the look comes before the batch of the same edit is stored, with %s",
  async ([, number]) => {
    const { here, ann } = await withOld();

    await here.another();
    send(ann, named(edit("A9/x", "ann", [create("late")]).edit));
    await hears(ann, "reconnect");

    const first = await joined(here, "A");
    const { sent, letGo } = holdBatches(here);

    send(first, early);
    await becomes(() => sent.length, 1);

    const again = await joined(here, "A");
    const looks = here.looks.length;

    send(again, early, number);
    await becomes(() => here.looks.length, looks + 1);
    await settle();
    expect(about(again), "nothing is stored yet").toEqual([]);
    letGo();
    await hears(again, `A${number} saved`);
    expect(again.savedAt).toEqual([`A${number} at 2`]);
    expect(about(again)).toEqual([`A${number} saved`]);
    expect(placesOf(here, early)).toEqual([2]);
    expect(entriesIn(here)).toBe(2);
    expect(here.problems).toEqual([]);
  },
);

test.for(numbers)(
  "2: the batch of a dead server lands just before the next claim, with %s",
  async ([, number]) => {
    const { here, ann } = await withOld();
    const landed = Promise.withResolvers<void>();

    here.answer(async (batch, really) => {
      await really(batch);
      landed.resolve();

      return new Promise(() => {});
    });
    send(ann, card);
    await landed.promise;
    runOut(here);

    const second = openSecond(here);
    const again = await joined(second, "A");

    send(again, card, number);
    await hears(again, `A${number} saved`);
    expect(again.savedAt).toEqual([`A${number} at 2`]);
    expect(about(again)).toEqual([`A${number} saved`]);
    expect(about(ann), "the dead server said nothing").toEqual([]);
    expect(placesOf(here, card)).toEqual([2]);
    expect(entriesIn(here)).toBe(2);
    expect(second.problems).toEqual([]);
  },
);

test.for(numbers)(
  "4: a page asks for a refused edit and sends it again, and that batch fails, with %s",
  async ([, number]) => {
    const { here, ann } = await withOld();

    send(ann, move);
    await hears(ann, "A2 refused objectMissing");
    send(ann, named(edit("A9/x", "ann", [create("card")]).edit), 9);
    await hears(ann, "A9 saved");
    runOut(here);

    const second = openSecond(here);
    const again = await joined(second, "A");
    const letGo = second.holdBatches();

    send(again, move, number);
    await settle();
    asks(again, move, number);
    await settle();
    expect(about(again), "nobody has it yet").not.toContain(`found ${number} at 3`);
    expect(about(again)).not.toContain(`A${number} saved`);

    runOut(here);

    const third = openSecond(here);
    const last = await joined(third, "A");

    letGo();
    await hears(again, "reconnect");
    expect(about(again).filter((line) => /saved| at /u.test(line))).toEqual([]);
    expect(placesOf(here, move)).toEqual([]);
    asks(last, move, number);
    await hears(last, `found ${number} not up to 2`);
    send(last, move, number);
    await hears(last, `A${number} saved`);
    expect(last.savedAt).toEqual([`A${number} at 3`]);
    expect(placesOf(here, move)).toEqual([3]);
    expect(entriesIn(here)).toBe(3);
  },
);

test.for(numbers)(
  "5: a server that lost its canvas refuses an edit that the next one stored, with %s",
  async ([, number]) => {
    const { here, ann } = await withOld();
    const { promise, resolve } = Promise.withResolvers<void>();
    const asked = here.questions();

    here.confirm(async (really) => {
      await promise;

      return really();
    });
    send(ann, move);
    await becomes(here.questions, asked + 1);
    runOut(here);

    const second = openSecond(here);
    const copy = await joined(second, "A");

    send(copy, named(edit("A9/x", "ann", [create("card")]).edit), 9);
    await hears(copy, "A9 saved");
    send(copy, move, number);
    await hears(copy, `A${number} saved`);
    resolve();
    await hears(ann, "reconnect");
    expect(about(ann), "the older server says nothing about it").toEqual([]);
    expect(copy.savedAt).toEqual(["A9 at 2", `A${number} at 3`]);
    expect(placesOf(here, move)).toEqual([3]);

    const again = await joined(second, "A");

    send(again, move);
    await hears(again, "A2 saved");
    expect(again.savedAt).toEqual(["A2 at 3"]);
    expect(entriesIn(here)).toBe(3);
  },
);

test.for(numbers)(
  "7: a batch from before a restore arrives while the next server saves the same edit, with %s",
  async ([, number]) => {
    const { here, ann } = await withOld();
    const { sent, letGo } = holdBatches(here);

    send(ann, card);
    await becomes(() => sent.length, 1);
    here.database.exec(`UPDATE canvas SET history = 'restored', fence = fence - 1, extended = NULL,
      earlier = json_insert(earlier, '$[#]', json_object('history', 'history', 'backTo', 1))`);

    const second = openSecond(here);
    const again = await joined(second, "A");

    expect(await here.journal.claim("canvas", "somebody else", "a look")).toMatchObject({
      tag: "held",
    });
    expect(here.database.prepare("SELECT fence FROM canvas").get()).toEqual({
      fence: sent[0]?.fence,
    });

    const letSecondGo = second.holdBatches();

    send(again, card, number);
    await settle();
    letGo();
    await hears(ann, "reconnect");
    expect(entriesIn(here), "the older batch is not stored").toBe(1);
    expect(about(ann)).toEqual([]);
    letSecondGo();
    await hears(again, `A${number} saved`);
    expect(again.savedAt).toEqual([`A${number} at 2`]);
    expect(placesOf(here, card)).toEqual([2]);
    expect(entriesIn(here)).toBe(2);
    expect(second.problems).toEqual([]);
  },
);
