import { expect, test, vi } from "vite-plus/test";
import { merge } from "../merge.ts";

const head = "a".repeat(40);
const base = "b".repeat(40);
const args = ["123", head, base];
const pageInfo = { hasNextPage: false };

const verify = {
  name: "verify",
  status: "COMPLETED",
  conclusion: "SUCCESS",
  checkSuite: {
    app: { databaseId: 15_368 },
    workflowRun: { event: "pull_request", workflow: { databaseId: 465_943_649 } },
  },
};

const advisory = {
  name: "Greptile Review",
  status: "IN_PROGRESS",
  conclusion: null,
  checkSuite: { app: { databaseId: 867_647 }, workflowRun: null },
};

const statusCheckRollup = { contexts: { pageInfo, nodes: [verify] } };

const ready = {
  id: "PR_123",
  title: "fix: save the drawing",
  state: "OPEN",
  isDraft: false,
  viewerDidAuthor: true,
  isCrossRepository: false,
  baseRefName: "main",
  baseRefOid: base,
  baseRef: { target: { oid: base } },
  headRefOid: head,
  mergeStateStatus: "CLEAN",
  reviewDecision: null,
  reviewThreads: { pageInfo, nodes: [] },
  reviews: { pageInfo, nodes: [] },
  opinions: { pageInfo, nodes: [] },
  comments: { pageInfo, nodes: [] },
  commits: { nodes: [{ commit: { oid: head, statusCheckRollup } }] },
};

const withChecks = (...nodes: Array<unknown>) => ({
  commits: {
    nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: { pageInfo, nodes } } } }],
  },
});

const answer = (changes: object) =>
  JSON.stringify({
    data: { repository: { pullRequest: { ...ready, ...changes } } },
  });

const merged = {
  data: { mergePullRequest: { pullRequest: { mergeCommit: { oid: "c".repeat(40) } } } },
};

test("waits for PR verification and requests one squash of the pinned head", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(answer(withChecks()))
    .mockResolvedValueOnce(answer(withChecks({ ...verify, status: "QUEUED", conclusion: null })))
    .mockResolvedValueOnce(
      answer({ ...withChecks(verify, advisory), mergeStateStatus: "UNSTABLE" }),
    )
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(JSON.stringify(merged));

  const pause = vi.fn(async () => {});
  expect(await merge(args, call, pause)).toBe("c".repeat(40));
  expect(pause).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenCalledTimes(5);
  expect(call.mock.calls[4]).toEqual([
    expect.stringContaining("expectedHeadOid: $head"),
    { id: "PR_123", head, title: "fix: save the drawing (#123)" },
  ]);
});

test.each([
  { headRefOid: base },
  { baseRefOid: head },
  { baseRef: { target: { oid: head } } },
  { baseRefName: "other" },
  { state: "CLOSED" },
  { isDraft: true },
  { isCrossRepository: true },
  { viewerDidAuthor: false },
  { reviewDecision: "CHANGES_REQUESTED" },
  { reviewDecision: "REVIEW_REQUIRED" },
  { opinions: { pageInfo, nodes: [{ state: "CHANGES_REQUESTED" }] } },
  { reviews: { pageInfo, nodes: [{ state: "COMMENTED" }] } },
  { reviewThreads: { pageInfo, nodes: [{ isResolved: false }] } },
  { reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] } },
  {
    comments: {
      pageInfo,
      nodes: [{ author: { login: "reader", __typename: "User" }, body: "Wait" }],
    },
  },
  ...["FAILURE", "CANCELLED", "SKIPPED", "TIMED_OUT"].map((conclusion) =>
    withChecks({ ...verify, conclusion }),
  ),
  withChecks(verify, { ...verify, name: "build", conclusion: "FAILURE" }),
])("stops before a merge on %j", async (changes) => {
  const call = vi.fn().mockResolvedValue(answer(changes));
  await expect(merge(args, call, vi.fn())).rejects.toThrow();
  expect(call).toHaveBeenCalledTimes(1);
});

test.each([
  { mergeStateStatus: "BLOCKED" },
  withChecks(verify, { context: "external", state: "PENDING" }),
  withChecks({ context: "verify", state: "SUCCESS" }),
  withChecks({ ...verify, checkSuite: { ...verify.checkSuite, app: { databaseId: 1 } } }),
  withChecks({
    ...verify,
    checkSuite: {
      ...verify.checkSuite,
      workflowRun: {
        ...verify.checkSuite.workflowRun,
        event: "workflow_dispatch",
      },
    },
  }),
  withChecks(verify, { ...advisory, name: "build" }),
])("never treats %j as ready", async (changes) => {
  const call = vi.fn().mockResolvedValue(answer(changes));
  const pause = vi.fn().mockRejectedValue(Error("still waiting"));
  await expect(merge(args, call, pause)).rejects.toThrow("still waiting");
  expect(call).toHaveBeenCalledTimes(1);
});

test("a lost merge response never repeats the mutation", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(answer({}))
    .mockRejectedValue(Error("lost"));

  await expect(merge(args, call, vi.fn())).rejects.toThrow("lost");
  expect(call).toHaveBeenCalledTimes(3);
});

const success = JSON.stringify(merged);
const approved = { pageInfo, nodes: [{ state: "APPROVED" }] };

