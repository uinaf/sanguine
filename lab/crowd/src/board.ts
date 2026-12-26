import { defineAgent } from "@sanguine.build/client/agent";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

import { editsOf } from "./edits.ts";
import { agentName, type Made, type Plan } from "./load.ts";

export const Card = defineNode("card", {
  fields: { title: field.string() },
  label: "title",
  size: { width: 194, height: 80 },
});

/** One node tells everybody when to work. So it reaches an agent inside any host. */
export const Sign = defineNode("sign", {
  fields: { says: field.string() },
  label: "says",
  size: { width: 194, height: 80 },
});

export const Board = defineCanvas("crowd", { nodes: [Card, Sign] });

/** The server stores 64 parts of a pixel, so each mark is a place of its own. */
export const partsOfAPixel = 64;

/** Each card stands left of the one before it until the work begins. So the order needs no list. */
export const placeAtFirst = (number: number) => ({ x: -(number + 1), y: 0 });

export const inOrder = <Placed extends { readonly x: number }>(cards: ReadonlyArray<Placed>) =>
  cards.toSorted((a, b) => b.x - a.x);

const pause = (ms: number, stopped: AbortSignal): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, ms);

  stopped.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      resolve();
    },
    { once: true },
  );

  return promise;
};

/** The agents that work inside the server. Each prints how every edit ended. */
export const agentsOf = (count: number, plan: Plan) =>
  Array.from({ length: count }, (_, at) =>
    defineAgent(Board, {
      ...{ name: agentName(at), task: "Move cards" },
      run: async (canvas, stopped) => {
        const says = () => canvas.list(Sign)[0]?.says;
        const ids = inOrder(canvas.list(Card)).map(({ id }) => id);

        while (says() !== "work" && !stopped.aborted) {
          await pause(20, stopped);
        }

        const began = Date.now();

        for (const { mark, at: when, cards, y } of editsOf(plan, "agent", at)) {
          const wait = began + when - Date.now();

          if (wait > 0) {
            await pause(wait, stopped);
          }

          if (says() !== "work" || stopped.aborted) {
            break;
          }

          const moves = cards.flatMap((number) => {
            const id = ids[number];
            const card = id === undefined ? undefined : canvas.get(Card, id);

            return card === undefined
              ? []
              : [Card.move(card, { x: mark / partsOfAPixel, y: y / partsOfAPixel })];
          });

          const [first, ...others] = moves;

          if (first === undefined) {
            continue;
          }

          const made = { mark, cards: moves.length, who: "agent", at: Date.now() } as const;

          const tell = (end: string) => {
            const line: Made = { ...made, end, ms: Date.now() - made.at };

            console.log(`MADE ${JSON.stringify(line)}`);
          };

          canvas.edit([first, ...others]).then(
            (answer) => {
              tell(answer.status === "refused" ? answer.code : answer.status);
            },
            (error: unknown) => {
              tell(String(error));
            },
          );
        }
      },
    }),
  );
