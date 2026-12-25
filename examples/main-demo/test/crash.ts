import { setTimeout as sleep } from "node:timers/promises";

import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { openServerMessage } from "@sanguine.build/proto/v1/open";
import { startApp } from "@sanguine.build/testing";

import { newTab } from "../../../packages/testing/src/tab.ts";
import { Plan, Task } from "../plan.ts";
import { type Line, linesIn, type Weeks, weeksIn } from "./log.ts";
import type { Place } from "./places.ts";

export const moments = ["before", "during", "after"] as const;

export type Moment = (typeof moments)[number];

/** Of the short story without a kill: 4 cards, a start, 4 moves with 2 changes of Ann, an end, an undo. */
export const commits = 10;

const byAnn = new Set([1, 4, 5, 10]);
const deadlineMs = 20_000;
const titles = ["Rent chairs", "Choose the date", "Ask the band", "Find a stage"];

/** What Ann asked for. An undo leaves her two changes, and puts back everything else. */
export const wanted: Weeks = {
  ...{ "Rent chairs": 20, "Choose the date": 10, "Ask the band": 10, "Find a stage": 21 },
};

export type Told = {
  /** What the log had when the server was dead. */
  readonly atKill: ReadonlyArray<Line>;
  /** Up to here, an entry can be from the server that was killed. */
  readonly deadUntil: number;
  readonly atEnd: ReadonlyArray<Line>;
  /** What the model makes of the log. */
  readonly model: Weeks;
  readonly seen: ReadonlyArray<Weeks>;
  readonly answers: ReadonlyArray<string>;
};

async function until(what: string, isTrue: () => boolean): Promise<void> {
  const deadline = performance.now() + deadlineMs;

  while (!isTrue()) {
    if (performance.now() > deadline) {
      throw new Error(`waited too long: ${what}`);
    }

    await sleep(5);
  }
}

type Wire = {
  sendsUntil: number;
  hearsUntil: number;
  lost: number;
  asked: number;
  hearsAfter: Promise<void>;
  head: number;
  isWelcome: boolean;
};

const whole = { sendsUntil: Infinity, hearsUntil: Infinity };

async function openTab(url: string): Promise<{ canvas: LiveCanvas<typeof Plan>; wire: Wire }> {
  const wire: Wire = {
    ...{ ...whole, lost: 0, asked: 0, head: 0 },
    ...{ hearsAfter: Promise.resolve(), isWelcome: false },
  };

  const tab = newTab(() => url, Plan.name);

  const canvas = await openOn(Plan, Plan.name, {
    ...tab,
    connect: (listener) => {
      let heard = Promise.resolve();
      let isDeaf = false;

      async function hear(bytes: Uint8Array): Promise<void> {
        const message = await openServerMessage(bytes);

        await wire.hearsAfter;

        if (message.ok && message.value.kind.case === "entries") {
          const { after, entries } = message.value.kind.value;
          const head = after + entries.length;

          isDeaf ||= head > wire.hearsUntil;
          wire.head = isDeaf ? wire.head : Math.max(wire.head, head);
        }

        if (!isDeaf) {
          wire.isWelcome ||= message.ok && message.value.kind.case === "welcome";
          listener.received(bytes);
        }
      }

      const socket = tab.connect({
        ...listener,
        received: (bytes) => {
          heard = heard.then(() => hear(bytes));
        },
      });

      return {
        ...socket,
        send: (bytes) => {
          const message = decodeClientMessage(bytes);

          wire.asked += message.ok && message.value.kind.case === "edit" ? 1 : 0;

          if (wire.head >= wire.sendsUntil) {
            wire.lost += 1;
          } else {
            socket.send(bytes);
          }
        },
      };
    },
  });

  await canvas.loaded;

  return { canvas, wire };
}

const weeksOf = (canvas: LiveCanvas<typeof Plan>): Weeks =>
  Object.fromEntries(canvas.list(Task).map(({ title, week }) => [title, week]));

