import { decodeClientMessage, type Hello, ReconnectReason } from "@sanguine.build/proto/v1";

import {
  canBePlace,
  checkSecrets,
  strangeName,
  tellSeldom,
  type WhyEnded,
} from "@sanguine.build/access/inside";
import { helloBytes, silenceMs, strangers } from "./budget.ts";
import { checkedEnd, type EndAccess, type EndResult } from "./ends.ts";
import { answerTo } from "./commit.ts";
import { later, withOwnSignals } from "./clock.ts";
import { openGate, type PeerPass, type Reached, refusesAgents } from "./gate.ts";
import { newOut, OnlyReadable, type Out } from "./out.ts";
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
import { countSetbacks } from "./setbacks.ts";
import { longestOf } from "./length.ts";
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

export { type LongestLog, type Memory, smallHost, type Windows } from "./budget.ts";

export type { EndAccess, EndResult } from "./ends.ts";

export type { Passes, Reached } from "./gate.ts";

export {
  InvalidSuggestion,
  openReview,
  type Review,
  type ReviewOptions,
  type Suggestion,
} from "./review.ts";

/** Their pass says who they are. */
export type Stranger = Pick<Peer, "send" | "close"> & {
  readonly sender?: undefined;
  /**
   * Only for a host that has checked itself who this is. It signs the pass, and the page never gets it.
   * Without it, the page must bring one, and nothing opens before that is checked.
   */
  readonly getPass?: PeerPass["sign"];
};

export { type Claims, type Kept, keepWithTimer, type TimerHost } from "./claims.ts";

export interface Rooms {
  /** Route to the owner first. Only a failed delivery authorizes a stop claim (S2, O9). */
  readonly endAccess: (
    canvas: string,
    request: EndAccess,
    takeover?: "owner_unreachable",
  ) => Promise<EndResult>;
  /** One message may arrive while the room opens, and it waits for it. A second one ends the seat. */
  readonly join: (canvas: string, visitor: Peer | Stranger) => Seat;
  /** For saves of artifacts. It opens the room, and it fails when the room does not open. */
  readonly door: (canvas: string) => Promise<Door>;
  /**
   * The newest entry that is stored. A backend signs a pass for it. It opens the room, so check first who
   * asks. It fails when the room does not open.
   */
  readonly reached: (canvas: string) => Promise<Reached>;
  readonly state: (canvas: string) => RoomState | "closed";
  /**
   * For the operator, after the repair of a canvas that could only be read (R4). The room ends as with
   * `stop`, its pages connect again by themselves, and the first one opens it from the journal. Without
   * a repair it can only be read again, and `report` hears why again.
   */
  readonly reopen: (canvas: string) => Promise<void>;
  /**
   * Call it before the server ends, and wait for it. Every room takes no new edit, waits 5 seconds at
   * most for its last save and gives its canvas back. Without this call, the next server waits until
   * the claim of this one runs out.
   */
  readonly stop: () => Promise<void>;
}

function helloIn(message: Uint8Array): Hello | undefined {
  const read = message.length <= helloBytes ? decodeClientMessage(message) : undefined;

  return read?.ok === true && read.value.kind.case === "hello" ? read.value.kind.value : undefined;
}

