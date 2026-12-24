import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { FROZEN, readIfThere } from "./frozen.ts";
import { filesOf, isVersion } from "./protocol.ts";
import { firstChange } from "./tokens.ts";

const run = promisify(execFile);

const git = async (root: string, ...args: ReadonlyArray<string>): Promise<string> =>
  (await run("git", ["-C", root, ...args], { maxBuffer: 2 ** 26 })).stdout;

const linesOf = (text: string): ReadonlyArray<string> =>
  text.split("\n").filter((line) => line !== "");

interface Released {
  readonly copy: string;
  readonly blob: string;
}

const releasedAt = async (root: string, tag: string): Promise<ReadonlyArray<Released>> => {
  const listed = await git(root, "ls-tree", "-r", "-z", "--full-tree", tag, "--", "proto/");

  const blobs = new Map(
    listed.split("\0").flatMap((line) => {
      const found = /^\d+ blob (?<blob>[0-9a-f]+)\t(?<path>.+)$/su.exec(line)?.groups;

      return found === undefined ? [] : [[found["path"] ?? "", found["blob"] ?? ""] as const];
    }),
  );

  const copies = [...blobs].flatMap(([path, blob]) =>
    path.startsWith(`${FROZEN}/`) ? [{ copy: path, blob }] : [],
  );

  if (copies.length > 0) {
    return copies;
  }

  const folders = new Set([...blobs.keys()].map((path) => path.split("/")[1] ?? ""));

  return [...folders].filter(isVersion).flatMap((version) =>
    filesOf(version).flatMap((file) => {
      const blob = blobs.get(`proto/${file}`);

      return blob === undefined ? [] : [{ copy: `${FROZEN}/${version}/${file}`, blob }];
    }),
  );
};

export interface Releases {
  readonly tags: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
}

/** Every tag counts as a release, so that no release can go unseen because of its name. */
export const checkReleases = async (root: string, askOrigin: boolean): Promise<Releases> => {
  const here = linesOf(
    await git(root, "for-each-ref", "--format=%(objectname)%09%(refname)", "refs/tags"),
  );

  const tags = here.map((line) => line.split("\t")[1] ?? "");
  const problems: Array<string> = [];

  if (askOrigin) {
    for (const line of linesOf(await git(root, "ls-remote", "--tags", "--refs", "origin"))) {
      if (!here.includes(line)) {
        problems.push(
          `${line.split("\t")[1]} of origin is not in this checkout, so fetch the tags`,
        );
      }
    }
  }

  const compared = new Set<string>();

  for (const tag of tags) {
    const released = await releasedAt(root, tag);

    if (released.length === 0) {
      problems.push(`${tag} holds no protocol`);
    }

    for (const { copy, blob } of released) {
      const pair = `${blob} ${copy}`;

      if (compared.has(pair)) {
        continue;
      }

      compared.add(pair);

      const now = await readIfThere(join(root, copy));

      const change =
        now === undefined
          ? "it is gone"
          : firstChange(await git(root, "cat-file", "blob", blob), now);

      if (change !== undefined) {
        problems.push(`${copy} was released in ${tag}: ${change}`);
      }
    }
  }

  return { tags, problems };
};
