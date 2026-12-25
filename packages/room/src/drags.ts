import { type Edit, encodeServerMessage, type PeerDrag } from "@sanguine.build/proto/v1";

import { dragBytes, dragObjects, dragRoomBytes, dragsMs } from "./budget.ts";
import type { Clock } from "./clock.ts";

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

/**
 * Sends the first drag at once, and then the newest one of each object in every round. A drag is
 * never stored, so a place that does not fit waits for the next round or for a newer one. The end of
 * a drag that others saw always goes out, but not at once: the entry of its drop may still be on its
 * way to the disk.
 */
export function relayDrags(
  clock: Clock,
  stopped: AbortSignal,
  readersBut: (client: string) => Readers,
): Drags {
  const clients = new Map<string, Mine>();
  let isRunning = false;

  function sendEnds({ objects }: Mine, { send }: Readers): void {
    for (const [objectId, { waits }] of objects) {
      if (waits !== undefined && isEnd(waits)) {
        const message = encodeServerMessage({ kind: { case: "drag", value: waits } });

        objects.delete(objectId);

        if (message.ok) {
          send(message.bytes);
        }
      }
    }
  }

  function sendPlaces({ objects }: Mine, { count, send }: Readers): void {
    const most = Math.min(dragBytes, dragRoomBytes / count);
    let left = most;

    for (const [objectId, dragged] of [...objects]) {
      if (dragged.waits === undefined) {
        continue;
      }

      const message = encodeServerMessage({ kind: { case: "drag", value: dragged.waits } });

      if (!message.ok || message.bytes.length > most) {
        forget(objects, objectId, dragged);
        continue;
      }

      left -= message.bytes.length;

      if (left < 0) {
        return;
      }

      send(message.bytes);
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
      const readers = readersBut(client);

      sendEnds(mine, readers);
      sendPlaces(mine, readers);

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

    if (first === "after a round") {
      await clock.sleep(dragsMs, stopped);
    }

    while (isWaiting() && !stopped.aborted) {
      sendRound();
      await clock.sleep(dragsMs, stopped);
    }

    isRunning = false;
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
