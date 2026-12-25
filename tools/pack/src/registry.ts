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
  close: () => void;
};

const Installed = looseObject({ name: string(), version: string() });

async function takeInstalled(owner: string, name: string): Promise<Entry> {
  const stage = await mkdtemp(join(tmpdir(), "sanguine-installed-"));

  try {
    await cp(await realpath(join(root, owner, "node_modules", name)), join(stage, "package"), {
      recursive: true,
    });

    const { code, problems } = await run(
      "sh",
      ["-c", "chmod -R u+w package && tar -czf it.tgz package"],
      stage,
    );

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

/**
 * The part of a registry that npm and pnpm need to install, on this computer only. The first version
 * of a package is its latest. `more` are installed packages that no package of ours asks for.
 */
export async function openRegistry(
  packed: ReadonlyArray<Packed>,
  more: ReadonlyArray<{ readonly folder: string; readonly name: string }> = [],
): Promise<Registry> {
  const own = new Set(packed.map(({ manifest }) => manifest.name));

  const others = new Map(
    packed.flatMap(({ folder, manifest }) =>
      Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
        .filter((name) => !own.has(name))
        .map((name) => [name, folder]),
    ),
  );

  const entries = Map.groupBy(
    [
      ...(await Promise.all(
        packed.map(async ({ manifest, tarball }) => ({ manifest, body: await readFile(tarball) })),
      )),
      ...(await Promise.all([...others].map(([name, owner]) => takeInstalled(owner, name)))),
      ...(await Promise.all(more.map(({ folder, name }) => takeInstalled(folder, name)))),
    ],
    ({ manifest }: Entry) => manifest.name,
  );

  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? "/").slice(1);
    const [name = "", tarball] = path.split("/-/");
    const versions = entries.get(name);

    if (versions === undefined) {
      response.writeHead(404, { "content-type": "application/json" }).end("{}");

      return;
    }

    if (tarball !== undefined) {
      const found = versions.find(({ manifest }) => `${manifest.version}.tgz` === tarball);

      if (found === undefined) {
        response.writeHead(404).end();
      } else {
        response.end(found.body);
      }

      return;
    }

    const described = versions.map(({ manifest, body }) => {
      const { version } = manifest;
      const integrity = `sha512-${createHash("sha512").update(body).digest("base64")}`;

      const dist = {
        integrity,
        tarball: `http://${request.headers.host}/${name}/-/${version}.tgz`,
      };

      return [version, { ...manifest, dist }] as const;
    });

    response.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        name,
        "dist-tags": { latest: versions[0]?.manifest.version },
        versions: Object.fromEntries(described),
        time: Object.fromEntries(
          described.map(([version]) => [version, "2020-01-01T00:00:00.000Z"]),
        ),
      }),
    );
  }).listen(0, "127.0.0.1");

  await once(server, "listening");

  const { port } = parse(object({ port: number() }), server.address());

  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
