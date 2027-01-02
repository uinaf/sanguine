import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { glob, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import {
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
  request as askWorker,
} from "node:http";
import { createServer, request } from "node:https";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import type { Browser, Page } from "playwright";
import { array, number, object, parse, string } from "valibot";
import { build } from "vite";
import { expect, onTestFinished } from "vite-plus/test";

import { secret } from "../../../packages/access/test/by-hand.ts";
import { readBuilt } from "../../../tools/built.ts";
import { startWorkerd } from "../../../tools/workerd.ts";
import { artists } from "../worker/limits.ts";

const issuer = "https://example.cloudflareaccess.com";
const audience = "shared-drawing";
const artistKey = "a-key-for-the-model";

/** The model takes it for one picture. */
export const limitedKey = "a-key-with-a-limit";

const home = "<!doctype html><title>Drawing</title><script type=module src=/page.js></script>";

const accessCookie = "CF_Authorization";

const Built = array(object({ output: array(object({ code: string() })) }));

async function bundle(file: string, isWorker: boolean): Promise<string> {
  const entry = join(import.meta.dirname, file);

  const built = await build({
    ...{ configFile: false, logLevel: "error", root: import.meta.dirname },
    ...(isWorker && { ssr: { noExternal: true as const, target: "webworker" as const } }),
    build: {
      ...{ write: false, minify: false, target: "esnext" },
      ...(isWorker ? { ssr: entry } : { lib: { entry, formats: ["es"], fileName: "page" } }),
      rolldownOptions: isWorker
        ? {
            external: [/\.wasm$/u, /^(?:node|cloudflare):/u],
            output: { paths: (id: string) => (id.endsWith(".wasm") ? "./core.wasm" : id) },
          }
        : {},
    },
  });

  return parse(Built, [built].flat())[0]?.output[0]?.code ?? "";
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

/** What Cloudflare Access publishes. */
export const accessKeys = [
  { ...publicKey.export({ format: "jwk" }), kid: "one", alg: "RS256", use: "sig" },
];

const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;

type Changes = {
  readonly iss?: string;
  readonly aud?: ReadonlyArray<string>;
  readonly type?: string;
  readonly sub?: string;
  readonly iat?: number;
  readonly nbf?: number;
  readonly exp?: number | undefined;
};

/** What Cloudflare Access signs for a person. `isForged` signs it with a key that Access does not have. */
export function assertionFor(email: string, changes: Changes = {}, isForged = false): string {
  const now = Math.floor(Date.now() / 1000);

  const claims = {
    ...{ iss: issuer, aud: [audience], type: "app", email, iat: now, nbf: now, exp: now + 3600 },
    sub: createHash("sha256").update(email).digest("hex").slice(0, 32),
    ...changes,
  };

  const text = [{ alg: "RS256", kid: "one" }, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");

  const signature = sign("sha256", Buffer.from(text), isForged ? stranger : privateKey);

  return `${text}.${signature.toString("base64url")}`;
}

export const settings = (origin: string) => ({
  ORIGIN: origin,
  ACCESS_ISSUER: issuer,
  ACCESS_AUDIENCE: audience,
  PASS_SECRET: secret,
  OWNER: "Ann@example.org",
  ARTIST_KEY: artistKey,
});

const configFor = (vars: Readonly<Record<string, string>>, modules: string): string =>
  `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "main", worker = .main),
    (name = "assets", worker = (
      compatibilityDate = "2026-12-01",
      modules = [
        (name = "assets.js", esModule = embed "assets.js"),
        ${modules}
        (name = "page.js", text = embed "page.js"),
        (name = "core.bin", data = embed "core.wasm"),
      ],
    )),
    (name = "outbound", worker = (
      compatibilityDate = "2026-12-01",
      modules = [(name = "outbound.js", esModule = embed "outbound.js")],
    )),
    (name = "disk", disk = (path = "disk", writable = true)),
  ],
  sockets = [(
    name = "http", address = "127.0.0.1:0", service = "main",
    http = (forwardedProtoHeader = "X-Forwarded-Proto"),
  )],
);
const main :Workerd.Worker = (
  globalOutbound = "outbound",
  modules = [
    (name = "worker.js", esModule = embed "worker.js"),
    (name = "core.wasm", wasm = embed "core.wasm"),
  ],
  compatibilityDate = "2026-12-01",
  bindings = [
    (name = "CANVAS", durableObjectNamespace = "Canvas"),
    (name = "CHECKER", durableObjectNamespace = "Checker"),
    (name = "ENTRANCE", durableObjectNamespace = "Entrance"),
    (name = "ASSETS", service = "assets"),
    ${Object.entries(vars)
      .map(([name, text]) => `(name = "${name}", text = ${JSON.stringify(text)}),`)
      .join("\n    ")}
  ],
  durableObjectNamespaces = [
    (className = "Canvas", uniqueKey = "canvas", enableSql = true),
    (className = "Checker", uniqueKey = "checker", enableSql = true),
    (className = "Entrance", uniqueKey = "entrance", enableSql = true),
  ],
  durableObjectStorage = (localDisk = "disk"),
);
`;

const assets = `import page from "page.js";
import core from "core.bin";
const files = new Map([
  ["/", [${JSON.stringify(home)}, "text/html; charset=utf-8"]],
  ["/page.js", [page, "text/javascript"]],
  ["/core.wasm", [core, "application/wasm"]],
]);
export default { fetch(request) {
  const [body, type] = files.get(new URL(request.url).pathname) ?? [];
  return body === undefined
    ? new Response(null, { status: 404 })
    : new Response(body, { headers: { "Content-Type": type } });
} };
`;

const house = [
  "white closed 100,200 300,200 300,360 100,360",
  "red open 80,210 200,80 320,210",
  "Here is the door:",
  "white 180,360 180,280 220,280 220,360",
  "white circle 260,250 20",
  "white open 140,360 140,300 160,300",
  "red circle 330,60 25,20",
  "white open 40,362 360,362",
];

function outbound(): string {
  return `const lines = ${JSON.stringify(house)};
const say = (content) => new TextEncoder().encode(
  "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\\n\\n");
let asked = 0;
const model = (request) => {
  asked += 1;
  if (request.headers.get("Authorization") === "Bearer ${limitedKey}" && asked <= 1) {
    return answer();
  }
  if (request.headers.get("Authorization") !== "Bearer ${artistKey}") {
    return new Response(null, { status: 401 });
  }
  return answer();
};
const answer = () =>
  new Response(new ReadableStream({ async start(out) {
    for (const line of lines) {
      out.enqueue(say(line.slice(0, 7)));
      await new Promise((resolve) => setTimeout(resolve, 20));
      out.enqueue(say(line.slice(7) + "\\n"));
    }
    out.close();
  } }));
export default { fetch: (request) => request.url === "${issuer}/cdn-cgi/access/certs"
    ? Response.json(${JSON.stringify({ keys: accessKeys })})
    : request.url === "${artists.url}" ? model(request) : new Response(null, { status: 403 }) };`;
}

async function certificate() {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-host-"));

  try {
    const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];

    await promisify(execFile)("openssl", [
      ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
      ...["-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
      ...["-keyout", key, "-out", cert],
    ]);

    return { key: await readFile(key), cert: await readFile(cert) };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

function forward(
  path: string | undefined,
  { "cf-access-jwt-assertion": forged, ...headers }: IncomingHttpHeaders,
): OutgoingHttpHeaders {
  const cookies = String(headers.cookie ?? "").split("; ");
  const isOwners = /^\/owner\b/u.test(path ?? "");
  const signed = isOwners && cookies.find((each) => each.startsWith(`${accessCookie}=`));

  return {
    ...{ ...headers, "x-forwarded-proto": "https" },
    ...(signed && { "cf-access-jwt-assertion": signed.slice(accessCookie.length + 1) }),
  };
}

async function openEdge(port: () => number) {
  const tls = await certificate();
  const edge = createServer(tls);
  const open = new Set<Socket>();

  edge.on("connection", (socket: Socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
  });
  edge.on("request", (given, response) => {
    const { method, url, headers } = given;

    const asked = askWorker(
      { host: "127.0.0.1", port: port(), method, path: url, headers: forward(url, headers) },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );

    asked.on("error", () => response.destroy());
    given.pipe(asked);
  });
  edge.on("upgrade", ({ url, headers }, page) => {
    const asked = askWorker({
      host: "127.0.0.1",
      port: port(),
      path: url,
      headers: forward(url, headers),
    });

    page.on("error", () => asked.destroy());
    asked.on("error", () => page.destroy());
    asked.on("response", (answer) => {
      page.end(`HTTP/1.1 ${answer.statusCode} Refused\r\nConnection: close\r\n\r\n`);
      answer.resume();
    });
    asked.on("upgrade", (answer, room, head) => {
      const { rawHeaders: raw } = answer;
      const lines = raw.flatMap((name, at) => (at % 2 ? [] : [`${name}: ${raw[at + 1]}`]));

      page.write(["HTTP/1.1 101 Switching Protocols", ...lines, "", ""].join("\r\n"));
      page.write(head);
      page.pipe(room).pipe(page);
      room.on("error", () => page.destroy());
      room.on("close", () => page.destroy());
      page.on("close", () => room.destroy());
    });
    asked.end();
  });
  edge.listen(0, "127.0.0.1");
  await once(edge, "listening");

  const { port: own } = parse(object({ port: number() }), edge.address());

  return {
    origin: `https://localhost:${own}`,
    ca: tls.cert,
    close: () => {
      open.forEach((socket) => socket.destroy());
      edge.close();
    },
  };
}

type Asking = {
  readonly method?: string;
  readonly signed?: string;
  readonly cookie?: string;
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
};

const files = new Map<string, Promise<Record<string, string | Uint8Array>>>();

async function buildAll(worker: string) {
  return {
    "worker.js": await bundle(worker, true),
    "page.js": await bundle("host-page.ts", false),
    "core.wasm": await readBuilt("core"),
    ...{ "assets.js": assets, "outbound.js": outbound() },
  };
}

async function siteAssets(folder: string) {
  const types = new Map([
    [".js", "text/javascript"],
    [".css", "text/css"],
    [".html", "text/html; charset=utf-8"],
    [".wasm", "application/wasm"],
    [".woff2", "font/woff2"],
    [".png", "image/png"],
  ]);

  const modules: Array<string> = [];
  const entries: Array<string> = [];
  const imports: Array<string> = [];
  const content: Record<string, Uint8Array | string> = {};

  for await (const path of glob(["*.{html,js}", "example/index.html", "_astro/*", "fonts/*"], {
    cwd: folder,
  })) {
    const mime = types.get(extname(path));

    if (!mime) {
      continue;
    }

    const id = `file${modules.length}`;
    const route = `/${path}`.replace(/\/index\.html$/u, "/");
    modules.push(`(name = "${id}", data = embed "${id}"),`);
    imports.push(`import ${id} from "${id}";`);
    entries.push(`[${JSON.stringify(route)}, [${id}, "${mime}"]]`);
    content[id] = await readFile(join(folder, path));
  }

  content["assets.js"] = `${imports.join("\n")}
    const files = new Map([${entries.join(",")}]);
    export default { fetch(request) {
      const [body, type] = files.get(new URL(request.url).pathname) ?? [];
      return body === undefined ? new Response(null, { status: 404 })
        : new Response(body, { headers: { "Content-Type": type } });
    } };`;

  return { modules: modules.join("\n"), content };
}

/** The Worker of this folder in the server that Cloudflare publishes, behind HTTPS. */
export async function openHost(without?: string, folder?: string, worker = "../worker/worker.ts") {
  const built = files.get(worker) ?? buildAll(worker);

  files.set(worker, built);

  let port = 0;
  const edge = await openEdge(() => port);

  onTestFinished(edge.close);

  const given = Object.entries(settings(edge.origin)).filter(([name]) => name !== without);
  const vars = Object.fromEntries(given);
  const site = folder ? await siteAssets(folder) : undefined;

  const server = await startWorkerd({
    ...(await built),
    ...site?.content,
    "config.capnp": configFor(vars, site?.modules ?? ""),
  });

  onTestFinished(server.stop);
  port = server.port();

  return {
    origin: edge.origin,
    ca: edge.ca,
    kill: server.kill,
    endProfiles: async (at: number) => {
      for await (const file of glob("disk/entrance/*.sqlite", { cwd: server.folder })) {
        const db = new DatabaseSync(join(server.folder, file));
        const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'visitor'").get();

        if (has !== undefined) {
          db.prepare("UPDATE visitor SET expires = ?").run(at);
        }

        db.close();
      }
    },
    start: async (changes: Readonly<Record<string, string>> = {}) => {
      const config = configFor({ ...vars, ...changes }, site?.modules ?? "");

      await writeFile(join(server.folder, "config.capnp"), config);
      await server.start();
      port = server.port();
    },
    ask: async (path: string, { method = "GET", signed, cookie, body, headers }: Asking = {}) => {
      const cookies = [signed && `${accessCookie}=${signed}`, cookie].filter(Boolean).join("; ");

      const answered = Promise.withResolvers<{
        status: number | undefined;
        headers: NodeJS.Dict<Array<string> | string>;
        text: string;
      }>();

      const asked = request(
        new URL(path, edge.origin),
        {
          method,
          ca: edge.ca,
          servername: "localhost",
          agent: false,
          headers: { ...headers, cookie: cookies },
        },
        (answer) => {
          let text = "";

          answer.setEncoding("utf8").on("data", (part: string) => {
            text += part;
          });
          answer.on("end", () => {
            answered.resolve({ status: answer.statusCode, headers: answer.headers, text });
          });
        },
      );

      asked.setTimeout(10_000, () => asked.destroy(new Error(`${path} has no answer`)));
      asked.on("error", answered.reject);
      asked.on("upgrade", (answer, socket) => {
        socket.destroy();
        answered.resolve({ status: answer.statusCode, headers: answer.headers, text: "" });
      });
      asked.end(body);

      return answered.promise;
    },
  };
}

/** What Access leaves in a browser after the owner signed in. */
export const signedIn = (origin: string, signed: string) => ({
  ...{ name: accessCookie, value: signed, url: origin },
  ...{ httpOnly: true, secure: true },
});

export const upgrade = (origin: string) => ({
  ...{ Connection: "Upgrade", Upgrade: "websocket", Origin: origin },
  ...{ "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "c2FuZ3VpbmUtcm9vbS0xMg==" },
});

export const cookieIn = (header: string | Array<string> | undefined): string =>
  [header].flat()[0]?.split(";")[0] ?? expect.fail("there is no cookie");

export const firstPass = (origin: string) => ({
  method: "POST",
  headers: { Origin: origin, "Sanguine-Visit": "1" },
});

/** A new browser opens the page. `signed` is for the owner. */
export async function visit(browser: Browser, origin: string, signed?: string): Promise<Page> {
  const profile = await browser.newContext({ ignoreHTTPSErrors: true });

  if (signed !== undefined) {
    await profile.addCookies([signedIn(origin, signed)]);
  }

  const page = await profile.newPage();

  expect((await page.goto(origin))?.status()).toBe(200);
  await page.waitForFunction(() => "hostPage" in globalThis);
  expect(
    await page.evaluate(
      async () =>
        (
          await fetch("/profile/pass", {
            method: "POST",
            headers: { "Sanguine-Visit": "1" },
          })
        ).status,
    ),
  ).toBe(200);

  return page;
}
