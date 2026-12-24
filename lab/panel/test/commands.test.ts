import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, test } from "vite-plus/test";

import { commands, type Lab, slowMs } from "../src/commands.ts";
import { type App, eventually, type Place, type Scene, withPanel } from "./scene.ts";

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
  });
  await eventually(() => {
    expect(times(app, "got answer"), "answers after the first card").toBe(1);
  });

  return app;
}

async function opensTwo(scene: Scene): Promise<readonly [App, App]> {
  const first = await opensLive(scene);
  const second = await scene.opensApp();

  await second.shows("Nothing to save");

  return [first, second];
}

const allShow = (apps: ReadonlyArray<App>, place: Place): Promise<void> =>
  eventually(async () => {
    for (const { page } of apps) {
      expect(await page.locator("#card").boundingBox(), "the card").toMatchObject(place);
    }
  });

const lastEdit = ({ heard }: App, what: string): number | undefined =>
  heard.findLast((each) => each.what === what)?.edit;

async function movesCard(app: App, apps: ReadonlyArray<App>): Promise<number> {
  const sent = times(app, "sent edit");

  const place = await app.drags();

  await eventually(() => {
    expect(times(app, "sent edit"), "edits that the browser sent").toBeGreaterThan(sent);
    expect(lastAt(app, "got answer"), "the last answer").toBeGreaterThan(lastAt(app, "sent edit"));
    expect(lastEdit(app, "got answer"), "its number").toBe(lastEdit(app, "sent edit"));
  });
  await allShow(apps, place);

  return times(app, "sent edit") - sent;
}

const answerTime = (app: App): number => lastAt(app, "got answer") - lastAt(app, "sent edit");

const scenarios: Readonly<Record<string, (scene: Scene, act: Act) => Promise<void>>> = {
  kill: async (scene, act) => {
    const apps = await opensTwo(scene);

    await act();
    expect(await scene.isServerUp(), "the server answers").toBe(false);
    await eventually(() => {
      for (const app of apps) {
        expect(times(app, "closed"), "closed sockets").toBeGreaterThan(0);
      }
    });
    expect(scene.entries()).toBe(1);
  },
  start: async (scene, act) => {
    const apps = await opensTwo(scene);

    await scene.types("kill");

    for (const app of apps) {
      await app.shows("Nothing to save. No connection");
    }

    await act();
    expect(await scene.isServerUp(), "the server answers").toBe(true);

    for (const app of apps) {
      await movesCard(app, apps);
    }

    expect(scene.entries()).toBe(3);
  },
  slow: async (scene, act) => {
    const apps = await opensTwo(scene);

    await act();

    for (const app of apps) {
      await movesCard(app, apps);
      expect(answerTime(app), "milliseconds to the answer").toBeGreaterThanOrEqual(2 * slowMs - 50);
    }
  },
  "lose-edit": async (scene, act) => {
    const apps = await opensTwo(scene);

    for (const app of apps) {
      const before = scene.entries();
      const sent = times(app, "sent edit");

      await act();

      const place = await app.drags();

      await eventually(() => {
        expect(times(app, "sent edit"), "edits that the browser sent").toBe(sent + 1);
      });
      await sleep(quietMs);
      expect(scene.entries(), "entries while the edit is lost").toBe(before);
      await app.shows("Saved");
      expect(scene.entries()).toBe(before + 1);
      await allShow(apps, place);
    }
  },
  "lose-answer": async (scene, act) => {
    const apps = await opensTwo(scene);

    for (const app of apps) {
      const before = scene.entries();
      const answers = times(app, "got answer");

      await act();

      await app.page.reload();
      await app.shows("Nothing to save");
      await app.page.locator("#card").waitFor();

      const place = await app.drags();

      await eventually(() => {
        expect(scene.entries(), "entries").toBe(before + 1);
      });
      await sleep(quietMs);
      expect(times(app, "got answer"), "answers that the browser got").toBe(answers);
      await app.shows("Saving");
      await app.shows("Saved");
      expect(scene.entries()).toBe(before + 1);
      await eventually(() => {
        const edit = lastEdit(app, "sent edit");
        const about = app.heard.filter((each) => each.edit === edit).map(({ what }) => what);
        const sent = about.filter((what) => what === "sent edit").length;

        expect(about.length - sent, "answers to all but the lost one").toBe(sent - 1);
      });
      await allShow(apps, place);
    }
  },
  cut: async (scene, act) => {
    const apps = await opensTwo(scene);

    await act();
    await eventually(() => {
      for (const app of apps) {
        expect(times(app, "closed"), "closed sockets").toBe(1);
        expect(times(app, "got welcome"), "welcomes").toBe(2);
      }
    });
    expect(await scene.isServerUp()).toBe(true);

    for (const app of apps) {
      await movesCard(app, apps);
    }

    expect(scene.entries()).toBe(3);
  },
  offline: async (scene, act) => {
    const apps = await opensTwo(scene);

    await act();
    await eventually(() => {
      for (const app of apps) {
        expect(times(app, "closed"), "closed sockets").toBeGreaterThan(0);
      }
    });

    for (const app of apps) {
      await app.drags();
      await app.shows("Not saved yet. No connection");
    }

    await sleep(quietMs);

    for (const app of apps) {
      expect(times(app, "got welcome"), "welcomes while offline").toBe(1);
    }

    expect(scene.entries(), "entries while offline").toBe(1);
    expect((await scene.panel.sight()).server).toBe("up");
  },
  normal: async (scene, act) => {
    const apps = await opensTwo(scene);

    for (const name of ["slow", "offline", "kill"]) {
      await scene.types(name);
    }

    for (const app of apps) {
      await app.drags();
    }

    await act();

    for (const app of apps) {
      await app.shows("Saved");
    }

    expect(scene.entries()).toBe(3);

    for (const app of apps) {
      await movesCard(app, apps);
      expect(answerTime(app), "milliseconds to the answer").toBeLessThan(slowMs);
    }

    for (const app of apps) {
      for (const name of ["lose-edit", "lose-answer"]) {
        await scene.types(name);
      }

      await act();
      expect(await movesCard(app, apps), "how often the browser sent the edit").toBe(1);
    }

    expect(scene.entries()).toBe(7);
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

describe.concurrent.each(Object.entries(scenarios))("%s", (name, play) => {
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

test.concurrent.each(["edit", "answer"] as const)(
  "normal is noticed when the next %s still gets lost",
  { timeout: limitMs },
  async (kind) => {
    const { normal: play = () => Promise.resolve() } = scenarios;

    const forgetful = commands.map((command) =>
      command.name === "normal"
        ? {
            ...command,
            run: async (lab: Lab) => {
              const isPending = lab.wire.weather().losses[kind] > 0;

              await command.run(lab);

              if (isPending) {
                lab.wire.loseNext(kind);
              }
            },
          }
        : command,
    );

    await expect(
      withPanel((scene) => play(scene, () => scene.presses("normal")), forgetful),
    ).rejects.toThrow("how often the browser sent the edit");
  },
);
