import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import { largestName } from "@sanguine.build/core/inside";
import { afterEach, expect, onTestFinished, vi } from "vite-plus/test";
import {
  type Answer,
  type Change,
  type ClientMessage,
  decodeClientMessage,
  encodeEditContent,
  encodeServerMessage,
  type Edit,
  type Found,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { bytesOf, created, entry, newCore, plainFields } from "../../core/test/words.ts";
import { newClock } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import { type ClosedTabs, openPage } from "../src/page.ts";
import {
  type Client,
  type Device,
  DeviceBlocked,
  type Difference,
  type Item,
  type Kept,
  type Listener,
  openClient,
  type Tab,
  type Work,
} from "../src/client.ts";

export type Line = {
  /** How often the page asked the host whether the connection lives. */
  asked: number;
  readonly answer: () => void;
  said: Array<ClientMessage>;
  tell: (kind: ServerMessageKind) => void;
  tellBytes: (bytes: Uint8Array) => void;
  cut: () => void;
  /** Its socket throws at the next message. */
  isBroken: boolean;
  state: "open" | "closed";
  /** The page said before its close that it comes back. */
  returns: boolean;
};

export const work = (changes: ReadonlyArray<Change>): Work => ({ kind: "changes", changes });

type Shown = Pick<Client, "picture" | "close">;

const clients: Array<Shown> = [];

afterEach(() => {
  for (const client of clients.splice(0)) {
    void client.close();
  }
});

export type TestDevice = Device & {
  readonly kept: Kept | undefined;
  isFull: boolean;
  isBlocked: boolean;
  slow: Promise<void> | undefined;
  asked: number;
  events: Array<string>;
};

/** What several tabs share: their records, and the locks of the tabs that are open. */
export type Store = {
  records: Map<string, Kept>;
  locks: Set<string>;
  isFull?: boolean;
  /** Hears when a page gives its records back. */
  frees?: () => void;
  /** Each step of a device begins only when this ends. */
  before?: (name: string, step: "load" | "keep" | "take" | "look") => Promise<void>;
  /** Who has work in a closed tab that this version cannot read. */
  unreadableOf?: ReadonlySet<string>;
  /** Another tab holds up the device, so a look does not get in. */
  isHidden?: boolean;
};

export function newDevice(
  kept?: Kept,
  store: Store = { records: new Map(), locks: new Set() },
  name = "own",
): TestDevice {
  const { records, locks } = store;
  const events: Array<string> = [];
  let current = name;

  locks.add(current);

  if (kept !== undefined) {
    records.set(current, kept);
  }

  const device: TestDevice = {
    get kept() {
      return records.get(current);
    },
    isFull: false,
    isBlocked: false,
    slow: undefined,
    asked: 0,
    events,
    load: async () => {
      await store.before?.(current, "load");

      return device.kept;
    },
    keep: async (next, closed) => {
      device.asked += 1;

      if (device.isBlocked) {
        throw new DeviceBlocked("another tab holds up the device");
      }

      if (device.isFull || store.isFull === true) {
        throw new Error("the device is full");
      }

      await device.slow;
      await store.before?.(current, "keep");
      records.set(current, next);

      if (closed?.kept !== undefined) {
        records.set(closed.name, closed.kept);
      } else if (closed !== undefined) {
        records.delete(closed.name);
      }

      const open =
        next.edits.map((each) => `${each.edit.number} ${each.state}`).join() || "nothing";

      const ended = next.unseen.map((each) => each.edit.number).join() || "nothing";

      events.push(`kept ${open} and ${ended} unseen`);
    },
    startAnew: async () => {
      locks.delete(current);
      current = `${current} again`;
      locks.add(current);
    },
  };

  return device;
}

const closedIn = ({ records, locks }: Store, person?: string): Array<string> =>
  [...records].flatMap(([name, kept]) =>
    !locks.has(name) && (person === undefined || kept.person === person) ? [name] : [],
  );

export function closedTabsOf(store: Store): ClosedTabs {
  const taken: Array<string> = [];
  let unreadableOf = new Set<string>();
  let areHidden = false;

  return {
    areWaiting: async (person) => {
      await store.before?.("", "look");
      areHidden = store.isHidden === true;

      if (areHidden) {
        return false;
      }

      unreadableOf = new Set(store.unreadableOf);

      return closedIn(store, person).length > 0;
    },
    areUnreadable: (person) => unreadableOf.has(person),
    areHidden: () => areHidden,
    take: async (person) => {
      const [name] = closedIn(store, person);

      if (name === undefined) {
        return undefined;
      }

      store.locks.add(name);
      taken.push(name);
      await store.before?.(name, "take");

      return {
        name,
        device: newDevice(undefined, store, name),
        free: async () => {
          store.locks.delete(name);
        },
      };
    },
    free: async (written) => {
      await written;
      store.frees?.();

      for (const name of taken) {
        store.locks.delete(name);
      }
    },
  };
}

/** Cores for one page. A test can hold the next one back, and then let it open or fail. */
export function newCores() {
  let next: { readonly reach: () => void; readonly ready: Promise<void> } | undefined;

  return {
    openCore: async () => {
      const held = next;

      next = undefined;
      held?.reach();
      await held?.ready;

      return newCore();
    },
    holdNext: () => {
      const reached = Promise.withResolvers<void>();
      const ready = Promise.withResolvers<void>();

      ready.promise.catch(() => {});
      onTestFinished(() => ready.resolve());
      next = { reach: reached.resolve, ready: ready.promise };

      return {
        reached: reached.promise,
        open: () => ready.resolve(),
        fail: () => ready.reject(new Error("no memory for a core")),
      };
    },
  };
}

/** A tab with nothing on it yet, and the server at the other end of its lines. */
export function newWires(
  device: TestDevice = newDevice(),
  openCore: Tab["openCore"] = newCore,
  random = () => 0.5,
) {
  const clock = newClock();
  const lines: Array<Line> = [];
  const problems: Array<string> = [];
  const network = { isBroken: false, hasHost: false };

  const connect = (listener: Listener) => {
    if (network.isBroken) {
      throw new Error("no network");
    }

    const line: Line = {
      said: [],
      isBroken: false,
      state: "open",
      returns: false,
      tell: (kind) => {
        const message = encodeServerMessage({ kind });

        if (!message.ok) {
          throw new Error(`the test made a wrong message: ${message.refusal.field}`);
        }

        listener.received(message.bytes);
      },
      tellBytes: listener.received,
      asked: 0,
      answer: listener.answered,
      cut: listener.closed,
    };

    lines.push(line);
    queueMicrotask(listener.opened);

    return {
      ...(network.hasHost && {
        ask: () => {
          line.asked += 1;
        },
      }),
      send: (bytes: Uint8Array) => {
        if (line.isBroken) {
          throw new Error("the socket is broken");
        }

        const message = decodeClientMessage(bytes);

        if (!message.ok) {
          throw new Error("the client sent a message that the schema refuses");
        }

        line.said.push(message.value);
        device.events.push(
          message.value.kind.case === "edit"
            ? `sent ${message.value.kind.value.number}`
            : `said ${message.value.kind.case}`,
        );
      },
      willReturn: () => {
        line.returns = line.state === "open";
      },
      close: () => {
        line.state = "closed";
      },
    };
  };

  const page = crypto.getRandomValues(new Uint8Array(16));
  let made = -1;

  const newName = () => {
    made += 1;

    const { clientId = "", nextNumber = 1 } = device.kept ?? {};

    return made === 0 ? page : nameOf(`${clientId}/${nextNumber}`);
  };

  const tab: Tab = {
    ...{ openCore, device, clock, connect },
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
    random,
    newName,
    report: ({ message, cause }) => {
      problems.push(`${message}: ${Error.isError(cause) ? cause.message : ""}`);
    },
  };

  const line = async (index: number): Promise<Line> => {
    await vi.waitFor(() => {
      if ((lines[index]?.said.length ?? 0) === 0) {
        throw new Error(`the client did not say hello on connection ${index}`);
      }
    });

    const found = lines[index];

    if (found === undefined) {
      throw new Error(`there is no connection ${index}`);
    }

    return found;
  };

  return { tab, page, clock, device, lines, line, network, problems };
}

async function newShown<S extends Shown>(
  open: (tab: Tab, onChange: (difference: Difference) => void) => Promise<S>,
  device: TestDevice,
  openCore: Tab["openCore"],
  random?: Tab["random"],
) {
  const { tab, ...wires } = newWires(device, openCore, random);
  const watchers: Array<(difference: Difference) => void> = [];

  const client = await open(tab, (difference) => {
    for (const watcher of watchers) {
      watcher(difference);
    }
  });

  clients.push(client);

  return {
    ...{ ...wires, client, watchers },
    shows: () => Object.fromEntries([...client.picture().objects.values()].map(plainFields)),
  };
}

export const newTab = (
  device = newDevice(),
  openCore: Tab["openCore"] = newCore,
  random?: Tab["random"],
) => newShown(openClient, device, openCore, random);

export const newPage = (
  store: Store,
  device = newDevice(undefined, store),
  openCore: Tab["openCore"] = newCore,
) =>
  newShown(
    (tab, onChange) => openPage({ ...tab, closedTabs: closedTabsOf(store) }, onChange),
    device,
    openCore,
  );

export const welcome = (
  position = 0,
  clientId = "A",
  historyId = "history",
  person = "ann",
  unreadUpTo = 0,
): ServerMessageKind => ({
  case: "welcome",
  value: { you: { id: person }, clientId, historyId, position, unreadUpTo },
});

export const answer = (editNumber: number, outcome: Answer["outcome"]): ServerMessageKind => ({
  case: "answer",
  value: { clientId: "A", editNumber, outcome },
});

/** Says how the edits ended about which the page has asked on this line, in the order of its questions. */
export function tellFound(line: Line, ...outcomes: ReadonlyArray<Found["outcome"]>): void {
  const asked = line.said.flatMap(({ kind }) => (kind.case === "question" ? [kind.value] : []));

  expect(asked, "questions").toHaveLength(outcomes.length);

  for (const [index, { editNumber, random }] of asked.entries()) {
    line.tell({
      case: "found",
      value: { editNumber, random, outcome: outcomes[index] ?? cannotTell },
    });
  }
}

/** The edits that left on this line, in their order. */
export const sentOn = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

export const notInLog = { case: "notInLog", value: { upTo: 1 } } as const;

export const cannotTell = { case: "cannotTell", value: {} } as const;

export const refused = (number: number, reason: keyof typeof RefusalReason) =>
  answer(number, { case: "refused", value: { reason: RefusalReason[reason] } });

export const card = bytesOf(entry("S1/s", "ann", [created("card", { x: 0 })]));

export const entries = (after: number, ...list: ReadonlyArray<Uint8Array>): ServerMessageKind => ({
  case: "entries",
  value: { after, entries: list },
});

export async function liveTab(device = newDevice(), openCore = newCore) {
  const tab = await newTab(device, openCore);
  const line = await tab.line(0);

  line.tell(welcome(1));
  line.tell(entries(0, card));
  await vi.waitFor(() => {
    if (tab.shows()["card"] === undefined) {
      throw new Error("the tab does not show the card");
    }
  });

  return { ...tab, server: line };
}

export const wordsOf = ({ said }: Line): Array<string> =>
  said.map(({ kind }) => (kind.case === "edit" ? `edit ${kind.value.number}` : kind.case));

export function digestIn({ said }: Line): Uint8Array {
  const sent = said.find(({ kind }) => kind.case === "edit")?.kind;

  if (sent?.case !== "edit") {
    throw new Error("the client sent no edit");
  }

  return sent.value.digest;
}

/** The random bytes of an edit in a test say for which client id and under which number it was made. */
export const nameOf = (label: string): Uint8Array =>
  new TextEncoder().encode(label.padEnd(16)).slice(0, 16);

/** What a kept edit says of itself, when it was made for this client id and under this number. */
export const madeAs = (clientId: string, number: number) => ({
  ...largestName,
  random: nameOf(`${clientId}/${number}`),
});

/** The edit with the digest of its own content, as every real one has, so that a retry can equal it. */
export async function signed(edit: Edit): Promise<Edit> {
  const content = encodeEditContent(edit);

  if (!content.ok) {
    throw new Error(`the test made a wrong edit: ${content.refusal.field}`);
  }

  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(content.bytes));

  return { ...edit, digest: new Uint8Array(digest) };
}

