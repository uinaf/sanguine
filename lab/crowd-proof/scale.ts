import assert from "node:assert/strict";

import { check } from "./check.ts";
import { append, empty } from "./sample.ts";

const capture = empty(21);

for (let second = 0; second < 600; second += 1) {
  for (let i = 0; i < 82; i += 1) {
    const due = 1_000_000 * second + Math.floor((1_000_000 * i) / 82);

    if (i < 38) {
      const turn = 38 * second + i;
      const person = turn % 50;
      const number = 1 + Math.floor(turn / 50);
      append(capture, `person-${person}`, person < 5 ? "timed" : "person", due, 1000, {
        number,
        oldestOpenEdit: number,
      });
    } else {
      const turn = 44 * second + i - 38;
      const id = turn % 20;
      const number = 1 + Math.floor(turn / 20);
      append(capture, `agent-${id}`, "agent", due, 1000, {
        number,
        oldestOpenEdit: number,
        agent: { run: id + 2, personId: `person-${id}` },
      });
    }
  }
}

capture.observers = [{ observer: "viewer", after: capture.after }];

for (const entry of capture.entries) {
  capture.events.push({
    kind: "apply",
    observer: "viewer",
    seq: capture.events.length + 1,
    atUs: 600_000_000,
    ...entry,
  });
}

capture.sealed = capture.events.length;

const result = check(capture);

console.log(JSON.stringify(result.report));

assert.equal(capture.scheduled, 49_200);

assert.equal(result.code, 0, result.gaps[0] ?? result.breaks[0]);

assert.equal(result.report.people.wire.within250ms, 22_800);

assert.equal(result.report.timedFive.wire.within250ms, 2280);

assert.equal(result.report.agents.inside.within250ms, 26_400);
