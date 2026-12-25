import type { Rule } from "../rule.ts";
import { elementCopy, isBinding, mutPlace } from "./hidden-copy.ts";
import { lostUpdate, nestedAlias } from "./hidden-write.ts";
import { lostChange } from "./lost-change.ts";

export const rules: Array<Rule> = [
  nestedAlias,
  lostUpdate,
  mutPlace,
  isBinding,
  elementCopy,
  lostChange,
];
