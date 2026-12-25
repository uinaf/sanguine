import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { looseObject, number, object, parse, string } from "valibot";

import { root } from "../../built.ts";
import { CouldNotRun } from "../../exit.ts";
import type { Packed } from "./pack.ts";
import { run } from "./run.ts";

type Entry = { manifest: { name: string; version: string }; body: Buffer };

export type Registry = {
  url: string;
  /** What somebody asked for and did not get. */
  missing: Array<string>;
  close: () => void;
};

const Installed = looseObject({ name: string(), version: string() });

/** A package of somebody else, made again from what pnpm installed here. So no test needs npm. */
async function takeInstalled(owner: string, name: string): Promise<Entry> {
  const stage = await mkdtemp(join(tmpdir(), "sanguine-installed-"));

  try {
    await cp(await realpath(join(root, owner, "node_modules", name)), join(stage, "package"), {
      recursive: true,
      filter: (path) => !path.endsWith("/node_modules"),
    });

    const { code, problems } = await run("tar", ["-czf", "it.tgz", "package"], stage);

    if (code !== 0) {
      throw new CouldNotRun(`cannot pack ${name}: ${problems}`);
    }

    return {
      manifest: parse(
        Installed,
        JSON.parse(await readFile(join(stage, "package/package.json"), "utf8")),
      ),
      body: await readFile(join(stage, "it.tgz")),
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/** The part of a registry that npm and pnpm need to install, on this computer only. */
export async function openRegistry(packed: ReadonlyArray<Packed>): Promise<Registry> {
  const own = new Set(packed.map(({ manifest }) => manifest.name));

  const others = new Map(
    packed.flatMap(({ folder, manifest }) =>
      Object.keys(manifest.dependencies)
        .filter((name) => !own.has(name))
        .map((name) => [name, folder]),
    ),
  );

  const entries = new Map(
    [
      ...(await Promise.all(
        packed.map(async ({ manifest, tarball }) => ({ manifest, body: await readFile(tarball) })),
      )),
      ...(await Promise.all([...others].map(([name, owner]) => takeInstalled(owner, name)))),
    ].map((entry): [string, Entry] => [entry.manifest.name, entry]),
  );

  const missing: Array<string> = [];

  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? "/").slice(1);
    const entry = entries.get(path.replace(/\/-\/it\.tgz$/u, ""));

    if (entry === undefined) {
      missing.push(path);
      response.writeHead(404, { "content-type": "application/json" }).end("{}");

      return;
    }

    if (path.endsWith("/-/it.tgz")) {
      response.end(entry.body);

      return;
    }

    const { manifest, body } = entry;
    const integrity = `sha512-${createHash("sha512").update(body).digest("base64")}`;
    const dist = { integrity, tarball: `http://${request.headers.host}/${path}/-/it.tgz` };

    response.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        name: manifest.name,
        "dist-tags": { latest: manifest.version },
        versions: { [manifest.version]: { ...manifest, dist } },
        time: { [manifest.version]: "2020-01-01T00:00:00.000Z" },
      }),
    );
  }).listen(0, "127.0.0.1");

  await once(server, "listening");

  const { port } = parse(object({ port: number() }), server.address());

  return {
    url: `http://127.0.0.1:${port}/`,
    missing,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
