import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { picklist, safeParse, string, type InferOutput } from "valibot";
import { openCore } from "@sanguine.build/core";
import { openArtists } from "../../apps/artists/src/local.ts";
import { openInnerTab } from "../../packages/server/src/tab.ts";
import { type WebSocket, WebSocketServer } from "ws";
import {
  maxBytes,
  maxPeers,
  maxSeeks,
  Packet,
  profileSeconds,
  type Sample,
  sampleMs,
  staleMs,
  Writer,
} from "./limits.ts";
import { openLocalAccess } from "../../packages/server/src/access.ts";
import { openHost } from "../../packages/server/src/host.ts";
import { listen, turnAway } from "../../packages/server/src/listen.ts";
import { openPasses } from "../../packages/server/src/passes.ts";
import { openStorage } from "../../packages/server/src/storage.ts";
import { seek } from "./seek.ts";
import { Drawing, Stroke } from "../page/stroke.ts";

function digest(key: string) {
  return createHash("sha256").update(key).digest();
}

export async function rehearsal(
  file: string,
  html: string,
  assets: ReadonlyMap<string, { contentType: string; body: string | Uint8Array }>,
  port = 0,
) {
  const { passes, passFor } = openPasses(Date.now);
  await using parts = new AsyncDisposableStack();

  const store = parts.use(await openStorage({ file }, console.error));
  const storage = { name: "rehearsal", open: async () => store };

  const host = parts.use(
    await openHost({ storage, passes, note: console.log, report: console.error }),
  );

  let seeking = 0;

  const artists = parts.use(
    openArtists({
      Drawing,
      Stroke,
      note: console.log,
      placement: (artist) => ({ x: { Pip: -220, Moss: 0, Orbit: 220 }[artist], y: -195 }),
      openTab: (canvas, sender) =>
        openInnerTab({
          clock: host.clock,
          openCore: () => openCore(host.module),
          join: (peer) => host.rooms.join(canvas, { ...peer, getPass: passFor(canvas, sender) }),
          report: (error) => host.report({ canvas, error }),
        }),
    }),
  );

  const visitors = new Map<string, Set<ReturnType<typeof artists.join>>>();

  const profiles = parts.use(new DatabaseSync(`${file}.profiles.sqlite`));
  profiles.exec(`CREATE TABLE IF NOT EXISTS visitor (
    digest BLOB PRIMARY KEY,
    writer TEXT NOT NULL UNIQUE
  ) STRICT`);
  const find = profiles.prepare("SELECT writer FROM visitor WHERE digest = ?");
  const add = profiles.prepare("INSERT INTO visitor (digest, writer) VALUES (?, ?)");

  function visitor(request: IncomingMessage) {
    const matches = request.headers.cookie
      ?.split(";")
      .map((item) => item.trim())
      .filter((item) => item.startsWith(prefix));

    const key = matches?.length === 1 ? matches[0]?.slice(prefix.length) : undefined;

    if (!key || !/^[a-f0-9]{64}$/u.test(key)) {
      return;
    }

    const writer = safeParse(Writer, find.get(digest(key))?.["writer"]);

    return writer.success ? writer.output : undefined;
  }

  const server = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/artists") {
      response.setHeader("Cache-Control", "no-store");

      const choice = safeParse(
        picklist(["Pip", "Moss", "Orbit", "Surprise"]),
        request.headers["x-artist"],
      );

      try {
        const id = access.isFromOurPage(request) && visitor(request);
        const member = id && visitors.get(id)?.values().next().value;

        if (!member || !choice.success || request.headers["sec-fetch-site"] !== "same-origin") {
          response.writeHead(403).end();

          return;
        }

        const job = member.summon(choice.output);
        response.writeHead(job ? 202 : 409).end();
      } catch {
        response.writeHead(503).end();
      }

      return;
    }

    if (!access.isForUs(request) || request.method !== "GET") {
      response.writeHead(403).end();

      return;
    }

    const path = request.url ?? "";
    response.setHeader("Cache-Control", "no-store");

    if (path === "/") {
      try {
        if (!visitor(request)) {
          const key = randomBytes(32).toString("hex");
          add.run(digest(key), `Visitor-${randomUUID().slice(0, 8)}`);
          response.setHeader(
            "Set-Cookie",
            `${prefix}${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${profileSeconds}`,
          );
        }
      } catch {
        response.writeHead(503).end();

        return;
      }

      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);

      return;
    }

    if (/^\/replay\/(0|[1-9]\d{0,15})$/u.test(path)) {
      const history = safeParse(string(), request.headers["x-canvas-history"]);

      try {
        if (
          !history.success ||
          !visitor(request) ||
          request.headers["sec-fetch-site"] !== "same-origin"
        ) {
          response.writeHead(403).end();

          return;
        }
      } catch {
        response.writeHead(503).end();

        return;
      }

      if (seeking >= maxSeeks) {
        response.writeHead(429).end();

        return;
      }

      const position = Number(path.slice("/replay/".length));
      const canvas = Drawing.name;
      const controller = new AbortController();
      response.once("close", () => controller.abort());
      seeking++;

      async function replay(expected: string) {
        const now = await host.rooms.reached(canvas);

        if (now.history !== expected || now.position < position) {
          response.writeHead(409).end();

          return;
        }

        const result = await seek(
          host.module,
          store.journal,
          { canvas, history: expected },
          position,
          controller.signal,
        );

        const marks = result.objects.flatMap(({ id, fields }) => {
          const ink = fields.find((field) => field.name === "ink");

          return ink?.value.kind.case === "text" && ink.value.kind.value
            ? [{ id, writer: ink.writer.id, ink: ink.value.kind.value }]
            : [];
        });

        if ((await host.rooms.reached(canvas)).history !== expected || !visitor(request)) {
          response.writeHead(409).end();

          return;
        }

        response
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ history: expected, position, marks }));
      }

      void replay(history.output)
        .catch(() => {
          if (!response.destroyed) {
            response.writeHead(503).end();
          }
        })
        .finally(() => {
          seeking--;
        });

      return;
    }

    const asset = assets.get(path);

    if (asset) {
      response.writeHead(200, { "Content-Type": asset.contentType }).end(asset.body);

      return;
    }

    response.writeHead(404).end();
  });

  const peers = new WebSocketServer({ noServer: true, maxPayload: maxBytes });
  const streams = new Map<WebSocket, { connection: string; opened: number }>();

  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    let id: string | undefined;

    try {
      id = access.isFromOurPage(request) ? visitor(request) : undefined;
    } catch {
      turnAway(socket, "403 Forbidden");

      return;
    }

    if (!id) {
      turnAway(socket, "403 Forbidden");

      return;
    }

    if (request.url === "/presence" && peers.clients.size < maxPeers) {
      peers.handleUpgrade(request, socket, head, (client) => {
        const tab = randomUUID();
        const opened = performance.now();
        streams.set(client, { connection: tab, opened });
        client.send(JSON.stringify({ joined: tab }));
        let next = 0;
        let last = -1;
        let sequence = 0;

        function broadcast(sample: InferOutput<typeof Sample>, earliestCapture: number) {
          sequence++;

          for (const [peer, stream] of streams) {
            const elapsed = earliestCapture - stream.opened;

            if (
              elapsed >= 0 &&
              peer !== client &&
              peer.readyState === peer.OPEN &&
              peer.bufferedAmount < maxBytes
            ) {
              peer.send(
                JSON.stringify({
                  connection: stream.connection,
                  tab,
                  writer: id,
                  sequence,
                  elapsed,
                  sample,
                }),
              );
            }
          }
        }

        client.on("error", () => client.terminate());
        client.on("close", () => {
          streams.delete(client);
          broadcast(null, performance.now());
        });
        client.on("message", (data, binary) => {
          const now = performance.now();

          if (now < next) {
            return;
          }

          next = now + sampleMs / 2;

          if (binary) {
            return;
          }

          try {
            const parsed = safeParse(Packet, JSON.parse(data.toString()));

            if (parsed.success) {
              const { connection, elapsed, sample } = parsed.output;
              const earliestCapture = opened + elapsed;

              if (
                connection === tab &&
                elapsed > last &&
                earliestCapture <= now &&
                now - earliestCapture < staleMs
              ) {
                last = elapsed;
                broadcast(sample, earliestCapture);
              }
            }
          } catch {
            client.close(1007);
          }
        });
      });

      return;
    }

    if (request.url !== `/sanguine/canvas/${Drawing.name}`) {
      turnAway(socket, "403 Forbidden");

      return;
    }

    host.letIn(Drawing.name, request, socket, head, passFor(Drawing.name, { id }));
    const members = visitors.get(id) ?? new Set<ReturnType<typeof artists.join>>();
    const member = artists.join(id);
    members.add(member);
    visitors.set(id, members);
    socket.once("close", () => {
      members.delete(member);

      if (!members.size) {
        visitors.delete(id);
      }

      void member.leave().catch(console.error);
    });
  });
  const gate = await listen(server, port);
  const prefix = `sang665_${gate.port}=`;
  const access = openLocalAccess(gate.port);
  parts.defer(gate.close);
  parts.defer(() => {
    for (const client of peers.clients) {
      client.terminate();
    }

    peers.close();
  });
  const running = parts.move();

  return {
    port: gate.port,
    url: `http://localhost:${gate.port}/`,
    [Symbol.asyncDispose]: () => running.disposeAsync(),
  };
}
