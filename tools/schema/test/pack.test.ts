import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { constants, gunzipSync, gzipSync } from "node:zlib";
import { test } from "vite-plus/test";

import { packPart, unpackPart, type Unpacked } from "../../../proto/ts/pack-v1.ts";
import { launchBrowser } from "../../launch.ts";
import { times } from "./shapes.ts";

const root = resolve(import.meta.dirname, "../../..");
const most = 256 * 1024;
const plain = Buffer.from("a card and what is on it, ".repeat(400));
const packed = gzipSync(plain);

const changed = (at: number): Uint8Array => {
  const bytes = Buffer.from(packed);

  bytes[at] = (bytes[at] ?? 0) ^ 1;

  return bytes;
};

const zeros = gzipSync(new Uint8Array(2 ** 20), { finishFlush: constants.Z_FULL_FLUSH });
const header = zeros.subarray(0, 10);
const bomb = Buffer.concat([header, ...times(4000, zeros.subarray(10))]);
const brokenAtTheEnd = Buffer.concat([bomb, Buffer.alloc(64, 255)]);

const cases: ReadonlyArray<readonly [string, Uint8Array, string]> = [
  ["a part", packed, "10400 bytes"],
  ["an empty one", gzipSync(new Uint8Array()), "0 bytes"],
  ["the largest one", gzipSync(new Uint8Array(most)), `${most} bytes`],
  ["one byte more", gzipSync(new Uint8Array(most + 1)), "too_large"],
  ["4 GiB in 4 MB", bomb, "too_large"],
  ["the same with a damaged end, which nobody reaches", brokenAtTheEnd, "too_large"],
  ["a part that is cut", packed.subarray(0, -1), "broken"],
  ["a changed byte in its check number", changed(packed.length - 8), "broken"],
  ["a changed byte in its size", changed(packed.length - 1), "broken"],
  ["a second part behind the first", Buffer.concat([packed, packed]), "broken"],
  ["an empty part behind the first", Buffer.concat([packed, gzipSync("")]), "broken"],
  ["a byte after the part", Buffer.concat([packed, Uint8Array.of(0)]), "broken"],
  ["a plain part", plain, "broken"],
];

const say = (unpacked: Unpacked): string =>
  unpacked.ok ? `${unpacked.bytes.length} bytes` : unpacked.reason;

for (const [what, bytes, answer] of cases) {
  test(`unpacks or refuses ${what}`, async () => {
    assert.equal(say(await unpackPart(bytes)), answer);
  });
}

test("a part is the same after it was packed, and any gzip can read it", async () => {
  for (const part of [plain, randomBytes(most), new Uint8Array(most), new Uint8Array()]) {
    const once = await packPart(part);
    const again = await unpackPart(once);

    assert.ok(again.ok);
    assert.ok(Buffer.from(again.bytes).equals(part));
    assert.ok(gunzipSync(once).equals(part));
    assert.ok(once.length <= 257 * 1024, "the journal takes it");
  }
});

test("a part above the limit is not packed, because nobody could unpack it", async () => {
  await assert.rejects(packPart(new Uint8Array(most + 1)), RangeError);
});

test("the limit is the one that the core has for a part", async () => {
  const source = await readFile(join(root, "proto/internal/core.proto"), "utf8");

  assert.ok(source.includes(`max_bytes: ${most}, encodes: "sanguine.v1.SnapshotPart"`));
});

const html = `<!doctype html><script type="module">
import { packPart, unpackPart } from "/proto/ts/pack-v1.ts";
const say = (unpacked) => unpacked.ok ? unpacked.bytes.length + " bytes" : unpacked.reason;
globalThis.answer = async (text) => say(await unpackPart(Uint8Array.fromBase64(text)));
globalThis.both = async (size) => say(await unpackPart(await packPart(new Uint8Array(size))));
</script>`;

test("a browser gives the same answers", async () => {
  await using browser = await launchBrowser();
  const page = await browser.newPage();

  await page.route("http://sanguine.test/**", async (route) => {
    const { pathname } = new URL(route.request().url());

    if (pathname === "/") {
      await route.fulfill({ contentType: "text/html", body: html });
    } else {
      const source = await readFile(join(root, pathname), "utf8");

      await route.fulfill({ contentType: "text/javascript", body: stripTypeScriptTypes(source) });
    }
  });
  await page.goto("http://sanguine.test/");

  for (const [what, bytes, answer] of cases) {
    const text = Buffer.from(bytes).toString("base64");

    assert.equal(await page.evaluate(`answer("${text}")`), answer, what);
  }

  assert.equal(await page.evaluate(`both(${most})`), `${most} bytes`);
});
