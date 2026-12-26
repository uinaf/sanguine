import { existsSync } from "node:fs";
import { join } from "node:path";

import { cacheFolder } from "./toolchain.ts";

const commit = "f3fc22cb0beab5bef698feaf274a7d472deb61af";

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
  version: "0.0.23",
  commit,
  url: `https://codeload.github.com/anomalyco/blood/tar.gz/${commit}`,
  folders: {
    compiler: "f6dd0173d8539eae639c4df8a6a55f041ed7715c",
    pkg: "4c9692725f28937e68d6b7bea85f192a0dcd0fe7",
    std: "2784db453a00ab2f9888a445a752f9a520399e22",
  },
};

export const sourceFolder = (root: string, { commit }: Source = bloodSource): string =>
  join(cacheFolder(root), "toolchain", `blood-source-${commit.slice(0, 12)}`);

export const hasSource = (root: string, source: Source = bloodSource): boolean =>
  Object.keys(source.folders).every((folder) =>
    existsSync(join(sourceFolder(root, source), folder)),
  );
