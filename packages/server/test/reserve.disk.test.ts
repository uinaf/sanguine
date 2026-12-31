import { statfsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vite-plus/test";

import { hasSmallVolumes, openSmallVolume } from "../../testing/src/volume.ts";
import { addTask, freePort, isSaved, openTab, said, sees, startApp, titles } from "./harness.ts";

const megabytes = 128;
const mib = 1024 * 1024;

const closesMs = Number(process.env["FULL_FOR_MS"] ?? 60_000);

const freeIn = (folder: string): number => {
  const { bavail, bsize } = statfsSync(folder);

  return (bavail * bsize) / mib;
};

test.skipIf(!hasSmallVolumes)(
  "a server stops saving before the disk is full, so the canvas stays open and new pages can read it",
  { timeout: 200_000 },
  async () => {
    const volume = openSmallVolume(megabytes);

    onTestFinished(() => {
      volume[Symbol.dispose]();
    });

    const port = await freePort();
    const app = startApp(volume.folder, String(port), join(volume.folder, "canvas.db"));

    await app.ready;
    await sees(() => said(app, "MiB left. Below 32 MiB nothing is saved until there is space."), 1);

    const [ann, reader] = [await openTab(port), await openTab(port)];
    const both = () => [ann.picture().connection, reader.picture().connection];

    await sees(both, ["live", "live"]);
    await addTask(ann, "one");
    await sees(() => titles(reader), ["one"]);
    await volume.fill(24 * mib);
    expect(freeIn(volume.folder), "enough for claims, and too little to save").toBeGreaterThan(16);
    await addTask(ann, "two");
    await sees(() => ann.picture().whyLate, "storage_full");

    const since = performance.now();

    while (performance.now() - since < closesMs) {
      expect([...both(), ann.picture().whyLate]).toEqual(["live", "live", "storage_full"]);
      await sleep(50);
    }

    const late = await openTab(port);

    await sees(() => titles(late), ["one"]);
    expect([isSaved(ann), said(app, "There is too little space on the disk.")]).toEqual([false, 1]);
    volume.makeSpace();
    await sees(() => titles(late).toSorted(), ["one", "two"]);
    expect([said(app, "There is space again."), said(app, "MiB left")]).toEqual([1, 1]);
  },
);
