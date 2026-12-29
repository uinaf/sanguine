import { join } from "node:path";
import { historyOf, openOn, reviewState } from "@sanguine.build/client/inside";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { number, object, optional, parse, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";
import { startCloudflare } from "../../packages/cloudflare/test/harness.ts";
import { freePort, newFolder, sees } from "../../packages/server/test/harness.ts";
import { startProcess } from "../../packages/testing/src/process.ts";
import { newTab } from "../../packages/testing/src/tab.ts";
import { Drawing, Stroke } from "../page/stroke.ts";

async function nodeRoom(port: number) {
  const cwd = newFolder();

  const launch = () =>
    startProcess(join(import.meta.dirname, "trace-node.ts"), { cwd, args: [String(port)] });

  let server = launch();
  onTestFinished(async () => {
    server.kill("SIGKILL");
    await server.ended;
  });
  await server.ready;

  return {
    async kill() {
      server.kill("SIGKILL");
      expect((await server.ended).signal).toBe("SIGKILL");
    },
    async start() {
      server = launch();
      await server.ready;
    },
  };
}

const red = JSON.stringify({ d: "M115 233Q157 247 199 260", color: "red", width: 4, x: 0, y: 0 });
const white = JSON.stringify({ d: "M120 290L190 305", color: "white", width: 4, x: 0, y: 0 });

test("workerd replays a checked drawing snapshot and its tail after restart", async () => {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const key = crypto.randomUUID();

  const room = await startCloudflare(
    port,
    join(import.meta.dirname, "access/operator-fixture.ts"),
    {
      secrets: { HTML: btoa("<main>Ink</main>"), TEST_OPERATOR: key },
    },
  );

  const cookie = (await fetch(origin)).headers.get("set-cookie")?.split(";")[0] ?? expect.fail();

  async function checkpoint() {
    const response = await fetch(`${origin}/test/checkpoint`, {
      method: "POST",
      headers: { "X-Test-Operator": key },
    });

    expect(response.status).toBe(200);

    return parse(object({ state: optional(string()), partsRead: number() }), await response.json());
  }

  const expected = new Map<string, string>();

  async function fill() {
    const tab = newTab(() => origin, Drawing.name, cookie);
    await using writer = await openOn(Drawing, Drawing.name, tab);
    await writer.loaded;

    async function add(ink: string) {
      expect(await writer.edit(Stroke.create({ ink }))).toMatchObject({ status: "saved" });
      const created = writer.list(Stroke).find((item) => !expected.has(item.id)) ?? expect.fail();
      expected.set(created.id, ink);
    }

    for (let i = 0; i < 20; i++) {
      await add(red.padEnd(60_000));
    }

    await expect.poll(checkpoint, { timeout: 20_000 }).toEqual({ state: "checked", partsRead: 0 });
    await add(white);

    return historyOf(writer).now ?? expect.fail();
  }

  const history = await fill();
  await room.kill();
  await room.start();

  async function replay(position: number) {
    const response = await fetch(`${origin}/replay/${position}`, {
      headers: { cookie, "Sec-Fetch-Site": "same-origin", "X-Canvas-History": history },
    });

    expect(response.status).toBe(200);

    const marks = Array.from(expected, ([id, ink]) => ({ id, ink }))
      .slice(0, position)
      .sort((a, b) => (a.id < b.id ? -1 : 1));

    expect(await response.json()).toMatchObject({ history, position, marks });
  }

  await replay(1);
  expect(await checkpoint()).toEqual({ state: "checked", partsRead: 0 });
  await replay(21);
  expect((await checkpoint()).partsRead).toBeGreaterThan(0);
});

test.each(["Node SQLite", "workerd SQLite"])(
  "%s retains confirmed strokes and accepts one offline stroke after a kill",
  async (host) => {
    const port = await freePort();

    const room =
      host === "Node SQLite"
        ? await nodeRoom(port)
        : await startCloudflare(port, join(import.meta.dirname, "trace-worker.ts"));

    const tab = () => newTab(() => `http://localhost:${port}`, Drawing.name);
    const device = tab();
    let offlineEdits = 0;
    const edits: Array<number> = [];
    let writerBytes = 0;

    await using writer = await openOn(Drawing, Drawing.name, {
      ...device,
      connect(listener) {
        const socket = device.connect({
          ...listener,
          received(bytes) {
            writerBytes += bytes.byteLength;
            listener.received(bytes);
          },
        });

        return {
          ...socket,
          send(bytes) {
            const message = decodeClientMessage(bytes);

            if (!message.ok) {
              throw new Error("Cannot measure an unreadable client message");
            }

            if (message.value.kind.case === "edit") {
              edits.push(bytes.byteLength);
            }

            socket.send(bytes);
          },
        };
      },
      device: {
        ...device.device,
        async keep(kept, closed) {
          await device.device.keep(kept, closed);
          offlineEdits = kept.edits.length;
        },
      },
    });

    await writer.loaded;
    const emptyJoinBytes = writerBytes;
    const history = historyOf(writer).now;
    expect(await writer.edit(Stroke.create({ ink: red }))).toMatchObject({ status: "saved" });
    const firstSaveBytes = writerBytes - emptyJoinBytes;
    expect(edits).toHaveLength(1);
    const [first] = writer.list(Stroke);

    if (!first) {
      return expect.fail("No saved stroke");
    }

    await room.kill();
    await sees(() => writer.saveState().why, "offline");
    await sees(() => offlineEdits, 0);
    const pending = writer.edit(Stroke.create({ ink: white }));
    await sees(() => offlineEdits, 1);
    expect(edits).toHaveLength(1);
    await room.start();
    expect(await pending).toMatchObject({ status: "saved" });
    expect(edits).toHaveLength(2);
    const incoming = tab();
    let joinBytes = 0;
    const began = performance.now();

    await using reader = await openOn(Drawing, Drawing.name, {
      ...incoming,
      connect: (listener) =>
        incoming.connect({
          ...listener,
          received(bytes) {
            joinBytes += bytes.byteLength;
            listener.received(bytes);
          },
        }),
    });

    await reader.loaded;
    const joinMs = performance.now() - began;
    const loadedBytes = joinBytes;
    expect(emptyJoinBytes).toBeGreaterThan(0);
    expect(loadedBytes).toBeGreaterThan(emptyJoinBytes);
    expect(firstSaveBytes).toBeGreaterThan(0);
    expect(historyOf(reader).now).toBe(history);
    expect(reviewState(reader).position).toBe(2);
    expect(
      reader
        .list(Stroke)
        .map((s) => s.ink)
        .sort(),
    ).toEqual([red, white].sort());
    expect(reader.list(Stroke).find((s) => s.id === first.id)?.ink).toBe(red);
    expect(await writer.edit(Stroke.update(first, { ink: "" }))).toMatchObject({ status: "saved" });
    await sees(() => reviewState(reader).position, 3);
    const remoteEraseBytes = joinBytes - loadedBytes;
    expect(remoteEraseBytes).toBeGreaterThan(0);
    expect(edits).toHaveLength(3);
    expect(
      reader
        .list(Stroke)
        .map((s) => s.ink)
        .sort(),
    ).toEqual(["", white]);
    process.stdout.write(
      `${JSON.stringify({ host, emptyJoinBytes, firstSaveBytes, editBytes: edits, joinBytes: loadedBytes, joinMs, remoteEraseBytes })}\n`,
    );
  },
);
