import { spawnSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

import { CouldNotRun, exit } from "../../tools/exit.ts";

type Fit = { tag: "fits" } | { tag: "moved" } | { tag: "ask"; why: string };

type Hunk = { at: number; before: Array<string>; removed: Array<string> };

const plainHead = /^--- a\/(\S+)\n\+\+\+ b\/\1$/mu;
const numbers = /^@@ -(\d+)((?:,\d+)?) \+(\d+)/u;

function git(root: string, ...args: Array<string>): string | undefined {
  const { status, stdout } = spawnSync("git", args, { cwd: root, encoding: "utf8" });

  return status === 0 ? stdout : undefined;
}

function* readHistory(root: string, path: string): Generator<string> {
  const heads = ["--ignore-missing", "HEAD", "MERGE_HEAD"];

  const commits = git(root, "rev-list", ...heads, "--", path) ?? "";

  for (const commit of commits.split("\n").filter((each) => each !== "")) {
    yield git(root, "show", `${commit}:${path}`) ?? "";
  }
}

function readHunk(text: string): Hunk {
  const [first = "", ...lines] = text.replace(/\n$/u, "").split("\n");
  const old = lines.filter((line) => !line.startsWith("+"));

  return {
    at: Number(numbers.exec(first)?.[1]) - 1,
    before: old.map((line) => line.slice(1)),
    removed: old.filter((line) => line.startsWith("-")).map((line) => line.slice(1)),
  };
}

function findPlaces({ before }: Hunk, file: string): Array<number> {
  const lines = file.split("\n");

  return lines.flatMap((_, at) =>
    before.every((line, next) => lines[at + next] === line) ? [at] : [],
  );
}

function shift(hunk: string, by: number): string {
  return hunk.replace(
    numbers,
    (_, from: string, size: string, to: string) =>
      `@@ -${Number(from) + by}${size} +${Number(to) + by}`,
  );
}

async function fitOne(root: string, file: string): Promise<Fit> {
  const text = await readFile(file, "utf8");
  const [head = "", ...parts] = text.split(/^(?=@@ )/mu);
  const path = plainHead.exec(head)?.[1] ?? "";
  const listed = git(root, "apply", "--numstat", file) ?? "";
  const isPlain = parts.every((part) => /^@@ [^\n]*(?:\n[ +-][^\n]*)+\n$/u.test(part));

  if (parts.length === 0 || !isPlain || listed.replace(/^\d+\t\d+\t/u, "") !== `${path}\n`) {
    return { tag: "ask", why: "it is not a plain change of one file" };
  }

  const now = await readFile(join(root, path), "utf8").catch(() => undefined);

  if (now === undefined) {
    return { tag: "ask", why: `${path} is gone` };
  }

  const hunks = parts.map(readHunk);
  const fits = (each: string) => hunks.every((hunk) => findPlaces(hunk, each).includes(hunk.at));

  if (fits(now)) {
    return { tag: "fits" };
  }

  const gone = hunks
    .flatMap(({ removed }) => removed)
    .find((line) => !now.split("\n").includes(line));

  if (gone !== undefined) {
    return { tag: "ask", why: `${path} has no such line any more: ${gone.trim()}` };
  }

  const places = hunks.map((hunk) => findPlaces(hunk, now));

  if (places.some((each) => each.length === 0)) {
    return { tag: "ask", why: `the lines around it in ${path} are others now` };
  }

  const old = readHistory(root, path).find(fits);

  if (old === undefined) {
    return { tag: "ask", why: `it fits no commit of ${path}` };
  }

  const isUnique = [...places, ...hunks.map((hunk) => findPlaces(hunk, old))].every(
    (each) => each.length === 1,
  );

  const found = places.flat();

  if (!isUnique) {
    return { tag: "ask", why: `more than one place in ${path} looks like its own` };
  }

  if (found.some((at, index) => at < (found[index - 1] ?? 0))) {
    return { tag: "ask", why: `its parts have another order in ${path} now` };
  }

  const moved = parts.map((part, index) =>
    shift(part, (found[index] ?? 0) - (hunks[index]?.at ?? 0)),
  );

  await writeFile(file, head + moved.join(""));

  return { tag: "moved" };
}

async function fitAll(root: string, files: Array<string>): Promise<Array<Fit & { file: string }>> {
  if (git(root, "rev-parse", "--is-shallow-repository")?.trim() !== "false") {
    throw new CouldNotRun(
      "the whole history is not here, so nobody can tell where a break fitted. A shallow clone gets it with: git fetch --unshallow",
    );
  }

  return Promise.all(
    files.map(async (file) => {
      const found = await fitOne(root, file).catch((error: unknown): Fit => ({
        tag: "ask",
        why: String(error),
      }));

      return { file, ...found };
    }),
  );
}

export async function moveBreaks(
  root: string,
  given: Array<string>,
): Promise<{ code: number; text: string }> {
  const folder = join(root, "lab/guard/breaks");

  const files =
    given.length > 0
      ? given.map((file) => resolve(file))
      : (await readdir(folder)).toSorted().map((name) => join(folder, name));

  const seen = await fitAll(root, files);
  const moved = seen.flatMap(({ tag, file }) => (tag === "moved" ? [relative(root, file)] : []));

  const asked = seen.flatMap((each) =>
    each.tag === "ask" ? [`A PERSON DECIDES  ${relative(root, each.file)}: ${each.why}`] : [],
  );

  const lines = [
    ...asked,
    `${seen.length - moved.length - asked.length} fit, ${moved.length} moved, ${asked.length} need a person`,
    ...(moved.length > 0
      ? ["A moved break proves nothing until it ran again:", `pnpm guard ${moved.join(" ")}`]
      : []),
  ];

  return { code: asked.length > 0 ? exit.failed : exit.ok, text: lines.join("\n") };
}
