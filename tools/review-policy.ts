const guarded = [
  /^docs\/rules\.md$/u,
  /^model\//u,
  /^proto\/(?:.*\/)?[^/]+\.proto$/u,
  /^lab\/(?:guard|sim)\//u,
  /^lab\/(?:.*\/)?budgets?(?:\/|\.[^/]+$)/u,
  /(?:^|\/)access(?:\/|\.[a-z]+$)/u,
  /^tools\/(?!schema\/|lab|teardown\.ts$|test\/lab\.test\.ts$)/u,
  /^tools\/schema\/src\/(?:frozen|main|protocol|releases|tokens)\.ts$/u,
  /^(?:lab|tools)\/(?:.*\/)?package\.json$/u,
  /(?:^|\/)vite\.config\.ts$/u,
  /^(?:package\.json|pnpm-workspace\.yaml|tsconfig\.json|\.node-version)$/u,
  /^\.git(?:hub\/|ignore$|attributes$)/u,
];

const families = ["claude", "gpt", "gemini", "grok", "deepseek", "qwen", "kimi", "glm", "mistral"];
const insiders = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export type Review = { login: string; association: string; text: string };

export type Link = { url: string; kind: "comment" | "review"; id: string };

export function isGuarded(path: string): boolean {
  return guarded.some((pattern) => pattern.test(path));
}

export function readModel(text: string): string | undefined {
  return [...text.matchAll(/Written by an AI agent \([^(),]+, (?<model>[a-z0-9.-]+)\)/gu)].at(-1)
    ?.groups?.["model"];
}

function readFamily(model: string): string | undefined {
  return families.find((family) => model.startsWith(`${family}-`));
}

export function readLinks(text: string, repository: string, pull: number): Array<Link> {
  const visible = text.replaceAll(/<!--[\s\S]*?(?:-->|$)/gu, "");
  const page = RegExp.escape(`https://github.com/${repository}/pull/${pull}#`);

  const line = new RegExp(
    `^Review: (?<url>${page}(?<kind>issuecomment|pullrequestreview)-(?<id>[1-9]\\d*))\\s*$`,
    "gmu",
  );

  return [...visible.matchAll(line)].map(({ groups }) => ({
    url: groups?.["url"] ?? "",
    kind: groups?.["kind"] === "issuecomment" ? "comment" : "review",
    id: groups?.["id"] ?? "",
  }));
}

export function readCommits(text: string): Array<string> {
  return text.match(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/gu) ?? [];
}

export function findProblem(
  review: Review,
  description: string,
): { problem: string } | { model: string } {
  const model = readModel(review.text);
  const family = model === undefined ? undefined : readFamily(model);
  const author = readModel(description);

  if (!insiders.has(review.association)) {
    return { problem: `${review.login} is not a member of this repository` };
  }

  if (model === undefined) {
    return { problem: "it is not signed by an AI agent with its model" };
  }

  if (family === undefined) {
    return { problem: `the model family of ${model} is not in tools/review-policy.ts` };
  }

  if (author === undefined && !/^(?:<sub>)?Written by a person\b/mu.test(description)) {
    return {
      problem:
        'the text of the pull request does not say who wrote it. End it with the agent and its model, or with "Written by a person"',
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

  return { model };
}
