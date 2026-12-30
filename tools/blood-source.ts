import { existsSync } from "node:fs";
import { join } from "node:path";

import { cacheFolder } from "./toolchain.ts";

const commit = "635fdfc3b31d20361847ba01d5da6d3fd8193937";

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
  version: "0.0.27",
  commit,
  url: `https://codeload.github.com/anomalyco/blood/tar.gz/${commit}`,
  folders: {
    compiler: "635aef1a72e3eed91365251cb49d7b9f36068355",
    pkg: "97ee20d8e47b50ff242d965c86dad607ff69bd9a",
    std: "510cf8931e05459d7b6ad0db544a5eca428e396a",
  },
};

export const sourceFolder = (root: string, { commit }: Source = bloodSource): string =>
  join(cacheFolder(root), "toolchain", `blood-source-${commit.slice(0, 12)}`);

export const hasSource = (root: string, source: Source = bloodSource): boolean =>
  Object.keys(source.folders).every((folder) =>
    existsSync(join(sourceFolder(root, source), folder)),
  );
