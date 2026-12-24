import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import {
  array,
  type InferOutput,
  number,
  object,
  optional,
  parse,
  picklist,
  record,
  string,
  tuple,
} from "valibot";

import { Steps } from "./reading.ts";

const Pair = tuple([Steps, Steps]);
const Two = tuple([number(), number()]);

/** `ended` is missing while an attempt runs, and for ever when somebody stopped it. */
export const Attempt = object({
  comparison: object({
    old: string(),
    new: string(),
    bench: string(),
    plant: optional(string()),
  }),
  machine: string(),
  started: string(),
  blocks: number(),
  ended: optional(
    picklist(["worse", "not worse", "cannot tell", "wrong canvas", "under", "over"]),
  ),
  readings: record(string(), array(object({ old: Pair, new: Pair }))),
  /** Microseconds for one edit of each kind. Only the check of the codec has them. */
  codec: optional(record(string(), array(object({ old: Two, new: Two })))),
});

export type Attempt = InferOutput<typeof Attempt>;

export type Kept = {
  readonly number: number;
  /** How each earlier attempt at the same comparison ended, in order. */
  readonly earlier: ReadonlyArray<string>;
  /** Returns where the readings are, and their SHA-256. */
  readonly end: (
    result: Pick<Attempt, "ended" | "readings" | "codec">,
  ) => Promise<{ file: string; digest: string }>;
};

const sha256 = (content: string): string => createHash("sha256").update(content).digest("hex");

/** Keeps every attempt, so that a report can say how many there were. */
export async function keepAttempt(
  root: string,
  folder: string,
  attempt: Omit<Attempt, "ended" | "readings" | "codec">,
): Promise<Kept> {
  const { comparison } = attempt;

  const key = sha256(
    [comparison.old, comparison.new, comparison.bench, comparison.plant ?? "none"].join("\n"),
  );

  const mine = join(folder, key.slice(0, 16));

  await mkdir(mine, { recursive: true });

  const files = (await readdir(mine)).toSorted(
    (one, other) => Number.parseInt(one) - Number.parseInt(other),
  );

  const earlier = await Promise.all(
    files.map(async (name) => {
      const { ended } = parse(Attempt, JSON.parse(await readFile(join(mine, name), "utf8")));

      return ended ?? "stopped before the end";
    }),
  );

  const file = join(mine, `${files.length + 1}.json`);

  await writeFile(file, JSON.stringify({ ...attempt, readings: {} }), { flag: "wx" });

  return {
    ...{ number: files.length + 1, earlier },
    end: async (result) => {
      const content = JSON.stringify({ ...attempt, ...result });

      await writeFile(file, content);

      return { file: relative(root, file), digest: sha256(content) };
    },
  };
}
