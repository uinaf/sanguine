import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { dirname } from "node:path";
import { once } from "node:events";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";

import { decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";
import { instance, object, parse } from "valibot";
import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";

import { known } from "../../sim/src/fixed.ts";
import { inWords, toToken } from "../../sim/src/story.ts";
import { thisCheckout } from "../../../tools/checkout.ts";
import { commands } from "../src/commands.ts";
import { openPanel } from "../src/panel.ts";
import { Film, Sight } from "../src/schemas.ts";
import { eventually, type Scene, withPanel } from "./scene.ts";
import { busy, refused } from "./stories.ts";

const limitMs = 120_000;

const lockForAMoment = `
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(process.argv[1], { timeout: 5000 });
  database.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
  console.log("locked");
  setTimeout(() => database.close(), 1000);
`;

const factOf = ({ page }: Scene, name: string): Promise<string | null> =>
  page.locator(`#facts dt:text-is("${name}") + dd`).textContent();

const shows = (scene: Scene, wanted: Readonly<Record<string, string>>) =>
  eventually(async () => {
    for (const [name, value] of Object.entries(wanted)) {
      expect(await factOf(scene, name), name).toBe(value);
    }
  });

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
    });
  }),
);

test(
  "a saved edit that the file holds with other content raises the alarm",
  { timeout: limitMs },
  () =>
    withPanel(async (scene) => {
      const alarm = scene.page.locator("#alarm");
      const app = await scene.opensApp();

      await shows(scene, { "Told “saved”": "1" });
      await app.drags();
      await shows(scene, { "Told “saved”": "2", "In the database file": "2" });
      await scene.presses("kill");

      const database = new DatabaseSync(scene.file);

      const { entry: stored } = parse(
        object({ entry: instance(Uint8Array) }),
        database.prepare("SELECT entry FROM entry WHERE canvas = 'lab' AND position = 2").get(),
      );

      const write = (bytes: Uint8Array): void => {
        database
          .prepare("UPDATE entry SET entry = ? WHERE canvas = 'lab' AND position = 2")
          .run(bytes);
      };

      const entry = decodeEntry(stored);

      if (!entry.ok) {
        throw new Error("the file holds an entry that nobody can read");
      }

      const { changes } = entry.value;

      for (const damage of [
        { digest: new Uint8Array(32) },
        { changes: [...changes, ...changes] },
      ]) {
        const other = encodeEntry({ ...entry.value, ...damage });

        if (!other.ok) {
          throw new Error("the schema refuses the damaged entry");
        }

        write(other.bytes);
        await eventually(async () => {
          expect(await alarm.textContent()).toMatch(
            /^Broken promise: saved-stays-saved\. The file has other content for 1 saved: \S+\/2$/u,
          );
        });
        write(stored);
        await eventually(async () => {
          expect(await alarm.textContent()).toBe("");
        });
      }

      database.close();
    }),
);

test("waits while another process repairs the file", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    await scene.opensApp();
    await shows(scene, { "In the database file": "1" });
    await scene.presses("kill");

    const repair = spawn(process.execPath, ["-e", lockForAMoment, scene.file], {
      stdio: ["ignore", "pipe", "inherit"],
    });

    const ended = once(repair, "exit");

    await once(repair.stdout, "data");
    expect((await scene.panel.sight()).facts.inFile).toBe(1);
    expect(await ended).toEqual([0, null]);
  }),
);

const kept = "Every promise was kept";

const replayed = [
  { name: "a busy day", story: busy, seen: [], title: kept },
  ...known.map((each) => ({ ...each, title: expect.stringMatching(/^Broken promise: /u) })),
];

test.concurrent.each(replayed)("replays: $name", { timeout: limitMs }, ({ story, seen, title }) =>
  withPanel(async (scene) => {
    const { page } = scene;

    await page.getByLabel("Token from the simulator").fill(toToken(story));
    await page.getByRole("button", { name: "Replay", exact: true }).click();
    await page.locator("#film").waitFor({ timeout: 60_000 });
    expect(await page.locator("#verdict").textContent()).toEqual(title);
    expect(await page.locator('#reason dt:text-is("Seen") + dd').allTextContents()).toEqual(seen);
    expect(await page.locator('#reason dt:text-is("Expected")').count()).toBe(seen.length);

    const told = await page.locator("#story li").allTextContents();
    const script = [...story.steps.map(inWords), "The bad day is over"];

    expect(told.map((line) => line.replace(/^\S+ s: /u, ""))).toEqual(script);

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
    });
  }),
);

