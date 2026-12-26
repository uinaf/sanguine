import { ask } from "../../core/src/core.ts";
import { formatIn } from "../../core/src/inside.ts";
import { create, decide, edit, newCore, stored, take } from "../../core/test/words.ts";

/**
 * What the core writes into these tables. A server that cannot read it may not open them, so another
 * format needs another version of the tables, and an `oldest` that leaves out the older servers.
 */
export async function formatsInUse(): Promise<string> {
  const core = await newCore();
  const output = ask(core, decide(edit("A1/x", "ann", [create("card")])));
  const [entry] = output.case === "toStore" ? output.value.entries : [];

  if (entry === undefined) {
    throw new Error(`the core gave ${output.case} and no entry`);
  }

  ask(core, stored(1));

  return `entries of format ${formatIn(entry)} and snapshots of format ${formatIn(take(core, 0).bytes)}`;
}
