import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";

import type { Tab } from "@sanguine.build/client";
import type { Agent } from "@sanguine.build/client/agent";
import type { OpenCanvas } from "@sanguine.build/client/canvas";
import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Author } from "@sanguine.build/proto/v1";

import { nameBytes, stopMs } from "./budget.ts";
import { Refusal } from "./refusal.ts";

/** What `defineAgent` gives, for any canvas. */
export type AnyAgent = Agent<AnyCanvas, unknown> & { readonly canvas: AnyCanvas };

type Parts = {
  readonly agents: ReadonlyArray<AnyAgent>;
  readonly canvases: ReadonlyArray<AnyCanvas>;
  readonly personId: string;
  readonly openTab: (canvas: string, author: Author) => Tab;
  readonly note: (line: string) => void;
};

export interface Runs extends AsyncDisposable {
  /** False while that agent still works. */
  readonly start: (agent: AnyAgent) => boolean;
  readonly isWorking: (agent: AnyAgent) => boolean;
}

type Tally = {
  saved: number;
  readonly others: Map<string, number>;
  readonly open: Set<Promise<unknown>>;
};

const newRun = (): number => 1 + Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);

function check({ agents, canvases }: Parts): void {
  const names = agents.map(({ name }) => name);

  if (new Set(names).size < names.length) {
    throw new Refusal("Two agents have the same name. Give each its own.");
  }

  for (const { name, canvas } of agents) {
    if (name === "" || Buffer.byteLength(name) > nameBytes) {
      throw new Refusal(`The name of an agent has 1 to ${nameBytes} bytes, and "${name}" has not.`);
    }

    if (!name.isWellFormed() || name === "." || name === "..") {
      throw new Refusal(
        `An agent cannot have the name "${name}", because no page could ask for it.`,
      );
    }

    if (name.includes("\0")) {
      throw new Refusal(
        `The name of an agent has a U+0000, and no journal can keep it: ${JSON.stringify(name)}.`,
      );
    }

    if (!canvases.includes(canvas)) {
      throw new Refusal(
        `${name} works on "${canvas.name}", and this server does not have that canvas. Add it to "canvases".`,
      );
    }
  }
}

function counted<C extends AnyCanvas>(
  canvas: LiveCanvas<C>,
  stopped: AbortSignal,
  tally: Tally,
): OpenCanvas<C> {
  return {
    ...canvas,
    edit: (changes) => {
      if (stopped.aborted) {
        const refused = Promise.reject(new Error("the agent was stopped"));

        refused.catch(() => {});

        return refused;
      }

      const ended = canvas.edit(changes);

      tally.open.add(ended);
      ended.then(
        (answer) => {
          tally.open.delete(ended);

          if (answer.status === "saved") {
            tally.saved += 1;
          } else {
            const said = `${answer.message} ${answer.next}`;

            tally.others.set(said, (tally.others.get(said) ?? 0) + 1);
          }
        },
        () => {
          tally.open.delete(ended);
        },
      );

      return ended;
    },
  };
}

function describe(name: string, how: string, { saved, others, open }: Tally): string {
  const all = new Map(others);

  if (open.size > 0) {
    all.set("The server has not answered. Look at the canvas: it may be saved or not.", open.size);
  }

  const count = [...all.values()].reduce((sum, each) => sum + each, 0);

  return [
    `${name} ${how}. ${saved} ${saved === 1 ? "edit" : "edits"} saved${count === 0 ? "." : `, ${count} not:`}`,
    ...[...all].map(([said, times]) => (times === 1 ? said : `${said} (${times} times)`)),
  ].join("\n");
}

/** Runs agents in this process, and each only when a person asks for it. */
export function openRuns(parts: Parts): Runs {
  const { openTab, note, personId } = parts;
  const stopped = new AbortController();
  const working = new Map<AnyAgent, Promise<void>>();

  check(parts);

  async function work(agent: AnyAgent): Promise<string> {
    const { name, canvas: definition } = agent;
    const tally: Tally = { saved: 0, others: new Map(), open: new Set() };
    const over = new AbortController();
    const cut = Promise.withResolvers<void>();

    const cutLater = () => {
      sleep(stopMs, undefined, { signal: over.signal }).then(cut.resolve, () => {});
    };

    const author = { id: name, agent: { run: newRun(), personId } };
    const canvas = await openOn(definition, definition.name, openTab(definition.name, author));

    async function finish(): Promise<string> {
      await canvas.loaded;

      const leftOut = canvas.leftOut();

      if (leftOut > 0) {
        note(`${name} cannot see ${leftOut} saved nodes, because they do not fit the definition.`);
      }

      try {
        const value = await agent.run(counted(canvas, stopped.signal, tally), stopped.signal);

        return value === undefined ? "is done" : `is done and returned ${inspect(value)}`;
      } catch (error) {
        return `failed: ${Error.isError(error) ? error.message : inspect(error)}`;
      } finally {
        while (tally.open.size > 0) {
          await Promise.allSettled(tally.open);
        }
      }
    }

    stopped.signal.addEventListener("abort", cutLater, { once: true });

    if (stopped.signal.aborted) {
      cutLater();
    }

    note(`${name} started on "${definition.name}".`);

    try {
      const how = await Promise.race([finish(), cut.promise]);

      return describe(name, stopped.signal.aborted ? "was stopped" : (how ?? "ended"), tally);
    } finally {
      over.abort();
      stopped.signal.removeEventListener("abort", cutLater);
      await canvas[Symbol.asyncDispose]();
    }
  }

  return {
    start: (agent) => {
      if (working.has(agent)) {
        return false;
      }

      working.set(
        agent,
        work(agent)
          .catch(
            (error: unknown) =>
              `${agent.name} ended: ${Error.isError(error) ? error.message : inspect(error)}`,
          )
          .then((line) => {
            working.delete(agent);
            note(line);
          }),
      );

      return true;
    },
    isWorking: (agent) => working.has(agent),
    [Symbol.asyncDispose]: async () => {
      stopped.abort();
      await Promise.all(working.values());
    },
  };
}
