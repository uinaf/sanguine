import {
  type HoldBack,
  identity,
  isStartOrUndo,
  isUnresolved,
  savedAt,
  setOldAside,
  workOf,
} from "./meaning.ts";
import {
  type Client,
  type Device,
  type Difference,
  type Item,
  openClient,
  type OpenEdit,
  type Picture,
  personOf,
  type Tab,
  type UnseenEdit,
} from "./client.ts";
import { lookMs } from "./budget.ts";
import { withOwnSignals } from "./clock.ts";
import { createdIn } from "./needs.ts";
import { hasRoomFor, sizesIn, weigh } from "./weight.ts";

/** A tab that is gone, and the record that it left. Only the page with its lock has this. */
export type ClosedTab = {
  name: string;
  device: Device;
  /** Gives the lock back before the page closes. Nothing may write this record any more. */
  free: () => Promise<void>;
};

export interface ClosedTabs {
  /** Whether a closed tab of this person left something. Without a person: of anybody. */
  readonly areWaiting: (person?: string) => Promise<boolean>;
  /** Whether the last look found work of this person that this version cannot read. */
  readonly areUnreadable?: (person: string) => boolean;
  /** Whether the last look did not get in, so that nobody knows what closed tabs left. */
  readonly areHidden?: () => boolean;
  /** Takes the lock of the next closed tab of this person, and gives it only to this page. */
  readonly take: (person: string) => Promise<ClosedTab | undefined>;
  /**
   * Gives back the record of this page and all that it took, once nothing writes any more. Call it as
   * soon as the page closes, so that whoever opens the canvas next knows to wait.
   */
  readonly free: (written: Promise<void>) => Promise<void>;
}

type Arrival = "sent" | "closed" | "saved" | "read";

export type PagePicture = Picture & {
  /**
   * A closed tab on this device left something that is not on the list yet. Before the first welcome,
   * it can be the work of somebody else.
   */
  hasMore: boolean;
  /** Nodes that this page can still receive, and what it is waiting for. */
  arriving?: ReadonlyMap<string, Arrival>;
  /**
   * The page has not yet seen all that closed tabs left, so one of them can still add any node. Before
   * the first welcome this is always true.
   */
  mayFindMore?: boolean;
  /** An edit of a closed tab stopped the server. What that tab left waits, and this page still sends. */
  isClosedTabPaused: boolean;
  /** What a closed tab left does not fit into the list. It waits on the device until there is room. */
  isClosedTabTooLarge: boolean;
  /**
   * An undo has to see what the person did before it, so it waits until the server has answered what a
   * closed tab sent (E14). Edits of this page need no waiting, because they go out in order.
   */
  mayUndo: "yes" | "not looked" | "saving first" | "no connection" | "no device";
  /** A closed tab left work that this version cannot read. It stays on the device as it is. */
  isClosedTabUnreadable: boolean;
};

