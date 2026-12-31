import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { openServerMessage } from "@sanguine.build/proto/v1/open";

import { newTab } from "../../../packages/testing/src/tab.ts";
import { Plan, Task } from "../plan.ts";
import { type Line, linesIn, type Weeks, weeksIn } from "./log.ts";
import type { Place, Sdk } from "./places.ts";

export const moments = ["before", "during", "after"] as const;

/** On a database of its own, the commit that was under way can land late, or not at all. */
export const allMoments = [...moments, "during, rolled back"] as const;

export type Moment = (typeof allMoments)[number];

/** `isByAnn`: this commit is hers, so "before" waits for what she sends and loses it. */
export type Kill = {
  readonly position: number;
  readonly moment: Moment;
  readonly isByAnn: boolean;
};

/** Ann adds cards, the planner moves each one, she changes some, and she undoes the run in two tabs. */
export type Story = {
  readonly cards: number;
  /** One after the other, each as soon as the log has so many entries after the start of the run. */
  readonly changes: ReadonlyArray<{
    readonly card: number;
    readonly week: number;
    readonly after: number;
  }>;
};

const firstWeek = 10;
const deadlineMs = 20_000;

/** The cards, the start, each move, each change of Ann, the end and the undo. */
export const countCommits = ({ cards, changes }: Story): number => cards + changes.length + 4;

const titleOf = (card: number): string => `Task ${card}`;

const wantedIn = ({ cards, changes }: Story): Weeks =>
  Object.fromEntries(
    Array.from({ length: cards }, (_, card) => [
      titleOf(card),
      changes.findLast((change) => change.card === card)?.week ?? firstWeek,
    ]),
  );

/** The demo, written with one SDK and started on one kind of storage. No page: a kill would break the cache of Vite. */
export type Setup = { readonly place: Place; readonly sdk: Sdk };

type Told = {
  readonly atKill: ReadonlyArray<Line>;
  readonly deadUntil: number;
  readonly isStruck: boolean;
  readonly atEnd: ReadonlyArray<Line>;
  readonly model: Weeks;
  readonly beforeUndo: Weeks;
  readonly seen: ReadonlyArray<Weeks>;
  readonly answers: ReadonlyArray<string>;
  readonly printed: string;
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
  mustHave: number;
};

const whole = { sendsUntil: Infinity, hearsUntil: Infinity };

type Tab = { readonly canvas: LiveCanvas<typeof Plan>; readonly wire: Wire };

