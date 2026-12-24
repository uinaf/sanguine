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

const seeds: Readonly<Record<keyof typeof invariants, number>> = {
  equalCopies: 3,
  stillConfirmed: 9,
  repeatable: 1,
  reload: 3,
  lightPreview: 1,
  lightRead: 1,
  shownResets: 58,
  lastPreview: 39,
  savedOnce: 23,
  createdOnce: 10,
  pageOrder: 8,
  deletable: 60,
};

const names = Object.keys(invariants).filter((name): name is keyof typeof invariants =>
  Object.hasOwn(invariants, name),
);

test.for(names)("%s is checked without the model", (name) => {
  const ops = generate(seeds[name], 60);
  const failure = checkInvariants(() => openCore(breaks[name]), ops);

  expect(failure?.where.split(":", 1)[0]).toBe(invariants[name]);
  expect(checkInvariants(() => openCore(), ops)).toBeNull();
});
