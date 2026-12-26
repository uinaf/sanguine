import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

type Packed = { readonly content: Uint8Array; readonly tag: string };

const { BROTLI_PARAM_QUALITY: quality, BROTLI_PARAM_SIZE_HINT: size } = constants;

const packers = {
  br: (plain: Uint8Array) =>
    promisify(brotliCompress)(plain, { params: { [quality]: 6, [size]: plain.length } }),
  gzip: (plain: Uint8Array) => promisify(gzip)(plain),
};

const codings = ["br", "gzip"] as const;

type Coding = (typeof codings)[number];

function accepts(request: IncomingMessage, coding: Coding): boolean {
  return String(request.headers["accept-encoding"] ?? "")
    .toLowerCase()
    .split(",")
    .map((part) => part.split(";").map((word) => word.trim()))
    .some(
      ([name, ...rest]) => name === coding && !rest.some((word) => /^q=0(?:\.0*)?$/u.test(word)),
    );
}

function decode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return "";
  }
}

const inPackage = "/@sanguine.build/core/core.wasm";

/**
 * Sends `core.wasm` compressed to a browser that takes it so. It is compressed at the first request, and
 * kept. Vite names the file by its whole path behind `/@fs`, or by the end of that path. With a query it
 * is a module of Vite.
 */
export function openPackedCore(file: URL) {
  const path = fileURLToPath(file).replaceAll("\\", "/");
  const whole = path.startsWith("/") ? path : `/${path}`;
  const kept = new Map<Coding, Promise<Packed>>();

  async function pack(coding: Coding): Promise<Packed> {
    const content = await packers[coding](await readFile(file));

    return { content, tag: `"${createHash("sha256").update(content).digest("base64url")}"` };
  }

  function codingFor(request: IncomingMessage): Coding | undefined {
    const asked = decode(request.url ?? "");

    const isCore = asked === `/@fs${whole}` || (asked.endsWith(inPackage) && whole.endsWith(asked));

    return isCore && (request.method === "GET" || request.method === "HEAD")
      ? codings.find((coding) => accepts(request, coding))
      : undefined;
  }

  async function send(
    request: IncomingMessage,
    response: ServerResponse,
    coding: Coding,
  ): Promise<void> {
    const packing = kept.get(coding) ?? pack(coding);

    kept.set(coding, packing);

    const { content, tag } = await packing.catch((error: unknown) => {
      kept.delete(coding);
      throw error;
    });

    const headers = { etag: tag, vary: "accept-encoding", "cache-control": "no-cache" };

    if (request.headers["if-none-match"] === tag) {
      response.writeHead(304, headers).end();

      return;
    }

    response.writeHead(200, {
      ...headers,
      ...{ "content-type": "application/wasm", "content-encoding": coding },
      "content-length": content.length,
    });
    response.end(request.method === "HEAD" ? undefined : content);
  }

  return { codingFor, send };
}
