import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { picklist, safeParse, string, type InferOutput } from "valibot";
import { openCore } from "@sanguine.build/core";
import { openCopies, openOn, reviewState } from "@sanguine.build/client/inside";
import { ReconnectReason, type Sender } from "@sanguine.build/proto/v1";
import { encode } from "../../packages/room/src/sending.ts";
import { openArtists } from "../../apps/artists/src/local.ts";
import { openInnerTab } from "../../packages/server/src/tab.ts";
import { type WebSocket, WebSocketServer } from "ws";
import {
  maxBytes,
  maxPeers,
  maxSeeks,
  Packet,
  profileCheckMs,
  type Sample,
  sampleMs,
  staleMs,
  StrokeKey,
  undoWaitMs,
} from "./limits.ts";
import { openLocalAccess } from "../../packages/server/src/access.ts";
import { openHost } from "../../packages/server/src/host.ts";
import { listen, turnAway } from "../../packages/server/src/listen.ts";
import { openPasses, type Signer } from "../../packages/server/src/passes.ts";
import { openProfiles, removedInk } from "./access.ts";
import { publicEntry } from "./access/public-entry.ts";
import { fileArchive } from "./archive-local.ts";
import { rollover } from "./rollover.ts";
import { seek } from "./seek.ts";
import { inverse, undoGesture } from "./gesture.ts";
import { markOf, undoWriter } from "./mark.ts";
import { Drawing, Stroke } from "../page/stroke.ts";

