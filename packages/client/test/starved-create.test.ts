import type { Change } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { create, set } from "../../core/test/words.ts";
import { settle, withDigest } from "../../room/test/harness.ts";
import { lookMs } from "../src/budget.ts";
import type { Kept } from "../src/client.ts";
import {
  answer,
  entries,
  keyFor,
  madeAs,
  newDevice,
  notInLog,
  sees,
  sentOn,
  type Store,
  tellFound,
  welcome,
} from "./harness.ts";
import { openPlan, stored, task } from "./plan.ts";

const editOf = (clientId: string, number: number, ...changes: ReadonlyArray<Change>) =>
  withDigest({
    ...{ clientId, number, run: 0, countsIn: "", changes },
    ...{ digest: new Uint8Array(32), ...madeAs(clientId, number) },
  });

const recordOf = (clientId: string, rest: Partial<Kept>): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: 9, edits: [], unseen: [] },
  ...rest,
});

const long = "x".repeat(55_000);
const others = Array.from({ length: 8 }, (_, at) => `other ${at}`);

test("a create without room waits for a change behind the one that needs it", async () => {
  const add = editOf("C", 1, create("two", { title: long }, "task"));
  const change = editOf("C", 2, set("two", "title", long));
  const group = editOf("D", 1, ...others.map((id) => set(id, "title", long)));

  const store: Store = {
    records: new Map([
      [
        "1",
        recordOf("T", { unseen: [{ edit: change, how: { state: "left" }, historyId: "history" }] }),
      ],
      ["2", recordOf("D", { edits: [{ edit: group, state: "open" }] })],
      ["3", recordOf("C", { edits: [{ edit: add, state: "sent" }] })],
    ]),
    locks: new Set(),
  };

  const plan = await openPlan(newDevice(undefined, store), store);
  const own = await plan.line(0);
  const first = stored(...others.map((id) => task(id)));

  const look = async () => {
    await sees(() => plan.clock.sleeping().includes(lookMs), true);
    plan.clock.pass(lookMs);
    await settle();
  };

  const list = () =>
    plan.canvas.unsaved().map(({ id, canSendAgain }) => [id, canSendAgain] as const);

  own.tell(welcome(1));
  own.tell(entries(0, first));
  await plan.canvas.loaded;
  await sees(() => own.said.filter(({ kind }) => kind.case === "question").length, 2);
  tellFound(own, notInLog, notInLog);

  const stuck = [
    [keyFor("C/2"), false],
    [keyFor("D/1"), true],
  ] as const;

  await sees(list, [...stuck]);
  expect(plan.canvas.unsaved()[0]?.next).toBe(
    "Wait until the change that adds it has an answer, or drop this one.",
  );

  for (let times = 0; times < 3; times += 1) {
    await look();
  }

  expect(list(), "waiting does not help").toEqual(stuck);
  expect(plan.lines, "nobody sends the create").toHaveLength(1);

  void plan.canvas.sendAgain(keyFor("D/1"));
  await sees(() => sentOn(own).length, 1);
  own.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await settle();
  await look();

  const old = await plan.line(1);

  old.tell(welcome(1, "C"));
  old.tell(entries(0, first));
  await sees(() => sentOn(old).map(({ random }) => random), [add.random], "the create goes out");
});
