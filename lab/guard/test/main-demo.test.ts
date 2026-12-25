import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { type Break, readFolder } from "../break.ts";
import { demoBreaks, demoTest, findUnproven, mark } from "../main-demo.ts";

const caughtBy = (name: string, file: string): { tag: "read"; planted: Break } => ({
  tag: "read",
  planted: {
    ...{ name, file: `${name}.patch`, what: "a mistake", promise: "a promise", rules: ["U4"] },
    check: { tag: "test", file, name: demoTest.name },
    expect: undefined,
  },
});

test("the mark of the main demo has a real break for each step that it has reached", async () => {
  const readings = await readFolder(join(import.meta.dirname, "../breaks"));

  expect(findUnproven(mark, readings)).toEqual([]);
});

test("a mark that moves without its breaks is refused, step by step", () => {
  expect(findUnproven({ reached: 4 }, [])).toEqual([
    "step 2: the demo catches no break an-entry-loses-its-run",
    "step 4: the demo catches no break runs-only-in-memory",
  ]);
  expect(findUnproven({ reached: 9 }, [])).toHaveLength([...demoBreaks.values()].flat().length);
});

test("a break that another test catches does not move the mark", () => {
  const name = "an-entry-loses-its-run";
  const elsewhere = caughtBy(name, "packages/room/test/room.test.ts");

  expect(findUnproven({ reached: 2 }, [elsewhere])).toEqual([
    `step 2: the demo catches no break ${name}`,
  ]);
  expect(findUnproven({ reached: 2 }, [caughtBy(name, demoTest.file)])).toEqual([]);
});
