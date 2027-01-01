import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { root } from "../../built.ts";
import { CouldNotRun } from "../../exit.ts";
import { findBadLicenses } from "../../license-policy.ts";
import { listDependencies } from "../../licenses.ts";
import type { Packed } from "./pack.ts";

const sha512sum = async (tarball: string) =>
  `${createHash("sha512")
    .update(await readFile(tarball))
    .digest("hex")}  ${basename(tarball)}`;

/** Writes the checksums and licenses for a release of our packages. */
export async function writeRelease(folder: string, packed: ReadonlyArray<Packed>): Promise<void> {
  const needed = new Set(
    packed.flatMap(({ manifest }) =>
      Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }).filter(
        (name) => manifest.peerDependenciesMeta[name]?.optional !== true,
      ),
    ),
  );

  const listed = await listDependencies(root);
  const dependencies = listed.filter(({ name, shipped }) => shipped && needed.has(name));

  if (findBadLicenses(dependencies).length > 0) {
    throw new CouldNotRun("bad dependency license");
  }

  const sums = await Promise.all(packed.map(({ tarball }) => sha512sum(tarball)));

  await writeFile(join(folder, "SHA512SUMS"), `${sums.join("\n")}\n`);

  const licenses = dependencies.map(({ name, license }) => ({ name, license }));
  licenses.sort((a, b) => (a.name < b.name ? -1 : 1));
  await writeFile(join(folder, "licenses.json"), `${JSON.stringify(licenses, null, 2)}\n`);
}
