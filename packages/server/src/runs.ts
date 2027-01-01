import { inspect } from "node:util";

import type { Tab } from "@sanguine.build/client";
import type { Agent } from "@sanguine.build/client/agent";
import type { OpenCanvas } from "@sanguine.build/client/canvas";
import { type LiveCanvas, type SaveState, openOn, startRun } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";

import { noSpaceMs, stopMs, taskBytes } from "./budget.ts";
import { type CopiesOf, newCopies } from "./copies.ts";
import { checkNames } from "./names.ts";
import { Refusal } from "./refusal.ts";

/** What `defineAgent` gives, for any canvas. */
export type AnyAgent = Agent<AnyCanvas, unknown> & { readonly canvas: AnyCanvas };

type Parts = {
  readonly agents: ReadonlyArray<AnyAgent>;
  readonly canvases: ReadonlyArray<AnyCanvas>;
  readonly openTab: (canvas: string, sender: Sender) => Tab;
  readonly note: (line: string) => void;
  readonly noSpaceMs?: number;
  readonly copiesOf?: CopiesOf;
};

export interface Runs extends AsyncDisposable {
  /** False while that agent still works, also when it works for somebody else, or its end is not saved yet. */
  readonly start: (agent: AnyAgent, personId: string) => boolean;
  readonly isWorking: (agent: AnyAgent) => boolean;
  /** The number of the run while it works. There is none before its start is saved or after a restore. */
  readonly runOf: (agent: AnyAgent) => number | null;
}

const waits = {
  storage_full: {
    refused: "The server has no space left. Nothing is saved until there is. Do not send it again.",
    ended: "stopped, because the server has no space left",
    until: "once there is space",
  },
  needs_snapshot: {
    refused:
      "The server must first save a copy of this canvas. Nothing is saved until it has one. Do not send it again.",
    ended: "stopped, because the server must first save a copy of this canvas",
    until: "once the server has saved a copy of it",
  },
} as const;

type Wait = (typeof waits)[keyof typeof waits];

const waitIn = (why: SaveState["why"]): Wait | undefined =>
  why === "storage_full" || why === "needs_snapshot" ? waits[why] : undefined;

type Work = { run: () => number | null; readonly done: Promise<void> };

type Tally = {
  saved: number;
  readonly others: Map<string, number>;
  readonly open: Set<Promise<unknown>>;
  run: "none" | "started" | "ending" | "ended";
  until: string;
};

/** Refuses agents that a page could not ask for, or that have no canvas here. */
export function checkAgents({ agents, canvases }: Pick<Parts, "agents" | "canvases">): void {
  checkNames(
    agents.map(({ name }) => name),
    "an agent",
    "agents",
  );

  for (const { name, task, canvas } of agents) {
    if (name === "." || name === "..") {
      throw new Refusal(
        `An agent cannot have the name "${name}", because no page could ask for it.`,
      );
    }

    if (task === "" || Buffer.byteLength(task) > taskBytes || !task.isWellFormed()) {
      throw new Refusal(`The task of ${name} must have 1 to ${taskBytes} bytes of valid text.`);
    }

    if (!canvases.includes(canvas)) {
      throw new Refusal(
        `${name} works on "${canvas.name}", and this server does not have that canvas. Add it to "canvases".`,
      );
    }
  }
}

function count({ others }: Tally, said: string): void {
  others.set(said, (others.get(said) ?? 0) + 1);
}

function counted<C extends AnyCanvas>(
  canvas: OpenCanvas<C>,
  drop: LiveCanvas<C>["drop"],
  stopped: AbortSignal,
  tally: Tally,
): OpenCanvas<C> {
  return {
    ...canvas,
    edit: (changes) => {
      if (stopped.aborted) {
        const wait = Object.values(waits).find(({ refused }) => refused === stopped.reason);
        const why = wait?.refused ?? "the agent was stopped";
        const refused = Promise.reject(new Error(why));

        refused.catch(() => {});

        return refused;
      }

      const ended = canvas.edit(changes).then(async (answer) => {
        if (answer.status === "refused" && answer.id !== null) {
          await drop(answer.id);
        }

        return answer;
      });

      tally.open.add(ended);
      ended.then(
        (answer) => {
          tally.open.delete(ended);

          if (answer.status === "saved") {
            tally.saved += 1;
          } else {
            count(tally, `${answer.message} ${answer.next}`);
          }
        },
        (error: unknown) => {
          tally.open.delete(ended);
          count(tally, Error.isError(error) ? error.message : inspect(error));
        },
      );

      return ended;
    },
  };
}

