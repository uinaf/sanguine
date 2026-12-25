import type { Edit, PeerDrag } from "@sanguine.build/proto/v1";

import { dragBytes, dragObjects, dragRoomBytes, dragsMs, leastMessageBytes } from "./budget.ts";
import type { Clock } from "./clock.ts";
import { Broken, encode } from "./sending.ts";

type Dragged = {
  place: PeerDrag | undefined;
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
  /** The room will answer this edit, also when its page leaves. */
  readonly willAnswer: (edit: Edit) => void;
  /** Call it after the entry of a saved edit is in the log. */
  readonly answered: (edit: Edit, isSaved: boolean) => void;
  /** Ends every drag of a client that is gone. */
  readonly leaves: (client: string) => void;
};

const costOf = ({ length }: Uint8Array): number => Math.max(length, leastMessageBytes);

const nameOf = (client: string, number: number): string => `${client}/${number}`;

const isDue = ({ isOver, drop }: Dragged): boolean => isOver && drop === undefined;

const hasNews = ({ objects }: Mine): boolean =>
  objects.values().some((dragged) => dragged.place !== undefined || isDue(dragged));

const touches = ({ changes }: Edit, objectId: string): boolean =>
  changes.some(({ kind }) => kind.case !== "unknown" && kind.value.objectId === objectId);

function nextOf({ client, sender, objects }: Mine, most: number): Next | undefined {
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
    if (dragged.place === undefined) {
      continue;
    }

    const message = encode({ case: "drag", value: dragged.place });

    if (costOf(message) <= most) {
      return {
        message,
        sent: () => {
          objects.delete(objectId);
          objects.set(objectId, { ...dragged, place: undefined, isShown: true });
        },
      };
    }

    forgetPlace(objects, objectId, dragged);
  }

  return undefined;
}

function forgetPlace(objects: Mine["objects"], objectId: string, dragged: Dragged): void {
  dragged.place = undefined;

  if (!dragged.isShown) {
    objects.delete(objectId);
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
): Drags {
  const clients = new Map<string, Mine>();
  const undecided = new Set<string>();
  let isRunning = false;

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
      while (clients.values().some(hasNews) && !stopped.aborted) {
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

  function show({ objects }: Mine, place: PeerDrag): void {
    const { objectId, nextEdit } = place.drag;
    const known = objects.get(objectId);

    if (known !== undefined) {
      Object.assign(known, { place, nextEdit, isOver: false, drop: undefined });
    } else if (objects.size < dragObjects) {
      objects.set(objectId, {
        ...{ place, nextEdit, isShown: false, isOver: false, drop: undefined },
      });
    }
  }

  function end({ objects, newestAnswer }: Mine, { objectId, nextEdit }: PeerDrag["drag"]): void {
    const dragged = objects.get(objectId);

    if (dragged === undefined) {
      return;
    }

    const newest = nextEdit - 1;

    if (newest >= dragged.nextEdit && newest > newestAnswer) {
      dragged.drop ??= newest;
    }

    dragged.isOver = true;
    forgetPlace(objects, objectId, dragged);
  }

  return {
    take: (place, bytes) => {
      const { sender, clientId: client, drag } = place;
      const mine = clients.get(client) ?? { client, sender, objects: new Map(), newestAnswer: 0 };

      if (drag.fields.length === 0) {
        end(mine, drag);
      } else if (bytes <= dragBytes) {
        show(mine, place);
      }

      goOn(mine);
    },
    passedBy: ({ clientId, number, changes }) => {
      const objects = clients.get(clientId)?.objects;

      for (const { kind } of changes) {
        const objectId = kind.case === "unknown" ? "" : kind.value.objectId;
        const dragged = objects?.get(objectId);

        if (objects !== undefined && dragged !== undefined && number >= dragged.nextEdit) {
          dragged.drop = number;
          forgetPlace(objects, objectId, dragged);
        }
      }
    },
    willAnswer: ({ clientId, number }) => {
      undecided.add(nameOf(clientId, number));
    },
    answered: (edit, isSaved) => {
      const { clientId, number } = edit;
      const mine = clients.get(clientId);

      undecided.delete(nameOf(clientId, number));

      if (mine === undefined) {
        return;
      }

      mine.newestAnswer = Math.max(mine.newestAnswer, number);

      for (const [objectId, dragged] of [...mine.objects]) {
        if (dragged.drop === number && isSaved && touches(edit, objectId)) {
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
        if (dragged.drop !== undefined && !undecided.has(nameOf(client, dragged.drop))) {
          dragged.drop = undefined;
        }

        dragged.isOver = true;
        forgetPlace(mine.objects, objectId, dragged);
      }

      goOn(mine);
    },
  };
}
