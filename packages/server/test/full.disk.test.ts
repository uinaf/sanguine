import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vite-plus/test";

import { hasSmallVolumes, openSmallVolume } from "../../testing/src/volume.ts";
import { addTask, freePort, isSaved, openTab, sees, startApp, titles } from "./harness.ts";

test.skipIf(!hasSmallVolumes)(
  "after a crash the server starts on a full disk, and everything is saved once there is space",
  async () => {
    const volume = openSmallVolume();

    onTestFinished(() => {
      volume[Symbol.dispose]();
    });

    const { folder } = volume;
    const port = await freePort();
    const file = join(folder, "canvas.db");
    const first = startApp(folder, String(port), file);

    await first.ready;

    const tab = await openTab(port);

    await sees(() => tab.picture().connection, "live");
    await addTask(tab, "one");
    await sees(() => tab.picture().list.length === 1 && isSaved(tab), true);
    first.kill("SIGKILL");
    await first.ended;
    await volume.fill();
    await addTask(tab, "two");

    const second = startApp(folder, String(port), file);

    const isReady = second.ready.then(() => "it starts");

    expect(await Promise.race([isReady, second.ended])).toBe("it starts");
    volume.makeSpace();
    await sees(() => isSaved(tab), true);

    const other = await openTab(port);

    await sees(() => titles(other).toSorted(), ["one", "two"]);
  },
);

test.skipIf(!hasSmallVolumes)(
  "the operator hears once that the disk is full, and once that saving goes on",
  async () => {
    const volume = openSmallVolume();

    onTestFinished(() => {
      volume[Symbol.dispose]();
    });

    const port = await freePort();
    const app = startApp(volume.folder, String(port), join(volume.folder, "canvas.db"));

    await app.ready;

    const tab = await openTab(port);

    const said = (words: string) =>
      `${app.texts.output}${app.texts.problems}`.split(words).length - 1;

    await sees(() => tab.picture().connection, "live");
    await volume.fill();
    await Promise.all(["one", "two", "three"].map((id) => addTask(tab, id, "x".repeat(30_000))));
    await sees(() => said("The disk is full. Nothing is saved until there is space."), 1);
    await sleep(3000);
    expect(said("The disk is full"), "after many tries").toBe(1);
    expect([isSaved(tab), said("There is space again")]).toEqual([false, 0]);
    volume.makeSpace();
    await sees(() => isSaved(tab), true);
    await sees(() => said("There is space again. Saving goes on."), 1);
    expect(said("The disk is full")).toBe(1);
  },
);
