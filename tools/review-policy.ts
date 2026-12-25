const insiders = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export type Post = { association: string; text: string };

export type Link = { url: string; kind: "comment" | "review"; id: string };

export function readVisible(text: string): string {
  return text.replaceAll(/<!--[\s\S]*?(?:-->|$)/gu, "").trimEnd();
}

export type Break = { path: string; name: string; promise: string };

/** Reads what `git grep -z "^Promise: " COMMIT` prints for the breaks and controls. */
export function readBreaks(found: string): Array<Break> {
  const line =
    /^[^:\0\n]+:(?<path>[^\0\n]*\/(?<name>[^/\0\n]+)\.patch)\0Promise: (?<promise>.*)$/gmu;

  return [...found.matchAll(line)].map(({ groups }) => ({
    path: groups?.["path"] ?? "",
    name: groups?.["name"] ?? "",
    promise: groups?.["promise"] ?? "",
  }));
}

/** What the guard proved before in another way, as the beginning of the line that must say why. */
export function findLosses(before: Array<Break>, after: Array<Break>): Array<string> {
  return before.flatMap(({ path, name, promise }) => {
    const now = after.find((each) => each.path === path);

    if (now === undefined) {
      return [`Removed break: ${name}`];
    }

    return now.promise === promise ? [] : [`Moved break: ${name}`];
  });
}

/** Reads only what stands before any HTML or code block, because nothing can fold that away. */
export function findUnexplained(losses: Array<string>, text: string): Array<string> {
  const [open = ""] = text.split(/<|`{3}|~{3}/u);
  const lines = open.split(/\r?\n/u);

  return losses.filter((loss) => {
    const start = `${loss}, because `;

    return !lines.some(
      (line) => line.startsWith(start) && /[\p{L}\p{N}]/u.test(line.slice(start.length)),
    );
  });
}

function readLink(url: string): Link {
  return {
    url,
    kind: url.includes("#issuecomment-") ? "comment" : "review",
    id: url.slice(url.lastIndexOf("-") + 1),
  };
}

function urlPattern(repository: string, pull: number): string {
  const page = RegExp.escape(`https://github.com/${repository}/pull/${pull}#`);

  return `${page}(?:issuecomment|pullrequestreview)-[1-9]\\d*`;
}

/** The links to the reports of timed runs. */
export function readTimed(text: string, repository: string, pull: number): Array<Link> {
  const line = new RegExp(`^Timed: (?<url>${urlPattern(repository, pull)})[^\\S\\n]*$`, "gmu");

  return [...readVisible(text).matchAll(line)].map(({ groups }) => readLink(groups?.["url"] ?? ""));
}

export const isInsider = ({ association }: Post): boolean => insiders.has(association);
