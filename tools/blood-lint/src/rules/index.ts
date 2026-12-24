import type { Rule } from "../rule.ts";
import { copyShift } from "./copy-shift.ts";
import { corePure } from "./core-pure.ts";
import { elementCopy, isBinding, mutPlace } from "./hidden-copy.ts";
import { lostUpdate, nestedAlias } from "./hidden-write.ts";
import { lostChange } from "./lost-change.ts";
import { loopOnce, minusLiteral } from "./surprise.ts";

export const everywhere: Array<Rule> = [
  nestedAlias,
  lostUpdate,
  mutPlace,
  copyShift,
  isBinding,
  elementCopy,
  lostChange,
  loopOnce,
  minusLiteral,
];

export const coreOnly: Array<Rule> = [corePure];
