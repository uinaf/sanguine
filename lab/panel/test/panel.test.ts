import { networkInterfaces } from "node:os";
import { once } from "node:events";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";

import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";

import { known } from "../../sim/src/fixed.ts";
import { inWords, toToken } from "../../sim/src/story.ts";
import { broken } from "../../sim/src/verdict.ts";
import { eventually, type Scene, withPanel } from "./scene.ts";

const limitMs = 120_000;

const factOf = ({ page }: Scene, name: string): Promise<string | null> =>
  page.locator(`#facts dt:text-is("${name}") + dd`).textContent();

const shows = (scene: Scene, wanted: Readonly<Record<string, string>>) =>
  eventually(async () => {
    for (const [name, value] of Object.entries(wanted)) {
      expect(await factOf(scene, name), name).toBe(value);
    }
  }).toBe("good");

test("the page shows what the socket and the file hold", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const app = await scene.opensApp();

    await shows(scene, {
      ...{ Server: "up", Network: "good", "Connected tabs": "1" },
      ...{ "Told “saved”": "1", "In the database file": "1", "Sent, no answer yet": "0" },
    });
    await scene.presses("lose-answer");
    await shows(scene, { Network: "loses the next answer" });
    await app.drags();
    await shows(scene, {
      ...{ "Told “saved”": "1", "In the database file": "2" },
      "Sent, no answer yet": "1, of them in the file: 1",
    });
    await scene.presses("kill");
    await shows(scene, { Server: "down", "Connected tabs": "0", "In the database file": "2" });
    await scene.presses("normal");
    await shows(scene, { Server: "up", "Told “saved”": "2", "Sent, no answer yet": "0" });
  }),
);

test("a saved edit that the file lost raises the alarm", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const alarm = scene.page.locator("#alarm");

    await scene.opensApp();
    await shows(scene, { "Told “saved”": "1" });
    expect(await alarm.textContent()).toBe("");
    await scene.presses("kill");

    const database = new DatabaseSync(scene.file);

    database.exec("DELETE FROM entry");
    database.close();
    await eventually(async () => {
      expect(await alarm.textContent()).toMatch(
        /^Broken promise: saved-stays-saved\. The file misses 1 saved: \S+\/1$/u,
      );
    }).toBe("good");
  }),
);

test.each(known)("replays: $name", { timeout: limitMs }, ({ story, what, seen }) =>
  withPanel(async (scene) => {
    const { page } = scene;
    const { promise, expected } = broken(what, seen);

    await page.getByLabel("Token from the simulator").fill(toToken(story));
    await page.getByRole("button", { name: "Replay", exact: true }).click();
    await page.locator("#film").waitFor({ timeout: 60_000 });
    expect(await page.locator("#verdict").textContent()).toBe(`Broken promise: ${promise}`);
    expect(await page.locator("#reason dd").allTextContents()).toEqual([
      expected,
      `${what}. ${seen}`,
    ]);

    const told = await page.locator("#story li").allTextContents();
    const script = [...story.steps.map(inWords), "The bad day is over"];

    expect(told.length).toBeGreaterThan(0);
    expect(told.map((line) => line.replace(/^\S+ s: /u, ""))).toEqual(script.slice(0, told.length));

    const clock = page.locator("#clock");
    const first = await clock.textContent();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    expect(await clock.textContent()).toMatch(/moment 2 of/u);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    expect(await clock.textContent()).toBe(first);
    await page.getByLabel("Speed").selectOption("100");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await eventually(async () => {
      expect(await clock.textContent()).toMatch(/moment (?<last>\d+) of \k<last>\./u);
    }).toBe("good");
  }),
);

test("shows what each person saw at the end", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const stale = known.find(({ what }) => what === "canvases differ");

    if (stale === undefined) {
      throw new Error("the simulator lists no story in which two pages differ");
    }

    const { page } = scene;

    await scene.types("replay", toToken(stale.story));
    await page.locator("#film").waitFor({ timeout: 60_000 });
    await page.getByLabel("Moment").press("End");

    const [ann, bo] = await page.locator(".person").allTextContents();

    expect(ann).toBe("AnnLive");
    expect(bo).toContain("card 2 (mark: edit 1, place: edit 1)");
  }),
);

test("a story that keeps every promise says so", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const story = {
      ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 1000 },
      steps: [],
    };

    expect(await scene.types("replay", toToken(story))).toContain("Every promise was kept");
    await expect(scene.types("replay", "sim1_broken")).rejects.toThrow(
      "this token does not hold a story",
    );
  }),
);

test("a text message reaches the server, which hangs up", { timeout: limitMs }, () =>
  withPanel(async ({ panel, port }) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/canvas`, {
      origin: `http://127.0.0.1:${port}`,
    });

    await once(socket, "open");
    socket.send("hello");
    await once(socket, "close");
    expect((await panel.sight()).server).toBe("up");
  }),
);

test("answers only this machine and its own page", { timeout: limitMs }, () =>
  withPanel(async ({ port, isServerUp }) => {
    const ask = (host: string, headers: Record<string, string>) =>
      new Promise<number | string>((resolve) => {
        const asked = request(
          { host, port, method: "POST", path: "/panel/do/kill", headers, timeout: 3000 },
          ({ statusCode }) => {
            resolve(statusCode ?? 0);
          },
        );

        asked.on("error", () => {
          resolve("no answer");
        });
        asked.on("timeout", () => {
          asked.destroy();
        });
        asked.end();
      });

    expect(await ask("127.0.0.1", { origin: "http://example.com" })).toBe(403);
    expect(await ask("127.0.0.1", { host: `example.com:${port}` })).toBe(403);

    const outside = Object.values(networkInterfaces())
      .flatMap((addresses = []) => addresses)
      .filter(({ internal, family }) => !internal && family === "IPv4");

    for (const { address } of outside) {
      expect(await ask(address, { host: `127.0.0.1:${port}` })).toBe("no answer");
    }

    const stranger = new WebSocket(`ws://127.0.0.1:${port}/canvas`, {
      origin: "http://example.com",
    });

    expect(
      await new Promise((resolve) => {
        stranger.on("open", () => {
          resolve("open");
        });
        stranger.on("error", () => {
          resolve("refused");
        });
      }),
    ).toBe("refused");
    expect(await isServerUp()).toBe(true);
    expect(await ask("127.0.0.1", {})).toBe(200);
    expect(await isServerUp()).toBe(false);
  }),
);
