import { expect, onTestFinished, test } from "vite-plus/test";

import { readEntries } from "../../../packages/core/test/words.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { starts, startTogether } from "../../../tools/start-together.ts";
import { promiseOnSqlite } from "./places.ts";

test.each(starts)("two %s add one set of cards", async (mode) => {
  const place = await promiseOnSqlite.openPlace();
  const app = await place.open(promiseOnSqlite.sdk);
  onTestFinished(() => app[Symbol.asyncDispose]());
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());
  const first = await browser.newContext();
  const second = mode === "offline tabs" ? first : await browser.newContext();
  await startTogether(app.url, [await first.newPage(), await second.newPage()], 40, mode);
  await app.kill();
  await place.settle();
  const entries = readEntries(await place.readLog(app.folder));

  const creates = entries.flatMap(({ kind }) =>
    kind.case === "edit"
      ? kind.value.changes.filter(({ kind: change }) => change.case === "created")
      : [],
  );

  expect(creates).toHaveLength(40);
});
