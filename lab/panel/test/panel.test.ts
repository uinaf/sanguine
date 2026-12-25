import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { once } from "node:events";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";

import { decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";
import { instance, object, parse } from "valibot";
import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";

import { withEdit } from "../../../packages/core/test/words.ts";
import { eventually, type Scene, withPanel } from "./scene.ts";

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

test("a saved edit that the file lost or changed raises the alarm", { timeout: limitMs }, () =>
  withPanel(async (scene) => {
    const alarm = scene.page.locator("#alarm");

    await scene.opensApp();
    await shows(scene, { "Told “saved”": "1" });
    expect(await alarm.textContent()).toBe("");
    await scene.presses("kill");

    const database = new DatabaseSync(scene.file);
    const write = database.prepare("UPDATE entry SET entry = ?");

    const { entry: stored } = parse(
      object({ entry: instance(Uint8Array) }),
      database.prepare("SELECT entry FROM entry").get(),
    );

    const entry = decodeEntry(stored);

    if (!entry.ok) {
      throw new Error("nobody can read the entry of the file");
    }

    const other = encodeEntry(withEdit(entry.value, { digest: new Uint8Array(32) }));

    if (!other.ok) {
      throw new Error("nobody can damage the entry of the file");
    }

    const alarms = (text: RegExp): Promise<void> =>
      eventually(async () => {
        expect(await alarm.textContent()).toMatch(text);
      });

    write.run(other.bytes);
    await alarms(
      /^Broken promise: saved-stays-saved\. The file has other content for 1 saved: \S+\/1$/u,
    );
    write.run(stored);
    await alarms(/^$/u);
    database.exec("DELETE FROM entry");
    await alarms(/^Broken promise: saved-stays-saved\. The file misses 1 saved: \S+\/1$/u);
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
  }),
);

test("the link opens the lab in a new tab", { timeout: limitMs }, () =>
  withPanel(async ({ page }) => {
    const opened = page.context().waitForEvent("page");

    await page.getByRole("link", { name: "Open the lab in a new tab" }).click();
    await (await opened).locator("#card").waitFor();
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
