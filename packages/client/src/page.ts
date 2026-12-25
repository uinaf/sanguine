import {
  type Client,
  type Device,
  type Difference,
  type Item,
  openClient,
  type OpenEdit,
  type Picture,
  type Tab,
} from "./client.ts";
import { lookMs } from "./budget.ts";
import { withOwnSignals } from "./clock.ts";
import { hasRoomFor, sizesIn, weigh } from "./weight.ts";

/** A tab that is gone, and the record that it left. Only the page with its lock has this. */
export type ClosedTab = { name: string; device: Device };

export interface ClosedTabs {
  /** Whether a closed tab left something. */
  readonly areWaiting: () => Promise<boolean>;
  /** Takes the lock of the next closed tab, and gives it only to this page. */
  readonly take: () => Promise<ClosedTab | undefined>;
  /**
   * Gives back the record of this page and all that it took, once nothing writes any more. Call it as
   * soon as the page closes, so that whoever opens the canvas next knows to wait.
   */
  readonly free: (written: Promise<void>) => Promise<void>;
}

export type PagePicture = Picture & {
  /** A closed tab on this device left something that is not on the list yet. */
  hasMore: boolean;
  /** An edit of a closed tab stopped the server. What that tab left waits, and this page still sends. */
  isClosedTabPaused: boolean;
  /** What a closed tab left does not fit into the list. It waits on the device until there is room. */
  isClosedTabTooLarge: boolean;
  /**
   * An undo has to see what the person did before it, so it waits until the server has answered what a
   * closed tab sent (E14). Edits of this page need no waiting, because they go out in order.
   */
  mayUndo: "yes" | "saving first" | "no connection";
};

