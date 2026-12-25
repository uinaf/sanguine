import { readFile } from "node:fs/promises";
import { join } from "node:path";

type Part = { before: Array<string>; after: Array<string>; removed: Array<string> };

export type Change = { path: string; parts: Array<Part> };

type Refused = { tag: "refused"; why: string };

export type Placed = { tag: "placed"; source: string } | Refused;

export const notPlain =
  "it is not a plain change of files that stay where they are. Make it with git diff";

const nextChange =
  /^(?:diff --git [^\n]*\n(?:index [^\n]*\n)?)?--- a\/(\S+)\n\+\+\+ b\/\1\n((?:@@ [^\n]*\n(?:(?!--- \S+\n\+\+\+ )[ +-][^\n]*\n)+)+)/u;

const outside = /(?:^|\/)\.{0,2}(?:\/|$)/u;

const sizes = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u;

function splitLines(text: string): Array<string> {
  return text.split(/(?<=\n)/u);
}

function readPart(text: string): Part | undefined {
  const [head = "", ...lines] = splitLines(text);
  const [, old = "1", now = "1"] = sizes.exec(head) ?? [];

  const take = (left: string): Array<string> =>
    lines.filter((line) => !line.startsWith(left)).map((line) => line.slice(1));

  const [before, after] = [take("+"), take("-")];

  return sizes.test(head) && before.length === Number(old) && after.length === Number(now)
    ? {
        before,
        after,
        removed: lines.filter((line) => line.startsWith("-")).map((line) => line.slice(1)),
      }
    : undefined;
}

/** Gives nothing for a patch that is not a plain change of files. */
export function readPatch(text: string): Array<Change> | undefined {
  const changes: Array<Change> = [];
  const start = text.search(/^(?:diff --git |--- |@@ )/mu);
  let rest = start === -1 ? "" : text.slice(start);

  while (rest !== "") {
    const [whole = "", path, body = ""] = nextChange.exec(rest) ?? [];
    const parts = body.split(/^(?=@@ )/mu).map(readPart);
    const read = parts.filter((part) => part !== undefined);

    if (path === undefined || outside.test(path) || read.length < parts.length) {
      return undefined;
    }

    changes.push({ path, parts: read });
    rest = rest.slice(whole.length);
  }

  return changes.length > 0 ? changes : undefined;
}

function findPlaces(lines: Array<string>, { before }: Part): Array<number> {
  return lines.flatMap((_, at) =>
    before.every((line, next) => lines[at + next] === line) ? [at] : [],
  );
}

function refused(why: string): Refused {
  return { tag: "refused", why };
}

/** The numbers of a patch decide nothing: a part belongs where its old lines stand exactly once. */
export function place({ path, parts }: Change, source: string): Placed {
  const lines = splitLines(source);
  const made: Array<string> = [];
  let end = 0;

  for (const part of parts) {
    if (part.before.length === part.removed.length && part.before.length < lines.length) {
      return refused(`a part has no line around it from ${path}. Make it with git diff`);
    }

    const [at, another] = findPlaces(lines, part);

    if (at === undefined) {
      const gone = part.removed.find((line) => !lines.includes(line));

      return refused(
        gone === undefined
          ? `the lines around it in ${path} are others now`
          : `${path} has no such line any more: ${gone.trim()}`,
      );
    }

    if (another !== undefined) {
      return refused(
        `more than one place in ${path} looks like its own. Make it again with more lines around it: git diff -U10`,
      );
    }

    if (at < end) {
      return refused(`its parts do not follow each other in ${path} any more`);
    }

    made.push(...lines.slice(end, at), ...part.after);
    end = at + part.before.length;
  }

  const changed = [...made, ...lines.slice(end)].join("");

  return changed === source
    ? refused(`it does not change ${path}`)
    : { tag: "placed", source: changed };
}

/** Gives the new text of each file, and writes nothing. */
export async function placeAll(
  root: string,
  changes: ReadonlyArray<Change>,
): Promise<{ tag: "placed"; sources: Map<string, string> } | Refused> {
  const sources = new Map<string, string>();

  for (const change of changes) {
    const { path } = change;

    const source =
      sources.get(path) ?? (await readFile(join(root, path), "utf8").catch(() => undefined));

    if (source === undefined) {
      return refused(`${path} is gone`);
    }

    const placed = place(change, source);

    if (placed.tag === "refused") {
      return placed;
    }

    sources.set(path, placed.source);
  }

  return { tag: "placed", sources };
}
