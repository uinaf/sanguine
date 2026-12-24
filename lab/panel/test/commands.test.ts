import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, test } from "vite-plus/test";

import { commands, slowMs } from "../src/commands.ts";
import { type App, eventually, type Scene, withPanel } from "./scene.ts";

const limitMs = 120_000;
const quietMs = 3000;

type Act = () => Promise<void>;

const times = ({ heard }: App, what: string): number =>
  heard.filter((each) => each.what === what).length;

const lastAt = ({ heard }: App, what: string): number =>
  heard.findLast((each) => each.what === what)?.at ?? Number.NaN;

async function opensLive(scene: Scene): Promise<App> {
  const app = await scene.opensApp();

  await app.shows("Nothing to save");
  await eventually(() => {
    expect(scene.entries(), "entries after the first card").toBe(1);
  }).toBe("good");
  await eventually(() => {
    expect(times(app, "got answer"), "answers after the first card").toBe(1);
  }).toBe("good");

  return app;
}

/** What each command must do, measured at the browser's socket, the server or the file. */
const scenarios: Readonly<Record<string, (scene: Scene, act: Act) => Promise<void>>> = {
  kill: async (scene, act) => {
    const app = await opensLive(scene);

    await act();
    expect(await scene.isServerUp(), "the server answers").toBe(false);
    await eventually(() => {
      expect(times(app, "closed"), "closed sockets").toBeGreaterThan(0);
    }).toBe("good");
    expect(scene.entries()).toBe(1);
  },
  start: async (scene, act) => {
    const app = await opensLive(scene);

    await scene.types("kill");
    await app.shows("Nothing to save. No connection");
    await act();
    expect(await scene.isServerUp(), "the server answers").toBe(true);
    await app.drags();
    await app.shows("Saved");
    expect(scene.entries()).toBe(2);
  },
  slow: async (scene, act) => {
    const app = await opensLive(scene);

    await act();
    await app.drags();
    await eventually(() => {
      expect(times(app, "got answer"), "answers").toBe(2);
    }).toBe("good");
    expect(
      lastAt(app, "got answer") - lastAt(app, "sent edit"),
      "milliseconds to the answer",
    ).toBeGreaterThanOrEqual(2 * slowMs - 50);
  },
  "lose-edit": async (scene, act) => {
    const app = await opensLive(scene);

    await act();
    await app.drags();
    await eventually(() => {
      expect(times(app, "sent edit"), "edits that the browser sent").toBe(2);
    }).toBe("good");
    await sleep(quietMs);
    expect(scene.entries(), "entries while the edit is lost").toBe(1);
    await app.shows("Saved");
    expect(scene.entries()).toBe(2);
  },
  "lose-answer": async (scene, act) => {
    const app = await opensLive(scene);

    await act();
    await app.drags();
    await eventually(() => {
      expect(scene.entries(), "entries").toBe(2);
    }).toBe("good");
    await sleep(quietMs);
    expect(times(app, "got answer"), "answers that the browser got").toBe(1);
    await app.shows("Saving");
    await app.shows("Saved");
    expect(scene.entries()).toBe(2);
  },
  cut: async (scene, act) => {
    const app = await opensLive(scene);

    await act();
    await eventually(() => {
      expect(times(app, "closed"), "closed sockets").toBe(1);
      expect(times(app, "got welcome"), "welcomes").toBe(2);
    }).toBe("good");
    expect(await scene.isServerUp()).toBe(true);
  },
  offline: async (scene, act) => {
    const app = await opensLive(scene);

    await act();
    await eventually(() => {
      expect(times(app, "closed"), "closed sockets").toBeGreaterThan(0);
    }).toBe("good");
    await app.drags();
    await sleep(quietMs);
    expect(times(app, "got welcome"), "welcomes while offline").toBe(1);
    expect(scene.entries(), "entries while offline").toBe(1);
    expect((await scene.panel.sight()).server).toBe("up");
  },
  normal: async (scene, act) => {
    const app = await opensLive(scene);

    for (const name of ["slow", "offline", "kill"]) {
      await scene.types(name);
    }

    await app.drags();
    await act();
    await app.shows("Saved");
    expect(scene.entries()).toBe(2);
    await app.drags();
    await eventually(() => {
      expect(scene.entries()).toBe(3);
    }).toBe("good");
    await eventually(() => {
      expect(lastAt(app, "got answer"), "the last answer").toBeGreaterThan(
        lastAt(app, "sent edit"),
      );
    }).toBe("good");
    expect(
      lastAt(app, "got answer") - lastAt(app, "sent edit"),
      "milliseconds to the answer",
    ).toBeLessThan(slowMs);
  },
};

const whenDead: Readonly<Record<string, string>> = {
  kill: "the server answers",
  start: "the server answers",
  slow: "milliseconds to the answer",
  "lose-edit": "entries while the edit is lost",
  "lose-answer": "answers that the browser got",
  cut: "closed sockets",
  offline: "closed sockets",
  normal: "the status",
};

test("each command has a scenario", () => {
  const names = commands.map(({ name }) => name);

  expect(Object.keys(scenarios)).toEqual(names);
  expect(Object.keys(whenDead)).toEqual(names);
});

describe.each(Object.entries(scenarios))("%s", (name, play) => {
  test("works from the page", { timeout: limitMs }, () =>
    withPanel((scene) => play(scene, () => scene.presses(name))),
  );

  test("works from a command", { timeout: limitMs }, () =>
    withPanel((scene) =>
      play(scene, async () => {
        await scene.types(name);
      }),
    ),
  );

  test("is noticed when it does nothing", { timeout: limitMs }, async () => {
    const dead = commands.map((command) =>
      command.name === name ? { ...command, run: () => {} } : command,
    );

    await expect(
      withPanel((scene) => play(scene, () => scene.presses(name)), dead),
    ).rejects.toThrow(whenDead[name]);
  });
});
