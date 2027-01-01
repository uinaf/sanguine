import { existsSync } from "node:fs";
import { join } from "node:path";

import { cacheFolder, tools } from "./toolchain.ts";

const commit = "c28f09053cb2fdabfd3bd6ee6aa8222ad3614309";

export type Source = {
  version: string;
  commit: string;
  url: string;
  folders: Record<string, string>;
};

/**
 * The source of Blood, for the parser of the lint. GitHub does not promise the same bytes for the
 * archive of a commit, so each folder has the tree id that it has in that commit.
 */
export const bloodSource: Source = {
  version: tools.blood.version,
  commit,
  url: `https://codeload.github.com/anomalyco/blood/tar.gz/${commit}`,
  folders: {
    compiler: "8212d8ce617b65b0feaa1bd1baeb5fcdbc3f6cbb",
    pkg: "059996b9e9e23ec6cb088594ff7e11342e14edf6",
    std: "eadbda3134cf082e88d2bd4a57b2fc82b4b3d512",
  },
};

export const sourceFolder = (root: string, { commit }: Source = bloodSource): string =>
  join(cacheFolder(root), "toolchain", `blood-source-${commit.slice(0, 12)}`);

export const hasSource = (root: string, source: Source = bloodSource): boolean =>
  Object.keys(source.folders).every((folder) =>
    existsSync(join(sourceFolder(root, source), folder)),
  );
