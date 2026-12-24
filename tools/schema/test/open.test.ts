import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { constants, deflateRawSync } from "node:zlib";
import { chromium, type Page } from "playwright";
import { test } from "vite-plus/test";
import {
  decodeServerMessage,
  encodeServerMessage,
  type ServerMessage,
} from "../../../proto/gen/v1.ts";
import { type Opened, openServerMessage } from "../../../proto/ts/open-v1.ts";
import { readSchema } from "../src/model.ts";
import { below, type Random, seeded } from "./random.ts";
import { rootOf } from "./roots.ts";
import { times } from "./shapes.ts";
import { makeMessage, messageOf } from "./values.ts";

const root = resolve(import.meta.dirname, "../../..");
const schema = readSchema(await readFile(join(root, "proto/v1/sanguine.proto"), "utf8"));
const LIMIT = 16 * 1024 * 1024;

const written = (message: ServerMessage): Uint8Array => {
  const result = encodeServerMessage(message);
  assert.ok(result.ok, JSON.stringify(result));

  return result.bytes;
};

const compressed = (deflate: Uint8Array, size: number): Uint8Array =>
  written({ kind: { case: "compressed", value: { size, deflate } } });

const packed = (bytes: Uint8Array, size = bytes.length): Uint8Array =>
  compressed(deflateRawSync(bytes), size);

const plain = written({ kind: { case: "reconnect", value: { reason: 1 } } });

const entriesOf = (...sizes: ReadonlyArray<number>): Uint8Array =>
  written({
    kind: {
      case: "entries",
      value: { after: 0, entries: sizes.map((size) => new Uint8Array(size).fill(7)) },
    },
  });

const largest = entriesOf(8_388_608, LIMIT - 8_388_608 - 15);

assert.equal(largest.length, LIMIT);

const short = deflateRawSync(plain);

const mebibyte = deflateRawSync(new Uint8Array(2 ** 20), { finishFlush: constants.Z_FULL_FLUSH });
const bomb = compressed(Buffer.concat(times(16_000, mebibyte)), LIMIT);

const cases: ReadonlyArray<readonly [string, Uint8Array, string]> = [
  ["a message that is not compressed", plain, "reconnect"],
  ["a compressed one", packed(plain), "reconnect"],
  [
    "one that is stored without compression",
    compressed(deflateRawSync(plain, { level: 0 }), plain.length),
    "reconnect",
  ],
  ["the largest one", packed(largest), "entries"],
  ["a kind that is not known", packed(Uint8Array.of(0x7a, 0)), "unknown"],
  ["one byte more than it says", packed(plain, plain.length - 1), "wrong_size"],
  ["one byte less than it says", packed(plain, plain.length + 1), "wrong_size"],
  ["16 GiB in 16 MB", bomb, "wrong_size"],
  [
    "a size past the limit",
    Uint8Array.of(0x32, 8, 8, 0x81, 0x80, 0x80, 8, 0x12, 1, 0),
    "out_of_range 3 message",
  ],
  ["a stream that is cut", compressed(short.subarray(0, -1), plain.length), "bad_deflate"],
  [
    "a byte after the stream",
    compressed(Buffer.concat([short, Uint8Array.of(0)]), plain.length),
    "bad_deflate",
  ],
  ["a second stream", compressed(Buffer.concat([short, short]), plain.length), "bad_deflate"],
  ["bytes that are no stream", compressed(Uint8Array.of(255, 255), plain.length), "bad_deflate"],
  ["one compressed twice", packed(packed(plain)), "compressed_twice"],
  ["a damaged message inside", packed(Uint8Array.of(0x22, 2, 8)), "cut_short 1 unpacked"],
  ["a damaged message outside", Uint8Array.of(0x22, 2, 8), "cut_short 1 message"],
];

test("a message may be as large unpacked as it may be plain", () => {
  const size = messageOf(schema, "Compressed").fields.find(({ name }) => name === "size");
  assert.equal(messageOf(schema, "ServerMessage").maxBytes, LIMIT);
  assert.ok(size?.type.kind === "unsigned");
  assert.equal(size.type.max, LIMIT);
});

