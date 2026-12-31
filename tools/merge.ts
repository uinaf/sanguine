import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import {
  array,
  boolean,
  type InferOutput,
  is,
  literal,
  nullable,
  number,
  object,
  parse,
  string,
  union,
} from "valibot";
import { exit, runMain } from "./exit.ts";

const query = `query($number: Int!) {
  repository(owner: "uinaf", name: "sanguine") {
    pullRequest(number: $number) {
      id title state isDraft viewerDidAuthor isCrossRepository
      baseRefName baseRefOid baseRef { target { oid } }
      headRefOid mergeStateStatus reviewDecision
      reviewThreads(first: 100) { pageInfo { hasNextPage } nodes { isResolved } }
      reviews: latestReviews(first: 100) { pageInfo { hasNextPage } nodes { state } }
      opinions: latestOpinionatedReviews(first: 100) { pageInfo { hasNextPage } nodes { state } }
      comments(first: 100) { pageInfo { hasNextPage } nodes { author { __typename login } body } }
      commits(last: 1) { nodes { commit { oid statusCheckRollup {
        contexts(first: 100) { pageInfo { hasNextPage } nodes {
          ... on StatusContext { context state }
          ... on CheckRun { name status conclusion checkSuite {
            app { databaseId } workflowRun { event workflow { databaseId } }
          } }
        } }
      } } } }
    }
  }
}`;

const baseQuery = `query($number: Int!) {
  repository(owner: "uinaf", name: "sanguine") {
    pullRequest(number: $number) { baseRefName baseRefOid baseRef { target { oid } } }
  }
}`;

const squash = `mutation($id: ID!, $head: GitObjectID!, $title: String!) {
  mergePullRequest(input: {
    pullRequestId: $id, expectedHeadOid: $head, mergeMethod: SQUASH, commitHeadline: $title
  }) { pullRequest { mergeCommit { oid } } }
}`;

const pageInfo = object({ hasNextPage: boolean() });
const database = object({ databaseId: number() });

const checks = object({
  pageInfo,
  nodes: array(
    union([
      object({
        name: string(),
        status: string(),
        conclusion: nullable(string()),
        checkSuite: object({
          app: database,
          workflowRun: nullable(object({ event: string(), workflow: database })),
        }),
      }),
      object({ context: string(), state: string() }),
    ]),
  ),
});

const baseFields = {
  baseRefName: string(),
  baseRefOid: string(),
  baseRef: object({ target: object({ oid: string() }) }),
};

const pull = object({
  ...baseFields,
  id: string(),
  title: string(),
  state: string(),
  isDraft: boolean(),
  viewerDidAuthor: boolean(),
  isCrossRepository: boolean(),
  headRefOid: string(),
  mergeStateStatus: string(),
  reviewDecision: nullable(string()),
  reviewThreads: object({ pageInfo, nodes: array(object({ isResolved: boolean() })) }),
  reviews: object({ pageInfo, nodes: array(object({ state: string() })) }),
  opinions: object({ pageInfo, nodes: array(object({ state: string() })) }),
  comments: object({
    pageInfo,
    nodes: array(
      object({
        author: object({ __typename: string(), login: string() }),
        body: string(),
      }),
    ),
  }),
  commits: object({
    nodes: array(
      object({
        commit: object({
          oid: string(),
          statusCheckRollup: nullable(object({ contexts: checks })),
        }),
      }),
    ),
  }),
});

const snapshot = object({ data: object({ repository: object({ pullRequest: pull }) }) });
const basePull = object(baseFields);
const baseSnapshot = object({ data: object({ repository: object({ pullRequest: basePull }) }) });

const result = object({
  data: object({
    mergePullRequest: object({
      pullRequest: object({ mergeCommit: object({ oid: string() }) }),
    }),
  }),
});

function cleared(comments: InferOutput<typeof pull>["comments"], head: string): boolean {
  let passed = false;

  for (const { author, body } of comments.nodes) {
    if (
      author.__typename !== "Bot" ||
      author.login !== "greptile-apps" ||
      !body.startsWith("<!-- greptile_summary -->")
    ) {
      return false;
    }

    const revision =
      /Last reviewed commit: .*?\]\(https:\/\/github\.com\/uinaf\/sanguine\/commit\/([0-9a-f]{40})\)/u.exec(
        body,
      )?.[1];

    if (!revision) {
      return false;
    }

    if (revision === head) {
      if (
        !body.includes("<!-- greptile_confidence_score:5 -->") ||
        !body.includes("This PR is safe to merge.")
      ) {
        return false;
      }

      passed = true;
    }
  }

  return comments.nodes.length === 0 || passed;
}

function requireBase(pr: InferOutput<typeof basePull>, base: string): void {
  if (pr.baseRefName !== "main") {
    throw Error(`Expected a PR against main, but this one targets ${pr.baseRefName}`);
  }

  if (pr.baseRefOid !== base || pr.baseRef.target.oid !== base) {
    throw Error("The PR and main must both be at BASE_SHA. Update the PR and check it again");
  }
}

