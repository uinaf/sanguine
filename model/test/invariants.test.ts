import { expect, test } from "vite-plus/test";

import { generate } from "../src/generate.ts";
import { checkInvariants, invariants } from "../src/invariants.ts";
import { chunks } from "../src/run.ts";
import { openCore } from "./fixture-core.ts";
import type { WrongChange } from "./fixture-changes.ts";
import type { WrongAnswer } from "./fixture-core.ts";
import type { WrongFrame } from "./fixture-frame.ts";
import type { WrongRun } from "./fixture-runs.ts";
import { isWide, range } from "./seeds.ts";

type Wrong = WrongAnswer | WrongChange | WrongFrame | WrongRun;

type Broken = Exclude<keyof typeof invariants, "floors" | "seen" | "missed">;

const breaks: Readonly<Record<Broken, Wrong>> = {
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
  fields: "same_value_skipped",
  sameRuns: "end_not_loaded",
  order: "ended_run_goes_on",
  parts: "deleted_not_listed",
  keptWriter: "kept_without_writer",
  keptIsOther: "kept_by_who_asks",
  backIsOwn: "kept_is_overwritten",
  earlier: "first_value_back",
  gone: "own_value_back",
  asBefore: "undo_is_the_writer",
  lightTime: "older_time_refuses",
};

const seeds: Readonly<Record<Broken, number>> = {
  equalCopies: 1,
  stillConfirmed: 25,
  repeatable: 2,
  reload: 18,
  lightPreview: 1,
  lightRead: 1,
  lightChanges: 1,
  oldAndChanges: 1,
  shownResets: 23,
  lastPreview: 44,
  savedOnce: 18,
  createdOnce: 3,
  pageOrder: 10,
  deletable: 40,
  fields: 3,
  sameRuns: 5,
  order: 7,
  parts: 7,
  keptWriter: 4,
  keptIsOther: 4,
  backIsOwn: 4,
  earlier: 7,
  gone: 8,
  asBefore: 6,
  lightTime: 2,
};

const names = Object.keys(invariants).filter((name): name is Broken => Object.hasOwn(breaks, name));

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
