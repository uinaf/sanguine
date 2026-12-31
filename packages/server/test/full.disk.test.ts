import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vite-plus/test";

import { hasSmallVolumes, openSmallVolume } from "../../testing/src/volume.ts";
import { openStorage } from "../src/storage.ts";
import {
  addTask,
  ask,
  deadlineMs,
  freePort,
  isSaved,
  newFolder,
  openTab,
  said,
  sees,
  start,
  startApp,
  titles,
} from "./harness.ts";

const weeksOf = (tab: Awaited<ReturnType<typeof openTab>>): Array<number> =>
  [...tab.picture().objects.values()].flatMap(({ fields }) =>
    fields.flatMap(({ name, value: { kind } }) =>
      name === "week" && kind.case === "whole" ? [kind.value] : [],
    ),
  );

const press = (port: number, name: string) =>
  ask({
    ...{ port, method: "POST", path: `/sanguine/agents/${encodeURIComponent(name)}` },
    origin: `http://localhost:${port}`,
  });

const megabytes = 128;
const mib = 1024 * 1024;

const large = Array.from({ length: 12 }, (_, index) => `large ${index}`);

test.skipIf(!hasSmallVolumes)(
  "after a crash the server starts on a full disk, and everything is saved once there is space",
  async () => {
    const volume = openSmallVolume(megabytes);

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
    await Promise.all(large.map((id) => addTask(tab, id, "x".repeat(30_000))));

    const second = startApp(folder, String(port), file);

    const isReady = second.ready.then(() => "it starts");

    expect(await Promise.race([isReady, second.ended])).toBe("it starts");
    await sees(() => said(second, "There is too little space on the disk."), 1);
    await sleep(5000);
    expect(
      said(second, "MiB left, so nothing is saved. Delete something or make the disk larger"),
    ).toBe(1);
    expect([
      said(second, "There is too little space on the disk."),
      second.texts.problems.split("\n").length,
    ]).toEqual([1, 3]);
    volume.makeSpace();
    await sees(() => isSaved(tab), true);

    const other = await openTab(port);

    await sees(() => titles(other).filter((title) => title.length === 30_000).length, large.length);
    expect(titles(other)).toContain("one");
    expect(said(second, "There is space again.")).toBe(1);
  },
);

test.skipIf(!hasSmallVolumes)(
  "the operator hears once that the disk is full, and once that saving goes on",
  async () => {
    const volume = openSmallVolume(megabytes);

    onTestFinished(() => {
      volume[Symbol.dispose]();
    });

    const port = await freePort();
    const app = startApp(volume.folder, String(port), join(volume.folder, "canvas.db"));

    await app.ready;

    const tab = await openTab(port);

    await sees(() => tab.picture().connection, "live");
    await volume.fill();
    await Promise.all(large.map((id) => addTask(tab, id, "x".repeat(30_000))));
    await sees(() => said(app, "There is too little space on the disk."), 1);
    await sees(() => tab.picture().whyLate, "storage_full");
    await sleep(3000);
    expect(said(app, "There is too little space on the disk"), "after many tries").toBe(1);
    expect([isSaved(tab), said(app, "There is space again")]).toEqual([false, 0]);
    volume.makeSpace();
    await sees(() => isSaved(tab), true);
    await sees(() => said(app, "There is space again. Saving goes on."), 1);
    expect(said(app, "There is too little space on the disk")).toBe(1);
  },
);

test.skipIf(!hasSmallVolumes)(
  "a run that a full disk stopped is still open after a kill, with all that was saved, and a person undoes it",
  async () => {
    const volume = openSmallVolume(megabytes);

    onTestFinished(() => {
      volume[Symbol.dispose]();
    });

    const startAgents = async () => {
      const port = await freePort();
      const app = start("agents.ts", volume.folder, [String(port)]);

      await app.ready;

      return { app, port, tab: await openTab(port, "weeks") };
    };

    const first = await startAgents();
    const moved = ({ tab }: typeof first) => weeksOf(tab).filter((week) => week === 2).length;

    await press(first.port, "Maker");
    await sees(() => weeksOf(first.tab).length, 30);
    await press(first.port, "Pretend planner");
    await expect.poll(() => moved(first), { timeout: deadlineMs }).toBeGreaterThan(3);
    await volume.fill();
    await sees(() => said(first.app, "There is too little space on the disk."), 1);

    const saved = moved(first);

    expect(saved, "the disk was full before the end").toBeLessThan(30);
    first.app.kill("SIGKILL");
    await first.app.ended;
    volume.makeSpace();

    const second = await startAgents();

    await sees(() => second.tab.picture().runs.map(({ state }) => state.case), ["open", "ended"]);
    await sleep(2000);
    expect(moved(second), "nothing comes later").toBe(saved);

    const run = second.tab.picture().runs[0]?.number ?? 0;

    await second.tab.add({ kind: "undo", target: run });
    await sees(() => moved(second), 0);
    expect(second.tab.picture().runs[0]?.state).toMatchObject({ case: "undone", back: saved });
  },
);

test.skipIf(!hasSmallVolumes)(
  "a file that is a link to another disk counts the space of that disk",
  async () => {
    using volume = openSmallVolume();

    const link = join(newFolder(), "canvas.db");

    writeFileSync(join(volume.folder, "canvas.db"), "");
    symlinkSync(join(volume.folder, "canvas.db"), link);

    await using storage = await openStorage({ file: link }, () => {});

    const { sizeBytes, freeBytes } = storage.askDisk();

    expect(Math.max(sizeBytes, freeBytes)).toBeLessThan(32 * mib);
  },
);
