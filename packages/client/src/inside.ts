import type { AnyCanvas } from "@sanguine.build/core/define";

import type { OpenCanvas } from "./canvas.ts";
import { type Difference, openClient, type Tab } from "./client.ts";
import { newNodes } from "./nodes.ts";
import { type ClosedTabs, openPage, type PagePicture } from "./page.ts";

export type SaveState = {
  /** `on_this_device`: the device has it, and it goes to the server later. */
  readonly state: "saved" | "saving" | "on_this_device";
  /**
   * Edits that the server has not answered yet. An edit that a closed tab sent counts until this page
   * has taken over how it ended, also when it was refused. Work of a closed tab that is not on the list
   * yet counts as one more. It is 0 only when the state is `saved`.
   */
  readonly waiting: number;
  /**
   * Why nothing can be saved now, also when nothing waits. `offline` until the canvas has loaded.
   * `page_too_old`: the page stopped trying, so ask the person to reload it. Do not reload while the
   * state is `saving`.
   */
  readonly why: "offline" | "paused" | "page_too_old" | null;
};

export type LiveCanvas<C extends AnyCanvas> = OpenCanvas<C> & {
  /**
   * Resolves once everything that was saved is there. Before that, an empty list says nothing. Without
   * a network it waits on. Closing the canvas ends the wait, and then it rejects. An app that never
   * waits for it needs no handler.
   */
  readonly loaded: Promise<void>;
  /** Calls the listener after each change of what this canvas answers, until the canvas is closed. */
  readonly subscribe: (listener: (difference: Difference) => void) => () => void;
  /** Stays the same value while nothing of it changes. */
  readonly saveState: () => SaveState;
};

type Shown = {
  readonly picture: () => Omit<PagePicture, "hasMore" | "isClosedTabPaused"> &
    Partial<Pick<PagePicture, "hasMore" | "isClosedTabPaused">>;
  readonly close: () => Promise<void>;
};

function readSaveState({ picture }: Shown): SaveState {
  const { connection, tooOld, isPaused, isClosedTabPaused, hasMore, list } = picture();
  const steps = list.flatMap((item) => (item.state === "waiting" ? [item.step] : []));
  const waiting = steps.length + (hasMore === true ? 1 : 0);
  const isPausing = isPaused || isClosedTabPaused === true;
  const whyNot = tooOld === "page" ? "page_too_old" : "offline";
  const why = connection === "live" ? (isPausing ? "paused" : null) : whyNot;
  const isOnDevice = !steps.includes("keeping");

  if (waiting === 0) {
    return { state: "saved", waiting: 0, why };
  }

  return {
    state: why !== null && isOnDevice ? "on_this_device" : "saving",
    waiting,
    why,
  };
}

/** Opens one canvas. With `closedTabs` it also takes over what closed tabs left on this device. */
export async function openOn<C extends AnyCanvas>(
  canvas: C,
  id: string,
  tab: Tab & { readonly closedTabs?: ClosedTabs },
): Promise<LiveCanvas<C>> {
  const { closedTabs, report } = tab;
  const nodes = newNodes(canvas);
  const loaded = Promise.withResolvers<void>();
  const listeners = new Set<{ readonly hear: (difference: Difference) => void }>();
  let opened: Shown | null = null;

  loaded.promise.catch(() => {});

  function follow({ picture }: Shown, ids: Iterable<string>): void {
    const { objects, connection } = picture();

    nodes.follow(objects, ids);

    if (connection === "live") {
      loaded.resolve();
    }
  }

  const onChange = (difference: Difference) => {
    if (opened !== null) {
      follow(opened, [...difference.changed, ...difference.appeared, ...difference.went]);
    }

    for (const listener of [...listeners]) {
      try {
        if (listeners.has(listener)) {
          listener.hear(difference);
        }
      } catch (error) {
        report(new Error("a listener of the canvas failed", { cause: error }));
      }
    }
  };

  const client: Shown =
    closedTabs === undefined
      ? await openClient(tab, onChange)
      : await openPage({ ...tab, closedTabs }, onChange);

  opened = client;
  follow(client, client.picture().objects.keys());

  let state = readSaveState(client);

  return {
    ...{ canvas, id, loaded: loaded.promise },
    ...{ get: nodes.get, list: nodes.list, leftOut: nodes.leftOut },
    subscribe: (hear) => {
      const listener = { hear };

      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    saveState: () => {
      const now = readSaveState(client);

      if (now.state !== state.state || now.waiting !== state.waiting || now.why !== state.why) {
        state = now;
      }

      return state;
    },
    [Symbol.asyncDispose]: async () => {
      listeners.clear();
      loaded.reject(new Error("the canvas was closed before it had loaded"));
      await client.close();
    },
  };
}
