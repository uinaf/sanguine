import type { Proposal } from "@sanguine.build/core";
import { encodeClientMessage } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { openCore } from "../../core/src/core.ts";
import { create, edit, remove, saveAll, set, view } from "../../core/test/words.ts";
import { takeGroup } from "../src/groups.ts";
import { named } from "./harness.ts";

const module = await WebAssembly.compile(await readBuilt("core"));
const mib = 1024 * 1024;
const text = "t".repeat(65_000);

const arrived = (proposal: Proposal) => {
  const { edit: value, oldestOpenEdit } = proposal;
  const message = encodeClientMessage({ oldestOpenEdit, kind: { case: "edit", value } });

  return { proposal, bytes: message.ok ? message.bytes.length : Infinity };
};

const replacing = (texts: number, cards: number): Array<Proposal> =>
  Array.from({ length: 300 }, (_, index) =>
    edit(
      `A${index + 1}/x`,
      "ann",
      Array.from({ length: texts }, (__, at) =>
        set(`card ${(index * texts + at) % cards}`, `t${at % 3}`, text.slice(index % 50)),
      ),
    ),
  );

test.each([
  { canvas: "10 MiB", cards: 40, texts: 7, mostMiB: 40 },
  { canvas: "10 MiB", cards: 40, texts: 1, mostMiB: 40 },
  { canvas: "30 MiB", cards: 157, texts: 7, mostMiB: 64 },
  { canvas: "30 MiB", cards: 157, texts: 1, mostMiB: 64 },
])(
  "on a canvas of $canvas, a full group that replaces long texts, $texts in each edit, leaves the core below $mostMiB MiB",
  async ({ cards, texts, mostMiB }) => {
    const core = await openCore(module, mostMiB * mib);

    for (let card = 0; card < cards; card += 1) {
      const made = create(`card ${card}`, { t0: text, t1: text, t2: text });

      saveAll(core, edit(`B${card + 1}/x`, "bob", [made]));
    }

    const waiting = replacing(texts, cards)
      .map((each) => ({ ...each, edit: named(each.edit) }))
      .map(arrived);

    const taken = takeGroup(waiting);
    const group = taken.map(({ proposal }) => proposal);
    const left = waiting[0]?.bytes ?? 0;

    expect(
      taken.reduce((sum, { bytes }) => sum + bytes, 0),
      "a full group",
    ).toBeGreaterThan(1.9 * mib - left);
    saveAll(core, ...group);
  },
);

test("deleting every large card of a full canvas leaves the core below 64 MiB", async () => {
  const cards = 157;
  const core = await openCore(module, 64 * mib);

  for (let card = 0; card < cards; card += 1) {
    const made = create(`card ${card}`, { t0: text, t1: text, t2: text });

    saveAll(core, edit(`B${card + 1}/x`, "bob", [made]));
  }

  const deletes = Array.from({ length: cards }, (_, card) =>
    edit(`A${card + 1}/x`, "ann", [remove(`card ${card}`)]),
  ).map((each) => ({ ...each, edit: named(each.edit) }));

  expect(takeGroup(deletes.map(arrived)), "one group").toHaveLength(cards);
  saveAll(core, ...deletes);
  expect(view(core, "confirmed").whole.objects).toEqual([]);
});
