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
      "forget-keeps-the-entries",
      "stored-accepts-an-older-head",
    ],
    planned: [
      { name: "confirm-before-storing", what: "Confirm before storing", rule: "R2", issue: 21 },
      { name: "no-disk-flush", what: "Turn off the disk flush", rule: "J6", issue: 36 },
    ],
  },
  {
    id: "no-edit-twice",
    promise: "No edit happens twice",
    breaks: [
      "a-page-loses-a-number",
      "a-repeat-does-not-raise-the-floor",
      "a-reused-number-raises-the-floor",
      "a-second-group-loses-the-floor",
      "decided-lists-forgotten-numbers",
      "load-accepts-a-number-below-the-floor",
      "load-accepts-a-settled-number",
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
      {
        name: "no-head-check",
        what: "Skip the head check in `commit`",
        rule: "rules 1",
        issue: 36,
      },
    ],
  },
  {
    id: "every-edit-ends",
    promise: "Every edit ends as saved or refused, or as unknown after a restore, and that is true",
    breaks: [],
    planned: [
      { name: "a-timeout-is-refused", what: "Call a timeout refused", rule: "J5", issue: 37 },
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
    breaks: [],
    planned: [
      { name: "no-fence-check", what: "Remove the fence check", rule: "rules 1", issue: 36 },
    ],
  },
  {
    id: "no-claim-no-sending",
    promise: "A server whose claim ran out sends no more changes",
    breaks: [],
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
    breaks: [],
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
      "a-set-keeps-the-old-writer",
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
    breaks: ["decided-has-the-preview", "load-keeps-the-preview", "shown-has-the-open-group"],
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
    breaks: [],
    planned: [],
  },
  {
    id: "no-unsafe-blood",
    promise: "Blood code that compiles to a wrong answer does not get in",
    alsoIn: ["tools/blood-lint/src/"],
    breaks: [],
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
  "a-script-crashes-after-its-result",
  "a-script-gives-no-result",
  "a-script-gives-two-results",
  "a-tool-is-missing",
  "another-assertion",
  "another-assertion-of-its-own-expect",
  "another-row",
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
  "text-from-the-stack",
  "the-build-is-the-same",
  "the-patch-does-not-apply",
  "the-patch-is-shifted",
  "the-types-are-wrong",
  "the-worker-dies",
  "there-is-no-such-test",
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
