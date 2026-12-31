import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import { startLocalServer } from "@sanguine.build/server";
import { createServer, type Plugin } from "vite";

import { Board, Card, cardHeight, cardWidth } from "./board.ts";

/** The page stays as it is while the server is away. Without a reload, the client of Vite has no work. */
const withoutReload: Plugin = {
  name: "without-reload",
  transformIndexHtml: (html) =>
    html.replace('<script type="module" src="/@vite/client"></script>', ""),
};

const groupSize = 5;
const gapX = 10;
const gapY = 10;
const pauseMs = 120;
const mostTries = 3;

const organizer = defineAgent(Board, {
  name: "Organizer",
  task: "Organize the cards into groups",
  run: async (canvas, stopped) => {
    try {
      const cards = canvas
        .list(Card)
        .toSorted((one, other) =>
          one.title < other.title
            ? -1
            : one.title > other.title
              ? 1
              : one.id < other.id
                ? -1
                : one.id > other.id
                  ? 1
                  : 0,
        );

      const targets = new Map(
        cards.map(({ id }, at) => [
          id,
          {
            x: -455 + Math.floor(at / groupSize) * (cardWidth + gapX),
            y: -260 + (at % groupSize) * (cardHeight + gapY),
          },
        ]),
      );

      let moved = 0;
      let held = 0;

      for (const { id } of cards) {
        stopped.throwIfAborted();
        const target = targets.get(id);

        if (target !== undefined) {
          for (let attempt = 1; attempt <= mostTries; attempt += 1) {
            stopped.throwIfAborted();
            const card = canvas.get(Card, id);

            if (card === undefined || (card.x === target.x && card.y === target.y)) {
              break;
            }

            const answer = await canvas.edit(Card.move(card, target));

            if (answer.status === "saved") {
              moved += 1;
              break;
            }

            if (answer.status === "refused" && answer.code === "held") {
              if (attempt < mostTries) {
                await sleep(pauseMs, undefined, { signal: stopped });
                continue;
              }

              held += 1;
              break;
            }

            console.log(
              `Organizer skipped ${card.title}: ${answer.status === "refused" ? answer.message : answer.next}`,
            );
            break;
          }
        }

        await sleep(pauseMs, undefined, { signal: stopped });
      }

      return held > 0 ? `${moved} cards moved, ${held} held` : `${moved} cards moved`;
    } catch (error) {
      if (!stopped.aborted) {
        throw error;
      }

      console.log(`Organizer could not go on: ${String(error)}`);

      return undefined;
    }
  },
});

await startLocalServer({
  canvases: [Board],
  agents: [organizer],
  port: Number(process.env["PORT"] ?? 4000),
  page: () =>
    createServer({
      root: import.meta.dirname,
      appType: "mpa",
      plugins: [withoutReload],
      cacheDir: join(
        import.meta.dirname,
        "node_modules",
        process.env["VITEST_POOL_ID"] === undefined
          ? ".vite"
          : `.vite-${process.env["VITEST_POOL_ID"]}`,
      ),
      server: { middlewareMode: true, hmr: false, ws: false },
    }),
});
