import { createHash } from "node:crypto";

import type { Page } from "@sanguine.build/client/page";
import { CoreTrapped, settledIn } from "@sanguine.build/core";

import { hex } from "./books.ts";
import { memoryBrowser, shippedBrowser } from "./browser.ts";
import { chainOf, sayError } from "./errors.ts";
import { type Judge, newJudge } from "./judge.ts";
import { openNetwork } from "./network.ts";
import { newServer, Planted, type Server } from "./server.ts";
import { newRun } from "./stage.ts";
import { openMemory, openSqlite } from "./storage.ts";
import { newProfile, type Profile } from "./profile.ts";
import { canvasesOf, canvasOf, nameOfCanvas, senderOf, type Step, type Story } from "./story.ts";
import { newTab, type Tab } from "./tab.ts";
import type { Trouble } from "./verdict.ts";
import { memoryWires, socketWires } from "./wire.ts";

const repair = (server: number): Extract<Step, { do: "kill" }> => ({
  ...{ do: "kill", at: 0, server, when: "now", down: 500, vanishes: false, gently: false },
});

const patienceMs = 600_000;

const restMs = 30_000;

const liveMs = 60_000;

const mostEvents = 100_000;

export type Options = {
  readonly module: WebAssembly.Module;
  readonly counts?: Map<string, number>;
  readonly keepLines?: boolean;
  /** Real SQLite, a real socket and the device of a browser in place of the fakes. */
  readonly real?: boolean;
  /** Go on after a forbidden call and after a problem that the product reported. */
  readonly lenient?: boolean;
  readonly onStart?: ((story: Story) => void) | undefined;
  /** After each event. It only looks, so the run stays the same. */
  readonly onLook?: (now: Look) => void;
};

export type Look = {
  readonly at: number;
  readonly tabs: ReadonlyMap<number, Tab>;
  readonly stored: number;
};

export type Result = {
  readonly troubles: ReadonlyArray<Trouble>;
  readonly digest: string;
  readonly lines: ReadonlyArray<string>;
  readonly events: number;
  /** What only a lenient run goes on after. */
  readonly noted: number;
};

const placeOf = (error: Error): string =>
  /at .*?(?<place>[\w-]+\/[\w-]+\.ts:\d+)/u.exec(chainOf(error).at(-1)?.stack ?? "")?.groups?.[
    "place"
  ] ?? "somewhere";

const isPlanted = ({ name, message }: Error): boolean =>
  name === Planted.name || (name === CoreTrapped.name && message === "planted");

const sha256 = (content: Uint8Array): Uint8Array =>
  new Uint8Array(createHash("sha256").update(content).digest());

