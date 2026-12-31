import { expect, test } from "vite-plus/test";

import { newCore } from "../../core/test/words.ts";
import { explainFormat } from "../src/format.ts";
import { newTab, openWorld, reacts } from "./harness.ts";

const writtenInFormat1 = Buffer.from(
  [
    "080112050a03616e6e1a014120012a2078787878787878787878787878787878",
    "7878787878787878787878787878787832170a150a0463617264120463617264",
    "1a070a017812021802",
  ].join(""),
  "hex",
);

async function refusesOldLog(bytes: Uint8Array, message: string): Promise<void> {
  let steps = 0;

  const here = openWorld({
    openCore: async () => {
      const core = await newCore();

      return {
        ...core,
        step: (input) => {
          steps += 1;

          return core.step(input);
        },
      };
    },
  });

  await here.another(async (owner) => {
    const batch = { ...owner, log: "", expectedHead: 0, batchId: "old" };

    expect(await here.journal.commit({ ...batch, entries: [bytes] })).toEqual({
      tag: "stored",
      head: 1,
    });
  });

  const saved = () => here.database.prepare("SELECT * FROM entry").all();
  const before = saved();
  const ann = newTab(here);

  here.clients.set("A", "ann");
  ann.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "A",
      historyId: "history",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  });

  await reacts(ann);
  expect(here.problems.map(({ error }) => error.cause)).toEqual([
    expect.objectContaining({ message }),
  ]);
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
  expect(steps, "what the core was asked").toBe(0);
  expect(before).toHaveLength(1);
  expect(saved()).toEqual(before);
}

test("a log of format 1 does not open, says why, and keeps every byte", async () => {
  await refusesOldLog(
    writtenInFormat1,
    "This canvas was saved in format 1. This version needs format 6. If it is only data of the lab, you can delete it.",
  );
});

test("a log of format 5 does not open, says why, and keeps every byte", async () => {
  await refusesOldLog(
    Uint8Array.of(8, 5),
    "This canvas was saved in format 5. This version needs format 6. If it is only data of the lab, you can delete it.",
  );
});

const inNewer = (named: string): string =>
  `This canvas was saved in format ${named}. This version needs format 6.`;

const inOlder = (named: string): string =>
  `${inNewer(named)} If it is only data of the lab, you can delete it.`;

test.for<[name: string, log: Array<Array<number>>, said: string | null]>([
  ["nothing", [], null],
  ["this format", [[8, 6]], null],
  ["a newer format", [[8, 7]], inNewer("7")],
  ["a format of two bytes", [[8, 0xac, 0x02]], inNewer("300")],
  ["the largest format", [[8, 0xff, 0xff, 0xff, 0xff, 0x0f]], inNewer("4294967295")],
  ["a format above 32 bits", [[8, 0xff, 0xff, 0xff, 0xff, 0x10]], null],
  ["a format without an end", [[8, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]], null],
  [
    "an old format after this one",
    [
      [8, 6],
      [8, 1],
    ],
    inOlder("1 and 6"),
  ],
  [
    "a new format after this one",
    [
      [8, 6],
      [8, 7],
    ],
    inNewer("6 and 7"),
  ],
  [
    "an old and a new format",
    [
      [8, 7],
      [8, 1],
    ],
    inNewer("1 and 7"),
  ],
  ["an entry without a format", [[18, 1]], null],
  ["an entry that is cut", [[8]], null],
])("%s", ([, log, said]) => {
  expect(explainFormat(log.map((bytes) => Uint8Array.from(bytes)))).toBe(said);
});
