import { existsSync } from "node:fs";
import { join } from "node:path";

import { cacheFolder, tools } from "./toolchain.ts";

const commit = "e81cbcb1b714fe58b5f7105029795fb684385674";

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
    compiler: "cb935f5cd5900bfb1266035982994d38c011b557",
    pkg: "7bb8cf1b8555bacad936d05bfcefd006d1b49448",
    std: "eadbda3134cf082e88d2bd4a57b2fc82b4b3d512",
  },
};

export const sourceFolder = (root: string, { commit }: Source = bloodSource): string =>
  join(cacheFolder(root), "toolchain", `blood-source-${commit.slice(0, 12)}`);

export const hasSource = (root: string, source: Source = bloodSource): boolean =>
  Object.keys(source.folders).every((folder) =>
    existsSync(join(sourceFolder(root, source), folder)),
  );
