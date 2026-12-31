import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openOn } from "@sanguine.build/client/inside";
import { is, number, object } from "valibot";

import { openLocalServer, type LocalServer } from "../../packages/server/src/server.ts";
import { newTab } from "../../packages/testing/src/tab.ts";
import { exit, runMain } from "../../tools/exit.ts";
import { boardPicture, review, svg } from "./organize.ts";
import { begin, type RecordEvent } from "./record.ts";
import {
  Board,
  BoardCard,
  type BoardCardNode,
  type BoardPage,
  heldCard,
  launch,
  organizePrompt,
  person,
} from "./tasks.ts";

type Proxy = {
  readonly url: string;
  readonly close: () => Promise<void>;
  readonly calls: () => number;
  readonly extra: () => number;
};

async function startProxy(
  target: URL,
  canvas: string,
  record: RecordEvent,
  maxCalls: number,
  onTooMany: () => void,
): Promise<Proxy> {
  let origin = "";
  let active = 0;
  let calls = 0;
  let extra = 0;
  let stopped = false;
  const idle: Array<() => void> = [];

  const waitIdle = (): Promise<void> =>
    active === 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          idle.push(resolve);
        });

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    active += 1;
    let finished = false;

    const finish = () => {
      if (!finished) {
        finished = true;
        active -= 1;

        if (active === 0) {
          for (const resolve of idle.splice(0)) {
            resolve();
          }
        }
      }
    };

    response.once("finish", finish);
    response.once("close", finish);

    try {
      const parts: Array<string> = [];
      request.setEncoding("utf8");

      for await (const part of request) {
        parts.push(String(part));
      }

      const body = Buffer.from(parts.join(""), "utf8");
      const path = request.url ?? "/";

      const tool = new RegExp(
        `^/sanguine/canvas/${encodeURIComponent(canvas)}/tools/([\\w-]+)$`,
        "u",
      ).exec(path)?.[1];

      if (tool && request.method === "POST") {
        calls += 1;

        if (calls > maxCalls) {
          extra += 1;

          if (!stopped) {
            stopped = true;
            onTooMany();
          }

          response.writeHead(409, { "content-type": "text/plain; charset=utf-8" });
          response.end("Not done: too many calls. This trial ended.\n");

          return;
        }

        let input: unknown = body.toString();

        try {
          input = JSON.parse(body.toString());
        } catch {}

        record({ tool, input });
      }

      const headers: Record<string, string> = {};

      for (const [name, value] of Object.entries(request.headers)) {
        if (value === undefined || name.toLowerCase() === "host") {
          continue;
        }

        if (name.toLowerCase() === "content-length") {
          continue;
        }

        if (
          name.toLowerCase() === "origin" &&
          (value === origin || value === origin.replace("127.0.0.1", "localhost"))
        ) {
          headers[name] = target.origin;
        } else {
          headers[name] = Array.isArray(value) ? value.join(", ") : value;
        }
      }

      const answered = await new Promise<{
        status: number;
        body: Buffer;
      }>((resolve, reject) => {
        const forwarded = httpRequest(
          {
            hostname: target.hostname,
            port: target.port,
            method: request.method,
            path,
            headers: { ...headers, host: target.host, "content-length": String(body.length) },
          },
          (upstream) => {
            const upstreamParts: Array<Buffer> = [];
            upstream.on("data", (part: Buffer) => upstreamParts.push(part));
            upstream.on("end", () =>
              resolve({ status: upstream.statusCode ?? 502, body: Buffer.concat(upstreamParts) }),
            );
            upstream.on("error", reject);
          },
        );

        forwarded.on("error", reject);

        if (body.length > 0) {
          forwarded.write(body);
        }

        forwarded.end();
      }).catch(() => ({ status: 502, body: Buffer.from("Bad gateway\n") }));

      const text = answered.body.toString("utf8");

      if (tool) {
        const outcome = text.startsWith("Not known")
          ? "unknown"
          : answered.status === 200
            ? "done"
            : answered.status === 409
              ? "refused"
              : answered.status === 400
                ? "invalid"
                : "unavailable";

        record({ status: answered.status, outcome, text });
      }

      response.writeHead(answered.status, { "content-type": "text/plain; charset=utf-8" });
      response.end(answered.body);
    } catch {
      finish();

      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      }

      response.end("Bad gateway\n");
    }
  }

  const server = createServer((request, response) => {
    void answer(request, response);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  if (!is(object({ port: number() }), address)) {
    throw new Error("the recording proxy has no port");
  }

  origin = `http://127.0.0.1:${address.port}`;

  return {
    url: origin,
    calls: () => calls,
    extra: () => extra,
    close: async () => {
      await waitIdle();

      const closed = new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });

      server.closeIdleConnections();
      await closed;
      server.closeAllConnections();
    },
  };
}

async function waitGranted(page: BoardPage, hold: ReturnType<BoardPage["hold"]>) {
  const ready = Promise.withResolvers<void>();

  const check = () => {
    if (hold.isGranted()) {
      ready.resolve();
    }
  };

  const unsubscribe = page.subscribe(check);

  try {
    check();
    await ready.promise;
  } finally {
    unsubscribe();
  }
}

