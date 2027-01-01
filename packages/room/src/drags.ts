import { decodeServerMessage, type Edit, type PeerDrag } from "@sanguine.build/proto/v1";

import { dragBytes, dragRoomBytes, dragsMs, leastMessageBytes } from "./budget.ts";
import type { Clock } from "./clock.ts";
import type { Pending } from "./pending.ts";
import { Broken, encode } from "./sending.ts";
import type { Shares } from "./shares.ts";

type Place = Uint8Array | { readonly message: Uint8Array; readonly size: number; waiting: number };

type Dragged = {
  place: Place | undefined;
  readonly arrived: number;
  readonly order: number;
  readonly firstEdit: number;
  nextEdit: number;
  shownWith: number | undefined;
  single: "shown" | "ending" | number | undefined;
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

type Next = {
  readonly message: Uint8Array;
  readonly to: "all" | "groups" | "singles";
  readonly sent: () => void;
};

type Sent = Pick<Next, "message" | "to"> & { readonly client: string };

export type RoundReader = {
  readonly client: string;
  readonly canDragGroups: boolean;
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

const isDue = ({ isOver, drop, shownWith }: Dragged): boolean =>
  isOver && drop === undefined && shownWith !== undefined;

function waitingGroups(objects: Mine["objects"]) {
  const groups = new Map<Dragged["shownWith"], Set<number>>();

  for (const dragged of objects.values()) {
    if (dragged.isOver && !isDue(dragged)) {
      const { shownWith, nextEdit } = dragged;

      groups.set(shownWith, (groups.get(shownWith) ?? new Set<number>()).add(nextEdit));
    }
  }

  return groups;
}

function firstEnd(objects: Mine["objects"]) {
  let waiting: ReturnType<typeof waitingGroups> | undefined;

  return objects.entries().find(([, dragged]) => {
    if (!isDue(dragged)) {
      return false;
    }

    waiting ??= waitingGroups(objects);

    return waiting.get(dragged.shownWith)?.has(dragged.nextEdit) !== true;
  });
}

const endsSingle = ({ single, drop }: Dragged): boolean =>
  single === "ending" && drop === undefined;

const hasNews = ({ objects }: Mine): boolean =>
  objects.values().some((dragged) => dragged.place !== undefined || endsSingle(dragged)) ||
  firstEnd(objects) !== undefined;

const touches = ({ changes }: Edit, objectId: string): boolean =>
  changes.some(({ kind }) => kind.case !== "unknown" && kind.value.objectId === objectId);

const idsOf = ({ objectId, more }: PeerDrag["drag"]): Set<string> =>
  new Set([objectId, ...(more?.objectIds ?? [])]);

function encodeFor(value: PeerDrag, ids: Iterable<string>): Uint8Array {
  const [objectId = "", ...objectIds] = ids;
  const more = objectIds.length === 0 ? undefined : { objectIds };

  return encode({ case: "drag", value: { ...value, drag: { ...value.drag, objectId, more } } });
}

function endOf(mine: Mine, most: number): Next | undefined {
  const { client: clientId, sender, objects } = mine;
  const due = firstEnd(objects);

  if (due === undefined) {
    return undefined;
  }

  const [first, { nextEdit, shownWith, single }] = due;

  let ids = [...objects].flatMap(([id, dragged]) =>
    dragged.shownWith === shownWith && dragged.nextEdit === nextEdit && isDue(dragged) ? [id] : [],
  );

  const value = { sender, clientId, drag: { objectId: first, fields: [], nextEdit } };
  let message = encodeFor(value, ids);

  while (costOf(message) > most && ids.length > 1) {
    ids = ids.slice(0, Math.ceil(ids.length / 2));
    message = encodeFor(value, ids);
  }

  return {
    message,
    to: single === "shown" ? "all" : "groups",
    sent: () => {
      for (const objectId of ids) {
        const dragged = objects.get(objectId);

        if (dragged && waitsForDrop(dragged.single)) {
          dragged.shownWith = undefined;
        } else {
          objects.delete(objectId);
        }
      }
    },
  };
}

function stillMoving(place: Place, ids: ReadonlyArray<string>): Uint8Array {
  if (ArrayBuffer.isView(place)) {
    return place;
  }

  if (ids.length === place.size) {
    return place.message;
  }

  const read = decodeServerMessage(place.message);

  if (!read.ok || read.value.kind.case !== "drag") {
    throw new Broken("the room cannot read its own drag");
  }

  return encodeFor(read.value.kind.value, ids);
}

const waitsForDrop = (single: Dragged["single"]): single is number =>
  single !== undefined && single !== "shown" && single !== "ending";

function forgetSingle(mine: Mine, id: string, dragged: Dragged): void {
  dragged.single = undefined;

  if (dragged.shownWith === undefined && dragged.place === undefined) {
    mine.objects.delete(id);
  }
}

function endSingle(mine: Mine): Next | undefined {
  const { client: clientId, sender, objects } = mine;

  for (const [objectId, dragged] of objects) {
    if (endsSingle(dragged)) {
      const drag = { objectId, fields: [], nextEdit: dragged.nextEdit };

      return {
        message: encode({ case: "drag", value: { clientId, sender, drag } }),
        to: "singles",
        sent: () => forgetSingle(mine, objectId, dragged),
      };
    }
  }

  return undefined;
}

function nextOf(mine: Mine, most: number, hasOlderReader: boolean): Next | undefined {
  const { objects } = mine;
  const end = endSingle(mine) ?? endOf(mine, most);

  if (end !== undefined) {
    return end;
  }

  for (const [first, { place, arrived }] of objects) {
    if (place === undefined) {
      continue;
    }

    const ids = ArrayBuffer.isView(place)
      ? [first]
      : [...objects]
          .filter(([, dragged]) => dragged.place === place)
          .toSorted(([, one], [, other]) => one.order - other.order)
          .map(([id]) => id);

    const message = stillMoving(place, ids);

    if (costOf(message) <= most) {
      const isGroup = ids.length > 1;

      return {
        message,
        to: isGroup ? "groups" : "all",
        sent: () => {
          for (const objectId of ids) {
            const dragged = objects.get(objectId);

            if (dragged !== undefined) {
              const single = isGroup ? afterGroup(dragged.single, hasOlderReader) : "shown";

              takeOut(mine, dragged);
              objects.delete(objectId);
              objects.set(objectId, { ...dragged, shownWith: arrived, single });
            }
          }
        },
      };
    }

    forgetWhole(mine, place);
  }

  return undefined;
}

function afterGroup(single: Dragged["single"], hasOlderReader: boolean): Dragged["single"] {
  if (!hasOlderReader) {
    return undefined;
  }

  return single === "shown" ? "ending" : single;
}

function beforeMove(known: Dragged | undefined): Dragged["single"] {
  if (known?.single === "shown" && known.drop !== undefined && known.drop >= known.nextEdit) {
    return known.drop;
  }

  return known?.single;
}

function takeOut(mine: Mine, dragged: Dragged): void {
  const { place } = dragged;

  if (ArrayBuffer.isView(place)) {
    mine.kept -= costOf(place);
  } else if (place !== undefined) {
    place.waiting -= 1;

    if (place.waiting === 0) {
      mine.kept -= costOf(place.message);
    }
  }

  dragged.place = undefined;
}

function forgetPlace(mine: Mine, objectId: string, dragged: Dragged): void {
  takeOut(mine, dragged);

  if (dragged.shownWith === undefined && dragged.single === undefined) {
    mine.objects.delete(objectId);
  }
}

function forgetWhole(mine: Mine, place: Place): void {
  for (const [objectId, dragged] of mine.objects) {
    if (dragged.place === place) {
      forgetPlace(mine, objectId, dragged);
    }
  }
}

function deliver(round: ReadonlyArray<Sent>, { client, canDragGroups, send }: RoundReader): void {
  const takes = canDragGroups ? "groups" : "singles";

  for (const item of round) {
    if (item.client !== client && (item.to === "all" || item.to === takes)) {
      send(item.message);
    }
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
      const [oldest] = [...mine.objects.values()]
        .filter(({ place }) => place !== undefined)
        .toSorted((one, other) => one.arrived - other.arrived);

      if (oldest?.place === undefined) {
        return;
      }

      forgetWhole(mine, oldest.place);
    }
  }

  function sendRound(): void {
    const readers = openRound();
    const older = readers.filter(({ canDragGroups }) => !canDragGroups);
    const most = Math.min(dragBytes, dragRoomBytes / Math.max(readers.length, 1));

    const turns = [...clients.values()].flatMap((mine) =>
      hasNews(mine) ? [{ mine, used: 0 }] : [],
    );

    const inOrder = [...turns];
    const round: Array<Sent> = [];
    let left = most;

    for (let turn = turns[0]; turn !== undefined; turn = turns[0]) {
      const { mine } = turn;

      if (!readers.some(({ client }) => client !== mine.client)) {
        mine.objects.clear();
        mine.kept = 0;
      }

      const hasOlderReader = older.some(({ client }) => client !== mine.client);
      const next = nextOf(mine, most, hasOlderReader);

      turns.shift();

      if (next === undefined || (costOf(next.message) > left && left < most)) {
        continue;
      }

      next.sent();
      round.push({ client: mine.client, message: next.message, to: next.to });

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

    for (const reader of readers) {
      deliver(round, reader);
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
    const { nextEdit } = value.drag;
    const ids = idsOf(value.drag);
    const added = [...ids].filter((id) => !objects.has(id)).length;

    if (objects.size + added > mostObjects) {
      return;
    }

    arrivals += 1;

    const message = encodeFor(value, ids);
    const place: Place = ids.size === 1 ? message : { message, size: ids.size, waiting: ids.size };
    let order = 0;

    for (const objectId of ids) {
      const known = objects.get(objectId);

      if (known !== undefined) {
        takeOut(mine, known);
      }

      objects.set(objectId, {
        place,
        arrived: arrivals,
        order,
        firstEdit: known?.drop === undefined ? nextEdit : known.firstEdit,
        nextEdit,
        single: beforeMove(known),
        isOver: false,
        drop: known?.drop,
        shownWith: known?.shownWith,
      });
      order += 1;
    }

    mine.kept += costOf(message);
    shrink(mine);
  }

  function end(mine: Mine, objectId: string, nextEdit: number): void {
    const { objects, newestAnswer } = mine;
    const dragged = objects.get(objectId);

    if (dragged === undefined) {
      return;
    }

    const newest = nextEdit - 1;

    if (
      newest >= dragged.nextEdit &&
      newest > newestAnswer &&
      (dragged.drop === undefined || dragged.drop < dragged.nextEdit)
    ) {
      dragged.drop = newest;
    }

    dragged.isOver = true;
    forgetPlace(mine, objectId, dragged);
  }

  function earlierDrop(client: string, objectId: string, { firstEdit, drop }: Dragged) {
    if (drop === undefined || drop <= firstEdit) {
      return undefined;
    }

    let latest: number | undefined;

    for (const edit of pending.deciding(client)) {
      const { number } = edit;

      if (number >= firstEdit && number < drop && touches(edit, objectId)) {
        latest = Math.max(latest ?? number, number);
      }
    }

    return latest;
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
        for (const objectId of idsOf(drag)) {
          end(mine, objectId, drag.nextEdit);
        }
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
        if (dragged.single === number && !dragged.isOver) {
          if (isSaved && touches(edit, objectId)) {
            forgetSingle(mine, objectId, dragged);
          } else {
            dragged.single = "ending";
          }
        }

        if (dragged.drop !== number) {
          continue;
        }

        if (number >= dragged.nextEdit && isSaved && touches(edit, objectId)) {
          forgetPlace(mine, objectId, dragged);
          mine.objects.delete(objectId);
        } else {
          dragged.drop = earlierDrop(clientId, objectId, dragged);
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
        if (waitsForDrop(dragged.single) && !pending.has(client, dragged.single)) {
          dragged.single = "ending";
        }

        if (dragged.drop !== undefined && !pending.has(client, dragged.drop)) {
          dragged.drop = earlierDrop(client, objectId, dragged);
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
