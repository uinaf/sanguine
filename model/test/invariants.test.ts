import { expect, test } from "vite-plus/test";

import { generate } from "../src/generate.ts";
import { checkInvariants, invariants } from "../src/invariants.ts";
import { openCore } from "./fixture-core.ts";
import type { WrongAnswer } from "./fixture-core.ts";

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

  for (let seed = 1; seed <= 100; seed += 1) {
    const ops = generate(seed, 60);
    const failure = checkInvariants(() => openCore(wrong), ops);

    if (!failure) {
      continue;
    }

    expect(checkInvariants(() => openCore(), ops)).toBeNull();
    broken.add(failure.where.split(":", 1)[0] ?? "");

    if (broken.has(invariants[name])) {
      return;
    }
  }

  throw new Error(`${wrong} broke only: ${[...broken].join(", ") || "nothing"}`);
});