export async function waitAttempt(folder: string, revision: string, maxCalls = 500) {
  const { file, record, events } = begin(folder, revision, "organize", "outside/http");
  const stem = file.slice(0, -".jsonl".length);
  const directory = await mkdtemp(join(tmpdir(), "organize-"));
  const database = join(directory, "board.db");
  const stop = new AbortController();

  const onSignal = () => {
    stop.abort();
  };

  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let before: ReadonlyArray<BoardCardNode> = [];
  let recorded = false;
  let endedWhy: "run" | "signal" | "too many calls" = "run";
  let totalCalls = 0;
  let extraCalls = 0;

  const open = () =>
    openLocalServer({
      file: database,
      canvases: [Board],
      port: 0,
      people: [{ name: person }],
      note: () => {},
      report: (problem) => {
        const error = Error.isError(problem) ? problem : problem.error;
        record({ problem: error.message });
      },
    });

  try {
    let server: LocalServer | undefined;
    let page: BoardPage | undefined;
    let proxy: Proxy | undefined;
    let hold: ReturnType<BoardPage["hold"]> | undefined;

    try {
      server = await open();
      const url = server.url;
      page = await openOn(
        Board,
        Board.name,
        newTab(() => url, Board.name),
      );
      await page.loaded;

      const made = await page.edit(
        launch.map((card) =>
          BoardCard.create(
            { title: card.title },
            { x: card.x, y: card.y, width: card.width, height: card.height },
          ),
        ),
      );

      if (made.status !== "saved") {
        throw new Error("could not seed cards");
      }

      before = page.list(BoardCard);

      if (before.length !== launch.length) {
        throw new Error("wrong starting card count");
      }

      record({ stage: "before", cards: before });
      writeFileSync(`${stem}-before.svg`, svg(before), { mode: 0o600 });
      const held = before.find((card) => card.title === heldCard);

      if (!held) {
        throw new Error("missing held card");
      }

      hold = page.hold([held.id]);
      await waitGranted(page, hold);
      const done = Promise.withResolvers<"run" | "signal" | "too many calls">();
      const onAbort = () => done.resolve("signal");

      if (stop.signal.aborted) {
        done.resolve("signal");
      } else {
        stop.signal.addEventListener("abort", onAbort, { once: true });
      }

      proxy = await startProxy(new URL(url), Board.name, record, maxCalls, () => {
        done.resolve("too many calls");
      });

      const check = () => {
        if (page?.runs().some((run) => run.state.case !== "open") === true) {
          done.resolve("run");
        }
      };

      const unsubscribe = page.subscribe(check);

      check();
      process.stdout.write(`Board address: ${proxy.url}\n`);
      process.stdout.write(`Task: ${organizePrompt}\n`);
      endedWhy = await done.promise;
      unsubscribe();
      stop.signal.removeEventListener("abort", onAbort);
      totalCalls = proxy.calls();
      extraCalls = proxy.extra();
      record({
        action:
          endedWhy === "too many calls"
            ? "too many calls"
            : endedWhy === "signal"
              ? "stopped by signal"
              : "run ended",
      });
    } finally {
      hold?.letGo();
      await proxy?.close();
      await page?.[Symbol.asyncDispose]();
      await server?.[Symbol.asyncDispose]();
    }

    let second: LocalServer | undefined;
    let witness: BoardPage | undefined;

    try {
      second = await open();
      const url = second.url;
      witness = await openOn(
        Board,
        Board.name,
        newTab(() => url, Board.name),
      );
      await witness.loaded;
      const saved = boardPicture(witness);
      record({ stage: "after restart", ...saved });
      writeFileSync(`${stem}-after.svg`, svg(saved.cards), { mode: 0o600 });
      record({ stage: "picture", before: `${stem}-before.svg`, after: `${stem}-after.svg` });
      const report = review(before, saved, events);
      record({ stage: "report", report });
      const [run] = saved.runs;

      if (run && run.state.case === "ended" && run.state.reason === "finished") {
        const result = await witness.undo(run.number);
        record({ stage: "undo", result });
      }

      if (endedWhy === "too many calls") {
        record({
          verdict: "failed",
          reason: "too many calls",
          calls: totalCalls,
          recorded: maxCalls,
          extra: extraCalls,
        });
      } else if (report.hard.length > 0) {
        record({ verdict: "failed", reason: report.hard.join("; ") });
      } else {
        record({ verdict: "passed" });
      }

      recorded = true;
    } finally {
      await witness?.[Symbol.asyncDispose]();
      await second?.[Symbol.asyncDispose]();
    }
  } catch {
    if (!recorded) {
      record({ verdict: "incomplete", reason: "could not complete the trial" });
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await rm(directory, { recursive: true, force: true });
  }

  return file;
}

await runMain(async () => {
  const [folder] = process.argv.slice(2);
  const cwd = import.meta.dirname;
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
  const configured = Number(process.env["TRIALS_MAX_CALLS"]);
  const maxCalls = Number.isSafeInteger(configured) && configured > 0 ? configured : 500;
  const file = await waitAttempt(folder ?? join(cwd, "../../.sanguine/trials"), revision, maxCalls);
  const lines = readFileSync(file, "utf8").trim().split("\n");
  const last = lines.at(-1) ?? "";
  console.log(file);
  console.log(last);

  return last.includes('"verdict":"passed"') ? exit.ok : exit.failed;
});
