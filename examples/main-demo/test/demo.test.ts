import { expect, test } from "vite-plus/test";

import { onPostgres, onSqlite } from "./places.ts";
import { setStage } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const mark = {
  reached: 3,
  next: "step 4, the button for the undo: wanted the name of the run, got a test that does not look yet",
};

test.each([
  { name: "SQLite", place: onSqlite },
  { name: "Postgres", place: onPostgres },
])("the main demo on $name gets exactly as far as its mark", async ({ place }) => {
  expect(await playSteps(steps, await setStage(place))).toEqual(mark);
});
