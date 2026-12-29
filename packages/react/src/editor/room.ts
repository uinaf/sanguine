import type { CanvasOptions } from "@sanguine.build/client/browser";
import type { DrawingState, OpenDrawing, Peer } from "@sanguine.build/client/drawing";
import type { Mark } from "@sanguine.build/client/editor";
import { createElement, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { Frame, type Look } from "./frame.ts";
import { PeerView } from "./peer.ts";

export type Room = {
  /** Keeps the unsent work of this room apart from every other one. Without it, `drawing`. */
  readonly id?: string;
  /** The address of the room. Without it, the one with this `id` on the server of the page. */
  readonly url?: string | URL;
  /** The address for cursors and unfinished strokes. Without it, nobody sees them. */
  readonly presence?: string | URL;
  /** The name beside the cursor of a writer. Without it, or with an empty one, there is only a cursor. */
  readonly nameOf?: (writer: string) => string;
  /** Asks your backend for a signed pass. Give a stable function: a new one opens the room again. */
  readonly getPass?: CanvasOptions["getPass"];
};

type Open = {
  readonly name: "open";
  readonly drawing: OpenDrawing;
  readonly isLoaded: boolean;
  readonly marks: ReadonlyArray<Mark>;
  readonly peers: ReadonlyArray<Peer>;
  readonly now: DrawingState;
};

type State = { readonly name: "opening" | "failed" } | Open;

type Problem = { readonly drawing: OpenDrawing; readonly message: string };

const words = {
  opening: "Opening the drawing",
  failed: "The drawing did not open. Load the page again.",
};

function sayWhy({ isLoaded, now: { why, waiting } }: Open): string | null {
  switch (why) {
    case "offline":
      return isLoaded
        ? `No connection.${waiting > 0 ? " Your changes are not saved yet." : ""}`
        : "No connection. The drawing opens as soon as there is one.";
    case "page_too_old":
      return "This page is too old for its server. Load it again.";
    case "too_many_people":
      return "Too many people are on this drawing. It opens as soon as somebody leaves.";
    case "no_access":
      return "You have no access to this drawing.";
    case "no_pass":
      return "This page cannot check who you are right now. It tries again by itself.";
    case "view_only":
      return "You can only look at this drawing.";
    case "cannot_load":
      return "This page cannot show the newest changes right now. It tries again by itself.";
    default:
      return isLoaded ? null : words.opening;
  }
}

const toError = (cause: unknown): Error =>
  Error.isError(cause) ? cause : new Error("the drawing failed", { cause });

type Props = Look & { readonly room: Room; readonly report: (problem: Error) => void };

export function RoomEditor({ room, report, ...look }: Props): ReactNode {
  const { id = "drawing", getPass } = room;
  const url = String(room.url ?? `/sanguine/canvas/${encodeURIComponent(id)}`);
  const presence = room.presence === undefined ? undefined : String(room.presence);
  const [state, setState] = useState<State>({ name: "opening" });
  const [problem, setProblem] = useState<Problem | null>(null);
  const tell = useEffectEvent(report);

  useEffect(() => {
    let isOver = false;
    let isLoaded = false;
    let drawing: OpenDrawing | undefined;

    const show = (): void => {
      if (!isOver && drawing !== undefined) {
        const { marks, peers, state: read } = drawing;

        setState({
          ...{ name: "open", drawing, isLoaded },
          ...{ marks: marks(), peers: peers(), now: read() },
        });
      }
    };

    async function open(): Promise<void> {
      const { openDrawing } = await import("@sanguine.build/client/drawing");

      if (isOver) {
        return;
      }

      const opened = await openDrawing({
        ...{ id, url, onChange: show },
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
      show();
      await opened.loaded;
      isLoaded = true;
      show();
    }

    open().catch((cause: unknown) => {
      if (!isOver) {
        tell(toError(cause));
        setState({ name: "failed" });
      }
    });

    return () => {
      isOver = true;
      setState({ name: "opening" });
      drawing?.close();
    };
  }, [id, url, presence, getPass]);

  if (state.name !== "open") {
    return createElement(Frame, {
      ...look,
      ...{ marks: [], save: () => {}, isOpen: false, status: words[state.name] },
    });
  }

  const { drawing, isLoaded, marks, peers, now } = state;

  const save = (mark: string | null, ink: string): void => {
    drawing.save(mark, ink).then(
      () => {
        setProblem(null);
      },
      (cause: unknown) => {
        const error = toError(cause);

        report(error);
        setProblem({ drawing, message: error.message });
      },
    );
  };

  const unsaved = problem?.drawing === drawing ? `Not saved: ${problem.message}` : null;

  return createElement(Frame, {
    ...look,
    ...{ marks, save, presence: drawing.showPresence },
    isOpen: isLoaded && now.canEdit,
    status: unsaved ?? sayWhy(state),
    peers: peers.map((peer) =>
      createElement(PeerView, { key: peer.tab, peer, name: room.nameOf?.(peer.writer) }),
    ),
  });
}
