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
  headRefOid: head,
  mergeStateStatus: "CLEAN",
  reviewDecision: null,
  reviewThreads: { pageInfo, nodes: [] },
  reviews: { pageInfo, nodes: [] },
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
    .mockResolvedValueOnce(JSON.stringify(merged));

  const pause = vi.fn(async () => {});
  expect(await merge(args, call, pause)).toBe("c".repeat(40));
  expect(pause).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenCalledTimes(4);
  expect(call.mock.calls[3]).toEqual([
    expect.stringContaining("expectedHeadOid: $head"),
    { id: "PR_123", head, title: "fix: save the drawing (#123)" },
  ]);
});

test.each([
  { headRefOid: base },
  { baseRefOid: head },
  { baseRefName: "other" },
  { state: "CLOSED" },
  { isDraft: true },
  { isCrossRepository: true },
  { viewerDidAuthor: false },
  { reviewDecision: "CHANGES_REQUESTED" },
  { reviewDecision: "REVIEW_REQUIRED" },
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
  const call = vi.fn().mockResolvedValueOnce(answer({})).mockRejectedValue(Error("lost"));
  await expect(merge(args, call, vi.fn())).rejects.toThrow("lost");
  expect(call).toHaveBeenCalledTimes(2);
});

test("a changed base during the wait stops the merge", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(answer(withChecks()))
    .mockResolvedValueOnce(answer({ baseRefOid: head }));

  await expect(merge(args, call, vi.fn())).rejects.toThrow("head and base");
  expect(call).toHaveBeenCalledTimes(2);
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