export interface Page {
  readonly picture: () => PagePicture;
  readonly confirmed: Client["confirmed"];
  /** As in the client. It also rejects an undo while `mayUndo` is not `yes`. */
  readonly add: Client["add"];
  readonly history: Client["history"];
  readonly initialName: Client["initialName"];
  readonly hold: Client["hold"];
  readonly seen: (key: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

type Blocker = { closed: ClosedTab; undo: UnseenEdit };

type Helper = { closed: ClosedTab; client: Client; isEnding: boolean };

const isWaiting = (item: Item): boolean =>
  item.state === "waiting" || (item.state === "saved" && item.position === undefined);

const isSavedAs =
  (key: string) =>
  (item: Item): boolean =>
    item.key === key && item.state === "saved";

const blockerKey = ({ closed, undo }: Blocker): string =>
  JSON.stringify([closed.name, identity(undo.edit)]);

const itemOfBlocker = (blocker: Blocker): Item => ({
  ...{ key: blockerKey(blocker), work: workOf(blocker.undo.edit), state: "unknown" },
  ...{ isFromBefore: false, old: "unproven" },
});

const isGoingOut = ({ edit, state }: OpenEdit): boolean =>
  state !== "open" || edit.request?.kind.case === "endRun";

function creates(edits: ReadonlyArray<OpenEdit | UnseenEdit>, state: Arrival) {
  return edits.flatMap(({ edit }) => createdIn(edit.changes).map((node) => [node, state] as const));
}

function savedHere(
  own: Client,
  mine: ReadonlyArray<Item>,
  others: ReadonlyArray<Item> = [],
  coming = new Map<string, Arrival>(),
) {
  const here = own.confirmed();
  const historyId = own.history();

  function hasRead(item: Item): boolean {
    const at = savedAt.get(item);

    return at !== undefined && here.historyId === at.historyId && here.position >= at.position;
  }

  function onThisPage(item: Item, fromHere: boolean): Item {
    if (item.state !== "saved" || item.work.kind !== "changes") {
      return item;
    }

    if (
      item.position !== undefined &&
      here.historyId === historyId &&
      here.position >= item.position
    ) {
      return item;
    }

    if (fromHere && historyId !== "" && own.savedIn(item.key) !== historyId) {
      return item;
    }

    const nodes = createdIn(item.work.changes);
    const how = hasRead(item) ? "read" : "saved";

    for (const node of nodes) {
      coming.set(node, how);
    }

    return nodes.length && item.position !== undefined ? { ...item, position: undefined } : item;
  }

  return {
    list: [
      ...mine.map((item) => onThisPage(item, true)),
      ...others.map((item) => onThisPage(item, false)),
    ],
    arriving: coming,
  };
}

export function withoutClosedTabs(own: Client) {
  return {
    ...own,
    picture: () => {
      const mine = own.picture();

      return { ...mine, ...savedHere(own, mine.list) };
    },
  };
}

/**
 * The client of one page, with everything that closed tabs of the same person left. An edit that was
 * never sent waits for the person, because it could undo newer work. Only the end of a run goes out by
 * itself. What somebody else left stays on the device, so nothing is taken over before the server has
 * said who this is.
 */
export async function openPage(
  tab: Tab & { closedTabs: ClosedTabs },
  onChange: (difference: Difference) => void,
): Promise<Page> {
  const { closedTabs, device, report, passes } = tab;
  const { startAnew } = device;
  let changed = Promise.withResolvers<void>();

  const ownDevice: Device = {
    ...device,
    ...(startAnew === undefined
      ? null
      : {
          startAnew: async () => {
            await startAnew();
            forgetAll();
          },
        }),
  };

  let helpers: ReadonlyArray<Helper> = [];
  const arriving = new Map<ClosedTab, ReadonlyArray<readonly [string, Arrival]>>();
  let looked: { readonly person: string | undefined } | undefined;
  let blockers: ReadonlyArray<Blocker> = [];
  let wasHolding = false;
  let takingOver: Promise<unknown> = Promise.resolve();

  const hear = (difference: Difference) => {
    changed.resolve();
    noticeHold();
    onChange(difference);
  };

  const own = await openClient({ ...tab, device: ownDevice }, hear, checkUndo, holdOwnBack).catch(
    async (error: unknown) => {
      passes?.close();
      await closedTabs.free(Promise.resolve());
      throw error;
    },
  );

  const [clock, stopped] = [withOwnSignals(tab.clock), new AbortController()];
  let untouched: ReadonlyArray<ClosedTab> = [];
  let done: ReadonlyArray<ClosedTab> = [];
  let peopleBefore = 0;
  let saved: ReadonlyArray<{ readonly item: Item; readonly historyId: string }> = [];
  const settled = new Set<string>();
  let hasMore = false;
  let isTooLarge = false;
  let isUnreadable = false;
  let ending = Promise.resolve();

  function hasLooked(): boolean {
    return looked !== undefined && looked.person !== undefined && looked.person === personNow();
  }

  function mayFindMore(): boolean {
    return !hasLooked() || (hasMore && !isTooLarge) || closedTabs.areHidden?.() === true;
  }

  function holdOwnBack(): HoldBack {
    if (blockers.length > 0) {
      return "for an unresolved undo";
    }

    return mayFindMore() ? "until it has looked" : "no";
  }

  const holdHelperBack = (): HoldBack =>
    own.isHolding() ? "for an unresolved undo" : holdOwnBack();

  async function goOnAll(): Promise<void> {
    await Promise.all([own, ...helpers.map(({ client }) => client)].map(({ goOn }) => goOn()));
  }

  function goOnLater(): void {
    if (!stopped.signal.aborted) {
      goOnAll().catch((error: unknown) => {
        if (!stopped.signal.aborted) {
          report(new Error("a start or an undo did not go on", { cause: error }));
        }
      });
    }
  }

  function noticeHold(): void {
    const isHolding = helpers.length > 0 && own.isHolding();

    if (isHolding !== wasHolding) {
      wasHolding = isHolding;
      goOnLater();
    }
  }

  function oneByOne<T>(work: () => Promise<T>): Promise<T> {
    const turn = takingOver.then(work);

    takingOver = turn.catch(() => {});

    return turn;
  }

  async function findBlockers(): Promise<void> {
    const found = await Promise.all(
      untouched.map(async (closed) => {
        const kept = await closed.device.load();

        if (kept === undefined || kept.person !== personNow() || !untouched.includes(closed)) {
          return [];
        }

        const goingOut = kept.edits.filter(isGoingOut);

        arriving.set(closed, [
          ...creates(kept.unseen, "closed"),
          ...creates(
            kept.edits.filter((each) => !isGoingOut(each)),
            "closed",
          ),
          ...creates(goingOut, "sent"),
        ]);

        const undos = setOldAside(kept).unseen.filter(isUnresolved);

        return undos.map((undo) => ({ closed, undo }));
      }),
    );

    blockers = found.flat().filter(({ closed }) => untouched.includes(closed));
  }

  async function dropBlocker({ closed, undo }: Blocker): Promise<void> {
    const kept = await closed.device.load();
    const target = identity(undo.edit);
    const isOther = ({ edit }: { edit: OpenEdit["edit"] }) => identity(edit) !== target;

    if (kept === undefined || kept.person !== personNow()) {
      throw new Error("the closed tab no longer belongs to this page");
    }

    await closed.device.keep({
      ...kept,
      ...{ edits: kept.edits.filter(isOther), unseen: kept.unseen.filter(isOther) },
    });

    blockers = blockers.filter((each) => each.closed !== closed || isOther(each.undo));
    own.announce();
  }

  function forgetAll(): void {
    const closing = helpers.map(async ({ client, closed }) => {
      await client.close();
      await closed.free();
    });

    peopleBefore += 1;
    ending = Promise.allSettled([ending, ...closing]).then(() => {});
    [helpers, saved, hasMore, isTooLarge, isUnreadable] = [[], [], false, false, false];
    looked = undefined;
    arriving.clear();
    settled.clear();
    blockers = [];
    done = [...done, ...untouched];
    untouched = [];
  }

  function personNow(): string | undefined {
    const { you } = own.picture();

    return you && personOf(you);
  }

  const isPresent = (historyId: string): boolean =>
    own.history() === "" || historyId === own.history();

  const isSettledIn = (client: Client, item: Item): boolean =>
    item.state === "saved" && isPresent(client.savedIn(item.key));

  const itemOfHelper = (client: Client, item: Item): Item =>
    isSettledIn(client, item)
      ? item
      : { key: item.key, work: item.work, state: "waiting", step: "sent" };

  function fromClosedTabs(list: ReadonlyArray<Item>): Array<Item> {
    const known = new Set(list.map(({ key }) => key));

    return [
      ...saved
        .filter(({ item, historyId }) => !known.has(item.key) && isPresent(historyId))
        .map(({ item }) => item),
      ...helpers
        .flatMap(({ client }) => client.picture().list.map((item) => itemOfHelper(client, item)))
        .filter(({ key }) => !known.has(key) && !settled.has(key)),
      ...blockers.map(itemOfBlocker).filter(({ key }) => !known.has(key)),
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

      await own.adopt(unseen, { name: closed.name, kept: undefined }, kept.person);
      saved = [
        ...saved,
        ...client
          .picture()
          .list.filter(({ key, state }) => state === "saved" && !settled.has(key))
          .map((item) => ({ item, historyId: client.savedIn(item.key) })),
      ];
      helpers = helpers.filter((other) => other !== helper);
      own.announce();
      await closed.free();
    } catch (error) {
      helper.isEnding = false;
      throw error;
    }
  }

  async function finishEach(): Promise<void> {
    for (const helper of helpers) {
      const { client } = helper;

      const mustWait = client
        .picture()
        .list.some(
          (item) => isWaiting(item) || (item.state === "saved" && !isSettledIn(client, item)),
        );

      if (!mustWait) {
        await finish(helper);
      }
    }
  }

  function finishAll(): Promise<void> {
    const all = finishEach();

    ending = Promise.allSettled([ending, all]).then(() => {});

    return all;
  }

  async function goOn(closed: ClosedTab, isTheirs: () => boolean): Promise<"done" | "goes on"> {
    if (!isTheirs()) {
      return "done";
    }

    const client = await openClient(
      { ...tab, device: closed.device },
      () => {
        own.announce();
        finishAll().catch(report);
      },
      undefined,
      holdHelperBack,
    );

    if (!isTheirs()) {
      await client.close();

      return "done";
    }

    helpers = [...helpers, { closed, client, isEnding: false }];

    return "goes on";
  }

  async function takeOver(
    closed: ClosedTab,
    person: string,
    isTheirs: () => boolean,
  ): Promise<"done" | "goes on" | "no room"> {
    const loaded = await closed.device.load();

    if (loaded === undefined) {
      return "done";
    }

    const kept = setOldAside(loaded);

    const { edits, unseen, ...rest } = kept;
    const isHolding = blockers.length > 0 || own.isHolding();

    const waits = (each: OpenEdit): boolean =>
      isHolding && isStartOrUndo(each) && each.state === "sent";

    const sent = edits.filter((each) => isGoingOut(each) && !waits(each));

    const left = edits
      .filter((each) => !isGoingOut(each) || waits(each))
      .map(({ state, ...named }): UnseenEdit => ({
        ...{ ...named, historyId: kept.historyId },
        ...(state === "sent"
          ? { how: { state: "asked" }, goesAfter: true }
          : { how: { state: "left" } }),
      }));

    const asked = [...unseen, ...left];

    const sizes = [...asked, ...sent].flatMap(({ edit: { changes, request } }) =>
      request === undefined ? [weigh({ kind: "changes", changes })] : [],
    );

    if (asked.length + sent.length > 0 && kept.person !== person) {
      return "done";
    }

    const { list } = own.picture();

    if (sizes.length > 0 && !hasRoomFor(sizesIn([...list, ...fromClosedTabs(list)]), sizes)) {
      return "no room";
    }

    const remaining = sent.length === 0 ? undefined : { ...rest, edits: sent, unseen: [] };

    await own.adopt(asked, { name: closed.name, kept: remaining }, person);

    if (isTheirs()) {
      arriving.set(closed, creates(sent, "sent"));
    }

    return sent.length > 0 ? goOn(closed, isTheirs) : "done";
  }

  async function takeAll(person: string): Promise<void> {
    const before = peopleBefore;
    const isTheirs = () => peopleBefore === before;

    while (isTheirs()) {
      const closed = await closedTabs.take(person);

      if (closed === undefined) {
        break;
      }

      if (isTheirs()) {
        untouched = [...untouched, closed];
      } else {
        done = [...done, closed];
      }
    }

    await findBlockers();

    if (blockers.length > 0) {
      await own.goOn();
    }

    for (const closed of untouched) {
      const how = isTheirs() ? await takeOver(closed, person, isTheirs) : "no room";

      if (how !== "no room") {
        arriving.delete(closed);
        untouched = untouched.filter((other) => other !== closed);
        blockers = blockers.filter((other) => other.closed !== closed);
      }

      if (how === "done") {
        done = [...done, closed];
      }
    }

    isTooLarge = untouched.length > 0;
  }

  async function lookForMore(person: string | undefined): Promise<boolean> {
    const areWaiting = await closedTabs.areWaiting(person);
    const now = personNow();

    isUnreadable = now !== undefined && closedTabs.areUnreadable?.(now) === true;

    return areWaiting || untouched.length > 0;
  }

  async function look(isSecond: boolean): Promise<void> {
    const person = personNow();
    const held = holdOwnBack();
    const before = [hasMore, isTooLarge, isUnreadable, mayUndo()].join();

    try {
      hasMore = await lookForMore(person);

      if (hasMore && isSecond && person !== undefined) {
        await oneByOne(() => takeAll(person));
        hasMore = await lookForMore(person);
      }

      const had = hasLooked();

      looked = { person };

      if (!had || hasMore || held !== holdOwnBack()) {
        goOnLater();
      }

      await finishAll();
    } catch (error) {
      report(new Error("the work of a closed tab is not on the list", { cause: error }));
    }

    const over = done;

    done = [];
    await Promise.all(over.map(({ free }) => free()));

    if ([hasMore, isTooLarge, isUnreadable, mayUndo()].join() !== before) {
      own.announce();
    }
  }

  async function untilWelcome(): Promise<void> {
    while (personNow() === undefined && !stopped.signal.aborted) {
      changed = Promise.withResolvers();
      await changed.promise;
    }
  }

  async function keepLooking(): Promise<void> {
    await untilWelcome();

    if (!stopped.signal.aborted) {
      await look(true);
    }

    while (!stopped.signal.aborted) {
      await clock.sleep(lookMs, stopped.signal);

      if (!stopped.signal.aborted) {
        await look(hasMore);
      }
    }
  }

  function mayUndo(): PagePicture["mayUndo"] {
    if (closedTabs.areHidden?.() === true) {
      return "no device";
    }

    const isSaving = hasMore || helpers.some(({ client }) => client.picture().list.some(isWaiting));

    if (!isSaving) {
      return hasLooked() ? "yes" : "not looked";
    }

    return own.picture().isWelcome ? "saving first" : "no connection";
  }

  async function checkUndo(): Promise<void> {
    const before = mayUndo();

    hasMore = (await lookForMore(personNow())) || hasMore;

    if (mayUndo() !== before) {
      own.announce();
    }

    requireUndo();
  }

  function requireUndo(): void {
    const now = mayUndo();

    if (now === "no device" || now === "not looked") {
      throw new Error("nobody can see now what a closed tab left, so this cannot be undone yet");
    }

    if (now !== "yes") {
      throw new Error("the edits of a closed tab are saved first, and then this can be undone");
    }
  }

  await look(false);

  const looking = keepLooking();

  async function closeAll(): Promise<void> {
    stopped.abort();
    passes?.close();
    changed.resolve();
    await looking;
    await ending;
    await Promise.all([own, ...helpers.map(({ client }) => client)].map(({ close }) => close()));
  }

  return {
    picture: () => {
      const mine = own.picture();
      const others = helpers.map(({ client }) => client.picture());
      const coming = new Map([...arriving.values()].flat());

      return {
        ...mine,
        whyLate: [mine, ...others].find(({ whyLate }) => whyLate !== null)?.whyLate ?? null,
        ...savedHere(own, mine.list, fromClosedTabs(mine.list), coming),
        hasMore,
        mayFindMore: mayFindMore(),
        isClosedTabPaused: others.some(({ isPaused }) => isPaused),
        isClosedTabTooLarge: isTooLarge,
        mayUndo: mayUndo(),
        isClosedTabUnreadable: isUnreadable,
      };
    },
    confirmed: own.confirmed,
    add: async (work, ...rest) => {
      if (work.kind === "undo") {
        requireUndo();
      }

      return own.add(work, ...rest);
    },
    history: own.history,
    initialName: own.initialName,
    hold: own.hold,
    seen: async (key) => {
      const blocker = blockers.find((each) => blockerKey(each) === key);

      if (blocker !== undefined) {
        await oneByOne(async () => {
          const current = blockers.find((each) => blockerKey(each) === key);

          if (current !== undefined) {
            await dropBlocker(current);
          }
        });
        await goOnAll();

        return;
      }

      if (helpers.some(({ client }) => client.picture().list.some(isSavedAs(key)))) {
        settled.add(key);
        own.announce();
      }

      if (saved.some(({ item }) => item.key === key)) {
        saved = saved.filter(({ item }) => item.key !== key);
        own.announce();
      }

      await own.seen(key);
    },
    close: () => closedTabs.free(closeAll()),
  };
}
