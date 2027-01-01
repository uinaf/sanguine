import { existsSync } from "node:fs";
import { join } from "node:path";

import { cacheFolder, tools } from "./toolchain.ts";

const commit = "c3b7430d145ebedb7248e0b92a86780d14c8c211";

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
    compiler: "829b75bdd4f81cb85c1ed509c5aea82c1f502d06",
    pkg: "be45b6c0a70d21eaa8f0e2cc398b32ca9d556312",
    std: "55006489b8ff336a9e6fbebc430b4ccf6bc9dc70",
  },
};

export const sourceFolder = (root: string, { commit }: Source = bloodSource): string =>
  join(cacheFolder(root), "toolchain", `blood-source-${commit.slice(0, 12)}`);

export const hasSource = (root: string, source: Source = bloodSource): boolean =>
  Object.keys(source.folders).every((folder) =>
    existsSync(join(sourceFolder(root, source), folder)),
  );
