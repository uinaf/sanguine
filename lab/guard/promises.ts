import { onePath } from "./one-path.ts";

export type Planned = { name: string; what: string; rule: string; issue: number };

export type Promised = {
  id: string;
  promise: string;
  /** It has no break yet. The guard refuses a promise that has none and does not say so. */
  isPlanned?: true;
  alsoIn?: Array<string>;
  planned: Array<Planned>;
};

const shipped = [
  /^blood\/(?!schema-check\/)(?:.+\/)?(?!(?:package|workspace)\.blood$)[^/]+\.blood$/u,
  /^packages\/[^/]+\/(?:gen|src)\//u,
  /^proto\/(?:gen|ts)\//u,
];

export const promises: Array<Promised> = [
  {
    id: "saved-stays-saved",
    promise: "A saved edit is never lost",
    alsoIn: ["lab/page/board.ts", "lab/page/page.ts", "lab/storage.ts"],
    planned: [],
  },
  {
    id: "no-edit-twice",
    promise: "No edit happens twice",
    alsoIn: ["lab/page/device.ts"],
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
    alsoIn: ["lab/budget.ts", "lab/page/device.ts", "lab/page/page.ts", "lab/page/pause.ts"],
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
    id: "a-change-names-who-made-it",
    promise:
      "A saved change names who made it: the person, or the agent with its run and its person",
    alsoIn: ["lab/server.ts"],
    planned: [
      {
        name: "an-entry-loses-its-run",
        what: "Leave the run out of an entry",
        rule: "E13",
        issue: 44,
      },
    ],
  },
  {
    id: "an-agent-waits-to-be-asked",
    promise: "An agent begins only when a person of this site asks it, also after a kill",
    alsoIn: ["lab/agent.ts", "lab/server.ts"],
    planned: [],
  },
  {
    id: "wrong-edits-change-nothing",
    promise: "An edit that breaks a rule or a limit is refused, and changes nothing",
    planned: [],
  },
  {
    id: "old-server-writes-nothing",
    promise: "A late write from an old server is refused",
    planned: [],
  },
  {
    id: "no-claim-no-sending",
    promise: "A server whose claim ran out sends no more changes",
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
    isPlanned: true,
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
    isPlanned: true,
    planned: [
      { name: "stop-returns-early", what: "Return before Stop is stored", rule: "S1", issue: 44 },
      { name: "stop-only-in-memory", what: "Keep Stop only in memory", rule: "S8", issue: 44 },
      {
        name: "runs-only-in-memory",
        what: "Keep the open runs only in memory",
        rule: "S8",
        issue: 44,
      },
      {
        name: "an-undo-leaves-its-run-open",
        what: "Undo a run and let it save more",
        rule: "U1",
        issue: 46,
      },
    ],
  },
  {
    id: "removed-means-out",
    promise: "After a removal, the person receives and saves nothing",
    alsoIn: ["lab/server.ts"],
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
    alsoIn: ["lab/page/page.ts"],
    planned: [],
  },
  {
    id: "bad-log-is-refused",
    promise: "A stored log that does not fit is refused, and nothing of it is loaded",
    planned: [],
  },
  {
    id: "a-revision-never-changes",
    promise: "A revision never changes, and its name never finds another one",
    planned: [],
  },
  {
    id: "files-leave-room",
    promise:
      "The files of artifacts stay within the limit of their canvas, and leave the space that edits need",
    planned: [],
  },
  {
    id: "a-guess-stays-a-guess",
    promise: "What a screen shows before the answer never becomes a saved fact",
    planned: [
      {
        name: "undo-shows-before-it-is-stored",
        what: "Show an undo as done before it is stored",
        rule: "R2",
        issue: 46,
      },
    ],
  },
  {
    id: "deleted-stays-deleted",
    promise: "The id of a deleted object is never used again",
    planned: [],
  },
  {
    id: "holds-win",
    promise: "An agent never overwrites a hold",
    isPlanned: true,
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
    isPlanned: true,
    planned: [
      {
        name: "undo-goes-back-too-far",
        what: "Go back to the value before the run",
        rule: "U4",
        issue: 46,
      },
      { name: "undo-hides-a-skip", what: "Leave one skip off the list", rule: "U1", issue: 46 },
      {
        name: "undo-overwrites-later-work",
        what: "Put back a field that somebody changed after the run",
        rule: "U4",
        issue: 46,
      },
      {
        name: "undo-empties-a-field",
        what: "Set a field to nothing instead of its earlier value",
        rule: "U4",
        issue: 46,
      },
      {
        name: "undo-takes-two-entries",
        what: "Store one undo as two entries",
        rule: "U7",
        issue: 46,
      },
      {
        name: "undo-answers-only-from-memory",
        what: "Keep the answer of an undo only in memory",
        rule: "U3",
        issue: 46,
      },
      {
        name: "undo-overtakes-an-edit",
        what: "Send an undo before the edits that were made first",
        rule: "#46",
        issue: 46,
      },
      {
        name: "a-reload-forgets-an-undo",
        what: "Keep a click on undo only in the page",
        rule: "#46",
        issue: 46,
      },
      {
        name: "saved-ignores-an-undo",
        what: "Say saved while an undo waits",
        rule: "#46",
        issue: 46,
      },
    ],
  },
  {
    id: "no-orphans",
    promise: "No child exists without its parent",
    isPlanned: true,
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
    isPlanned: true,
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
    isPlanned: true,
    planned: [
      { name: "no-server-check", what: "Skip the server's check", rule: "S6", issue: 47 },
      { name: "both-sides-wrong", what: "Change one line on both sides", rule: "S6", issue: 47 },
    ],
  },
  {
    id: "artifacts-stay-inside",
    promise: "An artifact cannot reach the app, or the network without permission",
    isPlanned: true,
    planned: [
      { name: "an-artifact-escapes", what: "Each break that #79 lists", rule: "#79", issue: 79 },
    ],
  },
  {
    id: "frames-do-not-drift",
    promise: "Live frames never drift from the canvas",
    isPlanned: true,
    planned: [
      { name: "the-canvas-is-late", what: "Delay the canvas by one frame", rule: "#88", issue: 88 },
    ],
  },
  {
    id: "same-layout",
    promise: "Text has the same layout everywhere",
    isPlanned: true,
    planned: [{ name: "another-font", what: "Use Noto Sans 2.010", rule: "#91", issue: 91 }],
  },
  {
    id: "packages-work-alone",
    promise: "Every package works in an empty project, with only what it names",
    alsoIn: [
      "packages/client/package.json",
      "packages/core/package.json",
      "tools/pack/src/pack.ts",
    ],
    planned: [],
  },
  {
    id: "a-node-reads-as-written",
    promise: "An app reads the same values and pixels of a node that it wrote",
    planned: [],
  },
  {
    id: "only-our-own-page-comes-in",
    promise: "The local server has no login, so it answers only this computer and its own page",
    planned: [],
  },
  {
    id: "an-empty-list-is-true",
    promise:
      "A canvas says when it has loaded, also to an app that never waits for it, and counts what it leaves out",
    planned: [],
  },
  {
    id: "effect-is-optional",
    promise: "Nobody gets Effect without asking for it",
    isPlanned: true,
    planned: [
      { name: "core-needs-effect", what: "Add Effect to the core package", rule: "#56", issue: 56 },
    ],
  },
  {
    id: "two-versions-do-not-mix",
    promise: "A core of another version takes no input, and the error names both versions",
    planned: [],
  },
  {
    id: "the-core-keeps-its-messages",
    promise: "No release and no other package gets the messages between the core and its host",
    alsoIn: [
      "packages/client/tsconfig.json",
      "packages/core/package.json",
      "tools/schema/src/protocol.ts",
    ],
    planned: [],
  },
  {
    id: "messages-are-checked",
    promise: "A damaged or oversized message is refused",
    alsoIn: ["lab/server.ts"],
    planned: [],
  },
  {
    id: "a-frozen-protocol-stays",
    promise: "A frozen protocol changes only in comments and white space",
    alsoIn: ["tools/schema/src/frozen.ts"],
    planned: [],
  },
  {
    id: "no-unsafe-blood",
    promise: "Blood code that compiles to a wrong answer does not get in",
    alsoIn: ["tools/blood-lint/src/"],
    planned: [],
  },
  {
    id: "work-is-counted",
    promise: "No change makes a workload cost more work, or less, without a word",
    alsoIn: ["lab/bench/workloads.ts", "lab/bench/world.ts"],
    planned: [],
  },
  {
    id: "the-core-stays-small",
    promise: "The core that every page downloads stays below its limit",
    planned: [],
  },
  {
    id: "what-is-gone-is-forgotten",
    promise:
      "A page that left and a room that ended stay in no memory, except for the newest edits that trapped. A sleep that is over leaves no listener on the signal of its page, connection or room",
    planned: [],
  },
  {
    id: "a-trap-holds-back-its-sender",
    promise:
      "After an edit stopped the core, the other edits of its sender wait for a minute. Everybody else goes on, and no edit is lost",
    planned: [],
  },
  {
    id: "many-readers-cost-little",
    promise:
      "A message for many readers is encoded once. A drag goes out at once, then only its newest place in each round, and never after its drop. Who saw it also hears its end. One client cannot fill a round",
    planned: [],
  },
  {
    id: "only-the-sent-edit-is-stored",
    promise:
      "A room stores an entry only when its changes are those of the edit that it received. Until then the edit stays not saved, and three people with such an edit close the canvas",
    planned: [],
  },
  {
    id: "loading-leaves-little",
    promise: "A canvas that was loaded takes the memory of its objects, and not of its long log",
    planned: [],
  },
  {
    id: "a-problem-names-its-canvas",
    promise: "A problem that the operator hears of names the canvas that has it",
    planned: [],
  },
  {
    id: "the-comparison-is-whole",
    promise: "A comparison is clean only when each thread answers everything and ends well",
    alsoIn: ["model/src/check-parallel.ts", "model/src/check-thread.ts"],
    planned: [],
  },
  {
    id: "checkouts-stay-apart",
    promise: "Two checkouts of the lab never touch each other",
    alsoIn: ["tools/checkout.ts"],
    planned: [],
  },
  {
    id: "the-lab-cleans-up",
    promise: "The lab leaves nothing running",
    alsoIn: ["lab/server.ts"],
    planned: [],
  },
  {
    id: "old-builds-are-refused",
    promise: "A test never loads a Blood file from another compiler or from older sources",
    alsoIn: ["tools/build.ts", "tools/built.ts"],
    planned: [],
  },
  {
    id: "licenses-fit",
    promise: "We ship nothing with a license that we cannot ship",
    alsoIn: ["tools/license-policy.ts"],
    planned: [],
  },
  {
    id: "builds-are-new",
    promise: "A build holds the code as it is now, and nothing from before an edit",
    alsoIn: ["tools/blood.ts", "tools/blood-lint/search/compile.ts"],
    planned: [],
  },
  {
    id: "downloads-are-the-pinned-ones",
    promise: "A tool has the files that this repository names, and a download always ends",
    alsoIn: ["tools/install.ts", "tools/git-tree.ts"],
    planned: [],
  },
  {
    id: "every-commit-is-signed",
    promise: "A commit that GitHub will not merge is named before the review",
    alsoIn: ["tools/review.ts"],
    planned: [],
  },
  {
    id: "every-promise-has-a-break",
    promise: "A promise never loses its last break without a word",
    alsoIn: ["lab/guard/list.ts"],
    planned: [],
  },
  {
    id: "a-break-keeps-its-place",
    promise: "A break is planted only in the one place that is its own",
    alsoIn: ["lab/guard/place.ts"],
    planned: [],
  },
  {
    id: "the-simulator-knows-each-break",
    promise: "The simulator catches a new break, or its list says why not",
    alsoIn: ["lab/sim/src/breaks.ts"],
    planned: [],
  },
  {
    id: "nothing-gets-slower-unseen",
    promise: "A change that can cost time was compared with main, or its text says why not",
    alsoIn: ["tools/review.ts", "tools/timed-policy.ts"],
    planned: [],
  },
  {
    id: "nobody-reviews-alone",
    promise: "A change to a guarded file has a review by another model family",
    alsoIn: ["tools/review.ts", "tools/review-policy.ts"],
    planned: [],
  },
];

export const theSample = "the-sample-works";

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
