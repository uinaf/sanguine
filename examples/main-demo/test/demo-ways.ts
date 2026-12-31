import { expect } from "vite-plus/test";

import { type Way, ways } from "./places.ts";
import { setStage } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const mark = { reached: 9, next: "nothing" };

const promiseSqlite = ways.filter(({ name }) => name === "Promise on SQLite");
const promisePostgres = ways.filter(({ name }) => name === "Promise on Postgres");
const effectSqlite = ways.filter(({ name }) => name === "Effect on SQLite");
const effectPostgres = ways.filter(({ name }) => name === "Effect on Postgres");
const cloudflare = ways.filter(({ name }) => name.endsWith("Cloudflare"));

export const demoWays = {
  promiseSqlite,
  promisePostgres,
  effectSqlite,
  effectPostgres,
  cloudflare,
};

const assigned = Object.values(demoWays).flat();
const unique = new Set(assigned);

if (
  assigned.length !== ways.length ||
  unique.size !== ways.length ||
  ways.some((way) => !unique.has(way))
) {
  throw new Error("Every way must belong to exactly one main demo test file");
}

export async function mainDemo(way: Way): Promise<void> {
  expect(await playSteps(steps, await setStage(way))).toEqual(mark);
}
