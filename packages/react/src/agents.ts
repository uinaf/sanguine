import { array, boolean, type InferOutput, object, parse, string } from "valibot";
import { useSyncExternalStore } from "react";

import { agentsEveryMs } from "./budget.ts";
import { type Opened, useAround, useSaveState } from "./hooks.ts";

export type Agent = {
  readonly name: string;
  /** What it does, in the words of the person who starts it. */
  readonly task: string;
  readonly isWorking: boolean;
  /** False while it works, without a connection, and while a change of this page is not saved. */
  readonly canStart: boolean;
  /** Gives null when the agent has begun, and otherwise a sentence for the person. */
  readonly start: () => Promise<string | null>;
};

const path = "/sanguine/agents";

const List = array(
  object({ canvas: string(), name: string(), task: string(), isWorking: boolean() }),
);

type List = InferOutput<typeof List>;

type Known = {
  readonly subscribe: (listener: () => void) => () => void;
  readonly read: () => List;
  readonly start: (name: string) => Promise<string | null>;
};

async function readList(): Promise<List | null> {
  let response: Response;

  try {
    response = await fetch(path);
  } catch {
    return null;
  }

  if (!response.ok) {
    throw new Error(`GET ${path} was answered with ${response.status}. Is this startLocalServer?`);
  }

  return parse(List, await response.json());
}

const isOffline = (open: Opened): boolean => open.saveState().why === "offline";

function newKnown(open: Opened): Known {
  const listeners = new Set<() => void>();
  let list: List = [];
  let newest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watching: AbortController | undefined;

  function take(next: List): void {
    if (JSON.stringify(next) !== JSON.stringify(list)) {
      list = next;

      for (const listener of listeners) {
        listener();
      }
    }
  }

  async function ask(): Promise<void> {
    newest += 1;
    clearTimeout(timer);
    timer = undefined;

    const own = newest;
    const found = await readList();

    if (own !== newest || watching === undefined) {
      return;
    }

    take(found ?? list.map((agent) => ({ ...agent, isWorking: false })));

    if (document.visibilityState === "visible" && list.some(({ isWorking }) => isWorking)) {
      lookSoon();
    }
  }

  function look(): void {
    ask().catch(reportError);
  }

  function lookSoon(): void {
    timer ??= setTimeout(look, agentsEveryMs);
  }

  function watch(): void {
    let wasOffline = isOffline(open);

    watching = new AbortController();

    const { signal } = watching;

    document.addEventListener("visibilitychange", look, { signal });
    window.addEventListener("focus", look, { signal });
    signal.addEventListener(
      "abort",
      open.subscribe(({ changed, appeared, went }) => {
        const isBack = wasOffline && !isOffline(open);
        const isByOthers = open.saveState().waiting === 0;

        wasOffline = isOffline(open);

        if (isBack) {
          look();
        } else if (isByOthers && changed.size + appeared.size + went.size > 0) {
          lookSoon();
        }
      }),
    );
    look();
  }

  function leave(): void {
    clearTimeout(timer);
    timer = undefined;
    watching?.abort();
    watching = undefined;
  }

  return {
    read: () => list,
    subscribe: (listener) => {
      listeners.add(listener);

      if (watching === undefined) {
        watch();
      }

      return () => {
        listeners.delete(listener);

        if (listeners.size === 0) {
          leave();
        }
      };
    },
    start: async (name) => {
      if (isOffline(open)) {
        return `There is no connection, so ${name} cannot start.`;
      }

      if (open.saveState().waiting > 0) {
        return `Your last change is not saved yet. Start ${name} when it is.`;
      }

      try {
        const response = await fetch(`${path}/${encodeURIComponent(name)}`, { method: "POST" });

        return response.ok ? null : await response.text();
      } catch {
        return `The server did not answer. Look if ${name} works before you start it again.`;
      } finally {
        look();
      }
    },
  };
}

const known = new WeakMap<Opened, Known>();

function knownOf(open: Opened): Known {
  const before = known.get(open);

  if (before !== undefined) {
    return before;
  }

  const made = newKnown(open);

  known.set(open, made);

  return made;
}

/**
 * The agents that `startLocalServer` has for this canvas. A page learns without a reload that one
 * works or has ended, also when another page started it.
 */
export function useAgents(): ReadonlyArray<Agent> {
  const open = useAround();
  const { subscribe, read, start } = knownOf(open);
  const list = useSyncExternalStore(subscribe, read, read);
  const { waiting, why } = useSaveState();

  return list
    .filter(({ canvas }) => canvas === open.canvas.name)
    .map(({ name, task, isWorking }) => ({
      ...{ name, task, isWorking },
      canStart: !isWorking && waiting === 0 && why !== "offline",
      start: () => start(name),
    }));
}