/** The key of an edit that was made as `A/1`. It stays the same under every later number. */
export const keyFor = (label: string): string => Buffer.from(nameOf(label)).toString("hex");

export const labelOf = (key: string): string =>
  key.includes("/") ? key : Buffer.from(key, "hex").toString().trim();

export const numberIn = (key: string): number => Number(labelOf(key).split("/")[1]);

const numberOf = ({ key }: Item): number => numberIn(key);

/** What the list says of one edit, without its content. `isFromBefore` is there when it is true. */
export function edit({ picture }: Shown, number: number) {
  const item = picture().list.find((each) => numberOf(each) === number);

  if (item === undefined) {
    return undefined;
  }

  const { key: _, work: __, isFromBefore, ...how } = { isFromBefore: false, ...item };

  if (how.state === "waiting") {
    return { state: how.step === "kept" ? "open" : how.step };
  }

  return isFromBefore ? { ...how, isFromBefore } : how;
}

/** Who a tab says that it is, on this line. */
export const clientOn = ({ said }: Line): string | undefined =>
  said[0]?.kind.case === "hello" ? said[0].kind.value.clientId : undefined;

/** The newest line on which this client said hello. */
export const lineOf = (
  { lines }: { lines: ReadonlyArray<Line> },
  clientId: string,
  after = 0,
): Promise<Line> =>
  vi.waitFor(() => {
    const line = lines.slice(after).findLast((each) => clientOn(each) === clientId);

    if (line === undefined) {
      throw new Error(`${clientId} did not say hello`);
    }

    return line;
  });

