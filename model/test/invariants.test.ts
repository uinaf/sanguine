import { expect, test } from "vite-plus/test";

import { fixedCases } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { checkInvariants, invariants } from "../src/invariants.ts";
import type { Op } from "../src/run.ts";
import { openCore } from "./fixture-core.ts";
import type { WrongAnswer } from "./fixture-core.ts";

const sequences = (): readonly (readonly Op[])[] => [
  ...Object.values(fixedCases),
  ...Array.from({ length: 60 }, (_, at) => generate(at + 1, 60)),
];

const breaks: Readonly<Record<keyof typeof invariants, WrongAnswer>> = {
  equalCopies: "forget_keeps_decided",
  stillConfirmed: "confirmed_too_early",
  repeatable: "shared_between_cores",
  reload: "half_an_edit",
  lightPreview: "preview_settles",
  lightRead: "read_ends_preview",
  shownResets: "empty_load_keeps_preview",
  lastPreview: "preview_stacks",
  savedOnce: "resend_saved_twice",
  createdOnce: "deleted_id_returns",
  pageOrder: "interrupted_read_goes_on",
  deletable: "full_object_stays",
};

const names = Object.keys(invariants).filter((name): name is keyof typeof invariants =>
  Object.hasOwn(invariants, name),
);

test.for(names)("%s is checked without the model", { timeout: 120_000 }, (name) => {
  const wrong = breaks[name];
  const broken = new Set<string>();
  for (const ops of sequences()) {
    expect(checkInvariants(() => openCore(), ops)).toBeNull();
    const failure = checkInvariants(() => openCore(wrong), ops);
    if (failure) broken.add(failure.where.split(":", 1)[0] ?? "");
    if (broken.has(invariants[name])) return;
  }
  throw new Error(`${wrong} broke only: ${[...broken].join(", ") || "nothing"}`);
});
