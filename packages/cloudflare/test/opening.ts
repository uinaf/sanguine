import { openObjectClients, openObjectJournal } from "@sanguine.build/journal/object";
import { openRooms, type Rooms } from "@sanguine.build/room";

import { seat } from "../src/canvas.ts";
import { keepWithObject } from "../src/claims.ts";
import type { ObjectState } from "../src/platform.ts";
import type { Bindings } from "../src/server.ts";

const newId = () => crypto.randomUUID();

/** Its room never finishes opening, and one page may wait for it. */
export class Canvas {
  readonly #rooms: Rooms;

  constructor({ storage }: ObjectState) {
    const journal = openObjectJournal(storage, newId);

    this.#rooms = openRooms({
      claims: keepWithObject({ journal, now: Date.now, newId }),
      ...{ journal, newId, clients: openObjectClients(storage), memory: { connections: 1 } },
      grantsHolds: false,
      clock: { now: Date.now, sleep: () => new Promise(() => {}) },
      newMark: () => new Uint8Array(8),
      digest: () => new Uint8Array(32),
      nextTurn: async () => {},
      openCore: () => new Promise(() => {}),
      report: () => {},
    });
  }

  async fetch(): Promise<Response> {
    return seat(this.#rooms, { canvas: "plan", person: "you" });
  }
}

export default {
  fetch: (request: Request, { CANVAS }: Bindings) => CANVAS.getByName("plan").fetch(request),
};