export async function runStory(story: Story, options: Options): Promise<Result> {
  const {
    module,
    counts = new Map<string, number>(),
    keepLines = false,
    real = false,
    lenient = false,
  } = options;

  options.onStart?.(story);

  const run = newRun(story, counts, { keepLines, isLenient: lenient });
  const { stage } = run;
  const canvases = canvasesOf(story);
  const disk = real ? openSqlite(stage.now) : openMemory(canvases, stage.now);
  const wires = real ? await socketWires() : memoryWires();
  const tabs = new Map<number, Tab>();
  const profiles = new Map<number, Profile>();
  const servers = new Map<number, Server>();
  const routes = new Map<number, number>();
  const damaged = new Set<string>();
  const unreadable = new Set<string>();
  let ids = 0;
  let marks = 0;

  const homes = new Map(canvases.map((canvas) => [canvas, new Map<number, Tab>()]));

  const judges = new Map(
    [...homes].map(([canvas, here]) => [
      canvas,
      newJudge({
        ...{ stage, canvas, tabs: here, read: (after) => disk.read(canvas, after) },
        isPlanted: (error) => chainOf(error).some(isPlanted),
      }),
    ]),
  );

  const judgeOf = (canvas: string): Judge => {
    const judge = judges.get(canvas);

    if (judge === undefined) {
      throw new Error(`the story has no canvas "${canvas}"`);
    }

    return judge;
  };

  const judgeFor = (tab: number): Judge => judgeOf(canvasOf(story, tab));

  const network = openNetwork(stage, wires, {
    left: (mail) => {
      judgeFor(mail.tab).left(mail);
    },
    leavesPage: (mail) => {
      judgeFor(mail.tab).leavesPage(mail);
    },
    arrives: (mail) => {
      judgeFor(mail.tab).arrives(mail);
    },
    isTold: (mail) => {
      judgeFor(mail.tab).hears(mail);
    },
    ends: (tab, who) => {
      judgeFor(tab).losesHolds(tab, who);
    },
  });

  for (let number = 1; number <= story.servers; number += 1) {
    servers.set(
      number,
      newServer(number, {
        ...{
          stage,
          disk,
          judges,
          judgeOf,
          module,
          digest: sha256,
          lost: network.loseServer,
          damaged,
          unreadable,
        },
        newId: () => `id-${(ids += 1)}`,
        newMark: () => new Uint8Array(new BigUint64Array([BigInt((marks += 1))]).buffer),
      }),
    );
  }

  for (let number = 1; number <= story.tabs; number += 1) {
    const canvas = canvasOf(story, number);

    const judge = judgeOf(canvas);

    const profile = newProfile(number, {
      ...{ stage, judge },
      browser: real ? shippedBrowser() : memoryBrowser(),
    });

    const tab = newTab(number, {
      ...{ stage, network, judge, profile, module, digest: sha256 },
      addressFor: (asked) => servers.get(routes.get(asked) ?? 1)?.address(canvas),
    });

    tabs.set(number, tab);
    profiles.set(number, profile);
    homes.get(canvas)?.set(number, tab);
    stage.after(0, `${tab.name} opens the page`, tab.open);
  }

  function act(step: Step): void {
    switch (step.do) {
      case "edit":
        tabs.get(step.tab)?.edit(step.act, step.card, step.id);
        break;
      case "run":
        tabs.get(step.tab)?.changeRun(step.how, tabs.get(step.of)?.run() ?? 0, step.id);
        break;
      case "cut":
        network.cut(step.tab, step.how);
        break;
      case "message":
        network.tamper(step.tab, step.way, step.how);
        break;
      case "slow":
        network.slow(step.tab, step.ms, stage.now() + step.lasts);
        break;
      case "slow clock":
        tabs.get(step.tab)?.slowClock(step.percent);
        break;
      case "stall":
        network.stall(step.tab, step.way, step.lasts);
        break;
      case "hold":
        tabs.get(step.tab)?.hold(step);
        break;
      case "kill":
        servers.get(step.server)?.kill(step);
        break;
      case "journal":
        servers.get(step.server)?.trouble(step.how, step.times);
        break;
      case "outage":
        servers.get(step.server)?.cutOff(step.lasts);
        break;
      case "still":
        servers.get(step.server)?.standStill(step.lasts);
        break;
      case "route":
        routes.set(step.tab, step.server);
        break;
      case "visit":
        servers.get(step.server)?.visit(nameOfCanvas(step.canvas));
        break;
      case "trap":
        servers.get(step.server)?.trap(step.how);
        break;
      case "unreadable": {
        const canvas = nameOfCanvas(step.canvas);
        const log = canvases.includes(canvas) ? disk.read(canvas, 0) : [];
        const last = log.flatMap((entry) => settledIn(entry) ?? []).at(-1);

        if (last !== undefined) {
          unreadable.add(hex(last.digest));
        }

        break;
      }

      case "damage": {
        const canvas = nameOfCanvas(step.canvas);
        const met = canvases.includes(canvas) ? disk.damage(canvas, step.which, step.how) : 0;

        if (met > 0) {
          damaged.add(canvas);
          stage.saw(`snapshot damaged: ${step.how}`);
          stage.saw(met > 1 ? "all snapshots damaged" : "one snapshot damaged");
        }

        break;
      }

      case "close": {
        const tab = tabs.get(step.tab);

        tab?.close(step.crashes, step.forGood);

        if (tab !== undefined) {
          stage.after(step.lasts, `${tab.name} opens the page again`, tab.open);
        }

        break;
      }

      case "old copy":
        tabs.get(step.tab)?.goBackLater(step.lasts);
        break;
      case "decide":
        tabs.get(step.tab)?.decide(step.how, step.item, step.id);
        break;
      case "silence":
        network.silence(step.tab);
        break;
      case "device":
        profiles.get(step.tab)?.slowDown(step.ms, stage.now() + step.lasts);
        break;
      case "page core":
        tabs.get(step.tab)?.stopCore();
        break;
      case "moment":
        tabs.get(step.tab)?.arm(step);
        break;
      case "full":
        profiles.get(step.tab)?.fill(step.times, step.stays);
        break;
    }
  }

  const isLiveOn = (number: number): boolean =>
    tabs.get(number)?.page()?.picture().connection === "live";

  let isOver = false;
  const waiting = new Set(tabs.keys());
  const grabbing = new Map<number, { hand: ReturnType<Page["hold"]>; askedAt: number }>();
  const hasHolds = story.steps.some((step) => step.do === "hold");

  for (const step of story.steps) {
    stage.after(step.at, `story: ${step.do}`, () => {
      act(step);
    });
  }

  stage.after(story.lasts, "the bad day is over", () => {
    isOver = true;
    run.calmDown();

    for (const [number, tab] of tabs) {
      routes.set(number, story.last);
      profiles.get(number)?.calmDown();
      tab.calmDown();
      tab.open();
    }

    for (const [number, server] of servers) {
      server.heal();

      if (number !== story.last) {
        server.retire();
      }
    }

    if (unreadable.size > 0) {
      unreadable.clear();
      servers.get(story.last)?.kill(repair(story.last));
    }

    network.heal();
    network.notice();

    if (story.servers > 1) {
      for (const number of tabs.keys()) {
        network.cut(number, "clean");
      }
    }
  });

  const crash = (error: Error): void => {
    stage.stop("crashed", `${sayError(error)}, thrown ${placeOf(error)}`);
  };

  const unhandled: NodeJS.UnhandledRejectionListener = (cause) => {
    crash(new Error("nobody handles this error", { cause }));
  };

  process.on("unhandledRejection", unhandled);

  try {
    let quietSince: number | undefined;

    while (!run.isStopped() && (await run.step())) {
      for (const tab of tabs.values()) {
        tab.look();
      }

      let stored = 0;

      for (const judge of judges.values()) {
        judge.look();
        stored += judge.stored();
      }

      for (const server of servers.values()) {
        server.look();
      }

      options.onLook?.({ at: stage.now(), tabs, stored });

      if (run.events() > mostEvents) {
        stage.stop("timed out", `the story is not over after ${run.events()} events`);
      }

      if (isOver) {
        network.notice();

        for (const number of waiting) {
          const isLive = isLiveOn(number);
          const isLate = stage.now() > story.lasts + liveMs;

          if (isLate && !isLive) {
            judgeFor(number).mustBeLive(number);
          }

          if (isLive && hasHolds) {
            const hand = tabs.get(number)?.page()?.hold(["card 1"]);

            if (hand !== undefined && senderOf(story, number).agent === undefined) {
              grabbing.set(number, { hand, askedAt: stage.now() });
            }
          }

          if (isLive || isLate) {
            waiting.delete(number);
            profiles.get(number)?.makeRoom();
          }
        }

        for (const [number, { hand, askedAt }] of grabbing) {
          const isGranted = hand.isGranted();

          if (isGranted || stage.now() - askedAt > liveMs) {
            judgeFor(number).mustHold(number, isGranted);
            hand.letGo();
            grabbing.delete(number);
          }
        }

        quietSince = [...judges.values()].every((judge) => judge.isQuiet())
          ? (quietSince ?? stage.now())
          : undefined;

        const isDone =
          grabbing.size === 0 && quietSince !== undefined && stage.now() - quietSince >= restMs;

        if (isDone || stage.now() > story.lasts + patienceMs) {
          break;
        }
      }
    }

    if (!run.isStopped()) {
      for (const judge of judges.values()) {
        judge.finish();
      }
    }
  } catch (cause) {
    crash(new Error("the run stopped", { cause }));
  } finally {
    process.off("unhandledRejection", unhandled);
    disk.close();
    await wires.close();
  }

  return { troubles: run.troubles(), events: run.events(), noted: run.noted(), ...run.end() };
}
