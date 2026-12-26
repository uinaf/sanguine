import { join } from "node:path";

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
