import { expect, test } from "vite-plus/test";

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

test("a log of an older format does not open, says why, and keeps every byte", async () => {
  let cores = 0;

  const here = openWorld({
    openCore: () => {
      cores += 1;

      return Promise.reject(new Error("a core for a log that it cannot read"));
    },
  });

  const { history, fence } = await here.journal.claim("canvas");
  const batch = { canvas: "canvas", log: "", history, fence, expectedHead: 0, batchId: "old" };

  expect(await here.journal.commit({ ...batch, entries: [writtenInFormat1] })).toEqual({
    tag: "stored",
    head: 1,
  });

  const saved = () => here.database.prepare("SELECT * FROM entry").all();
  const before = saved();
  const ann = newTab(here);

  here.clients.set("A", "ann");
  ann.say({
    case: "hello",
    value: { protocol: 2, clientId: "A", historyId: "history", position: 0 },
  });

  await reacts(ann);
  expect(here.problems.map(({ error }) => error.cause)).toEqual([
    expect.objectContaining({
      message:
        "This canvas was saved in format 1. This version needs format 2. If it is only data of the lab, you can delete it.",
    }),
  ]);
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
  expect(cores).toBe(0);
  expect(before).toHaveLength(1);
  expect(saved()).toEqual(before);
});

test.for([
  ["nothing", [], null],
  ["this format", [8, 2], null],
  ["a newer format", [8, 3], "This canvas was saved in format 3. This version needs format 2."],
  ["an entry without a format", [18, 1], null],
  ["an entry that is cut", [8], null],
] as const)("%s", ([, bytes, said]) => {
  expect(explainFormat(bytes.length === 0 ? [] : [Uint8Array.from(bytes)])).toBe(said);
});
