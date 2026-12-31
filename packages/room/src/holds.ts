import type { Proposal } from "@sanguine.build/core";
import type { Held, Hold, HoldGranted, Sender } from "@sanguine.build/proto/v1";

import { holdMs, holdObjects, mostHeldObjects, releasedMs, toldHolds } from "./budget.ts";
import type { Kept } from "./claims.ts";
import type { Pending } from "./pending.ts";

type Lifetime = {
  until: number;
  waiting?: () => boolean;
};

type Grab = {
  readonly number: number;
  readonly client: string;
  readonly holder: Sender;
  readonly objects: ReadonlySet<string>;
  readonly tell: (granted: HoldGranted, until: number) => void;
  lifetime?: Lifetime;
  isToRenew: boolean;
};

export type Holds = {
  /** Asks for a hold, renews it or releases it. `connection` is any value that stands for it. */
  readonly ask: (connection: object, who: Holder, hold: Hold) => void;
  readonly leaves: (connection: object) => void;
  /**
   * Call it right before the core decides this group. Gives what is held then. While a change of an agent
   * or an undo is in the open group, nobody gets a new hold (H2). `tookOnly` and `closed` can end that.
   */
  readonly opened: (group: ReadonlyArray<Proposal>) => HeldNow;
  /** The core took only these of the group. The others keep nobody away any more. */
  readonly tookOnly: (group: ReadonlyArray<Proposal>) => void;
  /** The group is stored or dropped. Grants what waited for it, before the next group (H12). */
  readonly closed: () => void;
  /**
   * Whether a page can still count on a hold (H5). A page whose connection the room has closed may not
   * know that yet, so its holds count until they run out. What a page released itself counts only
   * while an edit from before it waits (H11).
   */
  readonly areLeft: () => boolean;
  /** Call it when the room is no longer quiet. Grants what waited for a sure claim (H3). */
  readonly goOn: () => void;
};

export type Holder = {
  readonly client: string;
  readonly sender: Sender;
  readonly tell: (granted: HoldGranted, until: number) => void;
};

export type HeldNow = {
  /** In the order of their bytes, as the core wants them. Empty when the group is only of people. */
  readonly ids: Array<string>;
  readonly of: (indexes: Uint8Array) => () => ReadonlyArray<Held>;
};

const nothingHeld: HeldNow = { ids: [], of: () => () => [] };

type Captured = { objectId: string; holder: Sender; lifetime: Lifetime };

function capture(
  ids: Array<string>,
  held: Map<string, Captured>,
  indexes: Uint8Array,
  now: () => number,
) {
  const selected: Array<Captured> = [];
  let last = 0;

  if (indexes.length === 0 || indexes.length % 2 !== 0 || indexes.length > toldHolds * 2) {
    throw new Error("invalid hold count");
  }

  const positions = new DataView(indexes.buffer, indexes.byteOffset, indexes.length);

  for (let i = 0; i < indexes.length; i += 2) {
    const index = positions.getUint16(i);
    const id = ids[index - 1];
    const item = id === undefined ? undefined : held.get(id);

    if (index <= last || item === undefined) {
      throw new Error("invalid hold index");
    }

    selected.push(item);
    last = index;
  }

  return () => {
    const at = now();

    return selected.flatMap(({ objectId, holder, lifetime: { until, waiting } }) => {
      if (waiting !== undefined && !waiting()) {
        return [];
      }

      const leftMs = Math.max(waiting === undefined ? 0 : releasedMs, Math.ceil(until - at));

      return leftMs > 0 ? [{ objectId, holder, leftMs }] : [];
    });
  };
}

const inBytes = (code: number): number =>
  code >= 0xd8_00 && code <= 0xdf_ff ? code + 0x1_00_00 : code;

export function compareBytes(one: string, other: string): number {
  const length = Math.min(one.length, other.length);

  for (let at = 0; at < length; at += 1) {
    const [left, right] = [one.charCodeAt(at), other.charCodeAt(at)];

    if (left !== right) {
      return inBytes(left) - inBytes(right);
    }
  }

  return one.length - other.length;
}

const sizeOf = (grabs: ReadonlyArray<Grab>): number =>
  grabs.reduce((sum, { objects }) => sum + objects.size, 0);

/** H2, H5. A person never waits for a hold, and an undo and what an agent changes do. */
export const mayMeetHold = ({ sender, edit }: Proposal): boolean =>
  (sender.agent !== undefined && edit.changes.length > 0) || edit.request?.kind.case === "undoRun";

/**
 * Nothing here sets a timer. A hold that ran out is gone when somebody looks (H8). None lasts longer
 * than the claim at the moment of its grant (H3).
 */
