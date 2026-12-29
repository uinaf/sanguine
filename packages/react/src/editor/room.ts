import type { CanvasOptions } from "@sanguine.build/client/browser";
import type { DrawingState, OpenDrawing, Peer } from "@sanguine.build/client/drawing";
import type { Mark } from "@sanguine.build/client/editor";
import { createElement, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { Frame, type Look } from "./frame.ts";
import { PeerView } from "./peer.ts";
import { UnsavedList } from "./unsaved.ts";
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
  readonly url: string;
  readonly presence: string | undefined;
  readonly getPass: Room["getPass"];
};

type Open = {
  readonly name: "open";
  readonly drawing: OpenDrawing;
  readonly isLoaded: boolean;
  readonly marks: ReadonlyArray<Mark>;
  readonly peers: ReadonlyArray<Peer>;
  readonly unsaved: ReadonlyArray<Unsaved>;
  readonly now: DrawingState;
  readonly act: (acting: Promise<void>) => void;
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
    url: String(url ?? `/sanguine/canvas/${encodeURIComponent(id)}`),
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

type Shown = {
  readonly session: Session;
  readonly state: State;
  readonly problem: string | null;
};

type Props = Look & { readonly room: Room; readonly report: (problem: Error) => void };

export function RoomEditor({ room, report, ...look }: Props): ReactNode {
  const session = useSession(room);
  const [shown, setShown] = useState<Shown>({ session, state: opening, problem: null });
  const tell = useEffectEvent(report);

  useEffect(() => {
    const { id, url, presence, getPass } = session.address;
    let isOver = false;
    let isLoaded = false;
    let problem: string | null = null;
    let drawing: OpenDrawing | undefined;

    const show = (state: State): void => {
      if (!isOver) {
        setShown({ session, state, problem });
      }
    };

    const act = (acting: Promise<void>): void => {
      acting.then(
        () => {
          problem = null;
          look();
        },
        (cause: unknown) => {
          if (!isOver) {
            const error = toError(cause);

            tell(error);
            problem = error.message;
            look();
          }
        },
      );
    };

    const look = (): void => {
      if (drawing !== undefined) {
        const { marks, peers, state, unsaved } = drawing;

        show({
          ...{ name: "open", drawing, isLoaded, act },
          ...{ marks: marks(), peers: peers(), unsaved: unsaved(), now: state() },
        });
      }
    };

    async function open(): Promise<void> {
      const { openDrawing } = await import("@sanguine.build/client/drawing");

      if (isOver) {
        return;
      }

      const opened = await openDrawing({
        ...{ id, url, onChange: look },
        report: (error) => {
          tell(error);
        },
        ...(presence === undefined ? null : { presence }),
        ...(getPass === undefined ? null : { getPass }),
      });

      if (isOver) {
        opened.close();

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
      drawing?.close();
      setShown({ session, state: opening, problem: null });
    };
  }, [session]);

  const { state, problem } = shown.session === session ? shown : { state: opening, problem: null };

  if (state.name !== "open") {
    return createElement(Frame, {
      ...look,
      ...{ session: session.number, marks: nothing, save: () => {} },
      ...{ isOpen: false, status: words[state.name] },
    });
  }

  const { drawing, isLoaded, marks, peers, unsaved, now, act } = state;
  const isListed = unsaved.some(({ message, next }) => `${message} ${next}`.trim() === problem);

  return createElement(Frame, {
    ...look,
    ...{ session: session.number, marks, presence: drawing.showPresence },
    save: (id, ink) => {
      act(drawing.save(id, ink));
    },
    isOpen: isLoaded && now.canEdit,
    status: describeState({ now, isLoaded, unsaved }),
    notes: [
      problem !== null &&
        !isListed &&
        createElement(
          "p",
          { key: "problem", className: "sanguine-problem", role: "alert" },
          problem,
        ),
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
