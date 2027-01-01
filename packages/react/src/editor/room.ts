import type { CanvasOptions } from "@sanguine.build/client/browser";
import type { DrawingState, OpenDrawing, Peer } from "@sanguine.build/client/drawing";
import type { Mark } from "@sanguine.build/client/editor";
import { createElement, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { Frame, type Look } from "./frame.ts";
import { PeerView } from "./peer.ts";
import { keyOf, lostOnly, type Problem, stillTrue, withFailure, withoutItem } from "./problems.ts";
import { type Act, ProblemList, UnsavedList } from "./unsaved.ts";
import { describeState, type Unsaved } from "./words.ts";

type Where =
  | {
      readonly id?: string;
      readonly url?: undefined;
    }
  | {
      readonly id: string;
      readonly url: string | URL;
    };

export type Room = Where & {
  /** The address for cursors and unfinished strokes. Without it, nobody sees them. */
  readonly presence?: string | URL;
  /** The name beside the cursor of a writer. Without it, or with an empty one, there is only a cursor. */
  readonly nameOf?: (writer: string) => string;
  /** Asks your backend for a signed pass. Give a stable function: a new one opens the room again. */
  readonly getPass?: CanvasOptions["getPass"];
};

type Address = {
  readonly id: string;
  readonly url: string | undefined;
  readonly presence: string | undefined;
  readonly getPass: Room["getPass"];
};

type Open = {
  readonly name: "open";
  readonly drawing: OpenDrawing;
  readonly isLoaded: boolean;
  readonly marks: ReadonlyArray<Mark>;
  readonly drags: ReturnType<OpenDrawing["drags"]>;
  readonly peers: ReadonlyArray<Peer>;
  readonly unsaved: ReadonlyArray<Unsaved>;
  readonly now: DrawingState;
  readonly act: Act;
};

type State = { readonly name: "opening" | "failed" } | Open;

const opening: State = { name: "opening" };
const nothing: ReadonlyArray<Mark> = [];

const words = {
  opening: "Opening the drawing",
  failed: "The drawing did not open. Load the page again.",
};

const toError = (cause: unknown): Error =>
  Error.isError(cause) ? cause : new Error("the drawing failed", { cause });

function addressOf(room: Room): Address {
  if (room.url !== undefined && room.id === undefined) {
    throw new TypeError("A drawing with its own url needs its own id.");
  }

  const { id = "drawing", url, presence, getPass } = room;

  return {
    ...{ id, getPass },
    url: url === undefined ? undefined : String(url),
    presence: presence === undefined ? undefined : String(presence),
  };
}

const isSame = (one: Address, other: Address): boolean =>
  one.id === other.id &&
  one.url === other.url &&
  one.presence === other.presence &&
  one.getPass === other.getPass;

type Session = { readonly number: number; readonly address: Address };

function useSession(room: Room): Session {
  const address = addressOf(room);
  const [session, setSession] = useState<Session>({ number: 0, address });

  if (isSame(session.address, address)) {
    return session;
  }

  const next = { number: session.number + 1, address };

  setSession(next);

  return next;
}

const leaving = new Map<string, Promise<void>>();

function leave(id: string, opening: Promise<OpenDrawing>): void {
  const closing = opening.then((opened) => {
    opened.close();
  });

  const over = Promise.allSettled([leaving.get(id), closing]).then(() => {
    if (leaving.get(id) === over) {
      leaving.delete(id);
    }
  });

  leaving.set(id, over);
}

type Shown = { readonly session: Session; readonly state: State };

type Props = Look & { readonly room: Room; readonly report: (problem: Error) => void };

export function RoomEditor({ room, report, ...look }: Props): ReactNode {
  const session = useSession(room);
  const [shown, setShown] = useState<Shown>({ session, state: opening });
  const [problems, setProblems] = useState<ReadonlyArray<Problem>>([]);
  const tell = useEffectEvent(report);

  useEffect(() => {
    const { id, url, presence, getPass } = session.address;
    let isOver = false;
    let isLoaded = false;
    let request: Promise<OpenDrawing> | undefined;
    let drawing: OpenDrawing | undefined;

    const show = (state: State): void => {
      if (!isOver) {
        setShown({ session, state });
      }
    };

    const act: Act = (acting, item) => {
      if (item !== null) {
        setProblems((before) => withoutItem(before, item));
      }

      acting.catch((cause: unknown) => {
        if (!isOver) {
          const error = toError(cause);
          const unsaved = drawing?.unsaved() ?? [];

          tell(error);
          setProblems((before) => withFailure(before, { item, text: error.message }, unsaved));
          look();
        }
      });
    };

    const look = (): void => {
      if (drawing !== undefined) {
        const { marks, peers, state, unsaved } = drawing;

        show({
          ...{ name: "open", drawing, isLoaded, act },
          ...{ marks: marks(), peers: peers(), unsaved: unsaved(), now: state() },
          drags: drawing.drags(),
        });
      }
    };

    async function open(): Promise<void> {
      const { openDrawing } = await import("@sanguine.build/client/browser");

      await leaving.get(id);

      if (isOver) {
        return;
      }

      request = openDrawing({
        ...{ id, onChange: look },
        ...(url === undefined ? null : { url }),
        report: (error) => {
          tell(error);
        },
        ...(presence === undefined ? null : { presence }),
        ...(getPass === undefined ? null : { getPass }),
      });

      const opened = await request;

      if (isOver) {
        return;
      }

      drawing = opened;
      look();
      await opened.loaded;
      isLoaded = true;
      look();
    }

    open().catch((cause: unknown) => {
      if (!isOver) {
        tell(toError(cause));
        show({ name: "failed" });
      }
    });

    return () => {
      isOver = true;

      if (drawing !== undefined) {
        drawing.close();
      } else if (request !== undefined) {
        leave(id, request);
      }

      setShown({ session, state: opening });
      setProblems(lostOnly);
    };
  }, [session]);

  const { state } = shown.session === session ? shown : { state: opening };

  const dismiss = (problem: Problem): void => {
    setProblems((before) => before.filter((each) => keyOf(each) !== keyOf(problem)));
  };

  if (state.name !== "open") {
    return createElement(Frame, {
      ...look,
      ...{ session: session.number, marks: nothing },
      ...{ save: () => {}, saveAll: () => {}, addAll: () => [] },
      ...{ isOpen: false, status: words[state.name] },
      notes: createElement(ProblemList, { problems: lostOnly(problems), dismiss }),
    });
  }

  const { drawing, isLoaded, marks, peers, unsaved, now, act } = state;
  const visible = stillTrue(problems, unsaved);

  return createElement(Frame, {
    ...look,
    ...{ session: session.number, marks, presence: drawing.showPresence },
    drag: (ids, by) => {
      drawing.showDrag(ids, by);
      look.drag?.(ids, by);
    },
    drags: state.drags,
    save: (id, ink) => {
      act(drawing.save(id, ink), null);
    },
    saveAll: (changes) => {
      act(drawing.saveAll(changes), null);
    },
    addAll: (inks) => {
      const { ids, saved } = drawing.addAll(inks);

      act(saved, null);

      return ids;
    },
    isOpen: isLoaded && now.canEdit,
    status: describeState({ now, isLoaded, unsaved, hasProblem: visible.length > 0 }),
    notes: [
      createElement(ProblemList, {
        ...{ key: "problems", problems: visible, dismiss },
      }),
      createElement(UnsavedList, {
        ...{ key: "unsaved", unsaved, act },
        ...{ drop: drawing.drop, sendAgain: drawing.sendAgain },
      }),
    ],
    peers: peers.map((peer) =>
      createElement(PeerView, { key: peer.tab, peer, name: room.nameOf?.(peer.writer) }),
    ),
  });
}