const summary = (sha: string, verdict: string) => ({
  author: { __typename: "Bot", login: "greptile-apps" },
  body: `<!-- greptile_summary -->\n${verdict}\nLast reviewed commit: ["change"](https://github.com/uinaf/sanguine/commit/${sha})`,
});

const good = summary(head, "This PR is safe to merge.\n<!-- greptile_confidence_score:5 -->");
const old = summary(base, "Needs changes");

test("asks for the latest review and outstanding decisions per reviewer", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(answer({ reviews: approved, opinions: approved }))
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(success);

  await merge(args, call, vi.fn());
  expect(call.mock.calls[0]?.[0]).toContain("latestReviews(");
  expect(call.mock.calls[0]?.[0]).toContain("latestOpinionatedReviews(");
});

test("a passing summary on this head supersedes an earlier revision", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(answer({ comments: { pageInfo, nodes: [old, good] } }))
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(success);

  expect(await merge(args, call, vi.fn())).toBe("c".repeat(40));
});

test.each([[old], [good, summary(head, "Needs changes")], [good, { ...old, body: "unknown" }]])(
  "keeps ambiguous feedback blocking: %j",
  async (...nodes) => {
    const call = vi.fn().mockResolvedValue(answer({ comments: { pageInfo, nodes } }));
    await expect(merge(args, call, vi.fn())).rejects.toThrow("reviews");
    expect(call).toHaveBeenCalledTimes(1);
  },
);

test("accepts a passing commit status alongside PR verification", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(answer(withChecks(verify, { context: "external", state: "SUCCESS" })))
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(success);

  expect(await merge(args, call, vi.fn())).toBe("c".repeat(40));
});

test.each(["FAILURE", "ERROR"])("rejects a commit status of %s", async (state) => {
  const call = vi
    .fn()
    .mockResolvedValue(answer(withChecks(verify, { context: "external", state })));

  await expect(merge(args, call, vi.fn())).rejects.toThrow(state);
  expect(call).toHaveBeenCalledTimes(1);
});

test("reports a conflict immediately", async () => {
  const call = vi.fn().mockResolvedValueOnce(answer({ mergeStateStatus: "DIRTY" }));
  await expect(merge(args, call, vi.fn())).rejects.toThrow("conflict");
  expect(call).toHaveBeenCalledTimes(1);
});

const timeout = Object.assign(Error("read timeout"), { killed: true, signal: "SIGTERM" });

test("a timed out read gets a fresh snapshot", async () => {
  const call = vi
    .fn()
    .mockRejectedValueOnce(timeout)
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(success);

  expect(await merge(args, call, vi.fn())).toBe("c".repeat(40));
  expect(call.mock.calls[0]).toEqual(call.mock.calls[1]);
});

test("limits retries and never retries a timed out merge", async () => {
  const call = vi.fn().mockRejectedValue(timeout);
  await expect(merge(args, call, vi.fn())).rejects.toBe(timeout);
  expect(call).toHaveBeenCalledTimes(2);
  call.mockClear().mockResolvedValueOnce(answer({})).mockResolvedValueOnce(answer({}));
  await expect(merge(args, call, vi.fn())).rejects.toBe(timeout);
  expect(call).toHaveBeenCalledTimes(3);
});

const mainMoved = answer({ baseRefOid: base, baseRef: { target: { oid: "d".repeat(40) } } });

test.each([
  { when: "during the wait", first: answer(withChecks()) },
  { when: "after the checks passed", first: answer({}) },
])("main moving $when stops the merge", async ({ first }) => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(mainMoved)
    .mockResolvedValue(success);

  await expect(merge(args, call, vi.fn())).rejects.toThrow("both be at BASE_SHA");
  expect(call).toHaveBeenCalledTimes(2);
  expect(call).not.toHaveBeenCalledWith(expect.stringContaining("mutation"), expect.anything());
});

test("a PR against another branch names the wrong target", async () => {
  const call = vi.fn().mockResolvedValue(answer({ baseRefName: "other", baseRefOid: head }));
  await expect(merge(args, call, vi.fn())).rejects.toThrow("this one targets other");
  expect(call).toHaveBeenCalledTimes(1);
});

test("only the website deployment may skip a PR run", async () => {
  const preview = {
    ...verify,
    name: "preview",
    conclusion: "SKIPPED",
    checkSuite: {
      ...verify.checkSuite,
      workflowRun: { event: "pull_request", workflow: { databaseId: 470_753_119 } },
    },
  };

  const call = vi
    .fn()
    .mockResolvedValueOnce(answer(withChecks(verify, preview)))
    .mockResolvedValueOnce(answer({}))
    .mockResolvedValueOnce(JSON.stringify(merged));

  expect(await merge(args, call, vi.fn())).toBe("c".repeat(40));
  await expect(
    merge(
      args,
      vi
        .fn()
        .mockResolvedValue(
          answer(withChecks(verify, { ...preview, checkSuite: verify.checkSuite })),
        ),
      vi.fn(),
    ),
  ).rejects.toThrow("SKIPPED");
});

test.each([[], ["123", head], ["123", "abc", base], ["123", head, base, "extra"]])(
  "rejects incomplete or ambiguous inputs: %j",
  async (...values) => {
    const call = vi.fn();
    await expect(merge(values, call, vi.fn())).rejects.toThrow("Usage");
    expect(call).not.toHaveBeenCalled();
  },
);
