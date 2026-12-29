import { join } from "node:path";
import { historyOf, openOn, reviewState } from "@sanguine.build/client/inside";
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

    await using writer = await openOn(Drawing, Drawing.name, {
      ...device,
      device: {
        ...device.device,
        async keep(kept, closed) {
          await device.device.keep(kept, closed);
          offlineEdits = kept.edits.length;
        },
      },
    });

    await writer.loaded;
    const history = historyOf(writer).now;
    expect(await writer.edit(Stroke.create({ ink: red }))).toMatchObject({ status: "saved" });
    const [first] = writer.list(Stroke);

    if (!first) {
      return expect.fail("No saved stroke");
    }

    await room.kill();
    await sees(() => writer.saveState().why, "offline");
    await sees(() => offlineEdits, 0);
    const pending = writer.edit(Stroke.create({ ink: white }));
    await sees(() => offlineEdits, 1);
    await room.start();
    expect(await pending).toMatchObject({ status: "saved" });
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
    expect(joinBytes).toBeGreaterThan(0);
    process.stdout.write(`${JSON.stringify({ host, joinBytes, joinMs })}\n`);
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
    expect(
      reader
        .list(Stroke)
        .map((s) => s.ink)
        .sort(),
    ).toEqual(["", white]);
  },
  30_000,
);