/** The edits of the list that nothing more happens to without the person. */
export const unseen = ({ picture }: Shown): Array<Item> =>
  picture().list.filter(({ state }) => state !== "waiting" && state !== "saved");

/** The edits of the list that are not settled. */
export const openEdits = ({ picture }: Shown): Array<number> =>
  picture()
    .list.filter((item) => item.state === "waiting" || (item.state === "saved" && !item.position))
    .map(numberOf);

/** The tab works in turns, so it has taken every message before this ends. */
export const taken = ({ client }: { client: Pick<Client, "seen"> }): Promise<void> =>
  client.seen("no edit");

/** Looks until this is there, and fails with what is there when it does not come. */
export async function sees<T>(look: () => T, wanted: T, what?: string): Promise<void> {
  const deadline = performance.now() + 5000;

  while (!isDeepStrictEqual(look(), wanted) && performance.now() < deadline) {
    await setImmediate();
  }

  expect(look(), what).toEqual(wanted);
}

export const pauseOf = ({ picture }: Pick<Shown, "picture">): string =>
  picture().isPaused ? "pauses" : "sends";

export const listOf = ({ client }: { client: Pick<Shown, "picture"> }): Array<string> =>
  client.picture().list.map(({ key, state }) => `${labelOf(key)} ${state}`);

/** The list as the page saw it each time that it heard of a change. */
export function sightsOf(tab: {
  client: Shown;
  watchers: Array<(difference: Difference) => void>;
}): Array<string> {
  const sights: Array<string> = [];

  tab.watchers.push(() => {
    sights.push(listOf(tab).join(", "));
  });

  return sights;
}

export type LiveTab = Awaited<ReturnType<typeof liveTab>>;

/** Loses the connection and gives the next one, after its hello. */
export async function reconnected({ lines, line, clock }: LiveTab): Promise<Line> {
  const count = lines.length;
  const last = lines.at(-1);

  if (last?.state === "open") {
    last.cut();
  }

  clock.pass(patience.longestPauseMs);

  const again = await line(count);

  expect(again.state).toBe("open");

  return again;
}
