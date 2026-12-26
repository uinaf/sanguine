import { defineAgent } from "@sanguine.build/client/agent";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

import { agentName, type Made, markOf, movesAt, type Plan, sizeOf, turnsOf } from "./load.ts";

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
        const ids = canvas.list(Card).map(({ id }) => id);

        while (says() !== "work" && !stopped.aborted) {
          await pause(20, stopped);
        }

        const began = Date.now();
        const turns = turnsOf(plan.agentEveryMs, plan);

        for (let turn = 0; turn < turns; turn += 1) {
          const wait = began + movesAt(plan.agentEveryMs, turn, Math.random()) - Date.now();

          if (wait > 0) {
            await pause(wait, stopped);
          }

          if (says() !== "work" || stopped.aborted) {
            break;
          }

          const mark = markOf("agent", at, turn);
          const size = sizeOf("agent", plan, Math.random());
          const from = Math.floor(Math.random() * ids.length);

          const chosen = Array.from(
            { length: size },
            (_each, next) => ids[(from + next) % ids.length],
          );

          const moves = chosen.flatMap((id) => {
            const card = id === undefined ? undefined : canvas.get(Card, id);

            return card === undefined
              ? []
              : [Card.move(card, { x: mark / partsOfAPixel, y: Math.floor(Math.random() * 9000) })];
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
