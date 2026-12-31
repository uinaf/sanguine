import { expect, test } from "vite-plus/test";

import { edit, set } from "../../core/test/words.ts";
import { newHolds } from "../src/holds.ts";
import { newPending } from "../src/pending.ts";

for (const how of ["release", "disconnect"]) {
  test.each([7004, 7005])(`a ${how} at %i only extends a grant that is still live`, (at) => {
    let time = 3005;
    const pending = newPending();

    const holds = newHolds(
      { steady: () => time, leftMs: () => 10_000, mayHold: () => true, marginMs: 250 },
      pending,
    );

    const who = { client: "A", sender: { id: "ann" }, tell: () => {} };
    const grab = { grab: 1, objectIds: ["a"], over: false };
    holds.ask(who, who, grab);
    const drop = edit("A1/x", "ann", [set("a", "x", 1)]).edit;
    pending.willAnswer(drop);
    time = at;

    if (how === "release") {
      holds.ask(who, who, { ...grab, over: true });
    } else {
      holds.leaves(who);
    }

    time = 8000;
    const group = [edit("B2/b", "bot 2/ann", [set("a", "x", 2)])];
    expect(holds.opened(group).ids).toEqual(at === 7004 ? ["a"] : []);
    holds.closed();
    pending.answered(drop);
    expect(holds.opened(group).ids).toEqual([]);
  });
}

for (const order of ["ab", "ba"]) {
  test.each([7004, 7005])("grants in order " + order + " count together at %i", (start) => {
    const reads: Array<number> = [];
    let time = 3005;

    const holds = newHolds(
      {
        steady: () => {
          const at = time;

          reads.push(at);

          if (at >= 7004) {
            time += 2;
          }

          return at;
        },
        leftMs: () => 10_000,
        mayHold: () => true,
        marginMs: 250,
      },
      newPending(),
    );

    const granted: Array<string> = [];

    for (const id of order) {
      const who = {
        client: id,
        sender: { id },
        tell: () => {
          granted.push(id);
        },
      };

      holds.ask(who, who, { grab: 1, objectIds: [id], over: false });
    }

    expect(granted.join("")).toBe(order);
    reads.length = 0;
    time = start;

    const asked = edit("B2/b", "bot 2/ann", [set("a", "x", 1), set("b", "x", 1)]);
    const group = holds.opened([asked]);

    expect(group.ids).toEqual(start === 7004 ? ["a", "b"] : []);
    expect(reads).toEqual([start]);

    if (start === 7004) {
      const post = group.of(Uint8Array.of(0, 1, 0, 2));

      expect(reads).toEqual([7004]);
      expect(post()).toEqual([]);
      expect(reads).toEqual([7004, 7006]);
    }
  });
}
