import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { openLocalServer } from "@sanguine.build/server/inside";
import { expect, onTestFinished, test } from "vite-plus/test";

import { hasSmallVolumes, openSmallVolume } from "../../../packages/testing/src/volume.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { page } from "../page.ts";
import { Plan } from "../plan.ts";
import { planner } from "../planner.ts";
import { lookFor, tabOf } from "./stage.ts";

const words =
  "Saving. The server has no space left. Your changes are kept on this device and are saved when there is space";

const hangsUpMs = 12_000;

test.skipIf(!hasSmallVolumes)(
  "a page says that the server has no space, stays connected, and is saved once there is space",
  async () => {
    const volume = openSmallVolume(128);

    onTestFinished(() => {
      volume[Symbol.dispose]();
    });

    const told: Array<string> = [];

    const server = await openLocalServer({
      ...{ canvases: [Plan], agents: [planner], page, port: 0, people: [{ name: "Ann" }] },
      file: join(volume.folder, "canvas.db"),
      report: (problem) => {
        told.push(String("error" in problem ? problem.error : problem));
      },
      note: (line) => {
        told.push(line);
      },
    });

    onTestFinished(() => server[Symbol.asyncDispose]());

    const browser = await launchBrowser();

    onTestFinished(() => browser.close());

    const [ann = expect.fail(), other = expect.fail()] = await Promise.all(
      [1, 2].map(async () => {
        const tab = await browser.newPage();
        const actions = await tabOf(tab);

        await tab.goto(server.people[0]?.url ?? "");

        return actions;
      }),
    );

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    await volume.fill();

    let week = 10;

    while ((await ann.status()) !== words && week < 500) {
      week += 1;
      await ann.sets("Choose the date", 10 + (week % 10));
      await sleep(100);
    }

    const since = performance.now();
    const seen = new Set<string>();

    while (performance.now() - since < hangsUpMs) {
      seen.add(await ann.status());
      await sleep(50);
    }

    const isConnected = (status: string) => ["Saved", "Saving", words].includes(status);

    expect(seen).toContain(words);
    expect([...seen].filter((status) => !isConnected(status))).toEqual([]);
    expect(await other.status()).toBe("Saved");

    const mine = (await ann.weeks())["Choose the date"];

    volume.makeSpace();
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    expect(
      await lookFor(async () => String((await other.weeks())["Choose the date"]), `${mine}`),
    ).toBe(`${mine}`);
    expect(ann.loads()).toBe(1);
    expect(
      told.filter((line) => line.includes("Nothing is saved") || line.includes("again")),
    ).toHaveLength(2);
  },
);
