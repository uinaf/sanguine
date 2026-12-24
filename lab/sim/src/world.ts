import { createHash } from "node:crypto";

import { CoreTrapped } from "@sanguine.build/core";
import { decodeServerMessage } from "@sanguine.build/proto/v1";

import { memoryBrowser, shippedBrowser } from "./browser.ts";
import { chainOf, newJudge, sayError } from "./judge.ts";
import { openNetwork, type PageState } from "./network.ts";
import { canvas, newServer, Planted, type Server } from "./server.ts";
import { newRun } from "./stage.ts";
import { openMemory, openSqlite } from "./storage.ts";
import type { Step, Story } from "./story.ts";
import { newTab, type Tab } from "./tab.ts";
import type { Trouble } from "./verdict.ts";
import { memoryWires, socketWires } from "./wire.ts";

const patienceMs = 600_000;

const restMs = 30_000;

const liveMs = 60_000;

const mostEvents = 100_000;

export type Options = {
  readonly module: WebAssembly.Module;
  readonly counts?: Map<string, number>;
  readonly keepLines?: boolean;
  /** Real SQLite, a real socket and the device of the lab page in place of the fakes. */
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
  const disk = real ? openSqlite(canvas) : openMemory(canvas);
  const wires = real ? await socketWires() : memoryWires();
  const tabs = new Map<number, Tab>();
  const servers = new Map<number, Server>();
  const routes = new Map<number, number>();
  let ids = 0;

  const judge = newJudge({
    ...{ stage, disk, canvas, tabs },
    isExplained: (error, from) =>
      chainOf(error).some(isPlanted) || (from !== undefined && network.excuses(from)),
  });

  const network = openNetwork(stage, wires, {
    ...{ left: judge.left, leavesPage: judge.leavesPage, arrives: judge.arrives },
    isTold: ({ tab, client, bytes }) => {
      const message = decodeServerMessage(bytes);

      if (client === 1 && message.ok && message.value.kind.case === "welcome") {
        judge.isWelcome(tab, message.value.kind.value.position);
      }
    },
  });

  for (let number = 1; number <= story.servers; number += 1) {
    servers.set(
      number,
      newServer(number, {
        ...{ stage, disk, judge, module, lost: network.loseServer },
        newId: () => `id-${(ids += 1)}`,
      }),
    );
  }

  for (let number = 1; number <= story.tabs; number += 1) {
    const tab = newTab(number, {
      ...{ stage, network, judge, module, digest: sha256 },
      browser: real ? shippedBrowser() : memoryBrowser(),
      addressFor: (asked) => servers.get(routes.get(asked) ?? 1)?.address(),
    });

    tabs.set(number, tab);
    stage.after(0, `${tab.name} opens the page`, tab.open);
  }

  function act(step: Step): void {
    switch (step.do) {
      case "edit":
        tabs.get(step.tab)?.edit(step.act, step.card, step.id);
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
      case "kill":
        servers.get(step.server)?.kill(step);
        break;
      case "journal":
        servers.get(step.server)?.trouble(step.how, step.times);
        break;
      case "route":
        routes.set(step.tab, step.server);
        break;
      case "visit":
        servers.get(step.server)?.visit();
        break;
      case "trap":
        servers.get(step.server)?.trap(step.how);
        break;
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
        tabs.get(step.tab)?.slowDown(step.ms, stage.now() + step.lasts);
        break;
      case "page core":
        tabs.get(step.tab)?.stopCore();
        break;
      case "moment":
        tabs.get(step.tab)?.arm(step);
        break;
      case "full":
        tabs.get(step.tab)?.fill(step.times, step.stays);
        break;
    }
  }

  const stateOf = (number: number): PageState => {
    const picture = tabs.get(number)?.page()?.picture();

    return {
      isLive: picture?.connection === "live",
      waitsForAnswer:
        picture?.list.some((item) => item.state === "waiting" && item.step === "sent") === true,
    };
  };

  let isOver = false;
  const waiting = new Set(tabs.keys());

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
      tab.calmDown();
      tab.open();
    }

    for (const server of servers.values()) {
      server.heal();
    }

    network.heal();
    network.notice(stateOf);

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

      judge.look();

      for (const server of servers.values()) {
        stage.saw(`room ${server.state()}`);
      }

      options.onLook?.({ at: stage.now(), tabs, stored: judge.stored() });

      if (run.events() > mostEvents) {
        stage.stop("timed out", `the story is not over after ${run.events()} events`);
      }

      if (isOver) {
        network.notice(stateOf);

        for (const number of waiting) {
          const { isLive } = stateOf(number);
          const isLate = stage.now() > story.lasts + liveMs;

          if (isLate && !isLive) {
            judge.mustBeLive(number);
          }

          if (isLive || isLate) {
            waiting.delete(number);
            tabs.get(number)?.makeRoom();
          }
        }

        quietSince = judge.isQuiet() ? (quietSince ?? stage.now()) : undefined;

        const isDone = quietSince !== undefined && stage.now() - quietSince >= restMs;

        if (isDone || stage.now() > story.lasts + patienceMs) {
          break;
        }
      }
    }

    if (!run.isStopped()) {
      judge.finish();
    }
  } catch (cause) {
    crash(new Error("the run stopped", { cause }));
  } finally {
    process.off("unhandledRejection", unhandled);
    disk.close();
    await wires.close();
  }

  return { troubles: run.troubles(), events: run.events(), ...run.end() };
}
