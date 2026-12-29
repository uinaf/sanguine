import { randomInt } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "../../../packages/client/src/agent.ts";
import { historyOf, openOn } from "../../../packages/client/src/inside.ts";
import type { CanvasDefinition, NodeType } from "../../../packages/core/src/define/define.ts";
import { openRuns, type Runs } from "../../../packages/server/src/agents.ts";
import { checkMs, controlMs, drawingMs, strokeMs } from "./limits.ts";
import { sketch, type Artist } from "./sketch.ts";

type StrokeType = NodeType<"stroke", { ink: string }>;
type Options = {
  Drawing: CanvasDefinition<"drawing", StrokeType>;
  Stroke: StrokeType;
  openTab: Parameters<typeof openRuns>[0]["openTab"];
  note: (line: string) => void;
  nextStroke?: (stopped: AbortSignal) => Promise<void>;
  timeoutMs?: number;
};

export type Target = { history: string; number: number };
const artists: readonly Artist[] = ["Pip", "Moss", "Orbit"];
const task = "Draw a procedural sketch";

function until<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  const cancelled = Promise.withResolvers<never>();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });

  if (signal.aborted) {
    abort();
  }

  return Promise.race([work, cancelled.promise]).finally(() => {
    signal.removeEventListener("abort", abort);
  });
}

// One coordinator per local server. Only the host may join a verified visitor.
// Neither membership nor reservations survive restart. No provider or fallback
// may use them in place of durable authorization and a run fence.
export function openArtists(options: Options) {
  const { Drawing, Stroke, openTab, note } = options;
  const active = new Map<Artist, { cancel: AbortController; done: Promise<void> }>();
  const timeout = options.timeoutMs ?? drawingMs;
  let visitors = 0;
  let closed = false;

  if (!Number.isInteger(timeout) || timeout < 1 || timeout > drawingMs) {
    throw new RangeError("Invalid artist timeout");
  }

  const pageFor = (id: string) => openOn(Drawing, Drawing.name, openTab(Drawing.name, { id }));

  async function draw(
    person: string,
    artist: Artist,
    signal: AbortSignal,
    started: (target: Target) => void,
  ) {
    await using page = await pageFor(person);
    await until(signal, page.loaded);
    signal.throwIfAborted();
    const history = historyOf(page).shown;
    const inks = sketch(artist, randomInt(2 ** 32));

    // Runs that create nodes cannot be undone. Reserve only fresh nodes in
    // one visitor edit, then let this run update their individual ink fields.
    const blanks = await until(signal, page.edit(inks.map(() => Stroke.create({ ink: "" }))));

    if (blanks.status !== "saved") {
      throw new Error(blanks.message);
    }

    signal.throwIfAborted();
    const agent = defineAgent(Drawing, {
      name: artist,
      task,
      async run(canvas, stopped) {
        const number = runs.runOf(agent);

        if (number === null || historyOf(page).shown !== history) {
          throw new Error("Lost the drawing run");
        }

        started({ history, number });
        const stop = AbortSignal.any([signal, stopped]);
        let saved = 0;

        for (const [index, { id }] of blanks.nodes.entries()) {
          stop.throwIfAborted();

          if (index > 0) {
            if (options.nextStroke) {
              await until(stop, options.nextStroke(stop));
            } else {
              await sleep(strokeMs, undefined, { signal: stop });
            }

            stop.throwIfAborted();
          }

          const stroke = canvas.get(Stroke, id);
          const ink = inks[index];

          if (!stroke || !ink) {
            throw new Error("Missing stroke");
          }

          if (stroke.ink !== "") {
            continue;
          }

          const answer = await canvas.edit(Stroke.update(stroke, { ink: JSON.stringify(ink) }));

          if (answer.status === "saved") {
            saved++;
          } else if (answer.status !== "refused" || answer.code !== "changed") {
            throw new Error(answer.message);
          }
        }

        return { saved, skipped: inks.length - saved };
      },
    });

    await using runs: Runs = openRuns({ agents: [agent], canvases: [Drawing], openTab, note });
    runs.start(agent, person);

    while (runs.isWorking(agent)) {
      await sleep(checkMs, undefined, { signal });
    }
  }

  async function shutdown() {
    const work = [...active.values()];

    for (const { cancel } of work) {
      cancel.abort();
    }

    await Promise.all(work.map(({ done }) => done));
  }

  function join(writer: string) {
    if (closed || !writer) {
      throw new Error("Cannot join the drawing");
    }

    visitors++;
    let present = true;

    async function control(action: "stop" | "undo", { history, number }: Target) {
      if (!present || closed) {
        return false;
      }

      const signal = AbortSignal.timeout(controlMs);
      await using page = await pageFor(writer);
      await until(signal, page.loaded);
      const run = page.runs().find((item) => item.number === number);
      const { now, shown } = historyOf(page);

      if (!present || closed || history !== now || history !== shown) {
        return false;
      }

      if (
        !run ||
        run.person !== writer ||
        run.name !== task ||
        !artists.some((artist) => artist === run.agent) ||
        !(action === "stop" ? run.canStop : run.canUndo)
      ) {
        return false;
      }

      return (await until(signal, page[action](number))).status === "saved";
    }

    return {
      summon(choice: Artist | "Surprise") {
        const free = artists.filter((artist) => !active.has(artist));

        if (!present || closed || !free.length) {
          return;
        }

        const artist = choice === "Surprise" ? free[randomInt(free.length)] : choice;

        if (!artist || !free.includes(artist)) {
          return;
        }

        const cancel = new AbortController();
        const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(timeout)]);
        const started = Promise.withResolvers<Target | undefined>();
        const done = draw(writer, artist, signal, started.resolve)
          .catch((error: unknown) => {
            if (!cancel.signal.aborted) {
              note(`${artist}: ${signal.aborted ? "drawing timed out" : String(error)}`);
            }
          })
          .finally(() => {
            started.resolve(undefined);
            active.delete(artist);
          });
        active.set(artist, { cancel, done });

        // `done` means the worker exited. The room's run state says what was saved.
        return { artist, started: started.promise, done };
      },
      stop: (target: Target) => control("stop", target),
      undo: (target: Target) => control("undo", target),
      async leave() {
        if (present) {
          present = false;
          visitors--;

          if (!visitors) {
            await shutdown();
          }
        }
      },
    };
  }

  return {
    join,
    [Symbol.asyncDispose]() {
      closed = true;

      return shutdown();
    },
  };
}
