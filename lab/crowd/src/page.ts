import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";

import { newTab } from "../../../packages/testing/src/tab.ts";
import { Board, Card, partsOfAPixel, Sign, workIsOver } from "./board.ts";
import { type Door, knock } from "./door.ts";
import { pictureOf } from "./log.ts";

/**
 * What a page shows. The page does not say which entry it has shown last, so its own wire does: it cannot
 * have more than `received`. It has the last edit before the kill when `isAtTheEnd`.
 */
export type Shown = {
  readonly isAtTheEnd: boolean;
  readonly received: number;
  readonly picture: string;
};

const keptMessages = 64;

function lastEntryIn(messages: ReadonlyArray<Uint8Array>): number {
  for (const bytes of messages.toReversed()) {
    const message = decodeServerMessage(bytes);
    const kind = message.ok ? message.value.kind : undefined;

    switch (kind?.case) {
      case "entries":
        return kind.value.after + kind.value.entries.length;
      case "part": {
        const { position, offset, bytes: piece, size } = kind.value;

        return offset + piece.length === size ? position : position - 1;
      }

      default:
    }
  }

  throw new Error("the last messages of a page have no entry");
}

/** The shipped client with the real core, as a person has it in a browser. */
export type ShippedPage = {
  readonly canvas: LiveCanvas<typeof Board>;
  /** `sent` says when an edit first went out, by its mark. */
  readonly wire: { readonly sent: Map<number, number>; closes: number; again: number };
  readonly isAtTheEnd: () => boolean;
  readonly shown: () => Shown;
};

export async function openShippedPage(door: Door): Promise<ShippedPage> {
  const wire = { sent: new Map<number, number>(), closes: 0, again: 0 };
  const messages: Array<Uint8Array> = [];
  let highest = 0;

  const canvas = await openOn(Board, Board.name, {
    ...newTab(() => door.origin, Board.name),
    connect: ({ opened, answered, received, closed }) => {
      const socket = knock(door);

      socket.on("open", opened);
      socket.on("message", (data, isBinary) => {
        if (isBinary) {
          const message = new Uint8Array(parse(instance(ArrayBuffer), data));

          messages.push(message);
          messages.splice(0, messages.length - keptMessages);
          received(message);
        } else if (String(data) === quietAnswer) {
          answered();
        }
      });
      socket.on("close", () => {
        wire.closes += 1;
        closed();
      });

      return {
        send: (message) => {
          const said = decodeClientMessage(message);

          if (said.ok && said.value.kind.case === "edit") {
            const { number, changes } = said.value.kind.value;
            const [change] = changes;
            const mark = change?.kind.case === "setPoint" ? change.kind.value.point?.x : undefined;

            if (mark !== undefined && !wire.sent.has(mark)) {
              wire.sent.set(mark, performance.now());
            }

            wire.again += number <= highest ? 1 : 0;
            highest = Math.max(highest, number);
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

  const isAtTheEnd = () => canvas.list(Sign).some(({ says }) => says === workIsOver);

  return {
    ...{ canvas, wire, isAtTheEnd },
    shown: () => ({
      ...{ isAtTheEnd: isAtTheEnd(), received: lastEntryIn(messages) },
      picture: pictureOf(
        canvas.list(Card).map(({ id, x, y }) => [id, x * partsOfAPixel, y * partsOfAPixel]),
      ),
    }),
  };
}
