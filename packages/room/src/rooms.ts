import { decodeClientMessage, ReconnectReason } from "@sanguine.build/proto/v1";

import { helloBytes, silenceMs } from "./budget.ts";
import { later, withOwnSignals } from "./clock.ts";
import { newPlace } from "./place.ts";
import {
  type Door,
  type Host,
  openRoom,
  type Peer,
  type Room,
  type RoomState,
  type Seat,
} from "./room.ts";
import { encode } from "./sending.ts";
import { memoryOf } from "./shares.ts";
import { mustStay, newTraps, type Traps } from "./traps.ts";
import { windowsOf } from "./window.ts";

export type {
  CheckSnapshot,
  Clients,
  Clock,
  Door,
  Finding,
  Host,
  Peer,
  Problem,
  Room,
  RoomState,
  Seat,
  Sending,
  SnapshotHost,
} from "./room.ts";

export { type Memory, smallHost, type Windows } from "./budget.ts";

export interface Rooms {
  /** One message may arrive while the room opens, and it waits for it. A second one ends the seat. */
  readonly join: (canvas: string, peer: Peer) => Seat;
  /** For saves of artifacts. It opens the room, and it fails when the room does not open. */
  readonly door: (canvas: string) => Promise<Door>;
  readonly state: (canvas: string) => RoomState | "closed";
  readonly close: () => void;
}

function isHello(message: Uint8Array): boolean {
  const read = message.length <= helloBytes ? decodeClientMessage(message) : undefined;

  return read?.ok === true && read.value.kind.case === "hello";
}

/** Opens a room when somebody joins. After a room stepped down, the next one claims again. */
export function openRooms(host: Host): Rooms {
  const opening = new Map<string, Promise<Room>>();
  const open = new Map<string, Room>();
  const traps = new Map<string, Traps>();
  const waiting = new Map<string, Set<Peer>>();
  const clock = withOwnSignals(host.clock);
  const closed = new AbortController();
  const place = newPlace();

  windowsOf(host.windows);

  const { connections } = memoryOf(host.memory);

  const sleep: Traps["sleep"] = (ms, stopped) =>
    clock.sleep(ms, AbortSignal.any([closed.signal, stopped]));

  const isShut = (canvas: string): boolean =>
    closed.signal.aborted || traps.get(canvas)?.closed.signal.aborted === true;

  function waitsFor(canvas: string, peer: Peer): boolean {
    const peers = waiting.get(canvas) ?? new Set();

    if (peers.size >= connections) {
      return false;
    }

    waiting.set(canvas, peers.add(peer));

    return true;
  }

  function waitsNoMore(canvas: string, peer: Peer): void {
    const peers = waiting.get(canvas);

    if (peers?.delete(peer) === true && peers.size === 0) {
      waiting.delete(canvas);
    }
  }

  function roomOf(canvas: string): Promise<Room> {
    const known = opening.get(canvas);

    if (known !== undefined) {
      return known;
    }

    const remembered = traps.get(canvas) ?? newTraps(sleep);

    const forget = () => {
      opening.delete(canvas);
      open.delete(canvas);

      if (mustStay(remembered)) {
        traps.set(canvas, remembered);
      } else {
        traps.delete(canvas);
      }
    };

    const next = openRoom(canvas, host, { traps: remembered, place }).then((room) => {
      open.set(canvas, room);
      void room.ended.then(forget);

      if (closed.signal.aborted) {
        room.stepDown();
      }

      return room;
    });

    opening.set(canvas, next);
    next.catch(forget);

    return next;
  }

  return {
    door: async (canvas) => {
      if (!isShut(canvas)) {
        const { door } = await roomOf(canvas);

        if (!door.ended.aborted) {
          return door;
        }
      }

      if (closed.signal.aborted) {
        throw new Error("the server is closed");
      }

      throw new Error(
        isShut(canvas)
          ? `this server keeps the canvas "${canvas}" closed`
          : `the room "${canvas}" ended while it opened`,
      );
    },
    state: (canvas) => open.get(canvas)?.state() ?? "closed",
    close: () => {
      closed.abort();

      for (const room of open.values()) {
        room.stepDown();
      }
    },
    join: (canvas, peer) => {
      let hello: Uint8Array | undefined;
      let seat: Seat | "left" | undefined;
      let stopWaiting: (() => void) | undefined;

      const leave = () => {
        if (seat !== undefined && seat !== "left") {
          seat.leave();
        }

        seat = "left";
        hello = undefined;
        waitsNoMore(canvas, peer);
        stopWaiting?.();
      };

      const turnAway = () => {
        leave();
        peer.close();
      };

      const enter = async () => {
        if (isShut(canvas)) {
          turnAway();

          return;
        }

        if (!waitsFor(canvas, peer)) {
          peer.send(encode({ case: "reconnect", value: { reason: ReconnectReason.full } }));
          turnAway();

          return;
        }

        stopWaiting = later(clock, silenceMs, turnAway);

        const room = await roomOf(canvas);

        waitsNoMore(canvas, peer);
        stopWaiting?.();

        if (seat !== "left") {
          seat = room.join(peer);

          if (hello !== undefined) {
            seat.receive(hello);
            hello = undefined;
          }
        }
      };

      enter().catch((error: unknown) => {
        host.report({
          canvas,
          error: new Error(`the room "${canvas}" does not open`, { cause: error }),
        });
        turnAway();
      });

      return {
        receive: (message) => {
          if (seat === undefined && (hello !== undefined || !isHello(message))) {
            turnAway();
          } else if (seat === undefined) {
            hello = message.slice();
            stopWaiting?.();
          } else if (seat !== "left") {
            seat.receive(message);
          }
        },
        leave,
      };
    },
  };
}