/** The short story of the main demo, with a real `kill -9` at one moment of one commit. */
export async function playWithKill(place: Place, position: number, moment: Moment): Promise<Told> {
  await using app = await startApp(new URL(`../${place.program}`, import.meta.url), {
    env: place.settings,
  });

  const readLog = () => place.readLog(app.folder);

  if (moment === "during") {
    await app.kill();
    await place.slowDown(app.folder, position);
    await app.start();
  }

  await using parts = new AsyncDisposableStack();

  const [ann, other, watcher] = [
    await openTab(app.url),
    await openTab(app.url),
    await openTab(app.url),
  ];

  for (const { canvas } of [ann, other, watcher]) {
    parts.use(canvas);
  }

  const wires = [ann.wire, other.wire];
  let atKill: ReadonlyArray<Line> | undefined;
  let isBack = false;
  let deadUntil = 0;

  async function strike(): Promise<void> {
    for (const wire of wires) {
      wire.sendsUntil = moment === "before" ? position - 1 : Infinity;
      wire.hearsUntil = moment === "after" ? position - 1 : Infinity;
    }

    await until(`entry ${position - 1}`, () => watcher.wire.head >= position - 1);

    if (moment === "before" && byAnn.has(position)) {
      await until("something that Ann sends", () => ann.wire.lost > 0);
    } else if (moment === "during") {
      while (!(await place.isInside(app.url))) {
        await sleep(5);
      }
    } else if (moment === "after") {
      await until(`entry ${position}`, () => watcher.wire.head >= position);
    }

    await app.kill();
    atKill = linesIn(await readLog());
    deadUntil = moment === "during" && place.canLandLate ? position : atKill.length;

    for (const wire of wires) {
      Object.assign(wire, whole, { isWelcome: false });
    }

    if (moment === "during" && !place.canLandLate) {
      await place.speedUp(app.folder);
    }

    await app.start();
    isBack = true;
  }

  async function askPlanner(): Promise<number> {
    for (;;) {
      const wasBack = isBack;

      await app.startAgent("Planner").catch(() => {});
      await until(
        "a run, or a new start",
        () => ann.canvas.runs().length > 0 || isBack !== wasBack,
      );
      await until(
        "a page that knows everything",
        () => !isBack || (ann.wire.isWelcome && ann.canvas.saveState().why === null),
      );

      const [run] = ann.canvas.runs();

      if (run !== undefined) {
        return run.number;
      }
    }
  }

  async function live(): Promise<ReadonlyArray<string>> {
    const cards = await ann.canvas.edit(
      titles.map((title, at) => Task.create({ title, week: 10 }, { x: 0, y: at * 100 })),
    );

    const run = await askPlanner();
    const isAgentDead = () => run <= deadUntil;

    const [first, , , last] = ann.canvas
      .list(Task)
      .toSorted((one, two) => titles.indexOf(one.title) - titles.indexOf(two.title));

    if (first === undefined || last === undefined) {
      throw new Error("Ann does not see her cards");
    }

    await until(
      "the first move",
      () => ann.canvas.get(Task, first.id)?.week === 11 || isAgentDead(),
    );

    const one = await ann.canvas.edit(Task.update(first, { week: 20 }));
    const two = await ann.canvas.edit(Task.update(last, { week: 21 }));

    await until(
      "the end of the run",
      () => ann.canvas.runs()[0]?.state.case !== "open" || isAgentDead(),
    );
    await until("the run in the other tab", () => other.canvas.runs().length > 0);

    await until(
      "a connection of the other tab",
      () => other.wire.isWelcome && other.canvas.saveState().why === null,
    );

    const bothAsked = Promise.withResolvers<void>();
    const before = other.wire.asked;
    const wasBack = isBack;

    other.wire.hearsAfter = bothAsked.promise;

    const clicking = Promise.all([ann.canvas.undo(run), other.canvas.undo(run)]);

    await until(
      "the click in the other tab, or a new start",
      () => other.wire.asked > before || isBack !== wasBack,
    );
    bothAsked.resolve();

    const clicks = await clicking;

    return [cards, one, two, ...clicks, await ann.canvas.undo(run)].map(({ status }) => status);
  }

  const [, answers] = await Promise.all([strike(), live()]);

  await until("everything in each tab", () =>
    [ann, other].every(
      ({ canvas, wire }) => wire.head >= watcher.wire.head && canvas.saveState().state === "saved",
    ),
  );

  const seen = [weeksOf(ann.canvas), weeksOf(other.canvas)];

  await app.kill();

  const log = await readLog();

  return {
    atKill: atKill ?? [],
    deadUntil,
    atEnd: linesIn(log),
    model: weeksIn(log),
    seen,
    answers,
  };
}
