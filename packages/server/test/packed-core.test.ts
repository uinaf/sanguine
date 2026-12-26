import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, request as ask } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { openPackedCore } from "../src/packed-core.ts";
import { newFolder, open } from "./harness.ts";

const plain = await readBuilt("core");
const file = new URL(import.meta.resolve("@sanguine.build/core/core.wasm"));
const path = `/@fs${file.pathname}`;

async function get(
  port: number,
  url: string,
  headers: Record<string, string> = {},
  method = "GET",
) {
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();

  ask({ host: "localhost", port, path: url, headers, method }, resolve).on("error", reject).end();

  const response = await promise;
  const body = Buffer.concat(await response.toArray());

  return { status: response.statusCode, headers: response.headers, body };
}

const openWithPage = () =>
  open({
    page: async () => ({
      middlewares: (_, response) => response.end("the page"),
      close: async () => {},
    }),
  });

test.each([
  ["gzip, deflate, br, zstd", "br", brotliDecompressSync],
  ["gzip, deflate", "gzip", gunzipSync],
  ["BR;q=0.5, gzip;q=0", "br", brotliDecompressSync],
  ["br;q=0, gzip", "gzip", gunzipSync],
])("a browser that takes %s gets the core as %s", async (header, coding, unpack) => {
  const { port } = await openWithPage();
  const { status, headers, body } = await get(port, path, { "accept-encoding": header });

  expect(status).toBe(200);
  expect(headers).toMatchObject({
    ...{ "content-encoding": coding, "content-type": "application/wasm", vary: "accept-encoding" },
    "content-length": String(body.length),
  });
  expect(unpack(body).equals(plain)).toBe(true);
  expect(body.length).toBeLessThan(plain.length / 3);
});

test("the page answers for a browser that takes neither, and for every other file", async () => {
  const { port } = await openWithPage();
  const all = { "accept-encoding": "gzip, br" };

  for (const [url, headers] of [
    [path, {}],
    [path, { "accept-encoding": "identity, br;q=0.000, xbr" }],
    [`${path}?url`, all],
    ["/core.wasm", all],
    ["/node_modules/another/node_modules/@sanguine.build/core/core.wasm", all],
    ["/%", all],
  ] as const) {
    const { headers: got, body } = await get(port, url, headers);

    expect(String(body), url).toBe("the page");
    expect(got["content-encoding"]).toBeUndefined();
  }
});

test("the core is packed once, and a browser that has it gets no second copy", async () => {
  const own = pathToFileURL(join(newFolder(), "core.wasm"));

  const packed = openPackedCore(own);

  const server = createServer((request, response) => {
    const coding = packed.codingFor(request);

    if (coding !== undefined) {
      packed.send(request, response, coding).catch(() => {
        response.writeHead(404).end();
      });
    }
  }).listen(0, "localhost");

  onTestFinished(() => {
    server.close();
  });
  await new Promise((resolve) => {
    server.once("listening", resolve);
  });

  const { port } = parse(object({ port: number() }), server.address());
  const url = `/@fs${own.pathname}`;
  const takes = { "accept-encoding": "br" };

  expect(await get(port, url, takes), "while the file is missing").toMatchObject({ status: 404 });
  await writeFile(own, "the first");

  const first = await get(port, url, takes);

  await writeFile(own, "the second");

  const again = await get(port, url, takes);
  const tag = String(first.headers.etag);

  expect(String(brotliDecompressSync(first.body))).toBe("the first");
  expect(again.body.equals(first.body)).toBe(true);
  expect(await get(port, url, { ...takes, "if-none-match": tag })).toMatchObject({
    ...{ status: 304, body: Buffer.alloc(0) },
  });
  expect((await get(port, url, takes, "HEAD")).body).toHaveLength(0);
});
