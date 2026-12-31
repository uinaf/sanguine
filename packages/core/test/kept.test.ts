import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";

import { array, number, object, parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

import type { Core } from "../src/core.ts";
import { saveEveryKind } from "./every-kind.ts";
import { convertEntry, convertLog, newSnapshot, oldSnapshot } from "./kept-5.ts";
import {
  asks,
  brief,
  create,
  decide,
  edit,
  load,
  loadPart,
  type NamedObject,
  newCore,
  plain,
  stored,
  takeAll,
  undoRun,
  view,
} from "./words.ts";

const folder = new URL("kept/", import.meta.url);
const names = (await readdir(folder)).filter((name) => name.endsWith(".json")).toSorted();

const Kept = object({
  entries: array(string()),
  snapshots: array(object({ after: number(), parts: array(string()) })),
});

const fromHex = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, "hex"));

const readText = (name: string): Promise<string> => readFile(new URL(name, folder), "utf8");

function readKept(text: string) {
  const { entries, snapshots } = parse(Kept, JSON.parse(text));

  return {
    entries: entries.map(fromHex),
    snapshots: snapshots.map(({ after, parts }) => ({ after, parts: parts.map(fromHex) })),
  };
}

function open(core: Core, parts: ReadonlyArray<Uint8Array>, after: number, log: Array<Uint8Array>) {
  for (const part of parts) {
    expect(brief(core, loadPart(part)), "a part of the snapshot").toMatch(/^(nothing|loaded)$/u);
  }

  expect(brief(core, load(after, ...log.slice(after))), "the entries").toBe("nothing");
}

const inWords = ({ id, fields, place, point, placeWriter, pointWriter }: NamedObject) => [
  id,
  `in ${place.parentId || "the canvas"} at ${Buffer.from(place.order).toString("hex")} by ${placeWriter}`,
  `${point.x} ${point.y} by ${pointWriter}`,
  Object.fromEntries(fields.map(({ name, value, writer }) => [name, [plain(value), writer]])),
];

const canvas = [
  [
    "card",
    "in frame at b0 by bob",
    "1280 0 by bob",
    {
      data: [new Uint8Array([0, 1, 255]), "ann"],
      empty: [null, "ann"],
      extra: [7, "bot 5/ann"],
      flag: [false, "bot 8/bob"],
      text: ["by the bot", "bot 5/ann"],
      whole: [43, "bot 8/bob"],
    },
  ],
  ["frame", "in the canvas at 40 by ann", "64 -128 by ann", { name: ["Bot's plan", "bot 5/ann"] }],
  ["loose", "in the canvas at d0 by ann", "0 0 by ann", { text: ["by hand", "ann"] }],
  [
    "note",
    "in frame at a0 by bob",
    "5 6 by bob",
    { color: ["green", "bob"], text: ["from Bob", "bob"] },
  ],
  ["returned", "in the canvas at dc by ann", "0 0 by ann", { text: ["original", "ann"] }],
];

const deleted = ["gone", "late", "temporary", "torn"];

const canvasOf5 = {
  canvas: canvas.filter(([id]) => id !== "returned"),
  deleted: deleted.filter((id) => id !== "temporary"),
};

type Kept = {
  readonly entries: Array<Uint8Array>;
  readonly snapshots: ReadonlyArray<{ after: number; parts: ReadonlyArray<Uint8Array> }>;
};

async function checkKept(
  { entries, snapshots }: Kept,
  expected = { canvas, deleted },
): Promise<void> {
  const starts = [{ after: 0, parts: [] }, ...snapshots];
  expect(starts.length, "ways to open it").toBeGreaterThan(1);

  const whole = await newCore();
  open(whole, [], 0, entries);

  for (const { after, parts } of starts) {
    const core = await newCore();
    open(core, parts, after, entries);

    const { objects, deletedIds, head } = view(core, "confirmed").whole;
    expect(objects.map(inWords), `from position ${after}`).toEqual(expected.canvas);
    expect(deletedIds).toEqual(expected.deleted);
    expect(head).toBe(entries.length);
    expect(view(core, "confirmed").whole).toEqual(view(whole, "confirmed").whole);
    expect(takeAll(core)).toEqual(takeAll(whole));

    const next = entries.length + 1;
    expect(brief(core, decide(asks("A4/q", "ann", undoRun(14), 4)))).toBe(
      `1 to store after ${next - 1}`,
    );
    expect(brief(core, stored(next))).toBe(`A4 saved at ${next}`);
    expect(brief(core, decide(edit("B2/d", "bob", [create("again")])))).toBe("B2 saved at 4");
  }
}

async function checkKept5({ entries, snapshots }: Kept, convert = convertEntry): Promise<void> {
  const today = await convertLog(entries, convert);

  expect(snapshots.length, "old snapshots").toBeGreaterThan(0);

  for (const { after, parts } of snapshots) {
    const again = today.snapshots.find((each) => each.after === after);

    expect(oldSnapshot(parts), `the old snapshot after ${after}`).toEqual(
      newSnapshot(again?.parts ?? []),
    );
  }

  await checkKept(today, canvasOf5);
}

const checks = new Map<string, (kept: Kept) => Promise<void>>([
  ["entries-5-snapshot-1.json", (kept) => checkKept5(kept)],
  ["entries-6-snapshot-2.json", (kept) => checkKept(kept)],
]);

