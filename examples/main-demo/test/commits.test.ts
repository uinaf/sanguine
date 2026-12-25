import { describe, type ExpectStatic, test } from "vite-plus/test";

import { commits, type Moment, moments, playWithKill, wanted } from "./crash.ts";
import { onPostgres, onSqlite, type Place } from "./places.ts";

const mostMisses = 3;

const isOfAgent = ({ writer }: { readonly writer: string }) => writer.includes(" in run ");

async function check(
  { expect }: { readonly expect: ExpectStatic },
  place: Place,
  { position, moment }: { readonly position: number; readonly moment: Moment },
): Promise<boolean> {
  const { atKill, deadUntil, atEnd, model, seen, answers } = await playWithKill(
    place,
    position,
    moment,
  );

  expect(answers, "what Ann was told").toEqual(answers.map(() => "saved"));
  expect(model, "the log in the model").toEqual(wanted);
  expect(seen, "what both tabs show").toEqual([wanted, wanted]);
  expect(atEnd.slice(0, atKill.length), "what was stored before").toEqual(atKill);
  expect(
    atEnd.filter((line) => !isOfAgent(line)).flatMap(({ weeks }) => weeks),
    "each change of Ann, once",
  ).toEqual([20, 21]);
  expect(atEnd.filter(({ kind }) => kind === "undo")).toHaveLength(1);

  const starts = atEnd.flatMap(({ kind }, at) => (kind === "runStarted" ? [at] : []));

  expect(starts).toHaveLength(1);

  if (starts.some((at) => at < deadUntil)) {
    expect(atEnd.slice(deadUntil).filter(isOfAgent), "what a dead agent wrote").toEqual([]);
  }

  return moment === "after" ? atKill.length >= position : atKill.length === position - 1;
}

const each = Array.from({ length: commits }, (_, at) => at + 1).flatMap((position) =>
  moments.map((moment) => ({ position, moment })),
);

describe.concurrent("a kill at each commit of the main demo", () => {
  test.for(each)("$moment commit $position", { timeout: 90_000 }, async (kill, context) => {
    let isHit = false;

    for (let miss = 0; !isHit && miss < mostMisses; miss += 1) {
      isHit = await check(context, await onSqlite(), kill);
    }

    context.expect(isHit, "the kill came at its moment").toBe(true);
  });
});

test.for(each)("Postgres, $moment commit $position", { timeout: 90_000 }, async (kill, context) => {
  const isHit = await check(context, await onPostgres(), kill);

  context.expect(isHit, "the kill came at its moment").toBe(true);
});