function ready(pr: InferOutput<typeof pull>, head: string, base: string): boolean {
  const commit = pr.commits.nodes[0]?.commit;

  if (
    pr.state !== "OPEN" ||
    pr.isDraft ||
    !pr.viewerDidAuthor ||
    pr.isCrossRepository ||
    pr.headRefOid !== head ||
    commit?.oid !== head
  ) {
    throw Error("Expected your open, non-draft PR at the specified head");
  }

  requireBase(pr, base);

  if (pr.mergeStateStatus === "DIRTY") {
    throw Error("Resolve the merge conflict and check the new revisions");
  }

  const contexts = commit.statusCheckRollup?.contexts;

  if (
    [pr.reviews, pr.opinions, pr.reviewThreads, pr.comments, contexts].some(
      (page) => page?.pageInfo.hasNextPage,
    )
  ) {
    throw Error("Incomplete history. Check the PR manually");
  }

  if (
    (pr.reviewDecision !== null && pr.reviewDecision !== "APPROVED") ||
    pr.reviewThreads.nodes.some((thread) => !thread.isResolved) ||
    [...pr.reviews.nodes, ...pr.opinions.nodes].some(
      (review) => !["APPROVED", "DISMISSED"].includes(review.state),
    ) ||
    !cleared(pr.comments, head)
  ) {
    throw Error("Check the PR reviews, threads and comments before merging");
  }

  let verified = false;
  let pending = false;

  for (const check of contexts?.nodes ?? []) {
    if ("context" in check) {
      if (check.state === "PENDING" || check.state === "EXPECTED") {
        pending = true;
      } else if (check.state !== "SUCCESS") {
        throw Error(`Status ${check.context}: ${check.state}`);
      }

      continue;
    }

    const {
      name,
      status,
      conclusion,
      checkSuite: { app, workflowRun },
    } = check;

    if (status !== "COMPLETED" && conclusion === null) {
      if (name !== "Greptile Review" || app.databaseId !== 867_647) {
        pending = true;
      }

      continue;
    }

    const action = app.databaseId === 15_368 && workflowRun?.event === "pull_request";
    const workflow = action ? workflowRun.workflow.databaseId : undefined;

    if (name === "preview" && workflow === 470_753_119 && conclusion === "SKIPPED") {
      continue;
    }

    if (status !== "COMPLETED" || conclusion !== "SUCCESS") {
      throw Error(`Check ${name}: ${conclusion ?? status}`);
    }

    if (name === "verify" && workflow === 465_943_649) {
      verified = true;
    }
  }

  return verified && !pending && ["CLEAN", "UNSTABLE"].includes(pr.mergeStateStatus);
}

type Call = (document: string, variables: Record<string, string>) => Promise<string>;

const github: Call = async (document, variables) => {
  const fields = Object.entries(variables).flatMap(([key, value]) => [
    key === "number" ? "-F" : "-f",
    `${key}=${value}`,
  ]);

  const { stdout } = await promisify(execFile)(
    "gh",
    ["api", "--hostname", "github.com", "graphql", "-f", `query=${document}`, ...fields],
    { timeout: 15_000 },
  );

  return stdout;
};

export async function merge(
  args: Array<string>,
  call: Call,
  pause: (ms: number) => Promise<void>,
): Promise<string> {
  const [pr, head, base] = args;
  const sha = /^[0-9a-f]{40}$/u;

  if (
    args.length !== 3 ||
    !pr ||
    !/^[1-9]\d*$/u.test(pr) ||
    !head ||
    !sha.test(head) ||
    !base ||
    !sha.test(base)
  ) {
    throw Error("Usage: pnpm run merge PR HEAD_SHA BASE_SHA");
  }

  const read = (document: string): Promise<string> =>
    call(document, { number: pr }).catch(async (error: unknown) => {
      if (!is(object({ killed: literal(true), signal: literal("SIGTERM") }), error)) {
        throw error;
      }

      await pause(1000);

      return call(document, { number: pr });
    });

  const start = performance.now();

  while (performance.now() - start < 300_000) {
    const current = parse(snapshot, JSON.parse(await read(query))).data.repository.pullRequest;

    if (ready(current, head, base)) {
      const latest = parse(baseSnapshot, JSON.parse(await read(baseQuery)));
      requireBase(latest.data.repository.pullRequest, base);

      const response = await call(squash, {
        id: current.id,
        head,
        title: `${current.title} (#${pr})`,
      });

      return parse(result, JSON.parse(response)).data.mergePullRequest.pullRequest.mergeCommit.oid;
    }

    await pause(2000);
  }

  throw Error("Still waiting after five minutes. Inspect the PR");
}

if (import.meta.main) {
  await runMain(async () => {
    const sha = await merge(process.argv.slice(2), github, sleep);
    console.log(`Merged ${sha}. Follow the review, CI and After merge.`);

    return exit.ok;
  });
}
