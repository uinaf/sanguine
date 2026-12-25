import { blockedMs } from "./budget.ts";
import { withOwnSignals } from "./clock.ts";
import { type Host, openRoom, type Peer, type Room, type RoomState, type Seat } from "./room.ts";
import { newTraps, type Traps } from "./traps.ts";

export type { Clients, Clock, Host, Peer, Problem, Room, RoomState, Seat } from "./room.ts";

export interface Rooms {
  /** Messages that arrive while the room opens wait for it. */
  readonly join: (canvas: string, peer: Peer) => Seat;
  readonly state: (canvas: string) => RoomState | "closed";
  readonly close: () => void;
}

/** Opens a room when somebody joins. After a room stepped down, the next one claims again. */
export function openRooms(host: Host): Rooms {
  const opening = new Map<string, Promise<Room>>();
  const open = new Map<string, Room>();
  const traps = new Map<string, Traps>();
  const clock = withOwnSignals(host.clock);
  const closed = new AbortController();
  const minute = () => clock.sleep(blockedMs, closed.signal);

  function roomOf(canvas: string): Promise<Room> {
    const known = opening.get(canvas);

    if (known !== undefined && open.get(canvas)?.state() !== "stepped down") {
      return known;
    }

    const remembered = traps.get(canvas) ?? newTraps(minute);

    traps.set(canvas, remembered);

    const forget = () => {
      if (opening.get(canvas) !== next) {
        return;
      }

      opening.delete(canvas);
      open.delete(canvas);

      if (remembered.alone.size + remembered.taken.size === 0) {
        traps.delete(canvas);
      }
    };

    const next = openRoom(canvas, host, remembered).then((room) => {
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
    state: (canvas) => open.get(canvas)?.state() ?? "closed",
    close: () => {
      closed.abort();

      for (const room of open.values()) {
        room.stepDown();
      }
    },
    join: (canvas, peer) => {
      const early: Array<Uint8Array> = [];
      let seat: Seat | "left" | undefined;

      const enter = async () => {
        if (closed.signal.aborted) {
          peer.close();

          return;
        }

        const first = await roomOf(canvas);
        const isOver = first.state() === "stepped down" && !closed.signal.aborted;
        const room = isOver ? await roomOf(canvas) : first;

        if (seat !== "left") {
          seat = room.join(peer);

          for (const message of early.splice(0)) {
            seat.receive(message);
          }
        }
      };

      enter().catch((error: unknown) => {
        host.report({
          canvas,
          error: new Error(`the room "${canvas}" does not open`, { cause: error }),
        });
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
