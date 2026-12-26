import { decodeClientMessage, ReconnectReason } from "@sanguine.build/proto/v1";

import { helloBytes, silenceMs } from "./budget.ts";
import { answerTo } from "./commit.ts";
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
  Growth,
  Packer,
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

export { type Claims, type Kept, keepWithTimer, type TimerHost } from "./claims.ts";

export interface Rooms {
  /** One message may arrive while the room opens, and it waits for it. A second one ends the seat. */
  readonly join: (canvas: string, peer: Peer) => Seat;
  /** For saves of artifacts. It opens the room, and it fails when the room does not open. */
  readonly door: (canvas: string) => Promise<Door>;
  readonly state: (canvas: string) => RoomState | "closed";
  /**
   * Call it before the server ends, and wait for it. Every room takes no new edit, waits 5 seconds at
   * most for its last save and gives its canvas back. Without this call, the next server waits until
   * the claim of this one runs out.
   */
  readonly stop: () => Promise<void>;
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

    const shared = { traps: remembered, place };

    const next = openRoom(canvas, host, shared, closed.signal).then((room) => {
      open.set(canvas, room);
      void room.ended.then(forget);

      if (closed.signal.aborted) {
        void room.stop();
      }

      return room;
    });

    opening.set(canvas, next);
    next.catch(forget);

    return next;
  }

  return {
    door: async (canvas) => {
      let hasEnded = true;

      if (!isShut(canvas)) {
        const { door } = await roomOf(canvas);

        if (door.isOpen()) {
          return door;
        }

        hasEnded = door.ended.aborted;
      }

      if (closed.signal.aborted) {
        throw new Error("the server is closed");
      }

      if (isShut(canvas)) {
        throw new Error(`this server keeps the canvas "${canvas}" closed`);
      }

      throw new Error(
        hasEnded
          ? `the room "${canvas}" ended while it opened`
          : `the canvas "${canvas}" can only be read (R4)`,
      );
    },
    state: (canvas) => open.get(canvas)?.state() ?? "closed",
    stop: async () => {
      closed.abort();
      await Promise.all(
        [...opening.values()].map(async (each) => {
          const room = await answerTo(() => each, clock, new AbortController().signal);

          await room?.stop();
        }),
      );
      await host.claims.stop();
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
        if (!closed.signal.aborted) {
          host.report({
            canvas,
            error: new Error(`the room "${canvas}" does not open`, { cause: error }),
          });
        }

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
