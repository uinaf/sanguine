import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";

import { newTab } from "../../../packages/testing/src/tab.ts";
import { Board, Card, partsOfAPixel, Sign, workIsOver } from "./board.ts";
import { type Door, knock } from "./door.ts";
import { pictureOf } from "./log.ts";

/** The shipped client with the real core, as a person has it in a browser. */
export type ShippedPage = {
  readonly canvas: LiveCanvas<typeof Board>;
  /** `sent` says when an edit first went out, by its mark. */
  readonly wire: { readonly sent: Map<number, number>; closes: number; again: number };
  readonly picture: () => string;
  /** Whether it shows everything that was saved before the server is killed. */
  readonly isAtTheEnd: () => boolean;
};

export async function openShippedPage(door: Door): Promise<ShippedPage> {
  const wire = { sent: new Map<number, number>(), closes: 0, again: 0 };
  let highest = 0;

  const canvas = await openOn(Board, Board.name, {
    ...newTab(() => door.origin, Board.name),
    connect: ({ opened, answered, received, closed }) => {
      const socket = knock(door);

      socket.on("open", opened);
      socket.on("message", (data, isBinary) => {
        if (isBinary) {
          received(new Uint8Array(parse(instance(ArrayBuffer), data)));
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

  return {
    ...{ canvas, wire },
    isAtTheEnd: () => canvas.list(Sign).some(({ says }) => says === workIsOver),
    picture: () =>
      pictureOf(
        canvas.list(Card).map(({ id, x, y }) => [id, x * partsOfAPixel, y * partsOfAPixel]),
      ),
  };
}