test.each(names)("a canvas that was saved as %s opens and can be edited", async (name) => {
  const check = checks.get(name) ?? expect.fail(`no way to open ${name}`);

  await check(readKept(await readText(name)));
});

const inHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

const formatOf = (bytes: Uint8Array): number => {
  expect(bytes[0], "the format is field 1").toBe(8);
  expect(bytes[1], "a format of one byte").toBeLessThan(128);

  return bytes[1] ?? 0;
};

test("a canvas is kept in the formats of today, and its bytes are still the same", async () => {
  const saved = await saveEveryKind();
  const [entry] = saved.entries;
  const part = saved.snapshots[0]?.parts[0];

  if (entry === undefined || part === undefined) {
    throw new Error("the canvas is empty");
  }

  const name = `entries-${formatOf(entry)}-snapshot-${formatOf(part)}.json`;

  const text = `${JSON.stringify(
    {
      entries: saved.entries.map(inHex),
      snapshots: saved.snapshots.map(({ after, parts }) => ({ after, parts: parts.map(inHex) })),
    },
    null,
    2,
  )}\n`;

  if (!names.includes(name) && process.env["SANGUINE_KEEP"] === "1") {
    await checkKept(readKept(text));
    await writeFile(new URL(name, folder), text, { flag: "wx" });

    return;
  }

  expect(
    names,
    "a new format: run this test once with SANGUINE_KEEP=1. The files of released formats stay for ever. Only one that was never released may go, in the pull request that raises the format",
  ).toContain(name);

  expect(
    text,
    "The core stores other bytes than before. When an older core would misunderstand them, raise the format. Never write into a kept file",
  ).toBe(await readText(name));
});

const old5 = "entries-5-snapshot-1.json";

test.each([
  [old5, "edaaa565eff251032daa241dc7fe17d7ef712070b5d711aef4ea23aca1a45156"],
  ["format-5.proto", "b34f86789edc0d066d9ef672b178983a4b0dbbcf6c59fefb9cb74c5174d2ccff"],
])("%s still has the bytes of its time", async (name, digest) => {
  expect(
    createHash("sha256")
      .update(await readText(name))
      .digest("hex"),
  ).toBe(digest);
});

test("the core of today takes nothing of format 5 as it is", async () => {
  const { entries, snapshots } = readKept(await readText(old5));
  const core = await newCore();

  for (const bytes of entries) {
    expect(brief(core, load(0, bytes))).toBe("fault badEntry");
  }

  for (const part of snapshots.flatMap(({ parts }) => parts)) {
    expect(brief(core, loadPart(part))).toBe("fault badPart");
  }
});

test("a second log of format 5 keeps the writers that its undos bring back", async () => {
  const kept = await readFile(new URL("undo-5.hex", import.meta.url), "utf8");
  const { entries, snapshots } = await convertLog(kept.trim().split("\n").map(fromHex));

  for (const { after, parts } of [{ after: 0, parts: [] }, ...snapshots]) {
    const core = await newCore();
    open(core, parts, after, entries);

    expect(view(core, "confirmed").whole.objects.map((each) => inWords(each)[3])).toEqual([
      { x: [0, "ann"] },
    ]);
  }
});

type Damage = (kept: Kept) => Kept;

function replaceOnce(bytes: Uint8Array, from: string, to: string): Uint8Array {
  expect(inHex(bytes).split(from), "the place of the damage").toHaveLength(2);

  return fromHex(inHex(bytes).replace(from, to));
}

const damaged =
  (where: number | "snapshots", from: string, to: string): Damage =>
  ({ entries, snapshots }) => {
    return {
      entries: entries.map((bytes, index) =>
        index + 1 === where ? replaceOnce(bytes, from, to) : bytes,
      ),
      snapshots: snapshots.map(({ after, parts }) => ({
        after,
        parts: where === "snapshots" ? parts.map((part) => replaceOnce(part, from, to)) : parts,
      })),
    };
  };

const text = (content: string): string => Buffer.from(content).toString("hex");

const without =
  (position: number): Damage =>
  ({ entries, snapshots }) => ({ entries: entries.toSpliced(position - 1, 1), snapshots });

test.each<readonly [string, Damage, string]>([
  [
    "what an undo replaced",
    damaged(10, `${text("by the bot")}3a13`, `${text("by the bou")}3a13`),
    "entry 10 does not go back to its old bytes",
  ],
  ["a digest", damaged(2, "6262622227", "6262632227"), "the old snapshot after 9"],
  [
    "an old snapshot",
    damaged("snapshots", text("from Bob"), text("from Rob")),
    "the old snapshot after 9",
  ],
  ["another format", damaged(1, "080512", "080612"), "an entry of format 6, not 5"],
  ["another writer", damaged(16, "2803320038", "2801320038"), "entry 16 is no entry of this"],
  ["a longer number", damaged(3, "18e80722", "18e8870022"), "would write in other bytes"],
  ["an unknown field", damaged(3, "18e80722", "18e807700122"), "would write in other bytes"],
  ["a lost entry", without(7), "entry 7 is no entry of this canvas"],
])("damage in a canvas of format 5 is found: %s", async (_, damage, why) => {
  await expect(checkKept5(damage(readKept(await readText(old5))))).rejects.toThrow(why);
});
