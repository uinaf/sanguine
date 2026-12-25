import { type Edit, encodeServerMessage, type PeerDrag } from "@sanguine.build/proto/v1";

import { dragBytes, dragsMs } from "./budget.ts";
import type { Clock } from "./clock.ts";

type Newest = { bytes: number; drags: Map<string, { drag: PeerDrag; bytes: number }> };

/** Sends one message to everybody except the client that it comes from. */
export type SendToOthers = (client: string, message: Uint8Array) => void;

export type Drags = {
  /** `bytes` is the size of the message that brought the drag. */
  readonly take: (drag: PeerDrag, bytes: number) => void;
  /** An edit is newer than each drag that still waits, so the ones of its objects never go out. */
  readonly passedBy: (edit: Edit) => void;
};

/**
 * Sends the first drag at once, and then the newest one of each object in every round. A drag is
 * never stored, so one that does not fit is not shown, and the entry of the drop brings the place.
 */
export function relayDrags(clock: Clock, stopped: AbortSignal, sendToOthers: SendToOthers): Drags {
  const newest = new Map<string, Newest>();
  let isRunning = false;

  function sendRound(): void {
    const round = [...newest];

    newest.clear();

    for (const [client, { drags }] of round) {
      for (const { drag } of drags.values()) {
        const message = encodeServerMessage({ kind: { case: "drag", value: drag } });

        if (message.ok) {
          sendToOthers(client, message.bytes);
        }
      }
    }
  }

  async function run(): Promise<void> {
    isRunning = true;

    while (newest.size > 0 && !stopped.aborted) {
      sendRound();
      await clock.sleep(dragsMs, stopped);
    }

    newest.clear();
    isRunning = false;
  }

  return {
    take: (drag, bytes) => {
      const { clientId } = drag;
      const { objectId } = drag.drag;
      const mine: Newest = newest.get(clientId) ?? { bytes: 0, drags: new Map() };
      const total = mine.bytes - (mine.drags.get(objectId)?.bytes ?? 0) + bytes;

      if (total > dragBytes) {
        return;
      }

      mine.bytes = total;
      mine.drags.set(objectId, { drag, bytes });
      newest.set(clientId, mine);

      if (!isRunning) {
        void run();
      }
    },
    passedBy: ({ clientId, changes }) => {
      const mine = newest.get(clientId);

      if (mine === undefined) {
        return;
      }

      for (const { kind } of changes) {
        const objectId = kind.case === "unknown" ? "" : kind.value.objectId;

        mine.bytes -= mine.drags.get(objectId)?.bytes ?? 0;
        mine.drags.delete(objectId);
      }
    },
  };
}
