import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";

import { newTab } from "../../../packages/testing/src/tab.ts";
import { newArrivals } from "./arrivals.ts";
import { Board, Card, partsOfAPixel, Sign, workIsOver } from "./board.ts";
import { type Door, knock } from "./door.ts";
import { pictureOf } from "./log.ts";
import type { Back, Shown } from "./told.ts";
import { afterMs } from "./work.ts";

/** The shipped client with the real core, as a person has it in a browser. */
export type ShippedPage = {
  readonly canvas: LiveCanvas<typeof Board>;
  readonly wire: {
    /** When an edit first went out, by its mark. */
    readonly sent: ReadonlyMap<number, number>;
    /** When the server said that it is saved. */
    readonly answered: ReadonlyMap<number, number>;
    readonly position: () => number;
    /** The furthest place in the log that the server gave to an edit of this page. */
    readonly lastSaved: () => number;
    /** Whether the server has answered the newest edit. Its entry can come before the answer. */
    readonly isAnswered: () => boolean;
    readonly closes: () => number;
    readonly again: () => number;
    /** How often the server said that it saves an edit later. */
    readonly waits: () => number;
  };
  /** Whether it shows the last edit before the kill, and has nothing open. */
  readonly isAtTheEnd: () => boolean;
  readonly shown: (name: string) => Shown;
};

type Options = {
  readonly back?: (back: Back) => void;
  readonly lateMs?: () => number;
};

export async function openShippedPage(
  door: Door,
  { back, lateMs = () => 0 }: Options = {},
): Promise<ShippedPage> {
  const sent = new Map<number, number>();
  const answered = new Map<number, number>();
  const marks = new Map<number, number>();
  const arrivals = newArrivals();
  const counts = { closes: 0, again: 0, highest: 0, lastSaved: 0, waits: 0, answered: 0 };

  function hear(bytes: Uint8Array): void {
    const message = decodeServerMessage(bytes);

    if (!message.ok) {
      return;
    }

    const { kind } = message.value;

    switch (kind.case) {
      case "entries":
        arrivals.reach(kind.value.after + kind.value.entries.length);
        break;
      case "part": {
        const { position, offset, size, bytes: piece } = kind.value;

        arrivals.reach(offset + piece.length === size ? position : position - 1);
        break;
      }

      case "answer": {
        const { editNumber, outcome } = kind.value;
        const mark = marks.get(editNumber);

        counts.answered = Math.max(counts.answered, editNumber);

        if (outcome.case !== "saved") {
          break;
        }

        counts.lastSaved = Math.max(counts.lastSaved, outcome.value.position);

        if (mark !== undefined) {
          answered.set(mark, performance.now());
          arrivals.when(outcome.value.position, () => back?.({ mark, at: Date.now() }));
        }

        break;
      }

      case "later":
        counts.waits += 1;
        break;
      default:
    }
  }

  const canvas = await openOn(Board, Board.name, {
    ...newTab(() => door.origin, Board.name),
    connect: ({ opened, answered: heardQuiet, received, closed }) => {
      const socket = knock(door);
      let isClosed = false;

      socket.on("open", opened);
      socket.on("message", (data, isBinary) => {
        if (isBinary) {
          const message = new Uint8Array(parse(instance(ArrayBuffer), data));

          afterMs(lateMs(), () => {
            if (!isClosed) {
              hear(message);
              received(message);
            }
          });
        } else if (String(data) === quietAnswer) {
          heardQuiet();
        }
      });
      socket.on("close", () => {
        isClosed = true;
        counts.closes += 1;
        closed();
      });

      return {
        send: (message) => {
          const said = decodeClientMessage(message);

          if (said.ok && said.value.kind.case === "edit") {
            const { number, changes } = said.value.kind.value;
            const [change] = changes;
            const mark = change?.kind.case === "setPoint" ? change.kind.value.point?.x : undefined;

            if (mark !== undefined && !sent.has(mark)) {
              sent.set(mark, performance.now());
              marks.set(number, mark);
            }

            counts.again += number <= counts.highest ? 1 : 0;
            counts.highest = Math.max(counts.highest, number);
          }

          socket.send(message);
        },
        ask: () => {
          socket.send(quietQuestion);
        },
        close: () => {
          socket.close();
        },
      };
    },
  });

  await canvas.loaded;

  const isSaved = () => canvas.saveState().state === "saved";

  return {
    canvas,
    wire: {
      ...{ sent, answered, position: arrivals.position },
      lastSaved: () => counts.lastSaved,
      isAnswered: () => counts.answered >= counts.highest,
      closes: () => counts.closes,
      again: () => counts.again,
      waits: () => counts.waits,
    },
    isAtTheEnd: () => isSaved() && canvas.list(Sign).some(({ says }) => says === workIsOver),
    shown: (name) => ({
      ...{ name, received: arrivals.position(), isSaved: isSaved() },
      picture: pictureOf(
        canvas.list(Card).map(({ id, x, y }) => [id, x * partsOfAPixel, y * partsOfAPixel]),
      ),
    }),
  };
}
