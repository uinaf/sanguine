import { answerTo } from "./commit.ts";
import { withOwnSignals } from "./clock.ts";
import {
  type Door,
  type Host,
  openRoom,
  type Peer,
  type Room,
  type RoomState,
  type Seat,
} from "./room.ts";
import { mustStay, newTraps, type Traps } from "./traps.ts";
import { windowsOf } from "./window.ts";

export type {
  Clients,
  Clock,
  Door,
  Host,
  Peer,
  Problem,
  Room,
  RoomState,
  Seat,
  Sending,
} from "./room.ts";

export type { Windows } from "./budget.ts";

export { type Claims, type Kept, keepWithTimer, type TimerHost } from "./claims.ts";

export interface Rooms {
  /** Messages that arrive while the room opens wait for it. */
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

/** Opens a room when somebody joins. After a room stepped down, the next one claims again. */
export function openRooms(host: Host): Rooms {
  const opening = new Map<string, Promise<Room>>();
  const open = new Map<string, Room>();
  const traps = new Map<string, Traps>();
  const clock = withOwnSignals(host.clock);
  const closed = new AbortController();

  windowsOf(host.windows);

  const sleep: Traps["sleep"] = (ms, stopped) =>
    clock.sleep(ms, AbortSignal.any([closed.signal, stopped]));

  const isShut = (canvas: string): boolean =>
    closed.signal.aborted || traps.get(canvas)?.closed.signal.aborted === true;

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

    const next = openRoom(canvas, host, remembered, closed.signal).then((room) => {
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
      if (!isShut(canvas)) {
        const { door } = await roomOf(canvas);

        if (door.isOpen()) {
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
    stop: async () => {
      closed.abort();
      await Promise.all(
        [...opening.values()].map(async (each) => {
          const room = await answerTo(() => each, clock, new AbortController().signal);

          await room?.stop();
        }),
      );
    },
    join: (canvas, peer) => {
      const early: Array<Uint8Array> = [];
      let seat: Seat | "left" | undefined;

      const enter = async () => {
        if (isShut(canvas)) {
          peer.close();

          return;
        }

        const room = await roomOf(canvas);

        if (seat !== "left") {
          seat = room.join(peer);

          for (const message of early.splice(0)) {
            seat.receive(message);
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

        peer.close();
      });

      return {
        receive: (message) => {
          if (seat === undefined) {
            early.push(message);
          } else if (seat !== "left") {
            seat.receive(message);
          }
        },
        leave: () => {
          if (seat !== undefined && seat !== "left") {
            seat.leave();
          }

          seat = "left";
        },
      };
    },
  };
}
