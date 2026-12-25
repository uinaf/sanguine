import { expect, test } from "vite-plus/test";

import { may, type Pass, permissions, readPass, signAgentPass, signPass } from "../src/access.ts";
import { ada, secret, signByHand, start } from "./by-hand.ts";
import { notHere, table } from "./table.ts";

const here = { secrets: [secret] as const, canvas: "plan", history: "h1", now: start };
const now = { now: start, position: 7 };

const sets = Array.from({ length: 2 ** permissions.length }, (_, bits) =>
  permissions.filter((_each, index) => (bits >> index) % 2 === 1),
);

const [withView, without] = [true, false].map((has) =>
  sets.filter((set) => set.includes("view") === has),
);

async function passWith(claims: Partial<typeof ada> & { act?: { sub: string; name: string } }) {
  const read = await readPass(signByHand({ ...ada, ...claims }), here);

  if (read.tag === "refused") {
    throw new Error(read.why);
  }

  return read.pass;
}

const planner = { sub: "planner", name: "Planner" };

const passes = await Promise.all(
  (withView ?? []).map(async (set) => ({
    set,
    person: await passWith({ scope: set.join(" ") }),
    agent: await passWith({ scope: set.join(" "), act: planner }),
  })),
);

test("the table has 35 rows, and 128 sets of permissions are played", () => {
  const rows = [...Object.keys(table), ...Object.keys(notHere)].map(Number);

  expect(rows.toSorted((a, b) => a - b)).toEqual(Array.from({ length: 35 }, (_, row) => row + 1));
  expect([passes.length, without?.length]).toEqual([64, 64]);
});

test.each(Object.entries(table).map(([row, each]) => ({ row, ...each })))(
  "row $row: $what",
  ({ needs, operation, isForPeople }) => {
    for (const { set, person, agent } of passes) {
      const answer = set.some((each) => needs.includes(each)) ? "yes" : "not_allowed";
      const ask = (pass: Pass) => may(pass, operation, now);

      expect(ask(person), `a person with ${set.join(" ")}`).toBe(answer);
      expect(ask(agent), `an agent with ${set.join(" ")}`).toBe(
        isForPeople === true ? "not_allowed" : answer,
      );
    }
  },
);

const byDifferentWays = new Set(["15", "16", "28"]);

test("an agent may do what its set and the set of its person each allow", async () => {
  const less = new Set<string>();

  for (const { set: wanted, agent: asked } of passes) {
    for (const { set: theirs, person } of passes) {
      const signed = await signAgentPass({
        ...{ secrets: here.secrets, now: start, agent: { id: "planner", name: "Planner" } },
        ...{ from: signByHand({ ...ada, scope: theirs.join(" ") }), can: wanted },
      });

      const read = await readPass(signed, here);

      for (const [row, { operation }] of Object.entries(table)) {
        const each = [asked, person].map((pass) => may(pass, operation, now));
        const both = read.tag === "pass" ? may(read.pass, operation, now) : read.why;

        if (both === "not_allowed" && each.every((answer) => answer === "yes")) {
          less.add(row);
        } else if ((both === "yes") !== each.every((answer) => answer === "yes")) {
          throw new Error(`row ${row}: ${wanted.join(" ")} for ${theirs.join(" ")} is ${both}`);
        }
      }
    }
  }

  expect(less, "it gets less where different permissions lead to the same").toEqual(
    byDifferentWays,
  );
});

test("everybody can stop their own run, and so can their agent", () => {
  for (const { person, agent } of passes) {
    expect(may(person, { stopRunOf: "ada" }, now)).toBe("yes");
    expect(may(agent, { stopRunOf: "ada" }, now)).toBe("yes");
  }
});

test("a pass without view is refused when it is signed and when it is read", async () => {
  for (const can of without ?? []) {
    const signed = signPass({
      ...{ ...here, position: 7, can, person: { id: "ada", name: "Ada" } },
    });

    await expect(signed).rejects.toThrow('"view"');
    await expect(passWith({ scope: can.join(" ") })).rejects.toThrow("malformed");
  }
});

test("a pass that ends or gets old is asked for again, for every operation", async () => {
  const pass = await passWith({ scope: permissions.join(" ") });

  const answers = (moment: { now: number; position: number }) => [
    ...new Set(Object.values(table).map(({ operation }) => may(pass, operation, moment))),
  ];

  expect(answers({ now: start + 599_999, position: 7 })).toEqual(["yes"]);
  expect(answers({ now: start + 600_000, position: 7 })).toEqual(["pass_needed"]);
  expect(answers({ now: start, position: 8 })).toEqual(["pass_needed"]);
  expect(answers({ now: start, position: 6 })).toEqual(["yes"]);

  for (const unknown of [Number.NaN, JSON.parse("null"), JSON.parse("{}").missing]) {
    expect(answers({ now: unknown, position: 7 })).toEqual(["pass_needed"]);
    expect(answers({ now: start, position: unknown })).toEqual(["pass_needed"]);
  }
});
