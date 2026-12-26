import type { Edit, PeerDrag } from "@sanguine.build/proto/v1";

import { dragBytes, dragRoomBytes, dragsMs, leastMessageBytes } from "./budget.ts";
import type { Clock } from "./clock.ts";
import type { Pending } from "./pending.ts";
import { Broken, encode } from "./sending.ts";
import type { Shares } from "./shares.ts";

type Dragged = {
  place: Uint8Array | undefined;
  arrived: number;
  nextEdit: number;
  isShown: boolean;
  isOver: boolean;
  drop: number | undefined;
};

type Mine = {
  readonly client: string;
  readonly sender: PeerDrag["sender"];
  readonly objects: Map<string, Dragged>;
  newestAnswer: number;
  kept: number;
};

type Next = { readonly message: Uint8Array; readonly sent: () => void };

export type RoundReader = {
  readonly client: string;
  readonly send: (message: Uint8Array) => void;
};

export type Drags = {
  /** `bytes` is the size of the message that brought the drag. */
  readonly take: (drag: PeerDrag, bytes: number) => void;
  /** An edit is newer than each place that still waits, so the ones of its objects never go out. */
  readonly passedBy: (edit: Edit) => void;
  /** Call it after the entry of a saved edit is in the log. */
  readonly answered: (edit: Edit, isSaved: boolean) => void;
  /** Ends every drag of a client that is gone. */
  readonly leaves: (client: string) => void;
  /** Call it when the room is no longer quiet. The newest places have waited. */
  readonly goOn: () => void;
  /** Forgets the oldest places until all fit beside the edits. An end that is due stays. */
  readonly makeRoom: (client: string) => void;
};

const costOf = ({ length }: Uint8Array): number => Math.max(length, leastMessageBytes);

const isDue = ({ isOver, drop }: Dragged): boolean => isOver && drop === undefined;

const hasNews = ({ objects }: Mine): boolean =>
  objects.values().some((dragged) => dragged.place !== undefined || isDue(dragged));

const touches = ({ changes }: Edit, objectId: string): boolean =>
  changes.some(({ kind }) => kind.case !== "unknown" && kind.value.objectId === objectId);

function nextOf(mine: Mine, most: number): Next | undefined {
  const { client, sender, objects } = mine;

  for (const [objectId, dragged] of objects) {
    if (isDue(dragged)) {
      const drag = { objectId, fields: [], nextEdit: dragged.nextEdit };

      return {
        message: encode({ case: "drag", value: { sender, clientId: client, drag } }),
        sent: () => {
          objects.delete(objectId);
        },
      };
    }
  }

  for (const [objectId, dragged] of [...objects]) {
    const message = dragged.place;

    if (message === undefined) {
      continue;
    }

    if (costOf(message) <= most) {
      return {
        message,
        sent: () => {
          mine.kept -= costOf(message);
          objects.delete(objectId);
          objects.set(objectId, { ...dragged, place: undefined, isShown: true });
        },
      };
    }

    forgetPlace(mine, objectId, dragged);
  }

  return undefined;
}

function forgetPlace(mine: Mine, objectId: string, dragged: Dragged): void {
  mine.kept -= dragged.place === undefined ? 0 : costOf(dragged.place);
  dragged.place = undefined;

  if (!dragged.isShown) {
    mine.objects.delete(objectId);
  }
}

/**
 * Sends the first drag after a quiet time at once, and then the newest place of each object in every
 * round. So the room wakes up once more after the last one, and not again. A drag is never stored, so
 * a place that does not fit waits for the next round or for a newer one. The end of a drag that others
 * saw always goes out. When the page has dropped the object, the entry of the drop ends the drag, and
 * the room says the end only if that edit is not saved.
 */