async function openTab(url: string): Promise<Tab> {
  const wire: Wire = {
    ...{ ...whole, lost: 0, asked: 0, head: 0 },
    ...{ hearsAfter: Promise.resolve(), mustHave: Infinity },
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
          if (message.ok && message.value.kind.case === "welcome") {
            wire.mustHave = message.value.kind.value.position;
          }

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

          const isAsking = message.ok && message.value.kind.case === "edit";

          wire.asked += isAsking ? 1 : 0;

          if (wire.head >= wire.sendsUntil) {
            wire.lost += isAsking ? 1 : 0;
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

const knowsAll = ({ canvas, wire }: Tab): boolean =>
  wire.head >= wire.mustHave && canvas.saveState().why === null;

const weeksOf = (canvas: LiveCanvas<typeof Plan>): Weeks =>
  Object.fromEntries(canvas.list(Task).map(({ title, week }) => [title, week]));

async function play(
  { place, sdk }: Setup,
  { cards, changes }: Story,
  { position, moment, isByAnn }: Kill,
): Promise<Told> {
  await using app = await place.open(sdk, Infinity);

  const readLog = () => place.readLog(app.folder);

  const isInside = moment === "during" || moment === "during, rolled back";

  if (isInside) {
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
  let isStruck = false;
  let isTooShort = false;

  async function strike(): Promise<void> {
    for (const wire of wires) {
      wire.sendsUntil = moment === "before" ? position - 1 : Infinity;
      wire.hearsUntil = moment === "after" ? position - 1 : Infinity;
    }

    if (!isInside) {
      await until(`entry ${position - 1}`, () => isTooShort || watcher.wire.head >= position - 1);
    }

    if (moment === "before" && isByAnn) {
      await until(
        "something that Ann sends",
        () => isTooShort || ann.wire.lost > 0 || watcher.wire.head >= position,
      );
    } else if (isInside) {
      const deadline = performance.now() + deadlineMs;

      while (!isTooShort && !(await place.isInside(app.url))) {
        if (performance.now() > deadline) {
          throw new Error(`waited too long: the insert of entry ${position}`);
        }

        await sleep(5);
      }
    } else if (moment === "after") {
      await until(`entry ${position}`, () => isTooShort || watcher.wire.head >= position);
    }

    if (isTooShort) {
      return;
    }

    isStruck = true;
    await app.kill();

    if (moment === "during, rolled back") {
      await place.rollBack();
    }

    if (moment !== "during") {
      await place.settle();
    }

    atKill = linesIn(await readLog());
    deadUntil = moment === "during" && place.canLandLate ? position : atKill.length;

    for (const wire of wires) {
      Object.assign(wire, whole, { mustHave: Infinity });
    }

    if (isInside && !place.canLandLate) {
      await place.speedUp(app.folder);
    }

    await app.start();
    isBack = true;
  }

  const isRunOver = () => ann.canvas.runs().some(({ state }) => state.case !== "open");

  async function askPlanner(): Promise<number> {
    for (;;) {
      const wasBack = isBack;

      await app.startAgent("Planner").catch(() => {});
      await until(
        "a run, or a new start",
        () => ann.canvas.runs().length > 0 || isBack !== wasBack,
      );
      await until("a page that knows everything", () => !isBack || knowsAll(ann));

      const [run] = ann.canvas.runs();

      if (run !== undefined) {
        return run.number;
      }
    }
  }

  async function live(): Promise<ReadonlyArray<string>> {
    const answers = [
      await ann.canvas.edit(
        Array.from({ length: cards }, (_, card) =>
          Task.create({ title: titleOf(card), week: firstWeek }, { x: 0, y: card * 100 }),
        ),
      ),
    ].map(({ status }): string => status);

    const run = await askPlanner();
    const isAgentDead = () => run <= deadUntil;

    for (const { card, week, after } of changes) {
      await until(
        `entry ${run + after}`,
        () => ann.wire.head >= run + after || isAgentDead() || isRunOver(),
      );

      const task = ann.canvas.list(Task).find(({ title }) => title === titleOf(card));

      if (task === undefined) {
        throw new Error("Ann does not see her card");
      }

      answers.push((await ann.canvas.edit(Task.update(task, { week }))).status);
    }

    await until("the end of the run", () => isRunOver() || isAgentDead());
    await until("the run in the other tab", () => other.canvas.runs().length > 0);

    await until("a connection of the other tab", () => knowsAll(other));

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

    const last = await ann.canvas.undo(run);

    if (!isStruck) {
      const late = await openTab(app.url);

      parts.use(late.canvas);
      isTooShort = late.wire.mustHave < position;
    }

    return [...answers, ...[...clicks, last].map(({ status }) => status)];
  }

  const [, answers] = await Promise.all([strike(), live()]);

  await until("everything in each tab", () =>
    [ann, other].every(
      ({ canvas, wire }) => wire.head >= watcher.wire.head && canvas.saveState().state === "saved",
    ),
  );

  if (ann.canvas.runs().some(({ number }) => number > deadUntil)) {
    await until("the last words of the agent", () => app.output().includes("Planner is done"));
  }

  const printed = app.output();
  const seen = [weeksOf(ann.canvas), weeksOf(other.canvas)];

  await app.kill();

  const log = await readLog();

  await place.remove();

  const atEnd = linesIn(log);

  return {
    atKill: atKill ?? [],
    deadUntil,
    isStruck,
    atEnd,
    beforeUndo: weeksIn(
      log.slice(
        0,
        atEnd.findIndex(({ kind }) => kind === "undo"),
      ),
    ),
    model: weeksIn(log),
    seen,
    answers,
    printed,
  };
}

const notMovedOnce = ({ cards, changes }: Story, weeks: Weeks, isCutOff: boolean): Array<string> =>
  Array.from({ length: cards }, (_, card) => card)
    .filter((card) => !changes.some((change) => change.card === card))
    .map(titleOf)
    .filter((title) => weeks[title] !== firstWeek + 1 && !(isCutOff && weeks[title] === firstWeek));

const isOfAgent = ({ writer }: Line): boolean => writer.includes(" in run ");

export type Verdict = {
  /** False when the server died at another commit, or the story had no such commit. The promises count all the same. */
  readonly isHit: boolean;
  readonly broken: ReadonlyArray<string>;
};

/** Plays the story with a real `kill -9` at one moment of one commit, and says which promises broke. */
export async function playWithKill(setup: Setup, story: Story, kill: Kill): Promise<Verdict> {
  const { atKill, deadUntil, isStruck, atEnd, model, beforeUndo, seen, answers, printed } =
    await play(setup, story, kill);

  const starts = atEnd.flatMap(({ kind }, at) => (kind === "runStarted" ? [at] : []));
  const isRunOfTheDead = starts.some((at) => at < deadUntil);

  const moves = atEnd.filter((line) => line.kind === "edit" && isOfAgent(line)).length;

  const facts: ReadonlyArray<readonly [what: string, got: unknown, wanted: unknown]> = [
    ["a kill, or a log without its commit", isStruck || atEnd.length < kill.position, true],
    ["what Ann was told", answers, answers.map(() => "saved")],
    ["the log in the model", model, wantedIn(story)],
    ["what both tabs show", seen, [model, model]],
    ["what was stored before the kill", atEnd.slice(0, atKill.length), atKill],
    [
      "each change of Ann, once",
      atEnd.filter((line) => !isOfAgent(line)).flatMap(({ weeks }) => weeks),
      story.changes.map(({ week }) => week),
    ],
    ["cards that did not move once", notMovedOnce(story, beforeUndo, isRunOfTheDead), []],
    [
      "what the agent said about cards that it left out",
      /Left out \d+ cards?/u.exec(printed)?.[0] ?? "nothing",
      isRunOfTheDead || moves === story.cards
        ? "nothing"
        : `Left out ${story.cards - moves} card${story.cards - moves === 1 ? "" : "s"}`,
    ],
    ["more moves than cards", Math.max(0, moves - story.cards), 0],
    ["the undos", atEnd.filter(({ kind }) => kind === "undo").length, 1],
    ["the runs", starts.length, 1],
    [
      "what the dead agent wrote",
      isRunOfTheDead ? atEnd.slice(deadUntil).filter(isOfAgent) : [],
      [],
    ],
  ];

  return {
    isHit:
      atEnd.length >= kill.position &&
      atKill.length === (kill.moment === "after" ? kill.position : kill.position - 1),
    broken: facts.flatMap(([what, got, wanted]) =>
      isDeepStrictEqual(got, wanted)
        ? []
        : [`${what}: ${JSON.stringify(got)}, and it should be ${JSON.stringify(wanted)}`],
    ),
  };
}
