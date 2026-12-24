import { onePath } from "./one-path.ts";

export type Planned = { name: string; what: string; rule: string; issue: number };

export type Promised = {
  id: string;
  promise: string;
  alsoIn?: Array<string>;
  breaks: Array<string>;
  planned: Array<Planned>;
};

const shipped = [
  /^blood\/(?!schema-check\/)(?:.+\/)?(?!(?:package|workspace)\.blood$)[^/]+\.blood$/u,
  /^packages\/[^/]+\/src\//u,
  /^proto\/(?:gen|ts)\//u,
];

export const promises: Array<Promised> = [
  {
    id: "saved-stays-saved",
    promise: "A saved edit is never lost",
    breaks: [
      "a-group-with-a-refusal-is-confirmed-at-once",
      "confirm-before-storing",
      "entries-leave-before-storing",
      "forget-keeps-the-entries",
      "read-before-claim",
      "stored-accepts-an-older-head",
      "the-disk-may-be-late",
      "two-batches-are-open-at-once",
    ],
    planned: [{ name: "no-disk-flush", what: "Turn off the disk flush", rule: "J6", issue: 36 }],
  },
  {
    id: "no-edit-twice",
    promise: "No edit happens twice",
    breaks: [
      "a-new-client-id-is-not-stored",
      "a-page-loses-a-number",
      "a-repeat-does-not-raise-the-floor",
      "a-resend-gets-a-new-batch-id",
      "a-reused-number-raises-the-floor",
      "a-second-group-loses-the-floor",
      "a-stored-batch-is-not-known-again",
      "an-edit-for-another-client-is-taken",
      "an-older-connection-goes-on",
      "an-unknown-client-id-is-believed",
      "decided-lists-forgotten-numbers",
      "load-accepts-a-number-below-the-floor",
      "load-accepts-a-settled-number",
      "no-head-check",
      "only-one-number-is-forgotten",
      "the-floor-rises-above-the-edit",
    ],
    planned: [
      {
        name: "a-reconnect-forgets-numbers",
        what: "Forget the edit numbers after a reconnect",
        rule: "E4",
        issue: 39,
      },
    ],
  },
  {
    id: "every-edit-ends",
    promise: "Every edit ends as saved or refused, or as unknown after a restore, and that is true",
    breaks: [
      "a-closed-tab-sends-an-old-move",
      "a-closed-tab-tries-for-ever",
      "a-failed-end-counts-as-failed",
      "a-group-that-traps-is-refused-whole",
      "a-kept-edit-is-turned-down",
      "a-large-group-is-refused-whole",
      "a-lost-claim-is-refused",
      "a-new-client-uses-a-number-again",
      "a-number-that-trapped-takes-another-edit",
      "a-reconnect-sends-nothing-again",
      "a-refusal-after-a-handover-is-lost",
      "a-resend-leaves-the-old-question",
      "a-restore-hides-a-sent-edit",
      "a-reused-number-shows-as-refused",
      "a-row-has-no-room-for-its-entry",
      "a-silent-server-is-waited-for",
      "a-stored-edit-that-traps-is-refused",
      "a-timeout-is-refused",
      "an-answer-goes-to-another-connection",
      "an-edit-is-sent-before-it-is-marked",
      "an-edit-is-sent-while-the-device-writes",
      "an-edit-that-traps-is-decided-again",
      "an-end-shows-before-the-device-has-it",
      "an-old-connection-is-heard",
      "an-unresolved-edit-is-erased",
      "another-digest-counts-as-saved",
      "failed-after-unknown-is-refused",
      "one-failed-answer-is-refused",
      "the-tab-keeps-a-lost-core",
      "work-of-a-closed-tab-is-hidden",
    ],
    planned: [
      {
        name: "unknown-is-refused-after-a-restore",
        what: "Answer refused when the history is gone",
        rule: "E12",
        issue: 39,
      },
    ],
  },
  {
    id: "wrong-edits-change-nothing",
    promise: "An edit that breaks a rule or a limit is refused, and changes nothing",
    breaks: [
      "a-field-twice-is-allowed",
      "a-later-field-loses-its-name",
      "an-entry-at-the-limit-is-refused",
      "an-object-at-the-limit-is-refused",
      "an-unknown-kind-is-not-refused",
      "an-unknown-part-of-an-input-is-ignored",
      "the-entry-limit-hides-a-later-refusal",
    ],
    planned: [],
  },
  {
    id: "old-server-writes-nothing",
    promise: "A late write from an old server is refused",
    breaks: ["no-fence-check", "no-history-check"],
    planned: [],
  },
  {
    id: "no-claim-no-sending",
    promise: "A server whose claim ran out sends no more changes",
    breaks: ["a-closed-server-welcomes-a-client"],
    planned: [
      {
        name: "sending-goes-on-without-a-claim",
        what: "Go on sending after the claim ran out",
        rule: "O3",
        issue: 38,
      },
    ],
  },
  {
    id: "a-damaged-snapshot-is-not-empty",
    promise: "A damaged snapshot opens as the older one or not at all, never as an empty canvas",
    breaks: [],
    planned: [
      {
        name: "a-damaged-snapshot-opens-empty",
        what: "Open an empty canvas when the snapshot is damaged",
        rule: "P8",
        issue: 41,
      },
    ],
  },
  {
    id: "stop-is-final",
    promise: "After Stop, nothing more from the run is saved",
    breaks: [],
    planned: [
      { name: "stop-returns-early", what: "Return before Stop is stored", rule: "S1", issue: 44 },
      { name: "stop-only-in-memory", what: "Keep Stop only in memory", rule: "S8", issue: 44 },
    ],
  },
  {
    id: "removed-means-out",
    promise: "After a removal, the person receives and saves nothing",
    alsoIn: ["lab/server.ts"],
    breaks: ["any-site-may-connect"],
    planned: [
      {
        name: "no-wait-after-a-takeover",
        what: "Skip the wait after a takeover",
        rule: "S3",
        issue: 48,
      },
      {
        name: "access-only-at-connect",
        what: "Check access only at connect",
        rule: "S6",
        issue: 48,
      },
    ],
  },
  {
    id: "same-canvas",
    promise: "Everyone sees the same canvas",
    breaks: [
      "a-new-entry-has-an-unknown-field",
      "a-page-is-too-large",
      "a-reading-changes-its-copy",
      "a-refusal-overtakes-an-entry",
      "a-saved-edit-leaves-before-its-entry",
      "a-set-keeps-the-old-writer",
      "a-shorter-history-never-shows",
      "a-silent-catch-up-is-waited-for",
      "a-stuck-tab-says-nothing",
      "a-tab-is-live-before-its-picture",
      "a-tab-that-loads-again-is-empty",
      "a-tab-without-a-core-gives-up",
      "an-own-saved-card-disappears",
      "deleted-objects-are-listed",
      "fields-are-not-sorted",
    ],
    planned: [{ name: "a-client-skips-an-entry", what: "Skip one entry", rule: "E9", issue: 25 }],
  },
  {
    id: "bad-log-is-refused",
    promise: "A stored log that does not fit is refused, and nothing of it is loaded",
    breaks: [
      "a-bad-entry-keeps-the-ones-before-it",
      "a-gap-in-the-log-is-not-seen",
      "load-accepts-an-older-position",
      "load-accepts-any-format",
      "load-ignores-an-absent-writer",
      "load-ignores-another-writer",
      "load-ignores-the-deleted-object",
      "load-ignores-the-entry-limit",
      "load-ignores-the-replaced-value",
      "the-replaced-value-has-no-size",
    ],
    planned: [],
  },
  {
    id: "a-guess-stays-a-guess",
    promise: "What a screen shows before the answer never becomes a saved fact",
    breaks: [
      "a-refused-edit-stays-on-the-screen",
      "an-end-shows-without-its-picture",
      "decided-has-the-preview",
      "load-keeps-the-preview",
      "shown-has-the-open-group",
    ],
    planned: [],
  },
  {
    id: "deleted-stays-deleted",
    promise: "The id of a deleted object is never used again",
    breaks: ["a-deleted-id-comes-back"],
    planned: [],
  },
  {
    id: "holds-win",
    promise: "An agent never overwrites a hold",
    breaks: [],
    planned: [
      {
        name: "agents-start-at-once",
        what: "Let agents start at once after a restart",
        rule: "H5",
        issue: 45,
      },
      { name: "no-clock-margin", what: "Set the clock margin to zero", rule: "H6", issue: 45 },
    ],
  },
  {
    id: "undo-keeps-later-work",
    promise: "Undo keeps later work and lists it",
    breaks: [],
    planned: [
      {
        name: "undo-goes-back-too-far",
        what: "Go back to the value before the run",
        rule: "U4",
        issue: 46,
      },
      { name: "undo-hides-a-skip", what: "Leave one skip off the list", rule: "U1", issue: 46 },
    ],
  },
  {
    id: "no-orphans",
    promise: "No child exists without its parent",
    breaks: [],
    planned: [
      {
        name: "undo-removes-a-used-parent",
        what: "Drop the rule for used parents",
        rule: "U6",
        issue: 46,
      },
      {
        name: "undo-ignores-a-deleted-place",
        what: "Drop the rule for deleted places",
        rule: "U5",
        issue: 46,
      },
      { name: "undo-makes-a-loop", what: "Drop the rule for loops", rule: "U5", issue: 46 },
    ],
  },
  {
    id: "typing-survives",
    promise: "Typing is never lost or mixed",
    breaks: [],
    planned: [
      { name: "text-in-arrival-order", what: "Use the order of arrival", rule: "T1", issue: 60 },
      {
        name: "a-refusal-without-a-name",
        what: "Leave the edit's name off a refusal",
        rule: "T3",
        issue: 60,
      },
    ],
  },
  {
    id: "access-is-one-table",
    promise: "The button and the server agree about access, and both are right",
    breaks: [],
    planned: [
      { name: "no-server-check", what: "Skip the server's check", rule: "S6", issue: 47 },
      { name: "both-sides-wrong", what: "Change one line on both sides", rule: "S6", issue: 47 },
    ],
  },
  {
    id: "artifacts-stay-inside",
    promise: "An artifact cannot reach the app, or the network without permission",
    breaks: [],
    planned: [
      { name: "an-artifact-escapes", what: "Each break that #79 lists", rule: "#79", issue: 79 },
    ],
  },
  {
    id: "frames-do-not-drift",
    promise: "Live frames never drift from the canvas",
    breaks: [],
    planned: [
      { name: "the-canvas-is-late", what: "Delay the canvas by one frame", rule: "#88", issue: 88 },
    ],
  },
  {
    id: "same-layout",
    promise: "Text has the same layout everywhere",
    breaks: [],
    planned: [{ name: "another-font", what: "Use Noto Sans 2.010", rule: "#91", issue: 91 }],
  },
  {
    id: "effect-is-optional",
    promise: "Nobody gets Effect without asking for it",
    breaks: [],
    planned: [
      { name: "core-needs-effect", what: "Add Effect to the core package", rule: "#56", issue: 56 },
    ],
  },
  {
    id: "messages-are-checked",
    promise: "A damaged or oversized message is refused",
    alsoIn: ["lab/server.ts"],
    breaks: ["a-text-message-stops-the-server"],
    planned: [],
  },
  {
    id: "no-unsafe-blood",
    promise: "Blood code that compiles to a wrong answer does not get in",
    alsoIn: ["tools/blood-lint/src/"],
    breaks: ["a-package-in-dist-is-skipped", "a-silent-copy-is-allowed"],
    planned: [],
  },
  {
    id: "work-is-counted",
    promise: "No change makes a workload cost more work, or less, without a word",
    alsoIn: ["lab/bench/workloads.ts", "lab/bench/world.ts"],
    breaks: [
      "a-canvas-shows-an-object-twice",
      "a-late-sync-after-each-commit",
      "a-late-sync-at-every-128th-entry",
      "a-step-does-nothing",
      "a-tab-comes-back-too-early",
      "a-view-misses-an-object",
      "an-idle-room-writes",
      "one-more-allocation",
      "one-more-disk-sync",
      "one-more-message",
    ],
    planned: [],
  },
  {
    id: "checkouts-stay-apart",
    promise: "Two checkouts of the lab never touch each other",
    alsoIn: ["tools/checkout.ts"],
    breaks: ["every-checkout-has-one-port"],
    planned: [],
  },
  {
    id: "the-lab-cleans-up",
    promise: "The lab leaves nothing running",
    alsoIn: ["lab/server.ts"],
    breaks: ["the-server-outlives-its-command"],
    planned: [],
  },
  {
    id: "licenses-fit",
    promise: "We ship nothing with a license that we cannot ship",
    alsoIn: ["tools/license-policy.ts"],
    breaks: ["an-exception-covers-what-we-ship"],
    planned: [],
  },
  {
    id: "builds-are-new",
    promise: "A build never holds the code from before an edit",
    alsoIn: ["tools/pinned.ts"],
    breaks: ["a-build-is-warm"],
    planned: [],
  },
  {
    id: "nobody-reviews-alone",
    promise: "A change to a guarded file has a review by another model family",
    alsoIn: ["tools/review.ts", "tools/review-policy.ts"],
    breaks: [
      "a-budget-grows-alone",
      "a-fixed-conflict-keeps-the-review",
      "a-merge-of-main-cancels-the-review",
      "a-quoted-signature-counts",
      "a-review-with-findings-counts",
      "an-author-reviews-alone",
      "an-old-review-counts",
      "an-older-head-is-checked",
      "an-older-review-decides",
      "any-comment-settles-a-review",
    ],
    planned: [],
  },
];

