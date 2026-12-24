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

const filesAt = async (root: string, tag: string): Promise<ReadonlyMap<string, string>> => {
  const listed = await git(root, "ls-tree", "-r", "-z", "--full-tree", tag, "--", "proto/");

  return new Map(
    listed.split("\0").flatMap((line) => {
      const found = /^\d+ blob (?<blob>[0-9a-f]+)\tproto\/(?<path>.+)$/su.exec(line)?.groups;

      return found === undefined ? [] : [[found["path"] ?? "", found["blob"] ?? ""] as const];
    }),
  );
};

const missingFrom = async (
  root: string,
  here: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> => {
  const there = await run("git", ["-C", root, "ls-remote", "--tags", "--refs", "origin"], {
    timeout: 20_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });

  return linesOf(there.stdout).flatMap((line) =>
    here.includes(line)
      ? []
      : [`${line.split("\t")[1]} of origin is not in this checkout, so fetch the tags`],
  );
};

const checkOrigin = async (
  root: string,
  here: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> => {
  try {
    return await missingFrom(root, here);
  } catch (error) {
    return [`Could not ask origin for its tags: ${String(error)}`];
  }
};

export interface Releases {
  readonly compared: number;
  readonly notes: ReadonlyArray<string>;
  /** Tags that this checkout may lack. Only CI has to have them all. */
  readonly unseen: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
}

/** Every tag counts as a release, so that none can go unseen because of its name. */
export const checkReleases = async (root: string): Promise<Releases> => {
  const here = linesOf(
    await git(root, "for-each-ref", "--format=%(objectname)%09%(refname)", "refs/tags"),
  );

  const notes: Array<string> = [];
  const problems: Array<string> = [];

  const compare = async (what: string, blob: string, other: string | undefined): Promise<void> => {
    const source = await git(root, "cat-file", "blob", blob);
    const change = other === undefined ? "it is not there" : firstChange(source, other);

    if (change !== undefined) {
      problems.push(`${what}: ${change}`);
    }
  };

  for (const tag of here.map((line) => line.split("\t")[1] ?? "")) {
    const files = await filesAt(root, tag);

    if (![...files.keys()].some((path) => path.endsWith(".proto"))) {
      notes.push(`${tag} has no protocol, so there is nothing to compare.`);
      continue;
    }

    const versions = [...new Set([...files.keys()].map((path) => path.split("/")[0] ?? ""))];

    for (const version of versions.filter(isVersion)) {
      for (const file of filesOf(version)) {
        const blob = files.get(file);
        const copy = `${FROZEN}/${version}/${file}`;

        if (blob === undefined) {
          problems.push(`${tag} released ${version} without proto/${file}`);
        } else {
          await compare(`${tag} released ${copy}`, blob, await readIfThere(join(root, copy)));
        }
      }
    }

    for (const [path, blob] of files) {
      const [folder, , ...file] = path.split("/");

      if (folder === "frozen") {
        const live = files.get(file.join("/"));
        const source = live === undefined ? live : await git(root, "cat-file", "blob", live);
        await compare(`${tag} released proto/${path} beside another live file`, blob, source);
      }
    }
  }

  return {
    compared: here.length - notes.length,
    notes,
    unseen: await checkOrigin(root, here),
    problems,
  };
};