const say = (opened: Opened): string =>
  opened.ok ? opened.value.kind.case : Object.values(opened.refusal).join(" ");

for (const [what, bytes, answer] of cases) {
  test(`opens or refuses ${what}`, async () => {
    assert.equal(say(await openServerMessage(bytes)), answer);
  });
}

const html = `<!doctype html><script type="module">
import { openServerMessage } from "/proto/ts/open-v1.ts";
globalThis.answer = async (text) => {
  const opened = await openServerMessage(Uint8Array.fromBase64(text));
  return opened.ok ? opened.value.kind.case : Object.values(opened.refusal).join(" ");
};
</script>`;

const serve = async (page: Page): Promise<void> => {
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
};

test("Chromium gives the same answers", async () => {
  await using browser = await chromium.launch();
  const page = await browser.newPage();
  await serve(page);

  for (const [what, bytes, answer] of cases) {
    const text = Buffer.from(bytes).toString("base64");
    assert.equal(await page.evaluate(`answer("${text}")`), answer, what);
  }
});

test("a message that unpacks to 16 GiB is refused before it fills the memory", async () => {
  const before = process.memoryUsage().rss;
  assert.equal(say(await openServerMessage(bomb)), "wrong_size");

  const grown = (process.memoryUsage().rss - before) / 2 ** 20;
  assert.ok(grown < 100, `${grown} MiB`);
});

test("the schema names the most memory that one message can hold", async () => {
  const source = await readFile(join(root, "proto/v1/sanguine.proto"), "utf8");
  const most = (7 * LIMIT) / 2 ** 20 + 1;
  assert.ok(source.includes(`less than ${most} MiB of data: seven times the largest size`));
});

const withoutStreams = async (work: () => Promise<void>): Promise<void> => {
  const kept = globalThis.DecompressionStream;

  try {
    Reflect.deleteProperty(globalThis, "DecompressionStream");
    await work();
  } finally {
    globalThis.DecompressionStream = kept;
  }
};

test("without DecompressionStream only a compressed message fails, and says why", async () => {
  await withoutStreams(async () => {
    assert.equal(say(await openServerMessage(plain)), "reconnect");

    await assert.rejects(openServerMessage(packed(plain)), {
      name: "ReferenceError",
      message: "DecompressionStream is not defined",
    });
  });

  assert.equal(say(await openServerMessage(packed(plain))), "reconnect");
});

const serverMessage = messageOf(schema, "ServerMessage");

const randomMessage = (random: Random): Uint8Array => {
  const made = rootOf("ServerMessage").encode(makeMessage(schema, serverMessage, random).value);
  assert.ok(made.ok);

  return made.bytes;
};

test("a message opens the same with and without compression", async () => {
  const random = seeded(23);
  let twice = 0;

  for (let round = 0; round < 1000; round += 1) {
    const bytes = randomMessage(random);

    if (bytes.length === 0) {
      continue;
    }

    const opened = await openServerMessage(packed(bytes));
    const direct = decodeServerMessage(bytes);

    if (direct.ok && direct.value.kind.case === "compressed") {
      twice += 1;
      assert.equal(say(opened), "compressed_twice");
    } else {
      assert.deepEqual(opened, direct);
    }
  }

  assert.ok(twice > 50 && twice < 500, `${twice} were compressed twice`);
});

test("a damaged stream is refused or read, and never throws", async () => {
  const random = seeded(24);
  const seen = new Set<string>();

  for (let round = 0; round < 3000; round += 1) {
    const bytes = randomMessage(random);
    const stream = deflateRawSync(bytes);
    stream[below(random, stream.length)] = below(random, 256);
    seen.add(say(await openServerMessage(compressed(stream, Math.max(bytes.length, 1)))));
  }

  assert.ok(seen.has("bad_deflate") && seen.has("wrong_size"), [...seen].join(", "));
});