export const theSample = "the-sample-works";

export const controls = [
  "a-caught-break",
  "a-caught-break-in-a-script",
  "a-caught-break-in-its-own-expect",
  "a-caught-break-in-typescript",
  "a-deep-chain-of-helpers",
  "a-promise-does-not-reject",
  "a-script-crashes-after-its-result",
  "a-script-gives-no-result",
  "a-script-gives-two-results",
  "a-tool-is-missing",
  "an-assert-beside-a-promise-the-first",
  "an-assert-beside-a-promise-the-second",
  "another-assertion",
  "another-assertion-of-its-own-expect",
  "another-row",
  "helpers-at-once-the-first",
  "helpers-at-once-the-second",
  "helpers-in-turn",
  "it-also-changes-a-tool",
  "it-asserts-in-the-sample",
  "it-cannot-be-counted",
  "it-changes-its-own-check",
  "it-changes-its-own-check-with-a-dot",
  "it-does-not-build",
  "it-exits-early",
  "it-fails-in-a-hook",
  "it-is-too-late",
  "it-needs-another-test",
  "it-throws",
  "it-throws-an-assertion",
  "it-uses-assert-after-expect",
  "it-waits-together",
  "nothing-catches-it",
  "nothing-is-left-behind",
  "other-values",
  "polls-at-once",
  "promises-built-first",
  "text-from-the-stack",
  "the-build-is-the-same",
  "the-patch-does-not-apply",
  "the-patch-is-shifted",
  "the-types-are-wrong",
  "the-worker-dies",
  "there-is-no-such-test",
  "waits-at-once-the-first",
  "waits-at-once-the-second",
  "waits-in-turn",
  "waits-until-at-once-the-first",
  "waits-until-at-once-the-second",
];

export function mayBreak(promise: string, path: string): boolean {
  const also =
    promise === theSample
      ? ["lab/guard/sample/"]
      : (promises.find(({ id }) => id === promise)?.alsoIn ?? []);

  return (
    shipped.some((pattern) => pattern.test(path)) ||
    also.map(onePath).some((each) => path === each || path.startsWith(`${each}/`))
  );
}
