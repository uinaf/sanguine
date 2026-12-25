import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, expect, test, vi } from "vite-plus/test";
import { WebSocket } from "ws";

import { openEdits } from "../../packages/client/test/harness.ts";
import { create, set } from "../../packages/core/test/words.ts";
import { ports, reservePort } from "../bench/port.ts";
import { bytesIn, claimIn, cleanUp, type Lab, later, namesIn, newLab } from "./lab.ts";
import { openTab } from "./tab.ts";

afterEach(cleanUp);

test("kill -9 at any moment loses no edit and saves none twice", async () => {
  const lab = await newLab();
  await lab.start();
  const ann = await openTab(lab);

  await ann.isLive();
  const count = 60;

  await ann.client.add({ kind: "changes", changes: [create("card", { x: 0 })] });

  for (let edit = 1; edit <= count; edit += 1) {
    await ann.client.add({ kind: "changes", changes: [set("card", "x", edit)] });

    if (edit % 12 === 0) {
      await sleep(edit % 5);
      await lab.kill();
      await lab.start();
    }
  }

  await vi.waitFor(
    () => {
      expect(openEdits(ann.client)).toEqual([]);
    },
    { timeout: 20_000 },
  );

  const clientId = ann.device.kept?.clientId;

  expect(namesIn(lab)).toEqual(
    Array.from({ length: count + 1 }, (_, index) => `${clientId}/${index + 1}`),
  );
  expect(ann.shows()).toEqual({ card: { x: count } });
}, 90_000);

test("a kill keeps the canvas for 2 seconds, and a planned stop gives it back", async () => {
  const lab = await newLab();

  const isLive = async (): Promise<void> => {
    const { client } = await openTab(lab);

    await vi.waitFor(
      () => {
        expect(client.picture().connection).toBe("live");
      },
      { timeout: 10_000 },
    );
  };

  await lab.start();
  await isLive();
  expect(claimIn(lab).extended).toBeTypeOf("number");
  await lab.kill();

  const { extended } = claimIn(lab);

  await lab.start();
  await isLive();

  const waited = Date.now() - (extended ?? 0);

  expect(waited).toBeGreaterThanOrEqual(2000);
  expect(waited).toBeLessThan(5000);
  expect(await lab.ends(10_000)).toBe("ended");
  expect(claimIn(lab).extended).toBeNull();
}, 30_000);

test("nobody else gets the port of a lab while its server is down", async () => {
  const lab = await newLab();
  let port = lab.port;

  await lab.start();
  await lab.kill();

  const other = await reservePort(() => {
    const next = port;

    port = port === ports.last ? ports.first : port + 1;

    return next;
  });

  later(other.free);
  expect(other.port).not.toBe(lab.port);
}, 30_000);

const isRefused = (port: number): Promise<boolean> =>
  fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) }).then(
    () => false,
    (error: unknown) =>
      Error.isError(error) && Error.isError(error.cause) && error.cause.message === "bad port",
  );

test("fetch refuses no port that a lab can get", async () => {
  const refused: Array<number> = [];

  for (let port = ports.first - 1; port <= ports.last; port += 1) {
    if (await isRefused(port)) {
      refused.push(port);
    }
  }

  expect(refused, "only the port before the first one").toEqual([10_080]);
}, 30_000);

const takenPort = ({ port }: Lab): string =>
  `Error: listen EADDRINUSE: address already in use 127.0.0.1:${port}`;

test("a Postgres that the shell names is not for the tests", async () => {
  vi.stubEnv("SANGUINE_POSTGRES", "postgres://127.0.0.1:1/nobody");
  later(() => {
    vi.unstubAllEnvs();
  });

  const lab = await newLab();

  await lab.start();
  expect(bytesIn(lab)).toEqual([]);
});

test("a lab with an empty address of a Postgres does not start", async () => {
  const lab = await newLab(undefined, "pipe", { SANGUINE_POSTGRES: "" });

  await expect(lab.start()).rejects.toThrow("the lab did not start");
  expect(await lab.errors()).toContain("SANGUINE_POSTGRES is empty");
});

test("a lab does not take the server of another one for its own", async () => {
  const lab = await newLab(undefined, "pipe");

  const other = createServer((_, response) => {
    response.end("another lab");
  }).listen(lab.port, "127.0.0.1");

  later(() => {
    other.close();
  });
  await once(other, "listening");
  await expect(lab.start()).rejects.toThrow(`the lab did not start on port ${lab.port}`);
  expect(await lab.errors()).toContain(takenPort(lab));
}, 30_000);

test.for(["nothing", "half an answer"])(
  "a lab stops waiting at its deadline for a server that sends %s",
  { timeout: 10_000 },
  async (sent) => {
    const lab = await newLab(1000, "pipe");

    const other = createServer((_, response) => {
      if (sent !== "nothing") {
        response.write("half");
      }
    }).listen(lab.port, "127.0.0.1");

    later(() => {
      other.closeAllConnections();
      other.close();
    });
    await once(other, "listening");
    await expect(lab.start()).rejects.toThrow(`the lab did not start on port ${lab.port}`);
    expect(await lab.errors()).toContain(takenPort(lab));
  },
);

test("a text message closes its connection, and the server goes on", async () => {
  const lab = await newLab();

  await lab.start();

  const origin = `http://127.0.0.1:${lab.port}`;
  const socket = new WebSocket(`ws://127.0.0.1:${lab.port}/canvas`, { origin });

  await new Promise((resolve) => {
    socket.once("open", () => {
      socket.send("hello");
    });
    socket.once("close", resolve);
  });
  expect(
    await fetch(`${origin}/health`).then(
      () => "it answers",
      () => "it is gone",
    ),
  ).toBe("it answers");
}, 30_000);

test("another site cannot open the canvas", async () => {
  const lab = await newLab();

  await lab.start();

  const socket = new WebSocket(`ws://127.0.0.1:${lab.port}/canvas`, {
    origin: "https://example.com",
  });

  const result = await new Promise((resolve) => {
    socket.once("open", () => {
      resolve("another site is connected");
    });
    socket.once("error", ({ message }) => {
      resolve(message);
    });
  });

  socket.on("error", () => {});
  socket.terminate();
  expect(result).toBe("socket hang up");
}, 30_000);

test("another site cannot ask the planner", async () => {
  const lab = await newLab();

  await lab.start();

  const ask = async (origin: string, method = "POST"): Promise<number> => {
    const url = `http://127.0.0.1:${lab.port}/board/agent`;
    const { status } = await fetch(url, { method, headers: { origin } });

    return status;
  };

  expect(await ask("https://example.com")).toBe(403);
  expect(await ask(`http://127.0.0.1:${lab.port}`, "GET"), "a question that only reads").toBe(403);
  expect(await ask(`http://127.0.0.1:${lab.port}`)).toBe(200);
}, 30_000);
