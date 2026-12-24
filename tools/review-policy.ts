const guarded = [
  /^docs\/rules\.md$/u,
  /^(?:model|packages\/frames)\//u,
  /^proto\/(?:.*\/)?[^/]+\.proto$/u,
  /^lab\/(?:bench|guard|sim)\//u,
  /(?:^|\/)(?:access|budgets?)(?:[/.]|$)/u,
  /^tools\/(?!schema\/|lab\.ts$|teardown\.ts$|test\/lab\.test\.ts$)/u,
  /^tools\/schema\/src\/(?:frozen|main|model|protocol|releases|tokens)\.ts$/u,
  /^tools\/schema\/test\/(?:cost|heavy|limited|(?:limits|memory|sizes)\.test)\.ts$/u,
  /^(?:lab|tools)\/(?:.*\/)?package\.json$/u,
  /(?:^|\/)vite\.config\.ts$/u,
  /^(?:package\.json|pnpm-workspace\.yaml|tsconfig\.json|\.node-version)$/u,
  /^\.git(?:hub\/|ignore$|attributes$)/u,
];

const families = ["claude", "gpt", "gemini", "grok", "deepseek", "qwen", "kimi", "glm", "mistral"];
const insiders = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export type Post = { login: string; association: string; text: string; date: string };

export type Link = { url: string; kind: "comment" | "review"; id: string };

export type Entry = { review: Link; settled: Link | undefined };

export type Review = { model: string; commit: string; isReady: boolean };

function readVisible(text: string): string {
  return text.replaceAll(/<!--[\s\S]*?(?:-->|$)/gu, "").trimEnd();
}

export function isGuarded(path: string): boolean {
  return guarded.some((pattern) => pattern.test(path));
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

function readModel(text: string): string | undefined {
  const last = readVisible(text).split("\n").at(-1) ?? "";

  return /^(?:<sub>)?Written by an AI agent \([^(),]+, (?<model>[a-z0-9.-]+)\)(?:<\/sub>)?$/u.exec(
    last,
  )?.groups?.["model"];
}

function readOnly(text: string, name: string): string | undefined {
  const [first, ...others] = readVisible(text).matchAll(
    new RegExp(`^${name}:(?<value>.*)$`, "gmu"),
  );

  return others.length === 0 ? first?.groups?.["value"]?.trim() : undefined;
}

function readFamily(model: string): string | undefined {
  return families.find((family) => model.startsWith(`${family}-`));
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

export function readLinks(text: string, repository: string, pull: number): Array<Entry> {
  const url = urlPattern(repository, pull);

  const line = new RegExp(
    `^Review: (?<review>${url})[^\\S\\n]*$(?:\\s+^Settled: (?<settled>${url})[^\\S\\n]*$)?`,
    "gmu",
  );

  return [...readVisible(text).matchAll(line)].map(({ groups }) => ({
    review: readLink(groups?.["review"] ?? ""),
    settled: groups?.["settled"] === undefined ? undefined : readLink(groups["settled"]),
  }));
}

export const isInsider = ({ association }: Post): boolean => insiders.has(association);

export function isAnswer({ association, text }: Post, review: string): boolean {
  return (
    insiders.has(association) &&
    readOnly(text, "Settles") === review &&
    !/^(?:Reviewed|Verdict):/mu.test(readVisible(text))
  );
}

export function readReview(post: Post, description: string): { problem: string } | Review {
  const model = readModel(post.text);
  const family = model === undefined ? undefined : readFamily(model);
  const author = readModel(description);
  const commit = readOnly(post.text, "Reviewed");
  const verdict = readOnly(post.text, "Verdict");

  if (!insiders.has(post.association)) {
    return { problem: `${post.login} is not a member of this repository` };
  }

  if (model === undefined) {
    return { problem: "its last line is not the signature of an AI agent with its model" };
  }

  if (family === undefined) {
    return { problem: `the model family of ${model} is not in tools/review-policy.ts` };
  }

  if (
    author === undefined &&
    !/^(?:<sub>)?Written by a person(?:<\/sub>)?$/mu.test(
      readVisible(description).split("\n").at(-1) ?? "",
    )
  ) {
    return {
      problem:
        'the text of the pull request does not say who wrote it. Its last line must be the signature of the agent with its model, or "Written by a person"',
    };
  }

  if (author !== undefined && readFamily(author) === undefined) {
    return {
      problem: `the model family of the author, ${author}, is not in tools/review-policy.ts`,
    };
  }

  if (author !== undefined && readFamily(author) === family) {
    return { problem: `${model} is of the same model family as the author, ${author}` };
  }

  if (commit === undefined || !/^[0-9a-f]{40}$/u.test(commit)) {
    return { problem: 'it needs exactly one line "Reviewed: " with the full id of the commit' };
  }

  if (verdict !== "ready" && verdict !== "changes needed") {
    return { problem: 'it needs exactly one line "Verdict: ready" or "Verdict: changes needed"' };
  }

  return { model, commit, isReady: verdict === "ready" };
}
