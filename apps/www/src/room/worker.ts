import { sha256 } from "@noble/hashes/sha2.js";
import { openCore } from "@sanguine.build/core";
import type { ClaimingJournal, ClientIds } from "@sanguine.build/journal";
import { keepWithTimer, openRooms, type Rooms } from "@sanguine.build/room";
import { wrap } from "comlink";

import { canvasId, clock, type Request } from "./shared.ts";

let rooms: Rooms;
const newId = () => crypto.randomUUID();

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const { port } = data;

  if ("module" in data) {
    const journal = wrap<ClaimingJournal & ClientIds>(port);

    const claims = keepWithTimer({
      journal,
      clock,
      newId,
      address: newId(),
      steady: () => performance.now(),
      mayLiveAt: () => false,
    });

    rooms = openRooms({
      journal,
      clients: journal,
      claims,
      newId,
      clock,
      openCore: () => openCore(data.module),
      newMark: () => crypto.getRandomValues(new Uint8Array(8)),
      digest: sha256,
      nextTurn: () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
      grantsHolds: false,
      report: ({ error }) => reportError(error),
    });

    return;
  }

  const seat = rooms.join(canvasId, {
    sender: data.sender,
    send: (bytes) => port.postMessage(bytes),
    close: () => {
      port.postMessage(null);
      port.close();
    },
  });

  port.onmessage = ({ data }: MessageEvent<Uint8Array | null>) => {
    if (data === null) {
      seat.leave();
      port.close();
    } else {
      seat.receive(data);
    }
  };
};