export async function rehearsal(
  file: string,
  html: string,
  assets: ReadonlyMap<string, { contentType: string; body: string | Uint8Array }>,
  port = 0,
  profileNow: () => number = Date.now,
) {
  let generation = 0;

  const { passes, passFor: sign } = openPasses(Date.now, () =>
    profiles.paused() ? ["view"] : ["view", "edit"],
  );

  await using parts = new AsyncDisposableStack();
  const db = parts.use(new DatabaseSync(`${file}.profiles.sqlite`));
  const exclusions = removedInk(db);

  const passFor: Signer["passFor"] = (canvas, sender) => {
    const issue = sign(canvas, sender);
    const owner = sender.agent?.personId ?? sender.id;

    return async (at) => {
      if (!profiles.allows(owner)) {
        throw new Error("Profile removed");
      }

      const issued = generation;
      const pass = await issue(at);

      if (issued !== generation || !profiles.allows(owner)) {
        throw new Error("Access changed");
      }

      return pass;
    };
  };

  const host = parts.use(
    await openHost({
      file,
      passes,
      note: console.log,
      report: console.error,
      forReaders() {
        const hidden = exclusions();

        return hidden.size ? (raw) => publicEntry(raw, hidden) : undefined;
      },
    }),
  );

  const archive = rollover(db, host.history, fileArchive(`${file}.archive`));

  async function verifiedReader() {
    if (!archive.recorded(Drawing.name)) {
      return host.history;
    }

    const { history } = await host.rooms.reached(Drawing.name);

    return archive.verify({ canvas: Drawing.name, history }, async (cause) => {
      console.error(new Error("Archived segment unavailable. Pausing the drawing.", { cause }));
      reader = undefined;
      await setPause(true);
    });
  }

  let reader = await verifiedReader().catch((cause: unknown) => {
    console.error(new Error("Archive unavailable. Pausing the drawing.", { cause }));

    return undefined;
  });

  let seeking = 0;
  const undoing = new Set<string>();

  const openTab = (canvas: string, sender: Sender) =>
    openInnerTab({
      clock: host.clock,
      openCore: () => openCore(host.module),
      join: (peer) => host.rooms.join(canvas, { ...peer, getPass: passFor(canvas, sender) }),
      report: (error) => host.report({ canvas, error }),
    });

  const artists = parts.use(
    openArtists({
      Drawing,
      Stroke,
      note: console.log,
      placement: (artist) => ({ x: { Pip: -220, Moss: 0, Orbit: 220 }[artist], y: -195 }),
      openTab,
    }),
  );

  const visitors = new Map<string, Set<ReturnType<typeof artists.join>>>();

  const full = () => {
    let tabs = 0;

    for (const members of visitors.values()) {
      tabs += members.size;
    }

    return tabs >= maxPeers;
  };

  const connections = new Map<string, Set<() => void>>();

  const visitor = (request: IncomingMessage) => profiles.visitor(request);

  const server = createServer((request, response) => {
    if (request.method === "POST" && /^\/undo\/[1-9]\d{0,15}$/u.test(request.url ?? "")) {
      response.setHeader("Cache-Control", "no-store");
      const history = safeParse(string(), request.headers["x-canvas-history"]);
      const position = Number(request.url?.slice("/undo/".length));

      async function undo() {
        const writer = access.isFromOurPage(request) && visitor(request);

        if (
          !writer ||
          profiles.paused() ||
          !visitors.has(writer) ||
          request.headers["sec-fetch-site"] !== "same-origin" ||
          !history.success
        ) {
          return 403;
        }

        if (undoing.has(writer) || undoing.size >= maxSeeks) {
          return 429;
        }

        undoing.add(writer);
        const issued = generation;

        try {
          if (!reader) {
            return 503;
          }

          const gesture = await inverse(reader, writer, history.output, position);

          const denied = () =>
            issued !== generation ||
            profiles.paused() ||
            visitor(request) !== writer ||
            !visitors.has(writer);

          if (denied()) {
            return 403;
          }

          if (!gesture) {
            return 409;
          }

          const hidden = () =>
            gesture.ink !== "" && profiles.hiddenInReplay(gesture.history).has(gesture.id);

          if (hidden()) {
            return 410;
          }

          const tab = openTab(Drawing.name, { id: undoWriter, agent: { personId: writer } });

          await using page = await openOn(Drawing, Drawing.name, {
            ...tab,
            copies: openCopies(Drawing),
          });

          const deadline = AbortSignal.timeout(
            Math.min(undoWaitMs, Math.max(0, profiles.remaining(writer))),
          );

          const stop = () => {
            void Promise.resolve(page[Symbol.asyncDispose]()).catch(console.error);
          };

          deadline.addEventListener("abort", stop, { once: true });

          try {
            await page.loaded;

            if (denied()) {
              return 403;
            }

            const answer = await undoGesture(page, gesture, async () =>
              denied() ? "denied" : hidden() ? "hidden" : undefined,
            );

            if (answer === "hidden" || answer === "denied") {
              return answer === "hidden" ? 410 : 403;
            }

            if (answer === "saved") {
              response.setHeader("X-Canvas-Position", reviewState(page).position);

              return 204;
            }

            return answer === "changed" ? 409 : answer === "limit" ? 422 : 503;
          } finally {
            deadline.removeEventListener("abort", stop);
          }
        } finally {
          undoing.delete(writer);
        }
      }

      void undo()
        .catch(() => 503)
        .then((code) => response.writeHead(code).end());

      return;
    }

    if (request.method === "POST" && request.url === "/profile/rotate") {
      response.setHeader("Cache-Control", "no-store");

      try {
        const rotated =
          access.isFromOurPage(request) &&
          request.headers["sec-fetch-site"] === "same-origin" &&
          request.headers["x-canvas-profile"] === "rotate" &&
          profiles.rotate(request);

        if (!rotated) {
          response.writeHead(403).end();

          return;
        }

        for (const close of connections.get(rotated.writer) ?? []) {
          close();
        }

        response.writeHead(204, { "Set-Cookie": rotated.cookie }).end();
      } catch {
        response.writeHead(503).end();
      }

      return;
    }

    if (request.method === "POST" && request.url === "/artists") {
      response.setHeader("Cache-Control", "no-store");

      const choice = safeParse(
        picklist(["Pip", "Moss", "Orbit", "Surprise"]),
        request.headers["x-artist"],
      );

      try {
        const id = access.isFromOurPage(request) && visitor(request);
        const member = id && visitors.get(id)?.values().next().value;

        if (
          !member ||
          profiles.paused() ||
          !choice.success ||
          request.headers["sec-fetch-site"] !== "same-origin"
        ) {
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

    const path = request.url ?? "";
    const reporting = request.method === "POST" && /^\/reports\/[1-9]\d{0,15}$/u.test(path);

    if (!access.isForUs(request) || (request.method !== "GET" && !reporting)) {
      response.writeHead(403).end();

      return;
    }

    response.setHeader("Cache-Control", "no-store");

    if (path === "/profile/status" || path === "/profile/removed") {
      try {
        if (!visitor(request)) {
          response.writeHead(403, { "X-Canvas-Profile": "denied" }).end();
        } else if (path === "/profile/removed") {
          const removed = JSON.stringify([...exclusions()]);
          response.writeHead(200, { "Content-Type": "application/json" }).end(removed);
        } else {
          response.writeHead(204).end();
        }
      } catch {
        response.writeHead(503).end();
      }

      return;
    }

    if (path === "/") {
      if (full() && !profiles.hasCookie(request)) {
        response
          .writeHead(503, { "Content-Type": "text/plain; charset=utf-8" })
          .end("The drawing is full. Try again when a tab closes.");

        return;
      }

      try {
        if (!profiles.hasCookie(request)) {
          response.setHeader("Set-Cookie", profiles.create());
        } else if (!visitor(request)) {
          response
            .writeHead(403, { "Content-Type": "text/plain; charset=utf-8" })
            .end(
              "This profile cannot open the drawing. If you just rotated your cookie, reload this tab.",
            );

          return;
        } else if (
          request.headers["sec-fetch-dest"] === "document" ||
          request.headers["x-canvas-visit"] === "document"
        ) {
          const cookie = profiles.renew(request);

          if (!cookie) {
            response.writeHead(403).end();

            return;
          }

          response.setHeader("Set-Cookie", cookie);
        }
      } catch {
        response.writeHead(503).end();

        return;
      }

      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);

      return;
    }

    if (reporting || /^\/replay\/(0|[1-9]\d{0,15})$/u.test(path)) {
      const history = safeParse(string(), request.headers["x-canvas-history"]);
      const stroke = safeParse(StrokeKey, request.headers["x-canvas-stroke"]);

      try {
        if (
          !history.success ||
          !visitor(request) ||
          (reporting && (!access.isFromOurPage(request) || !stroke.success)) ||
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

      const position = Number(path.slice(path.lastIndexOf("/") + 1));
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

        if (!reader) {
          throw new Error("Archive unavailable");
        }

        const result = await seek(
          host.module,
          reader,
          { canvas, history: expected },
          position,
          controller.signal,
        );

        const marks = result.objects.map(markOf).filter((mark) => mark.ink);

        const reached = await host.rooms.reached(canvas);
        const reporter = visitor(request);

        if (reached.history !== expected || !reporter) {
          response.writeHead(409).end();

          return;
        }

        if (reporting) {
          const id = stroke.success ? decodeURIComponent(stroke.output) : undefined;
          const mark = marks.find((item) => item.id === id);

          if (!mark || !visitors.has(reporter)) {
            response.writeHead(409).end();

            return;
          }

          const kept = profiles.report(reporter, expected, position, mark.id, mark.writer);
          response.writeHead(kept ? 204 : 429).end();

          return;
        }

        const hidden = profiles.hiddenInReplay(expected);
        const visible = marks.filter(({ id }) => !hidden.has(id));
        response
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ history: expected, position, marks: visible }));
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

  const waiting = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: maxBytes,
  });

  const retry = encode({ case: "reconnect", value: { reason: ReconnectReason.full } });
  const streams = new Map<WebSocket, { connection: string; opened: number; writer: string }>();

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

    let timer: NodeJS.Timeout | undefined;

    function checkExpiry(writer: string) {
      try {
        const left = profiles.remaining(writer);

        if (left > 0) {
          timer = setTimeout(checkExpiry, Math.min(left, profileCheckMs), writer);

          return;
        }
      } catch (error) {
        console.error(error);
      }

      socket.destroy();
    }

    const active = connections.get(id) ?? new Set<() => void>();
    const close = () => socket.destroy();
    active.add(close);
    connections.set(id, active);
    socket.once("close", () => {
      clearTimeout(timer);
      active.delete(close);

      if (!active.size) {
        connections.delete(id);
      }
    });
    checkExpiry(id);

    if (socket.destroyed) {
      return;
    }

    if (request.url === "/presence" && peers.clients.size < maxPeers) {
      peers.handleUpgrade(request, socket, head, (client) => {
        const tab = randomUUID();
        const opened = performance.now();
        streams.set(client, { connection: tab, opened, writer: id });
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

          if (profiles.paused() || !streams.has(client) || now < next) {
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

    if (full()) {
      waiting.handleUpgrade(request, socket, head, (client) => {
        client.on("error", () => client.terminate());
        client.send(retry, () => client.terminate());
      });

      return;
    }

    host.letIn(Drawing.name, request, socket, head, passFor(Drawing.name, { id }));
    const members = visitors.get(id) ?? new Set<ReturnType<typeof artists.join>>();
    const member = artists.join(id, () => profiles.remaining(id));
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
  parts.defer(gate.close);
  const profiles = openProfiles(db, gate.port, profileNow);

  if (!reader) {
    profiles.pause(true);
  }

  const access = openLocalAccess(gate.port);
  parts.defer(() => {
    for (const client of peers.clients) {
      client.terminate();
    }

    peers.close();
    waiting.close();
  });
  const running = parts.move();

  async function setPause(paused: boolean) {
    profiles.pause(paused);
    generation++;
    await Promise.all([host.rooms.reopen(Drawing.name), artists.stopAll()]);
  }

  return {
    port: gate.port,
    url: `http://localhost:${gate.port}/`,
    reports: profiles.reports,
    resolveReport: profiles.resolveReport,
    async removeInk(history: string, stroke: string) {
      if (!profiles.removeInk(history, stroke)) {
        return false;
      }

      generation++;
      await host.rooms.reopen(Drawing.name);

      return true;
    },
    async hideFromReplay(history: string, stroke: string) {
      if (!profiles.hideFromReplay(history, stroke)) {
        return false;
      }

      await host.rooms.reopen(Drawing.name);

      return true;
    },
    async readOnly(paused: boolean) {
      if (!paused) {
        const issued = generation;

        const verified = await verifiedReader().catch(async (cause: unknown) => {
          if (issued === generation && !profiles.paused()) {
            reader = undefined;
            await setPause(true);
          }

          throw cause;
        });

        if (issued !== generation) {
          throw new Error("Pause changed while checking history");
        }

        reader = verified;
      }

      await setPause(paused);
    },
    async remove(personId: string) {
      const requestId = profiles.remove(personId);

      for (const [socket, stream] of streams) {
        if (stream.writer === personId) {
          streams.delete(socket);
          socket.terminate();
        }
      }

      return host.rooms.endAccess(Drawing.name, {
        personId,
        by: "operator",
        endsRuns: true,
        requestId,
      });
    },
    [Symbol.asyncDispose]: () => running.disposeAsync(),
  };
}
