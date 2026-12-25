import { limits } from "./budget.ts";

/** What a journal takes as the name of a log. It throws for any other, on each new try. */
export const isName = (name: string): boolean =>
  name !== "" &&
  !name.includes("\0") &&
  name.isWellFormed() &&
  new TextEncoder().encode(name).length <= limits.nameBytes;
