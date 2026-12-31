import { expect, test } from "vite-plus/test";

import { askAllParts, encodeInput, readView, send } from "../src/core.ts";
import { misfit } from "../src/damage-parts.ts";
import type { Misfit } from "../src/damage-parts.ts";
import { Fault, RefusalReason } from "../src/messages.ts";
import type { Proposal } from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import type { Model } from "../src/model.ts";
import { Run } from "../src/run.ts";
import type { Op } from "../src/run.ts";
import { upTo } from "../src/seen.ts";
import {
  ann,
  ben,
  bot,
  decide,
  each,
  make,
  set,
  stored,
  Story,
  together,
  whole,
} from "../src/story.ts";

const play = (run: Run<Model>, ops: ReadonlyArray<Op>): void => {
  for (const op of ops) {
    for (const sent of run.plan(op).inputs) {
      expect(run.send(sent).output.fault).toBeNull();
    }
  }
};

const endOfAnn: ReadonlyArray<Op> = [{ tag: "endAccess", personId: "ann", endsRuns: true }, stored];

const loadParts = (parts: ReadonlyArray<Uint8Array>) => {
  const core = openModel();

  const faults = parts.map(
    (part) => send(core, encodeInput({ case: "loadPart", value: { part } })).output.fault,
  );

  return { core, fault: faults.at(-1) };
};

const loadLog = (log: ReadonlyArray<Uint8Array>): Model => {
  const core = openModel();
  const input = encodeInput({ case: "load", value: { after: 0, entries: log } });
  const { output } = send(core, input);
  expect(output.fault).toBeNull();

  return core;
};

const answerOf = (core: Model, proposal: Proposal) => {
  const [input] = new Run(core).plan(decide(proposal)).inputs;
  const { output } = send(core, input?.bytes ?? expect.fail());

  return output.answers[0]?.outcome ?? output.toStore?.decided[0]?.position;
};

const refused = (reason: RefusalReason) => ({ case: "refused", value: { reason } });

const fieldsIn = (core: Model) =>
  readView(core, "confirmed").objects.flatMap(({ fields }) => fields);

const endedTogether = () => {
  const run = new Run(openModel());
  const story = new Story();
  const { edit, start, end } = story;

  play(run, [
    ...each(
      edit(ann, make("o", ["x", "y", "z"])),
      start(bot(2)),
      start(bot(3, "ann", "cat")),
      start(bot(4, "ben")),
      start(bot(5, "ben")),
      upTo(edit(bot(2), set("o", "x")), 5),
      upTo(edit(bot(3, "ann", "cat"), set("o", "y")), 5),
      upTo(edit(bot(4, "ben"), set("o", "z")), 5),
      end(bot(5, "ben"), 5),
    ),
    ...endOfAnn,
  ]);

  return { run, story };
};

test("runs that one end of access ended can each be undone, also after a snapshot", () => {
  const { run, story } = endedTogether();
  const closed = [...run.core.state().confirmed.runs].map(([number, { state }]) => [number, state]);

  expect(closed).toEqual([
    [2, { tag: "ended", position: 10 }],
    [3, { tag: "ended", position: 10 }],
    [4, { tag: "open" }],
    [5, { tag: "ended", position: 9 }],
  ]);

  const parts = askAllParts(run.core);
  const reopened = loadParts(parts);
  expect(reopened.fault).toBeNull();
  expect(askAllParts(reopened.core)).toEqual(parts);
  expect(askAllParts(loadLog(run.log))).toEqual(parts);

  const undos = [story.undo(ben, 3), story.undo(ben, 2)];

  for (const core of [run.core, reopened.core, loadLog(run.log)]) {
    for (const [at, undo] of undos.entries()) {
      expect(answerOf(core, undo)).toBe(11 + at);
      const input = encodeInput({ case: "stored", value: { head: 11 + at } });
      expect(send(core, input).output.fault).toBeNull();
    }

    expect(fieldsIn(core)).toEqual([
      { name: "x", value: whole(0), writer: ann },
      { name: "y", value: whole(0), writer: ann },
      { name: "z", value: whole(1), writer: bot(4, "ben") },
    ]);
  }
});

test.for<Misfit>(["two_closed_at_once", "closed_together_without_an_end"])(
  "a snapshot is damaged when runs closed together without an end of access: %s",
  (name) => {
    const { run } = endedTogether();
    const wrong = misfit(askAllParts(run.core), name) ?? expect.fail();
    expect(loadParts(wrong).fault).toBe(Fault.badPart);
  },
);

test("an undone run shares its position with no other, even when the person lost access later", () => {
  const { run, story } = endedTogether();
  play(run, [...each(story.undo(ben, 3)), ...endOfAnn]);
  const parts = askAllParts(run.core);
  expect(loadParts(parts).fault).toBeNull();
  const wrong = misfit(parts, "two_closed_at_once") ?? expect.fail();
  expect(loadParts(wrong).fault).toBe(Fault.badPart);
});

test("of more than 1,000 runs that end together, those that started first are forgotten", () => {
  const run = new Run(openModel());
  const { edit, start, end, undo } = new Story();
  const runs = Array.from({ length: 1003 }, (_, at) => 4 + at);

  play(run, [
    ...each(edit(ann, make("o", ["x"])), start(bot(2, "ben")), end(bot(2, "ben"), 2)),
    ...together(...runs.map((number) => start(bot(number)))),
    ...each(upTo(edit(bot(7), set("o", "x", whole(7))), 1006)),
    ...endOfAnn,
  ]);

  const { runs: kept, forgottenRun } = run.core.state().confirmed;
  expect([Math.min(...kept.keys()), kept.size, forgottenRun]).toEqual([7, 1000, 6]);

  const parts = askAllParts(run.core);
  const reopened = loadParts(parts);
  expect(reopened.fault).toBeNull();
  const proposals = [2, 4, 5, 6, 9999].map((number) => undo(ben, number));
  const last = undo(ben, 7);

  for (const core of [run.core, reopened.core]) {
    expect(proposals.map((one) => answerOf(core, one))).toEqual([
      ...[2, 4, 5, 6].map(() => refused(RefusalReason.runTooOld)),
      refused(RefusalReason.runMissing),
    ]);
    expect(answerOf(core, last)).toBe(1009);
  }
});
