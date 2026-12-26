import { readdir, readFile, writeFile } from "node:fs/promises";

import { array, number, object, parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

import type { Core } from "../src/core.ts";
import { saveEveryKind } from "./every-kind.ts";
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

async function checkKept(text: string): Promise<void> {
  const { entries, snapshots } = readKept(text);

  const starts = [{ after: 0, parts: [] }, ...snapshots];
  expect(starts.length, "ways to open it").toBeGreaterThan(1);

  const whole = await newCore();
  open(whole, [], 0, entries);

  for (const { after, parts } of starts) {
    const core = await newCore();
    open(core, parts, after, entries);

    const { objects, deletedIds, head } = view(core, "confirmed").whole;
    expect(objects.map(inWords), `from position ${after}`).toEqual(canvas);
    expect(deletedIds).toEqual(["gone", "late", "temporary", "torn"]);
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

test.each(names)("a canvas that was saved as %s opens and can be edited", async (name) => {
  await checkKept(await readText(name));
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
    await checkKept(text);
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
