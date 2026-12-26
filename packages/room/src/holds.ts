import type { Proposal } from "@sanguine.build/core";
import type { Edit, Held, Hold, HoldGranted, Sender } from "@sanguine.build/proto/v1";

import { holdMs, holdObjects, mostHeldObjects, releasedMs, toldHolds } from "./budget.ts";
import type { Kept } from "./claims.ts";
import type { Pending } from "./pending.ts";

type Grab = {
  readonly number: number;
  readonly client: string;
  readonly holder: Sender;
  readonly objects: ReadonlySet<string>;
  readonly tell: (granted: HoldGranted) => void;
  until: number | undefined;
  after: ReadonlyArray<number> | undefined;
  isToRenew: boolean;
};

type Open = "every object" | ReadonlySet<string>;

export type Holds = {
  /** Asks for a hold, renews it or releases it. `connection` is any value that stands for it. */
  readonly ask: (connection: object, who: Holder, hold: Hold) => void;
  readonly leaves: (connection: object) => void;
  /**
   * Call it right before the core decides this group. Gives what is held then. Until `closed`, nobody
   * gets a new hold on what an agent or an undo of the group touches (H2).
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
  readonly tell: (granted: HoldGranted) => void;
};

export type HeldNow = {
  /** In the order of their bytes, as the core wants them. Empty when the group is only of people. */
  readonly ids: Array<string>;
  readonly of: (edit: Edit) => ReadonlyArray<Held>;
};

const nothingHeld: HeldNow = { ids: [], of: () => [] };

const objectsOf = ({ changes }: Edit): ReadonlyArray<string> =>
  changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId]));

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

const isUndo = ({ edit }: Proposal): boolean => edit.request?.kind.case === "undoRun";

const changedByAgents = (group: ReadonlyArray<Proposal>): ReadonlyArray<Edit> =>
  group.flatMap(({ sender, edit }) =>
    sender.agent === undefined || edit.changes.length === 0 ? [] : [edit],
  );

const openedBy = (group: ReadonlyArray<Proposal>): Open =>
  group.some(isUndo) ? "every object" : new Set(changedByAgents(group).flatMap(objectsOf));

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
  let open: Open = new Set();
  let closedUntil = -Infinity;
  let isAsking = false;

  const isLive = ({ client, until, after }: Grab): boolean =>
    after === undefined
      ? until === undefined || until > now()
      : after.some((number) => pending.has(client, number));

  function tidy(): void {
    released = released.filter(isLive);

    for (const [connection, grabs] of connections) {
      const live = grabs.filter(isLive);

      if (live.length === 0) {
        connections.delete(connection);
      } else if (live.length < grabs.length) {
        connections.set(connection, live);
      }
    }
  }

  const granted = (): ReadonlyArray<Grab> =>
    [...connections.values(), released].flat().filter(({ until }) => until !== undefined);

  const isBusy = ({ objects }: Grab): boolean => {
    const busy = open;

    return busy === "every object" || [...objects].some((id) => busy.has(id));
  };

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
      grab.until = now() + ms;
      grab.tell({ grab: grab.number, lifeMs: ms - marginMs });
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
    if (connections.size === 0) {
      return;
    }

    tidy();

    const waiting = [...connections.values()].flat().filter(({ until }) => until === undefined);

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

      if (isRoom && isIts && !isBusy(grab) && mayHold()) {
        add(grab);
        begin(grab);
      }
    }
  }

  function release(connection: object, isIts: (grab: Grab) => boolean): void {
    const grabs = connections.get(connection) ?? [];

    for (const grab of grabs) {
      if (isIts(grab) && grab.until !== undefined) {
        released.push({ ...grab, after: pending.numbersOf(grab.client) });
      }
    }

    connections.set(
      connection,
      grabs.filter((grab) => !isIts(grab)),
    );
    tidy();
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

      if (known?.until !== undefined) {
        known.isToRenew = true;
        renewAsked();

        return;
      }

      const objects = new Set(objectIds);

      if (known === undefined && objects.size > 0 && sizeOf(mine) + objects.size <= holdObjects) {
        const grab = { number, client, holder: sender, objects, tell };

        connections.set(connection, [
          ...mine,
          { ...grab, until: undefined, after: undefined, isToRenew: false },
        ]);
      }

      grant();
    },
    leaves: (connection) => {
      for (const { until = closedUntil } of connections.get(connection) ?? []) {
        closedUntil = Math.max(closedUntil, until);
      }

      release(connection, () => true);
    },
    opened: (group) => {
      open = openedBy(group);

      if (changedByAgents(group).length === 0 && !group.some(isUndo)) {
        return nothingHeld;
      }

      tidy();

      const held = new Map<string, Held>();

      for (const { objects, holder, until = 0, after } of granted()) {
        const least = after === undefined ? 1 : releasedMs;
        const leftMs = Math.max(least, Math.ceil(until - now()));

        for (const objectId of objects) {
          if (leftMs > (held.get(objectId)?.leftMs ?? 0)) {
            held.set(objectId, { objectId, holder, leftMs });
          }
        }
      }

      return {
        ids: [...held.keys()].toSorted(compareBytes),
        of: (edit) =>
          [...new Set(objectsOf(edit))].flatMap((id) => held.get(id) ?? []).slice(0, toldHolds),
      };
    },
    tookOnly: (group) => {
      open = openedBy(group);
    },
    areLeft: () => granted().some(isLive) || closedUntil > now(),
    goOn: grant,
    closed: () => {
      open = new Set();
      grant();
    },
  };
}
