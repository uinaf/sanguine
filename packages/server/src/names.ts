import { nameBytes } from "./budget.ts";
import { Refusal } from "./refusal.ts";

/** A name is the author in each entry, so two that are the same could not be told apart. */
export function checkNames(names: ReadonlyArray<string>, one: string, several: string): void {
  if (new Set(names).size < names.length) {
    throw new Refusal(`Two ${several} have the same name. Give each its own.`);
  }

  for (const name of names) {
    if (!name.isWellFormed()) {
      throw new Refusal(
        `The name of ${one} has half of a surrogate pair: ${JSON.stringify(name)}.`,
      );
    }

    if (name.includes("\0")) {
      throw new Refusal(
        `The name of ${one} has a U+0000, and no journal can keep it: ${JSON.stringify(name)}.`,
      );
    }

    if (name === "" || Buffer.byteLength(name) > nameBytes) {
      throw new Refusal(`The name of ${one} has 1 to ${nameBytes} bytes, and "${name}" has not.`);
    }
  }
}