/** Opens a room when somebody joins. After a room stepped down, the next one claims again. */
export function openRooms(host: Host, out: Out = newOut(host.clock)): Rooms {
  const opening = new Map<string, Promise<Room>>();
  const open = new Map<string, Room>();
  const ending = new Map<string, Promise<void>>();
  const traps = new Map<string, Traps>();
  const waiting = new Map<string, Set<Peer | Stranger>>();
  const unknown = new Set<Peer | Stranger>();
  const reading = new Map<string, Set<() => void>>();
  const clock = withOwnSignals(host.clock);
  const closed = new AbortController();
  const place = newPlace();

  windowsOf(host.windows);
  longestOf(host.longestLog);

  if (host.passes?.reach === "network") {
    throw new Error(
      "A server with agents may only listen on this computer, because a stopped agent could start again with an old pass (S13, #47).",
    );
  }

  if (host.passes !== undefined) {
    checkSecrets(host.passes.secrets);
  }

  const restored = countSetbacks(clock, (canvas, error) => {
    host.report({ canvas, error });
  });

  let askedFor = "";

  const tellWhy = tellSeldom<WhyEnded>(clock, (why) => {
    host.report({ canvas: askedFor, error: new Error(`a page needs a new pass: ${why}`) });
  });

  function openGateOf(
    canvas: string,
    { send, getPass }: Stranger,
    turnAway: () => void,
    report: (error: Error) => void,
  ) {
    const { passes } = host;

    if (passes === undefined) {
      throw new Error("This server knows no secret for passes, so it must say who joins.");
    }

    return openGate({
      ...{ canvas, passes, clock, send, turnAway, report, sign: getPass },
      isOut: (personId) => out.has(canvas, personId),
      tell: (why) => {
        if (why !== "ended") {
          askedFor = strangeName(canvas);
          tellWhy(why);
        }
      },
    });
  }

  const { connections } = memoryOf(host.memory);

  const sleep: Traps["sleep"] = (ms, stopped) =>
    clock.sleep(ms, AbortSignal.any([closed.signal, stopped]));

  const isShut = (canvas: string): boolean =>
    closed.signal.aborted || traps.get(canvas)?.closed.signal.aborted === true;

  function waitsFor(canvas: string, peer: Peer | Stranger): boolean {
    const peers = waiting.get(canvas) ?? new Set();

    if (peers.size >= connections) {
      return false;
    }

    waiting.set(canvas, peers.add(peer));

    return true;
  }

  function waitsNoMore(canvas: string, peer: Peer | Stranger): void {
    const peers = waiting.get(canvas);

    if (peers?.delete(peer) === true && peers.size === 0) {
      waiting.delete(canvas);
    }
  }

  function endReading(canvas: string): void {
    for (const end of reading.get(canvas) ?? []) {
      end();
    }
  }

  async function whileReading<Result>(
    canvas: string,
    end: () => void,
    read: () => Promise<Result>,
  ): Promise<Result> {
    const ends = reading.get(canvas) ?? new Set();

    reading.set(canvas, ends.add(end));

    try {
      return await read();
    } finally {
      ends.delete(end);

      if (ends.size === 0) {
        reading.delete(canvas);
      }
    }
  }

  function endRoom(canvas: string, room: Room): Promise<void> {
    const known = ending.get(canvas);

    if (known !== undefined) {
      return known;
    }

    const over = room.stop().finally(() => ending.delete(canvas));

    ending.set(canvas, over);

    return over;
  }

  type First = { request: EndAccess; result?: EndResult; conflict?: Error };

  async function nextRoomOf(canvas: string, over: Promise<void>, first?: First): Promise<Room> {
    await over;

    if (closed.signal.aborted) {
      throw new Error("the server is closed");
    }

    return roomOf(canvas, first);
  }

  async function endIn(canvas: string, room: Room, request: EndAccess): Promise<EndResult> {
    if (room.door.ended.aborted) {
      return { tag: "not_yet" };
    }

    const { history } = room.reached();
    let answer: EndResult;

    try {
      answer = await room.endAccess(request, (checking) => {
        out.shut(canvas, request.personId, request, history, checking);
      });
    } catch (cause) {
      if (Error.isError(cause) && cause.name === "RequestConflict" && !room.door.ended.aborted) {
        out.resolved(canvas, history, request, "conflict");
      }

      throw cause;
    }

    if (answer.tag === "stored" && !room.door.ended.aborted) {
      out.resolved(canvas, answer.history, request, "stored");
    }

    return answer;
  }

  function reconcile(canvas: string, room: Room): void {
    const { history } = room.reached();
    const pending = out.opened(canvas, history);

    for (const request of pending) {
      void room
        .recognizes(request)
        .then((known) => {
          if (known && !room.door.ended.aborted) {
            out.resolved(canvas, history, request, "stored");
          }
        })
        .catch((cause: unknown) => {
          if (!room.door.ended.aborted) {
            if (Error.isError(cause) && cause.name === "RequestConflict") {
              out.resolved(canvas, history, request, "conflict");
            }

            host.report({
              canvas,
              error: new Error("could not confirm a local removal", { cause }),
            });
          }
        });
    }
  }

  function roomOf(canvas: string, first?: First): Promise<Room> {
    const over = ending.get(canvas);

    if (over !== undefined) {
      return nextRoomOf(canvas, over, first);
    }

    const known = opening.get(canvas);

    if (known !== undefined) {
      if (first === undefined) {
        return known;
      }

      return known.catch((cause: unknown) => {
        if (isShut(canvas)) {
          throw cause;
        }

        return opening.get(canvas) ?? roomOf(canvas, first);
      });
    }

    const remembered = traps.get(canvas) ?? newTraps(sleep);

    const forget = () => {
      if (opening.get(canvas) !== next) {
        return;
      }

      opening.delete(canvas);
      open.delete(canvas);
      endReading(canvas);

      if (mustStay(remembered)) {
        traps.set(canvas, remembered);
      } else {
        traps.delete(canvas);
      }
    };

    const shared = {
      ...{ traps: remembered, place, restored },
      isAwaited: () => waiting.has(canvas),
      unused: () => {
        const room = open.get(canvas);

        if (room !== undefined) {
          void endRoom(canvas, room);
        }
      },
    };

    const start = openRoom(canvas, host, shared, closed.signal, first !== undefined);

    const next = start.then(async (opened) => {
      let room = opened;
      reconcile(canvas, room);

      if (first !== undefined) {
        const before = room.reached().position;

        try {
          first.result = await endIn(canvas, room, first.request);
        } catch (cause) {
          if (!Error.isError(cause) || cause.name !== "RequestConflict") {
            await room.stop();
            throw cause;
          }

          first.conflict = cause;
          first.result = { tag: "not_yet" };
        }

        if (room.reached().position === before && !room.door.ended.aborted) {
          await room.stop();

          if (!closed.signal.aborted) {
            room = await openRoom(canvas, host, shared, closed.signal);
            reconcile(canvas, room);

            if (first.result?.tag === "stored" && room.reached().history !== first.result.history) {
              first.result = { tag: "not_yet" };
            }
          }
        }
      }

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

  async function openRoomOf(canvas: string): Promise<Room> {
    if (!isShut(canvas)) {
      const room = await roomOf(canvas);

      if (!closed.signal.aborted && !room.door.ended.aborted) {
        room.isUsed();

        return room;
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
  }

  return {
    endAccess: async (canvas, given, takeover) => {
      const request = checkedEnd(given);
      out.check(canvas, request);

      if (isShut(canvas)) {
        return { tag: "not_yet" };
      }

      try {
        const first: First | undefined = takeover === "owner_unreachable" ? { request } : undefined;
        const room = open.get(canvas) ?? (await roomOf(canvas, first));

        if (first?.conflict !== undefined) {
          throw first.conflict;
        }

        const answer = first?.result ?? (await endIn(canvas, room, request));

        return await room.waitForRemoval(answer);
      } catch (cause) {
        if (Error.isError(cause) && cause.name === "RequestConflict") {
          throw cause;
        }

        host.report({ canvas, error: new Error("could not end access", { cause }) });

        return { tag: "not_yet" };
      }
    },
    door: async (canvas) => {
      const { door, readOnly } = await openRoomOf(canvas);

      if (readOnly) {
        throw new OnlyReadable(`the canvas "${canvas}" can only be read (R4)`);
      }

      if (!door.isOpen()) {
        throw new Error(`artifact saves for "${canvas}" are paused during an access change`);
      }

      return door;
    },
    reached: async (canvas) => (await openRoomOf(canvas)).reached(),
    state: (canvas) => open.get(canvas)?.state() ?? "closed",
    reopen: async (canvas) => {
      const room = await opening.get(canvas)?.catch(() => undefined);

      await (room === undefined ? ending.get(canvas) : endRoom(canvas, room));
    },
    stop: async () => {
      closed.abort();
      [...reading.keys()].forEach(endReading);
      await Promise.all([
        ...ending.values(),
        ...[...opening.values()].map(async (each) => {
          const room = await answerTo(() => each, clock, new AbortController().signal);

          await room?.stop();
        }),
      ]);
      await host.claims.stop();
    },
    join: (canvas, visitor) => {
      const isVouchedFor = visitor.sender !== undefined || visitor.getPass !== undefined;

      if (isVouchedFor && host.passes !== undefined && refusesAgents(host.passes)) {
        throw new Error("On a network, every page has to bring its own pass.");
      }

      const signed = Promise.withResolvers<string>();
      let hello: Uint8Array | undefined;
      let seat: Seat | "left" | undefined;
      let stopWaiting: (() => void) | undefined;

      const hasLeft = (): boolean => seat === "left";

      const leave = () => {
        if (seat !== undefined && seat !== "left") {
          seat.leave();
        }

        seat = "left";
        hello = undefined;
        waitsNoMore(canvas, visitor);
        unknown.delete(visitor);
        stopWaiting?.();
        gate?.pass.leave();
        stopWatching?.();
        signed.resolve("");
      };

      const turnAway = () => {
        leave();
        visitor.close();
      };

      let isKnown = isVouchedFor;

      const report = (error: Error) => {
        host.report({ canvas: isKnown ? canvas : strangeName(canvas), error });
      };

      const gate =
        visitor.sender === undefined ? openGateOf(canvas, visitor, turnAway, report) : undefined;

      const stopWatching = gate === undefined ? undefined : out.watch(canvas, gate.look);

      const turnAwayWith = (reason: ReconnectReason) => {
        try {
          visitor.send(encode({ case: "reconnect", value: { reason } }));
        } catch (cause) {
          turnAway();
          report(new Error("a connection did not take a message", { cause }));

          return;
        }

        turnAway();
      };

      const stepDown = () => {
        if (!hasLeft()) {
          turnAwayWith(ReconnectReason.steppedDown);
        }
      };

      const sayFull = () => {
        turnAwayWith(ReconnectReason.full);
      };

      const readPass = async (given: Promise<string>): Promise<Peer | undefined> => {
        const sender = await gate?.read(await given);
        const { send } = visitor;

        const close = () => {
          stopWatching?.();
          visitor.close();
        };

        return gate === undefined || sender === undefined
          ? undefined
          : { sender, send, close, pass: gate.pass };
      };

      const enter = async () => {
        if (isShut(canvas)) {
          turnAway();

          return;
        }

        const getPass = visitor.sender === undefined ? visitor.getPass : undefined;
        const isStranger = visitor.sender === undefined && getPass === undefined;

        if (isStranger && !canBePlace(canvas)) {
          turnAway();

          return;
        }

        if (isStranger && unknown.size >= strangers.most) {
          sayFull();

          return;
        }

        if (isStranger) {
          unknown.add(visitor);
        }

        stopWaiting = later(clock, isStranger ? strangers.helloMs : silenceMs, turnAway);

        const known = isStranger
          ? await whileReading(canvas, stepDown, () => readPass(signed.promise))
          : visitor;

        unknown.delete(visitor);

        if (known === undefined) {
          return;
        }

        isKnown = true;

        if (!waitsFor(canvas, visitor)) {
          sayFull();

          return;
        }

        const room = await roomOf(canvas);

        const peer =
          known.sender === undefined
            ? await whileReading(canvas, stepDown, async () =>
                getPass === undefined ? undefined : readPass(getPass(room.reached())),
              )
            : known;

        if (peer === undefined) {
          return;
        }

        waitsNoMore(canvas, visitor);
        stopWaiting?.();

        if (!hasLeft()) {
          seat = room.join(peer);

          if (hello !== undefined) {
            seat.receive(hello);
            hello = undefined;
          }
        }
      };

      enter().catch((cause: unknown) => {
        turnAway();

        if (!closed.signal.aborted) {
          const name = isKnown ? canvas : strangeName(canvas);

          report(new Error(`the room "${name}" does not open`, { cause }));
        }
      });

      return {
        receive: (message) => {
          const said = seat === undefined ? helloIn(message) : undefined;

          if (seat === undefined && (hello !== undefined || said === undefined)) {
            turnAway();
          } else if (seat === undefined) {
            hello = message.slice();
            stopWaiting?.();
            signed.resolve(said?.pass ?? "");
          } else if (seat !== "left") {
            seat.receive(message);
          }
        },
        leave,
      };
    },
  };
}