function describe(name: string, how: string, { saved, others, open, run, until }: Tally): string {
  const all = new Map(others);

  if (open.size > 0) {
    all.set("The server has not answered. Look at the canvas: it may be saved or not.", open.size);
  }

  const count = [...all.values()].reduce((sum, each) => sum + each, 0);

  return [
    `${name} ${how.replace(/\.$/u, "")}. ${saved} ${saved === 1 ? "edit" : "edits"} saved${count === 0 ? "." : `, ${count} not:`}`,
    ...[...all].map(([said, times]) => (times === 1 ? said : `${said} (${times} times)`)),
    ...(run === "started" ? ["The canvas does not say that this run has ended."] : []),
    ...(run === "ending" ? [`The canvas says that this run has ended ${until}.`] : []),
  ].join("\n");
}

const ignoreResult = (work: Promise<unknown>): Promise<void> =>
  work.then(
    () => {},
    () => {},
  );

const after = (clock: Tab["clock"], ms: number, stopped: AbortSignal, act: () => void): void =>
  void clock.sleep(ms, stopped).then(() => !stopped.aborted && act());

function watchSpace(
  canvas: LiveCanvas<AnyCanvas>,
  { ms, saved, giveUp }: { ms: number; saved: () => number; giveUp: (wait: Wait) => void },
  clock: Tab["clock"],
): () => void {
  let waiting: AbortController | undefined;
  let latest: Wait | undefined;
  let before = 0;

  const look = () => {
    const { state, why } = canvas.saveState();

    if (state === "saved" || saved() > before) {
      waiting?.abort();
      waiting = undefined;
    }

    const wait = waitIn(why);

    if (wait !== undefined) {
      latest = wait;
    }

    if (wait !== undefined && waiting === undefined) {
      before = saved();
      waiting = new AbortController();
      after(clock, ms, waiting.signal, () => giveUp(latest ?? wait));
    }
  };

  const unsubscribe = canvas.subscribe(look);

  return () => {
    unsubscribe();
    waiting?.abort();
  };
}

