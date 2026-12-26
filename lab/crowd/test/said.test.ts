import { expect, test } from "vite-plus/test";

import { readAgents } from "../src/said.ts";

test("an edit of an agent that never had an answer stays open", () => {
  const said = [
    'START {"mark":1500,"cards":20,"at":10}',
    'START {"mark":1501,"cards":21,"at":11}',
    'MADE {"mark":1501,"end":"changed","ms":4}',
  ].join("\n");

  expect(readAgents(said)).toEqual([
    { mark: 1500, cards: 20, at: 10, who: "agent", end: "open", ms: null, sentMs: null },
    { mark: 1501, cards: 21, at: 11, who: "agent", end: "changed", ms: 4, sentMs: null },
  ]);
});

const start = 'START {"mark":1500,"cards":20,"at":10}';
const made = 'MADE {"mark":1500,"end":"saved","ms":4}';

test.for<[string, ReadonlyArray<string>, ReadonlyArray<string>]>([
  ["a second beginning stays open", [start, made, start], ["saved", "open"]],
  ["a second answer gets a row of its own", [start, made, made], ["saved", "saved"]],
  ["two answers for two beginnings", [start, start, made, made], ["saved", "saved"]],
])("%s", ([, said, ends]) => {
  expect(readAgents(said.join("\n")).map(({ end }) => end)).toEqual(ends);
});

test("an answer without a beginning is an error", () => {
  expect(() => readAgents(made)).toThrow("never that it began");
});
