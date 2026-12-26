import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";

import { newTab } from "../../../packages/testing/src/tab.ts";
import { Board, Card, partsOfAPixel } from "./board.ts";
import { type Door, knock } from "./door.ts";
import { pictureOf } from "./log.ts";

/** The shipped client with the real core, as a person has it in a browser. */
export type ShippedPage = {
  readonly canvas: LiveCanvas<typeof Board>;
  /** When it first sent something since `sent` was 0, and when it last heard something. */
  readonly wire: { sent: number; heard: number; closes: number };
  readonly picture: () => string;
};

export async function openShippedPage(door: Door): Promise<ShippedPage> {
  const wire = { sent: 0, heard: 0, closes: 0 };

  const canvas = await openOn(Board, Board.name, {
    ...newTab(() => door.origin, Board.name),
    connect: ({ opened, answered, received, closed }) => {
      const socket = knock(door);

      socket.on("open", opened);
      socket.on("message", (data, isBinary) => {
        if (isBinary) {
          wire.heard = performance.now();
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
          wire.sent ||= performance.now();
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
    picture: () =>
      pictureOf(
        canvas.list(Card).map(({ id, x, y }) => [id, x * partsOfAPixel, y * partsOfAPixel]),
      ),
  };
}
