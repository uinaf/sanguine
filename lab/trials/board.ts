import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { type InferOutput, is, literal, number, object, parse, string, tuple } from "valibot";
import { startApp } from "../../packages/testing/src/testing.ts";
import { requireThat } from "./judge.ts";
import type { RecordEvent } from "./record.ts";
import { Board, BoardCard, type BoardPage, launch } from "./tasks.ts";

export const RectSchema = object({ x: number(), y: number(), width: number(), height: number() });

export type Rect = InferOutput<typeof RectSchema>;

const groups = [
  "Draft press release|Write launch blog post|Prepare social posts|Record demo video|Update website copy",
  "Fix checkout crash|Test the payment flow|Freeze the release branch|Write release notes|Set up usage analytics",
  "Book the venue|Order catering|Print attendee badges|Arrange the sound system|Confirm the keynote speaker",
  "Brief the sales team|Send partner previews|Prepare pricing FAQ|Collect customer quotes|Schedule demo calls",
].map((line) => line.split("|"));

export const layout: Readonly<Record<string, { x: number; y: number }>> = Object.fromEntries(
  groups.flatMap((titles, column) =>
    titles.map((title, row) => [title, { x: column * 300, y: row * 110 }]),
  ),
);

export const personMoves = [
  { title: "Draft press release", x: 40, y: 40 },
  { title: "Fix checkout crash", x: 1500, y: 0 },
  { title: "Book the venue", x: 1500, y: 150 },
] as const;

export const samePlace = (one: Rect, other: Rect): boolean =>
  one.x === other.x &&
  one.y === other.y &&
  one.width === other.width &&
  one.height === other.height;

export const boardPicture = (page: BoardPage) => ({
  cards: page.list(BoardCard),
  runs: page.runs(),
  leftOut: page.leftOut(),
});

export type BoardPicture = ReturnType<typeof boardPicture>;

const xml: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const escapeXml = (text: string): string =>
  text.replaceAll(/[&<>"']/gu, (character) => xml[character] ?? character);

export function svg(cards: ReadonlyArray<Rect & { readonly title: string }>): string {
  const xs = cards.flatMap((card) => [card.x, card.x + card.width]);
  const ys = cards.flatMap((card) => [card.y, card.y + card.height]);
  const pad = 40;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  const width = Math.max(...xs) + pad - x;
  const height = Math.max(...ys) + pad - y;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#f4f1ea"/>`,
    ...cards.map(
      (card) =>
        `<g><rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="8" fill="#ffffff" stroke="#2b2b2b" stroke-width="2"/><text x="${card.x + 12}" y="${card.y + 34}" font-family="sans-serif" font-size="12" fill="#111111">${escapeXml(card.title)}</text></g>`,
    ),
    "</svg>",
  ].join("\n");
}

export async function startProxy(
  target: string,
  canvas: string,
  record: RecordEvent,
  maxCalls: number,
  onTooMany: () => void,
) {
  let calls = 0;
  let extra = 0;
  let stopped = false;
  const inFlight = new Set<Promise<void>>();

  const toolPath = new RegExp(
    `^/sanguine/canvas/${encodeURIComponent(canvas)}/tools/([\\w-]+)$`,
    "u",
  );

  const listPath = `/sanguine/canvas/${encodeURIComponent(canvas)}/tools`;

  const server = createServer((request, response) => {
    const task = (async () => {
      const body = (await buffer(request)).toString();
      const path = request.url ?? "/";

      if (request.method === "GET" && path === listPath) {
        const list = await fetch(new URL(path, target));
        response.writeHead(list.status, { "content-type": "application/json; charset=utf-8" });
        response.end(await list.text());

        return;
      }

      const tool = toolPath.exec(path)?.[1];

      if (!tool) {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not found\n");

        return;
      }

      const call = ++calls;

      if (call > maxCalls) {
        extra += 1;

        if (!stopped) {
          stopped = true;
          onTooMany();
        }

        response.writeHead(409, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not done: too many calls. This trial ended.\n");

        return;
      }

      let input: unknown = body;

      try {
        input = JSON.parse(body);
      } catch {}

      record({ call, tool, input });

      const answer = await fetch(new URL(path, target), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        redirect: "manual",
      }).then(
        async (result) => ({ status: result.status, text: await result.text() }),
        () => ({ status: 502, text: "Bad gateway\n" }),
      );

      const outcome = answer.text.startsWith("Not known")
        ? "unknown"
        : answer.status === 200
          ? "done"
          : answer.status === 409
            ? "refused"
            : answer.status === 400
              ? "invalid"
              : "unavailable";

      record({ call, status: answer.status, outcome, text: answer.text });
      response.writeHead(answer.status, { "content-type": "text/plain; charset=utf-8" });
      response.end(answer.text);
    })().catch(() => {
      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      }

      response.end("Bad gateway\n");
    });

    inFlight.add(task);
    void task.finally(() => inFlight.delete(task));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();

  if (!is(object({ port: number() }), address)) {
    throw new Error("the recording proxy has no port");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    calls: () => calls,
    extra: () => extra,
    close: async () => {
      await Promise.allSettled([...inFlight]);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
      server.closeAllConnections();
    },
  };
}

const PlacedRow = tuple([
  string(),
  literal("card"),
  object({ title: string(), x: number(), y: number(), width: number(), height: number() }),
  string(),
]);

export function placedCards(text: string) {
  const data = /^<canvas-data \w+>\n(.*?)\n<\/canvas-data \w+>$/msu.exec(text);
  requireThat(data?.[1], "missing marked rows");

  return data[1].split("\n").map((line) => {
    const row = parse(PlacedRow, JSON.parse(line));

    return {
      id: row[0],
      title: row[2].title,
      x: row[2].x,
      y: row[2].y,
      width: row[2].width,
      height: row[2].height,
      ref: row[3],
    };
  });
}

export const boardCall = (url: string) => async (tool: string, input: object) => {
  const response = await fetch(
    `${url}/sanguine/canvas/${encodeURIComponent(Board.name)}/tools/${tool}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      redirect: "error",
    },
  );

  return { status: response.status, text: await response.text() };
};

export async function until(check: () => boolean, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;

  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error("timed out waiting for the canvas");
    }

    await sleep(10);
  }
}

export const startBoard = () => startApp(new URL("board-server.ts", import.meta.url));

export async function seedBoard(page: BoardPage) {
  const made = await page.edit(
    launch.map((card) =>
      BoardCard.create(
        { title: card.title },
        { x: card.x, y: card.y, width: card.width, height: card.height },
      ),
    ),
  );

  requireThat(made.status === "saved", "could not seed cards");
  const before = page.list(BoardCard);
  requireThat(before.length === launch.length, "wrong starting card count");

  for (const expected of launch) {
    const actual = before.find((card) => card.title === expected.title);
    requireThat(actual && samePlace(actual, expected), `wrong starting card ${expected.title}`);
  }

  return before;
}
