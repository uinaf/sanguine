import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { append, empty } from "./sample.ts";

function status(input: string) {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, "main.ts")], {
    encoding: "utf8",
    input,
  });

  return result.status;
}

test("a contradiction outranks missing evidence, which outranks a missed deadline", () => {
  const capture = empty();
  append(capture, "a", "person", 0, 250_000);
  const run = () => status(JSON.stringify(capture));
  expect(run()).toBe(0);
  append(capture, "b", "person", 300_000, 250_001);
  expect(run()).toBe(1);
  capture.events.push({
    kind: "disconnect",
    connection: "a",
    seq: 11,
    atUs: 600_000,
    planned: false,
  });
  capture.sealed = 11;
  expect(run()).toBe(2);
  capture.index.push(...capture.index);
  expect(run()).toBe(20);
  expect(status("{")).toBe(2);
});