test("the page recovers when the panel answers again", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const { page } = scene;

    await page.route("**/panel/sight", (route) => route.abort());
    await eventually(async () => {
      expect(await factOf(scene, "Panel")).toMatch(/^it does not answer/u);
    });
    await page.unroute("**/panel/sight");
    await shows(scene, { Server: "up" });
    expect(await page.locator("#problem").textContent()).toBe("");

    await page.route("**/panel/film", (route) => route.abort(), { times: 1 });
    await scene.types("replay", toToken(busy));
    await page.locator("#film").waitFor({ timeout: 60_000 });

    let asked = 0;

    await page.route("**/panel/film", async (route) => {
      asked += 1;
      await route.abort();
    });
    await page.route("**/panel/sight", async (route) => {
      const response = await route.fetch();
      const sight = parse(Sight, await response.json());

      await route.fulfill({ response, json: { ...sight, film: null, connections: 99 } });
    });
    await shows(scene, { "Connected tabs": "99" });
    await page.waitForResponse("**/panel/sight");
    await shows(scene, { "Connected tabs": "99" });
    expect(asked, "requests for a replay that a new panel does not have").toBe(0);
    await page.unroute("**/panel/film");
    await page.unroute("**/panel/sight");

    const { panel, port, file, types } = scene;
    const token = page.getByLabel("Token from the simulator");

    expect(await token.inputValue()).toBe(toToken(busy));
    await panel.close();

    const next = await openPanel({
      ...{ checkout: thisCheckout().id, port, commands },
      storage: dirname(file),
    });

    try {
      await types("replay", toToken(refused));
      await eventually(async () => {
        expect(await token.inputValue(), "the session that the page shows").toBe(toToken(refused));
      });
    } finally {
      await next.close();
    }
  }),
);

test("the replay moves only while it plays", { timeout: limitMs }, () =>
  withPanel(async ({ page, types }) => {
    const press = (name: string) => page.getByRole("button", { name, exact: true }).click();
    const clock = async (): Promise<string> => (await page.locator("#clock").textContent()) ?? "";

    const momentNow = async (): Promise<number> =>
      Number(/moment (?<at>\d+) of/u.exec(await clock())?.groups?.["at"]);

    const secondsNow = async (): Promise<number> => Number.parseFloat(await clock());

    const goesOn = async (): Promise<void> => {
      const from = await momentNow();

      for (let tries = 0; tries < 100 && (await momentNow()) === from; tries += 1) {
        await page.clock.runFor(100);
      }

      expect(await momentNow(), "the moment while it plays").toBeGreaterThan(from);
    };

    const stays = async (): Promise<void> => {
      const from = await clock();

      await page.clock.runFor(3000);
      expect(await clock(), "the moment while it pauses").toBe(from);
    };

    await types("replay", toToken(busy));
    await page.locator("#film").waitFor({ timeout: 60_000 });
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000);
    await stays();

    for (const [name, step, stop] of [
      ["Pause", 0, () => press("Pause")],
      ["Back", -1, () => press("Back")],
      ["Next", 1, () => press("Next")],
      ["Moment", 1, () => page.getByLabel("Moment").press("ArrowRight")],
    ] as const) {
      await press("Play");
      await goesOn();

      const before = await momentNow();

      await stop();
      expect(await momentNow(), `the moment after ${name}`).toBe(before + step);
      expect(await page.locator("#play").textContent(), `after ${name}`).toBe("Play");
      await stays();
    }

    await press("Play");
    await goesOn();

    await page.getByLabel("Moment").press("End");

    const all = await secondsNow();
    const reached: Array<number> = [];

    for (const speed of ["1", "10", "100"]) {
      await page.getByLabel("Speed").selectOption(speed);
      await press("Play");
      expect(await momentNow(), "Play at the end starts again").toBe(1);
      await page.clock.runFor((all * 1000) / 20);
      reached.push(await secondsNow());
      await page.getByLabel("Moment").press("End");
    }

    const [one = Number.NaN, ten = Number.NaN, hundred] = reached;

    expect(one, "seconds at 1×").toBeLessThanOrEqual(all / 20);
    expect(ten, "seconds at 10×").toBeGreaterThan(one);
    expect(ten, "seconds at 10×").toBeLessThan(all);
    expect(hundred, "seconds at 100×").toBe(all);

    const token = toToken(refused);

    await page.getByLabel("Speed").selectOption("1");
    await press("Play");
    await types("replay", token);
    await eventually(async () => {
      await page.clock.runFor(400);
      expect(await page.getByLabel("Token from the simulator").inputValue()).toBe(token);
    });
    expect(await momentNow(), "a new session starts at its first moment").toBe(1);
    await stays();
  }),
);

