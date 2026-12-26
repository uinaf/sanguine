import { expect, test } from "vite-plus/test";

import { openModel } from "../src/model.ts";
import type { Op } from "../src/run.ts";
import { Run } from "../src/run.ts";
import { ann, decide, make, stored, Story } from "../src/story.ts";

test("edits for which a group has no place come in the next one, in their order", () => {
  const run = new Run(openModel());
  const story = new Story();
  const edits = Array.from({ length: 300 }, (_, at) => story.edit(ann, make(`o${at}`, [])));

  const play = (op: Op): void => {
    for (const sent of run.plan(op).inputs) {
      run.send(sent);
    }
  };

  play(decide(...edits));
  expect(run.putBack).toEqual(edits.slice(256));

  play(stored);
  play(decide());
  play(stored);
  expect(run.putBack).toEqual([]);
  expect(run.log).toHaveLength(300);
});
