import { existsSync } from "node:fs";
import { join } from "node:path";

import { cacheFolder } from "./toolchain.ts";

const commit = "0d07ddcf89721ce27cff19f8a346029fc0f28937";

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
  version: "0.0.22",
  commit,
  url: `https://codeload.github.com/anomalyco/blood/tar.gz/${commit}`,
  folders: {
    compiler: "0fea1eada26bd4176f06b1edce0713159d45c2b7",
    pkg: "4a234ddb7a104d24d2a80bb7ceda359b13f5b2f7",
    std: "4848c5dfe41d9df81bfd51fbdae33e4b420adf08",
  },
};

export const sourceFolder = (root: string, { commit }: Source = bloodSource): string =>
  join(cacheFolder(root), "toolchain", `blood-source-${commit.slice(0, 12)}`);

export const hasSource = (root: string, source: Source = bloodSource): boolean =>
  Object.keys(source.folders).every((folder) =>
    existsSync(join(sourceFolder(root, source), folder)),
  );