export interface Page {
  readonly picture: () => PagePicture;
  /** As in the client. It also rejects an undo while `mayUndo` is not `yes`. */
  readonly add: Client["add"];
  readonly seen: (key: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

type Helper = { closed: ClosedTab; client: Client; isEnding: boolean };

const isWaiting = (item: Item): boolean =>
  item.state === "waiting" || (item.state === "saved" && item.position === undefined);

const itemOfHelper = (item: Item): Item =>
  item.state === "saved"
    ? item
    : { key: item.key, work: item.work, state: "waiting", step: "sent" };

const isGoingOut = ({ edit, state }: OpenEdit): boolean =>
  state !== "open" || edit.request?.kind.case === "endRun";

/**
 * The client of one page, with everything that closed tabs left. An edit that was never sent waits
 * for the person, because it could undo newer work. Only the end of a run goes out by itself.
 */
export async function openPage(
  tab: Tab & { closedTabs: ClosedTabs },
  onChange: (difference: Difference) => void,
): Promise<Page> {
  const { closedTabs, report } = tab;

  const own = await openClient(tab, onChange).catch(async (error: unknown) => {
    await closedTabs.free(Promise.resolve());
    throw error;
  });

  const [clock, stopped] = [withOwnSignals(tab.clock), new AbortController()];
  const untouched: Array<ClosedTab> = [];
  let helpers: ReadonlyArray<Helper> = [];
  let saved: ReadonlyArray<Item> = [];
  let hasMore = false;
  let isTooLarge = false;
  let ending = Promise.resolve();

  function listAll(): Array<Item> {
    const { list } = own.picture();
    const known = new Set(list.map(({ key }) => key));

    return [
      ...list,
      ...saved,
      ...helpers
        .flatMap(({ client }) => client.picture().list.map(itemOfHelper))
        .filter(({ key }) => !known.has(key)),
    ];
  }

  async function finish(helper: Helper): Promise<void> {
    const { client, closed } = helper;
    const kept = await closed.device.load();

    if (helper.isEnding || kept === undefined || stopped.signal.aborted) {
      return;
    }

    helper.isEnding = true;

    try {
      await client.close();

      const { unseen } = (await closed.device.load()) ?? kept;

      await own.adopt(unseen, { name: closed.name, kept: undefined });
      saved = [...saved, ...client.picture().list.filter(({ state }) => state === "saved")];
      helpers = helpers.filter((other) => other !== helper);
      own.announce();
    } catch (error) {
      helper.isEnding = false;
      throw error;
    }
  }

  async function finishEach(): Promise<void> {
    for (const helper of helpers) {
      if (!helper.client.picture().list.some(isWaiting)) {
        await finish(helper);
      }
    }
  }

  function finishAll(): Promise<void> {
    const all = finishEach();

    ending = Promise.allSettled([ending, all]).then(() => {});

    return all;
  }

  async function goOn(closed: ClosedTab): Promise<void> {
    const client = await openClient({ ...tab, device: closed.device }, () => {
      own.announce();
      finishAll().catch(report);
    });

    helpers = [...helpers, { closed, client, isEnding: false }];
    await finishAll();
  }

  async function takeOver(closed: ClosedTab): Promise<boolean> {
    const kept = await closed.device.load();

    if (kept === undefined) {
      return true;
    }

    const { edits, unseen, ...rest } = kept;
    const sent = edits.filter(isGoingOut);

    const left = edits
      .filter((each) => !isGoingOut(each))
      .map(({ edit }) => ({ edit, how: { state: "left" }, historyId: kept.historyId }) as const);

    const asked = [...unseen, ...left];

    const sizes = [...asked, ...sent].flatMap(({ edit: { changes, request } }) =>
      request === undefined ? [weigh({ kind: "changes", changes })] : [],
    );

    if (sizes.length > 0 && !hasRoomFor(sizesIn(listAll()), sizes)) {
      return false;
    }

    await own.adopt(asked, {
      name: closed.name,
      kept: sent.length === 0 ? undefined : { ...rest, edits: sent, unseen: [] },
    });

    if (sent.length > 0) {
      await goOn(closed);
    }

    return true;
  }

  async function takeAll(): Promise<void> {
    for (;;) {
      const closed = await closedTabs.take();

      if (closed === undefined) {
        break;
      }

      untouched.push(closed);
    }

    for (const closed of [...untouched]) {
      if (await takeOver(closed)) {
        untouched.splice(untouched.indexOf(closed), 1);
      }
    }

    isTooLarge = untouched.length > 0;
  }

  async function look(isSecond: boolean): Promise<void> {
    const before = [hasMore, isTooLarge].join();

    try {
      hasMore = untouched.length > 0 || (await closedTabs.areWaiting());

      if (hasMore && isSecond) {
        await takeAll();
        hasMore = untouched.length > 0 || (await closedTabs.areWaiting());
      }

      await finishAll();
    } catch (error) {
      report(new Error("the work of a closed tab is not on the list", { cause: error }));
    }

    if ([hasMore, isTooLarge].join() !== before) {
      own.announce();
    }
  }

  async function keepLooking(): Promise<void> {
    while (!stopped.signal.aborted) {
      await clock.sleep(lookMs, stopped.signal);

      if (!stopped.signal.aborted) {
        await look(hasMore);
      }
    }
  }

  function mayUndo(): PagePicture["mayUndo"] {
    if (!hasMore && !helpers.some(({ client }) => client.picture().list.some(isWaiting))) {
      return "yes";
    }

    return own.picture().connection === "live" ? "saving first" : "no connection";
  }

  await look(true);

  const looking = keepLooking();

  async function closeAll(): Promise<void> {
    stopped.abort();
    await looking;
    await ending;
    await Promise.all([own, ...helpers.map(({ client }) => client)].map(({ close }) => close()));
  }

  return {
    picture: () => {
      return {
        ...own.picture(),
        list: listAll(),
        hasMore,
        isClosedTabPaused: helpers.some(({ client }) => client.picture().isPaused),
        isClosedTabTooLarge: isTooLarge,
        mayUndo: mayUndo(),
      };
    },
    add: async (work, replaces) => {
      if (work.kind === "undo" && mayUndo() !== "yes") {
        throw new Error("the edits of a closed tab are saved first, and then this can be undone");
      }

      return own.add(work, replaces);
    },
    seen: async (key) => {
      if (saved.some((item) => item.key === key)) {
        saved = saved.filter((item) => item.key !== key);
        own.announce();
      }

      await own.seen(key);
    },
    close: () => closedTabs.free(closeAll()),
  };
}