/** Runs agents in this process, and each only when a person asks for it. */
export function openRuns(parts: Parts): Runs {
  const { openTab, note, copiesOf = newCopies() } = parts;
  const patienceMs = parts.noSpaceMs ?? noSpaceMs;
  const stopped = new AbortController();
  const working = new Map<AnyAgent, Work>();
  const ending = new Map<AnyAgent, Promise<void>>();

  function endLater(agent: AnyAgent, canvas: AsyncDisposable, ended: Promise<void>): void {
    const over = Promise.withResolvers<void>();
    const onStop = () => over.resolve();

    if (stopped.signal.aborted) {
      onStop();
    } else {
      stopped.signal.addEventListener("abort", onStop, { once: true });
    }

    const closed = Promise.race([ended, over.promise])
      .then(() => canvas[Symbol.asyncDispose]())
      .finally(() => {
        stopped.signal.removeEventListener("abort", onStop);
        ending.delete(agent);
      });

    ending.set(agent, closed);
  }

  checkAgents(parts);

  async function work(
    agent: AnyAgent,
    personId: string,
    began: (run: Work["run"]) => void,
  ): Promise<string> {
    const { name, canvas: definition } = agent;
    const tally: Tally = { saved: 0, others: new Map(), open: new Set(), run: "none", until: "" };
    const over = new AbortController();
    const cut = Promise.withResolvers<void>();
    const full = new AbortController();
    const givenUp = Promise.withResolvers<undefined>();
    let endedBy = "";
    let ended: Promise<void> | undefined;

    const cutLater = () => {
      after(tab.clock, stopMs, over.signal, () => cut.resolve());
    };

    const sender = { id: name, agent: { personId } };

    const tab = openTab(definition.name, sender);

    const canvas = await openOn(definition, definition.name, {
      ...tab,
      copies: copiesOf(definition),
    });

    const drop = (id: string) => canvas.drop(id).catch(tab.report);

    const watching: Parameters<typeof watchSpace>[1] = {
      ms: patienceMs,
      saved: () => tally.saved,
      giveUp: (wait) => {
        endedBy ||= wait.ended;
        tally.until = wait.until;
        full.abort(wait.refused);
        cutLater();
      },
    };

    const unwatch = watchSpace(canvas, watching, tab.clock);

    async function finish(): Promise<string> {
      await canvas.loaded;

      const leftOut = canvas.leftOut();

      if (leftOut > 0) {
        note(`${name} cannot see ${leftOut} saved nodes, because they do not fit the definition.`);
      }

      const run = await startRun(canvas, { name: agent.task });

      const end = (reason: "finished" | "stopped" | "failed"): Promise<void> => {
        if (run.wasRestored()) {
          tally.run = "ended";

          return Promise.resolve();
        }

        ended ??= run.end(reason).then(
          () => {
            tally.run = "ended";
          },
          (error: unknown) => {
            if (run.wasRestored()) {
              tally.run = "ended";
            } else {
              count(tally, Error.isError(error) ? error.message : inspect(error));
            }
          },
        );

        return ended;
      };

      const isReadOnly = () => run.stopped.reason === "read_only";

      const endNow = () => {
        void end(isReadOnly() ? "failed" : "stopped");
      };

      const endedOnPage = () => {
        if (isReadOnly()) {
          endedBy = "was stopped, because the canvas could only be read";
          note(
            `${name} stops: "${definition.name}" can only be read now. What it has sent waits for the repair.`,
          );
          after(tab.clock, stopMs, over.signal, () => givenUp.resolve(undefined));

          return;
        }

        endedBy =
          run.stopped.reason === "restored"
            ? "ended, because the canvas was restored"
            : run.stopped.reason === "undone"
              ? "was undone"
              : "was stopped on the page";
        tally.run = "ended";
        cutLater();
      };

      tally.run = "started";
      began(() => (run.wasRestored() ? null : run.number));
      run.stopped.addEventListener("abort", endedOnPage, { once: true });

      if (run.stopped.aborted) {
        endedOnPage();
      }

      const either = AbortSignal.any([stopped.signal, run.stopped, full.signal]);

      if (either.aborted) {
        await end(isReadOnly() ? "failed" : "stopped");

        return "was stopped";
      }

      note(`${name} started on "${definition.name}".`);
      stopped.signal.addEventListener("abort", endNow, { once: true });
      full.signal.addEventListener("abort", endNow, { once: true });

      let reason: "finished" | "failed" = "failed";

      try {
        const value = await Promise.race([
          agent.run(counted(run.canvas, drop, either, tally), either),
          givenUp.promise,
        ]);

        reason = "finished";

        return value === undefined ? "is done" : `is done and returned ${inspect(value)}`;
      } catch (error) {
        return `failed: ${Error.isError(error) ? error.message : inspect(error)}`;
      } finally {
        while (tally.open.size > 0) {
          await Promise.allSettled(tally.open);
        }

        await end(isReadOnly() ? "failed" : reason);
        stopped.signal.removeEventListener("abort", endNow);
      }
    }

    stopped.signal.addEventListener("abort", cutLater, { once: true });

    if (stopped.signal.aborted) {
      cutLater();
    }

    const finished = finish();

    try {
      const how = await Promise.race([finished, cut.promise]);

      if (full.signal.aborted && !stopped.signal.aborted && tally.run !== "ended") {
        tally.run = "ending";
      }

      return describe(
        name,
        endedBy || (stopped.signal.aborted ? "was stopped" : (how ?? "ended")),
        tally,
      );
    } finally {
      over.abort();
      unwatch();
      stopped.signal.removeEventListener("abort", cutLater);

      if (tally.run === "ending") {
        endLater(agent, canvas, ended ?? ignoreResult(finished));
      } else {
        await canvas[Symbol.asyncDispose]();
      }
    }
  }

  return {
    start: (agent, personId) => {
      if (working.has(agent)) {
        return false;
      }

      const now: Work = {
        run: () => null,
        done: work(agent, personId, (run) => {
          now.run = run;
        })
          .catch(
            (error: unknown) =>
              `${agent.name} could not work: ${Error.isError(error) ? error.message : inspect(error)}`,
          )
          .then(async (line) => {
            note(line);
            await ending.get(agent);
          })
          .finally(() => {
            working.delete(agent);
          }),
      };

      working.set(agent, now);

      return true;
    },
    isWorking: (agent) => working.has(agent),
    runOf: (agent) => working.get(agent)?.run() ?? null,
    [Symbol.asyncDispose]: async () => {
      stopped.abort();
      await Promise.all([...working.values()].map(({ done }) => done));
    },
  };
}