export function relayDrags(
  clock: Clock,
  stopped: AbortSignal,
  report: (error: Error) => void,
  openRound: () => ReadonlyArray<RoundReader>,
  pending: Pending,
  mayShow: () => boolean,
  left: Shares["left"],
  mostObjects: number,
): Drags {
  const clients = new Map<string, Mine>();
  let isRunning = false;
  let arrivals = 0;

  const isAllTooMuch = (all: number): boolean =>
    clients.values().reduce((sum, { kept }) => sum + kept, 0) > all;

  function shrink(mine: Mine): void {
    const { own, all } = left(mine.client);

    while (mine.kept > 0 && (mine.kept > own || isAllTooMuch(all))) {
      const [oldest] = [...mine.objects]
        .filter(([, { place }]) => place !== undefined)
        .toSorted(([, one], [, other]) => one.arrived - other.arrived);

      if (oldest === undefined) {
        return;
      }

      forgetPlace(mine, ...oldest);
    }
  }

  function sendRound(): void {
    const readers = openRound();
    const most = Math.min(dragBytes, dragRoomBytes / Math.max(readers.length, 1));

    const turns = [...clients.values()].flatMap((mine) =>
      hasNews(mine) ? [{ mine, used: 0 }] : [],
    );

    const inOrder = [...turns];
    let left = most;

    for (let turn = turns[0]; turn !== undefined; turn = turns[0]) {
      const { mine } = turn;
      const others = readers.filter(({ client }) => client !== mine.client);

      if (others.length === 0) {
        mine.objects.clear();
        mine.kept = 0;
      }

      const next = nextOf(mine, most);

      turns.shift();

      if (next === undefined || (costOf(next.message) > left && left < most)) {
        continue;
      }

      next.sent();

      for (const { send } of others) {
        send(next.message);
      }

      turn.used += costOf(next.message);
      left -= costOf(next.message);

      const { used } = turn;
      const behind = turns.findIndex((other) => other.used > used);

      turns.splice(behind < 0 ? turns.length : behind, 0, turn);
    }

    for (const { mine, used } of inOrder) {
      if (used > 0 || mine.objects.size === 0) {
        clients.delete(mine.client);
      }

      if (used > 0 && mine.objects.size > 0) {
        clients.set(mine.client, mine);
      }
    }
  }

  async function run(): Promise<void> {
    if (isRunning) {
      return;
    }

    isRunning = true;

    try {
      while (clients.values().some(hasNews) && !stopped.aborted && mayShow()) {
        sendRound();
        await clock.sleep(dragsMs, stopped);
      }
    } catch (error) {
      report(new Broken("a round of drags failed", { cause: error }));
    } finally {
      isRunning = false;
    }
  }

  function goOn(mine: Mine): void {
    if (mine.objects.size === 0) {
      clients.delete(mine.client);
    } else {
      clients.set(mine.client, mine);
      void run();
    }
  }

  function show(mine: Mine, value: PeerDrag): void {
    const { objects } = mine;
    const { objectId, nextEdit } = value.drag;
    const known = objects.get(objectId);

    if (known === undefined && objects.size >= mostObjects) {
      return;
    }

    const place = encode({ case: "drag", value });
    const before = known?.place;

    arrivals += 1;
    mine.kept += costOf(place) - (before === undefined ? 0 : costOf(before));
    objects.set(objectId, {
      ...{ place, nextEdit, arrived: arrivals, isOver: false, drop: undefined },
      isShown: known?.isShown ?? false,
    });
    shrink(mine);
  }

  function end(mine: Mine, { objectId, nextEdit }: PeerDrag["drag"]): void {
    const { objects, newestAnswer } = mine;
    const dragged = objects.get(objectId);

    if (dragged === undefined) {
      return;
    }

    const newest = nextEdit - 1;

    if (newest >= dragged.nextEdit && newest > newestAnswer) {
      dragged.drop ??= newest;
    }

    dragged.isOver = true;
    forgetPlace(mine, objectId, dragged);
  }

  return {
    goOn: () => {
      void run();
    },
    take: (place, bytes) => {
      const { sender, clientId: client, drag } = place;

      const mine = clients.get(client) ?? {
        ...{ client, sender, newestAnswer: 0, kept: 0 },
        objects: new Map(),
      };

      clients.set(client, mine);

      if (drag.fields.length === 0) {
        end(mine, drag);
      } else if (bytes <= dragBytes) {
        show(mine, place);
      }

      goOn(mine);
    },
    passedBy: ({ clientId, number, changes }) => {
      const mine = clients.get(clientId);
      const objects = mine?.objects;

      for (const { kind } of changes) {
        const objectId = kind.case === "unknown" ? "" : kind.value.objectId;
        const dragged = objects?.get(objectId);

        if (mine !== undefined && dragged !== undefined && number >= dragged.nextEdit) {
          dragged.drop = number;
          forgetPlace(mine, objectId, dragged);
        }
      }
    },
    answered: (edit, isSaved) => {
      const { clientId, number } = edit;
      const mine = clients.get(clientId);

      if (mine === undefined) {
        return;
      }

      mine.newestAnswer = Math.max(mine.newestAnswer, number);

      for (const [objectId, dragged] of [...mine.objects]) {
        if (dragged.drop === number && isSaved && touches(edit, objectId)) {
          forgetPlace(mine, objectId, dragged);
          mine.objects.delete(objectId);
        } else if (dragged.drop === number) {
          dragged.drop = undefined;
        }
      }

      goOn(mine);
    },
    leaves: (client) => {
      const mine = clients.get(client);

      if (mine === undefined) {
        return;
      }

      for (const [objectId, dragged] of [...mine.objects]) {
        if (dragged.drop !== undefined && !pending.has(client, dragged.drop)) {
          dragged.drop = undefined;
        }

        dragged.isOver = true;
        forgetPlace(mine, objectId, dragged);
      }

      goOn(mine);
    },
    makeRoom: (client) => {
      const mine = clients.get(client);

      if (mine !== undefined) {
        shrink(mine);
      }

      if (isAllTooMuch(left(client).all)) {
        clients.values().forEach(shrink);
      }
    },
  };
}
