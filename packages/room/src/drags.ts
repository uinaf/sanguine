import type { Edit, PeerDrag } from "@sanguine.build/proto/v1";

import { dragBytes, dragObjects, dragRoomBytes, dragsMs, leastMessageBytes } from "./budget.ts";
import type { Clock } from "./clock.ts";
import { Broken, encode } from "./sending.ts";

type Dragged = { waits: PeerDrag | undefined; isShown: boolean; isDropped: boolean };

type Mine = { author: PeerDrag["author"]; objects: Map<string, Dragged> };

export type Readers = {
  readonly count: number;
  readonly send: (message: Uint8Array) => void;
};

export type Drags = {
  /** `bytes` is the size of the message that brought the drag. */
  readonly take: (drag: PeerDrag, bytes: number) => void;
  /** An edit is newer than each place that still waits, so the ones of its objects never go out. */
  readonly passedBy: (edit: Edit) => void;
  /** Ends every drag of a client that is gone. */
  readonly leaves: (client: string) => void;
};

const isEnd = ({ drag }: PeerDrag): boolean => drag.fields.length === 0;

const costOf = ({ length }: Uint8Array): number => Math.max(length, leastMessageBytes);

/**
 * Sends the first drag after a quiet round at once, and then the newest one of each object in every
 * round. So the room wakes up once more after the last one, and not again. A drag is
 * never stored, so a place that does not fit waits for the next round or for a newer one. The end of
 * a drag that others saw always goes out, and before any place. It waits for one round, because the
 * entry of its drop may still be on its way to the disk.
 */
export function relayDrags(
  clock: Clock,
  stopped: AbortSignal,
  report: (error: Error) => void,
  readersBut: (client: string) => Readers,
): Drags {
  const clients = new Map<string, Mine>();
  let isRunning = false;

  function sendEnds({ objects }: Mine, most: number, send: Readers["send"]): number {
    let left = most;

    for (const [objectId, { waits }] of [...objects]) {
      if (waits === undefined || !isEnd(waits)) {
        continue;
      }

      const message = encode({ case: "drag", value: waits });
      const cost = costOf(message);

      if (cost > left && left < most) {
        return 0;
      }

      left -= cost;
      objects.delete(objectId);
      send(message);
    }

    return left;
  }

  function sendPlaces(
    { objects }: Mine,
    { most, unused }: { most: number; unused: number },
    send: Readers["send"],
  ): void {
    let left = unused;

    for (const [objectId, dragged] of [...objects]) {
      if (dragged.waits === undefined || isEnd(dragged.waits)) {
        continue;
      }

      const message = encode({ case: "drag", value: dragged.waits });
      const cost = costOf(message);

      if (cost > most) {
        forget(objects, objectId, dragged);
        continue;
      }

      left -= cost;

      if (left < 0) {
        return;
      }

      send(message);
      objects.delete(objectId);
      objects.set(objectId, { waits: undefined, isShown: true, isDropped: false });
    }
  }

  function forget(objects: Mine["objects"], objectId: string, dragged: Dragged): void {
    if (dragged.isShown) {
      dragged.waits = undefined;
    } else {
      objects.delete(objectId);
    }
  }

  function sendRound(): void {
    for (const [client, mine] of clients) {
      const { count, send } = readersBut(client);

      if (count === 0) {
        mine.objects.clear();
      }

      const most = Math.min(dragBytes, dragRoomBytes / count);

      sendPlaces(mine, { most, unused: sendEnds(mine, most, send) }, send);

      if (mine.objects.size === 0) {
        clients.delete(client);
      }
    }
  }

  const isWaiting = (): boolean =>
    clients
      .values()
      .some(({ objects }) => objects.values().some(({ waits }) => waits !== undefined));

  async function run(first: "at once" | "after a round"): Promise<void> {
    if (isRunning) {
      return;
    }

    isRunning = true;

    try {
      if (first === "after a round") {
        await clock.sleep(dragsMs, stopped);
      }

      while (isWaiting() && !stopped.aborted) {
        sendRound();
        await clock.sleep(dragsMs, stopped);
      }
    } catch (error) {
      report(new Broken("a round of drags failed", { cause: error }));
    } finally {
      isRunning = false;
    }
  }

  function end(client: string, { author, objects }: Mine, objectId: string): void {
    const dragged = objects.get(objectId);

    if (dragged?.isShown === true) {
      dragged.waits = { author, clientId: client, drag: { objectId, fields: [] } };
    } else {
      objects.delete(objectId);
    }
  }

  function endDropped(client: string, mine: Mine): void {
    for (const [objectId, { isDropped }] of mine.objects) {
      if (isDropped) {
        end(client, mine, objectId);
      }
    }
  }

  function show(mine: Mine, drag: PeerDrag): void {
    const { objectId } = drag.drag;
    const known = mine.objects.get(objectId);

    if (known !== undefined) {
      known.waits = drag;
      known.isDropped = false;
    } else if (mine.objects.size < dragObjects) {
      mine.objects.set(objectId, { waits: drag, isShown: false, isDropped: false });
    } else {
      endDropped(drag.clientId, mine);
    }
  }

  return {
    take: (drag, bytes) => {
      const { author, clientId } = drag;
      const mine = clients.get(clientId) ?? { author, objects: new Map() };

      if (isEnd(drag)) {
        end(clientId, mine, drag.drag.objectId);
      } else if (bytes <= dragBytes) {
        show(mine, drag);
      }

      if (mine.objects.size > 0) {
        clients.set(clientId, mine);
        void run(isEnd(drag) ? "after a round" : "at once");
      } else {
        clients.delete(clientId);
      }
    },
    passedBy: ({ clientId, changes }) => {
      const objects = clients.get(clientId)?.objects;

      for (const { kind } of changes) {
        const objectId = kind.case === "unknown" ? "" : kind.value.objectId;
        const dragged = objects?.get(objectId);

        if (objects !== undefined && dragged !== undefined) {
          dragged.isDropped = true;

          if (dragged.waits !== undefined && !isEnd(dragged.waits)) {
            forget(objects, objectId, dragged);
          }
        }
      }
    },
    leaves: (client) => {
      const mine = clients.get(client);

      if (mine === undefined) {
        return;
      }

      for (const objectId of [...mine.objects.keys()]) {
        end(client, mine, objectId);
      }

      if (mine.objects.size > 0) {
        void run("after a round");
      } else {
        clients.delete(client);
      }
    },
  };
}
