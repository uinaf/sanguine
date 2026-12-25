import { expect, test } from "vite-plus/test";

import { generate } from "../src/generate.ts";
import { checkInvariants, invariants } from "../src/invariants.ts";
import { chunks } from "../src/run.ts";
import { openCore } from "./fixture-core.ts";
import type { WrongChange } from "./fixture-changes.ts";
import type { WrongAnswer } from "./fixture-core.ts";
import type { WrongFrame } from "./fixture-frame.ts";
import type { WrongTree } from "./fixture-tree.ts";
import { isWide, range } from "./seeds.ts";

type Wrong = WrongAnswer | WrongChange | WrongFrame | WrongTree;

const breaks: Readonly<Record<keyof typeof invariants, Wrong>> = {
  equalCopies: "forget_keeps_decided",
  stillConfirmed: "confirmed_too_early",
  repeatable: "shared_between_cores",
  reload: "half_an_edit",
  lightPreview: "preview_settles",
  lightRead: "read_ends_preview",
  lightChanges: "changes_ends_preview",
  oldAndChanges: "loaded_left_out",
  shownResets: "empty_load_keeps_preview",
  lastPreview: "preview_stacks",
  savedOnce: "resend_saved_twice",
  createdOnce: "deleted_id_returns",
  pageOrder: "interrupted_read_goes_on",
  deletable: "full_object_stays",
  writers: "same_value_skipped",
  lightTime: "older_time_refuses",
  tree: "loop_not_checked",
  seenParent: "from_ignored",
};

const seeds: Readonly<Record<keyof typeof invariants, number>> = {
  equalCopies: 2,
  stillConfirmed: 35,
  repeatable: 1,
  reload: 26,
  lightPreview: 2,
  lightRead: 1,
  lightChanges: 1,
  oldAndChanges: 1,
  shownResets: 1,
  lastPreview: 4,
  savedOnce: 4,
  createdOnce: 4,
  pageOrder: 5,
  deletable: 40,
  writers: 1,
  lightTime: 1,
  tree: 1,
  seenParent: 1,
};

const names = Object.keys(invariants).filter((name): name is keyof typeof invariants =>
  Object.hasOwn(invariants, name),
);

test.for(names)("%s is checked without the model", (name) => {
  const broken = new Set<string>();

  for (const seed of isWide ? range(1, 100) : [seeds[name]]) {
    const ops = generate(seed, 60);
    const failure = checkInvariants((attempt) => openCore(breaks[name], attempt), ops);

    if (failure) {
      expect(checkInvariants(() => openCore(), ops)).toBeNull();
      broken.add(failure.where.split(":", 1)[0] ?? "");
    }

    if (broken.has(invariants[name])) {
      return;
    }
  }

  throw new Error(`${breaks[name]} broke only: ${[...broken].join(", ") || "nothing"}`);
});

test("a log without entries is loaded too", () => {
  const [empty] = chunks([], 0);
  const ops = [{ tag: "preview", proposals: [] }] as const;

  const stopsAtIt = () => {
    const core = openCore();

    return {
      step: (input: Uint8Array) => {
        if (empty && Buffer.compare(input, empty.bytes) === 0) {
          throw new Error("a load without entries");
        }

        return core.step(input);
      },
    };
  };

  expect(checkInvariants(() => openCore(), ops)).toBeNull();
  expect(checkInvariants(stopsAtIt, ops)).toMatchObject({ how: "stops" });
});