test("the link opens the lab in a new tab", { timeout: limitMs }, () =>
  withPanel(async ({ page }) => {
    const opened = page.context().waitForEvent("page");

    await page.getByRole("link", { name: "Open the lab in a new tab" }).click();
    await (await opened).locator("#card").waitFor();
  }),
);

test("shows the canvas of each person, also while they differ", { timeout: limitMs }, () =>
  withPanel(async ({ page, types }) => {
    await types("replay", toToken(busy));
    await page.locator("#film").waitFor({ timeout: 60_000 });
    await page.getByLabel("Moment").fill("6");
    expect(await page.locator("#clock").textContent()).toMatch(/^1\.005 s, /u);
    expect(await page.locator(".person").allTextContents()).toEqual([
      "AnnLivecard 1 (mark: edit 1, place: edit 1)edit id-1/1: on the device, not sent",
      "BoLive",
    ]);
    await page.getByLabel("Moment").press("End");

    const cards = "card 1 (mark: edit 2, place: edit 2)card 2 (mark: edit 3, place: edit 3)";

    expect(await page.locator(".person").allTextContents()).toEqual([
      `AnnLive${cards}edit id-1/1: saved as entry 1edit id-1/2: saved as entry 2`,
      `BoLive${cards}edit id-2/1: saved as entry 3`,
    ]);
  }),
);

test("shows a broken promise and what each person saw", { timeout: limitMs }, () =>
  withPanel(async ({ page, types }) => {
    const seen = "canvases differ, missing: Ann sees nothing";
    const expected = "each page shows what the log gives";

    await page.route("**/panel/film", async (route) => {
      const response = await route.fetch();
      const film = parse(Film, await response.json());
      const [first] = film.frames;

      if (first === undefined) {
        throw new Error("the film has no moment");
      }

      const cards = [{ id: "card 2", fields: ["mark: edit 1", "place: edit 1"] }];

      await route.fulfill({
        response,
        json: {
          ...film,
          frames: [
            first,
            {
              ...{ at: 20_000, happened: [], stored: 1 },
              people: [
                { name: "Ann", connection: "live", cards: [], edits: [] },
                { name: "Bo", connection: "hello", cards, edits: ["edit 1: saved as entry 1"] },
              ],
            },
          ],
          verdict: { title: "Broken promise: same-canvas", reasons: [{ expected, seen }] },
        },
      });
    });
    await types("replay", toToken(refused));
    await page.locator("#film").waitFor({ timeout: 60_000 });
    await page.getByLabel("Moment").press("End");
    expect(await page.locator("#verdict").textContent()).toBe("Broken promise: same-canvas");
    expect(await page.locator("#reason > *").allTextContents()).toEqual([
      ...["Expected", expected],
      ...["Seen", seen],
    ]);
    expect(await page.locator(".person").allTextContents()).toEqual([
      "AnnLive",
      "BoConnectingcard 2 (mark: edit 1, place: edit 1)edit 1: saved as entry 1",
    ]);
  }),
);

test("shows what happened to each edit of the list", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const { page } = scene;

    await scene.types("replay", toToken(refused));
    await page.locator("#film").waitFor({ timeout: 60_000 });

    const lines = new Set<string>();
    const last = Number(await page.getByLabel("Moment").getAttribute("max"));

    for (let moment = 0; moment <= last; moment += 1) {
      for (const line of await page.locator(".person li").allTextContents()) {
        lines.add(line.replace(/^edit \S+: /u, ""));
      }

      await page.getByRole("button", { name: "Next", exact: true }).click();
    }

    expect([...lines]).toEqual(
      expect.arrayContaining([
        "the device does not have it yet",
        "sent, no answer yet",
        "refused: objectMissing. The person decides",
      ]),
    );
  }),
);

test("a story that keeps every promise says so", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const story = {
      ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 1000 },
      steps: [],
    };

    expect(await scene.types("replay", toToken(story))).toContain(kept);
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