export function newHolds(
  kept: Pick<Kept, "steady" | "leftMs" | "mayHold" | "marginMs">,
  pending: Pending,
): Holds {
  const { steady: now, leftMs: claimMs, marginMs } = kept;
  const connections = new Map<object, Array<Grab>>();
  let released: Array<Grab> = [];
  let isOpen = false;
  let closedUntil = -Infinity;
  let isAsking = false;

  const liveAt = ({ lifetime }: Grab, at: number): boolean =>
    lifetime === undefined || (lifetime.waiting?.() ?? lifetime.until > at);

  const isLive = (grab: Grab): boolean => liveAt(grab, now());

  function tidy(at = now()): void {
    const live = (grab: Grab) => liveAt(grab, at);

    released = released.filter(live);

    for (const [connection, grabs] of connections) {
      const remaining = grabs.filter(live);

      if (remaining.length === 0) {
        connections.delete(connection);
      } else if (remaining.length < grabs.length) {
        connections.set(connection, remaining);
      }
    }
  }

  const granted = (): ReadonlyArray<Grab> =>
    [...connections.values(), released].flat().filter(({ lifetime }) => lifetime !== undefined);

  function mayHold(): boolean {
    if (isAsking) {
      return false;
    }

    const answer = kept.mayHold(holdMs);

    if (answer === true) {
      return true;
    }

    isAsking = true;
    void answer.then((isSure) => {
      isAsking = false;

      if (isSure) {
        renewAsked();
        grant();
      }
    });

    return false;
  }

  function begin(grab: Grab): void {
    const ms = Math.floor(Math.min(holdMs, claimMs()));

    grab.isToRenew = false;

    if (ms > marginMs) {
      const until = now() + ms;

      if (grab.lifetime === undefined) {
        grab.lifetime = { until };
      } else {
        grab.lifetime.until = until;
      }

      grab.tell({ grab: grab.number, lifeMs: ms - marginMs }, until);
    }
  }

  function renewAsked(): void {
    for (const grab of [...connections.values()].flat()) {
      if (grab.isToRenew && isLive(grab) && mayHold()) {
        begin(grab);
      }
    }
  }

  function grant(): void {
    if (isOpen || connections.size === 0) {
      return;
    }

    tidy();

    const waiting = [...connections.values()]
      .flat()
      .filter(({ lifetime }) => lifetime === undefined);

    if (waiting.length === 0) {
      return;
    }

    let count = 0;
    const counts = new Map<string, number>();

    const add = ({ client, objects }: Grab): void => {
      count += objects.size;
      counts.set(client, (counts.get(client) ?? 0) + objects.size);
    };

    granted().forEach(add);

    for (const grab of waiting) {
      const { size } = grab.objects;
      const isRoom = count + size <= mostHeldObjects;
      const isIts = (counts.get(grab.client) ?? 0) + size <= holdObjects;

      if (isRoom && isIts && mayHold()) {
        add(grab);
        begin(grab);
      }
    }
  }

  function release(connection: object, isIts: (grab: Grab) => boolean): void {
    const at = now();
    const grabs = (connections.get(connection) ?? []).filter((grab) => liveAt(grab, at));

    for (const grab of grabs) {
      if (isIts(grab) && grab.lifetime !== undefined) {
        grab.lifetime.waiting = pending.waitingFor(grab.client);
        released.push(grab);
      }
    }

    connections.set(
      connection,
      grabs.filter((grab) => !isIts(grab)),
    );
    tidy(at);
  }

  return {
    ask: (connection, { client, sender, tell }, { grab: number, objectIds, over }) => {
      if (sender.agent !== undefined) {
        return;
      }

      if (over) {
        release(connection, (grab) => grab.number === number);
        grant();

        return;
      }

      const mine = (connections.get(connection) ?? []).filter(isLive);
      const known = mine.find((grab) => grab.number === number);

      if (known?.lifetime !== undefined) {
        known.isToRenew = true;
        renewAsked();

        return;
      }

      const objects = new Set(objectIds);

      if (known === undefined && objects.size > 0 && sizeOf(mine) + objects.size <= holdObjects) {
        const grab = { number, client, holder: sender, objects, tell };

        connections.set(connection, [...mine, { ...grab, isToRenew: false }]);
      }

      grant();
    },
    leaves: (connection) => {
      for (const { lifetime } of connections.get(connection) ?? []) {
        closedUntil = Math.max(closedUntil, lifetime?.until ?? closedUntil);
      }

      release(connection, () => true);
    },
    opened: (group) => {
      isOpen = group.some(mayMeetHold);

      if (!isOpen) {
        return nothingHeld;
      }

      const at = now();

      tidy(at);

      const held = new Map<string, Captured>();

      const expiry = ({ lifetime: { waiting, until } }: Captured) =>
        waiting === undefined ? until : Math.max(at + releasedMs, until);

      for (const { objects, holder, lifetime } of granted()) {
        if (lifetime === undefined) {
          continue;
        }

        for (const objectId of objects) {
          const item = { objectId, holder, lifetime };
          const old = held.get(objectId);

          if (!old || expiry(item) > expiry(old)) {
            held.set(objectId, item);
          }
        }
      }

      const ids = [...held.keys()].toSorted(compareBytes);

      return { ids, of: (indexes) => capture(ids, held, indexes, now) };
    },
    tookOnly: (group) => {
      isOpen = group.some(mayMeetHold);
    },
    areLeft: () => granted().some(isLive) || closedUntil > now(),
    goOn: grant,
    closed: () => {
      isOpen = false;
      grant();
    },
  };
}
