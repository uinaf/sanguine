import { number, object, parse } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { must } from "./sides.ts";

const file = "lab/bench/measures.json";
const Measures = object({ number: number() });

async function readNumber(root: string, revision: string): Promise<number> {
  if ((await must("git", ["ls-tree", "--name-only", revision, file], root)) === "") {
    return 1;
  }

  return parse(Measures, JSON.parse(await must("git", ["show", `${revision}:${file}`], root)))
    .number;
}

/** A change of what the bench measures looks like a faster or slower product. */
export async function requireSameMeasures(root: string, old: string, now: string): Promise<void> {
  const [was, is] = [await readNumber(root, old), await readNumber(root, now)];

  if (was !== is) {
    throw new CouldNotRun(
      `the bench measures something else in ${old} (number ${was}) than in ${now} (number ${is}), so a difference says nothing about the product. Compare two revisions with the same number in ${file}`,
    );
  }
}
