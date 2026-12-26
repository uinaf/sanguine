import { defineAgent } from "@sanguine.build/client/agent";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

import { editsOf, graceMs } from "./edits.ts";
import { agentName, type Plan } from "./load.ts";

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

/** The sign says it once all work is saved. So a page that shows it has everything before it. */
export const workIsOver = "home";

export const Board = defineCanvas("crowd", { nodes: [Card, Sign] });

/** The server stores 64 parts of a pixel, so each mark is a place of its own. */
export const partsOfAPixel = 64;

/** Each card stands left of the one before it until the work begins. So the order needs no list. */
export const placeAtFirst = (number: number) => ({ x: -(number + 1), y: 0 });

export const inOrder = <Placed extends { readonly x: number }>(cards: ReadonlyArray<Placed>) =>
  cards.toSorted((a, b) => b.x - a.x);

const pause = (ms: number, stopped: AbortSignal): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, Math.max(0, ms));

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
        const ids = inOrder(canvas.list(Card)).map(({ id }) => id);
        const sign = canvas.list(Sign)[0]?.id;
        let from = Number.NaN;

        while (Number.isNaN(from) && !stopped.aborted) {
          const says = sign === undefined ? undefined : canvas.get(Sign, sign)?.says;

          from = Number(/^work (\d+)$/u.exec(says ?? "")?.[1]);
          await pause(20, stopped);
        }

        const isFaulty = at === 0;
        const till = from + plan.seconds * 1000 + graceMs;

        if (isFaulty && plan.fault === "idle") {
          return;
        }

        for (const [turn, { mark, at: when, cards, y }] of editsOf(plan, "agent", at).entries()) {
          await pause(from + when - Date.now(), stopped);

          if (Date.now() > till || stopped.aborted) {
            break;
          }

          const isSmall = isFaulty && plan.fault === "small" && turn === 1;

          const moves = (isSmall ? cards.slice(1) : cards).flatMap((number) => {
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

          const start = { mark, cards: moves.length, at: Date.now() };

          console.log(`START ${JSON.stringify(start)}`);

          if (isFaulty && plan.fault === "silent" && turn === 1) {
            continue;
          }

          const tell = (end: string) => {
            console.log(`MADE ${JSON.stringify({ mark, end, ms: Date.now() - start.at })}`);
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
