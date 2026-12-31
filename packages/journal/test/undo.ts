import { expect } from "vite-plus/test";

import { ask } from "../../core/src/core.ts";
import type { Proposal } from "../../core/gen/core.ts";
import {
  asks,
  brief,
  create,
  decide,
  edit,
  load,
  newCore,
  startRun,
  stored,
  undoRun,
  view,
} from "../../core/test/words.ts";
import type { Claimed } from "../../testing/src/suite.ts";

export async function undoTenThousand({ journal, batch }: Claimed): Promise<void> {
  const core = await newCore();
  let head = 0;

  async function save(proposal: Proposal): Promise<void> {
    const result = ask(core, decide(proposal));

    if (result.case !== "toStore") {
      throw new Error(`expected an entry after ${head}, got ${result.case}`);
    }

    const { entries, expectedHead } = result.value;

    expect(expectedHead).toBe(head);
    expect(entries).toHaveLength(1);
    expect(
      await journal.commit({ ...batch, batchId: `batch ${head}`, expectedHead, entries }),
    ).toEqual({ tag: "stored", head: head + 1 });
    head += 1;
    ask(core, stored(head));
  }

  await save(asks("A1/a", "bot for ann", startRun()));

  for (let n = 0; n < 10; n += 1) {
    const changes = Array.from({ length: 1000 }, (_, i) => create(`card${n * 1000 + i}`));

    await save(edit(`A${n + 2}/a`, "bot 1/ann", changes));
  }

  expect(view(core, "confirmed").whole.objects).toHaveLength(10_000);
  await save(asks("B1/b", "ben", undoRun(1)));

  const copy = await newCore();
  let after = 0;

  while (after < head) {
    const read = await journal.read(batch, after);

    if (read.tag !== "entries" || read.entries.length === 0) {
      throw new Error(`cannot read after ${after}: ${read.tag}`);
    }

    expect(read.head).toBe(12);
    expect(brief(copy, load(after, ...read.entries.map(({ entry }) => entry)))).toBe("nothing");
    after += read.entries.length;
  }

  expect(view(copy, "confirmed").whole.objects).toEqual([]);
  expect(brief(copy, decide(asks("C1/c", "cid", undoRun(1))))).toBe("C1 undone at 12");
}
