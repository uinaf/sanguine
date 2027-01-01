/** In the order of the page, which is that of somebody who thinks about using us. */
export const groups = [
  {
    id: "work",
    title: "Your work is safe",
    about:
      "When the page says that your work is saved, it stays saved, also when a server stops or a connection breaks.",
  },
  {
    id: "agents",
    title: "People stay in charge of agents",
    about:
      "An agent works only when somebody asks it. It never takes a card out of your hand, and after Stop nothing more of its work is saved.",
  },
  {
    id: "truth",
    title: "What you see is true",
    about:
      "Everybody gets the same changes in the same order, and what your page only guesses never counts as saved.",
  },
  {
    id: "access",
    title: "Only the right people get in",
    about:
      "Nobody takes over the connection of another person. A canvas that asks for a pass opens only with a good one. Passes are not finished yet, so do not open a canvas to a network today.",
  },
  {
    id: "others",
    title: "One person cannot slow down the others",
    about:
      "What one person sends, or does not receive, has a limit. So the others can go on. The shared drawing editor shows a drag until its drop or cancellation (W9 in the rules).",
  },
  {
    id: "builders",
    title: "For those who build on it and run it",
    about: "What an app can expect of our packages, and what an operator can.",
    isFolded: true,
  },
] as const;

export type Promised = {
  id: string;
  group: (typeof groups)[number]["id"];
  promise: string;
  /** Code outside of what we ship that a break of this promise may change. */
  alsoIn?: Array<string>;
};

const shipped = [
  /^blood\/(?!schema-check\/)(?:.+\/)?(?!(?:package|workspace)\.blood$)[^/]+\.blood$/u,
  /^packages\/(?!testing\/src\/suite\.ts$)[^/]+\/(?:gen|src)\//u,
  /^proto\/(?:gen|ts)\//u,
];

export const promises: Array<Promised> = [
  {
    id: "saved-stays-saved",
    group: "work",
    promise: "A saved edit is never lost",
    alsoIn: ["lab/page/board.ts", "lab/page/page.ts", "lab/storage.ts"],
  },
  {
    id: "no-edit-twice",
    group: "work",
    promise: "No edit happens twice",
  },
  {
    id: "every-edit-ends",
    group: "work",
    promise: "Every edit ends as saved or refused, or as unknown after a restore, and that is true",
    alsoIn: ["lab/budget.ts", "lab/page/page.ts", "lab/page/pause.ts"],
  },
  {
    id: "only-the-sent-edit-is-stored",
    group: "work",
    promise:
      "A room stores an entry only when its changes are those of the edit that it received. Until then the edit stays not saved, and three people with such an edit close the canvas",
  },
  {
    id: "wrong-edits-change-nothing",
    group: "work",
    promise: "An edit that breaks a rule or a limit is refused, and changes nothing",
  },
  {
    id: "old-server-writes-nothing",
    group: "work",
    promise: "A late write from an old server is refused",
  },
  {
    id: "a-restore-ends-every-run",
    group: "work",
    promise:
      "After a restore, every page shows the restored canvas. No older run goes on, and its work never counts for another run",
  },
  {
    id: "a-snapshot-is-checked-first",
    group: "work",
    promise:
      "A canvas opens only from a snapshot that was checked, and never empty because one is damaged",
  },
  {
    id: "a-canvas-never-outgrows-its-start",
    group: "work",
    promise:
      "A canvas never grows so long that it cannot open again. Changes wait for the next snapshot instead",
  },
  {
    id: "bad-log-is-refused",
    group: "work",
    promise: "A stored log that does not fit is refused, and nothing of it is loaded",
  },
  {
    id: "a-broken-log-can-be-read",
    group: "work",
    promise:
      "A canvas with an entry that stops the core can still be read, and says that it saves nothing",
  },
  {
    id: "a-trap-holds-back-its-sender",
    group: "work",
    promise:
      "After an edit stopped the core, the other edits of its sender wait for a minute. Everybody else goes on, and no edit is lost",
  },
  {
    id: "a-revision-never-changes",
    group: "work",
    promise: "A revision never changes, and its name never finds another one",
  },
  {
    id: "files-leave-room",
    group: "work",
    promise:
      "The files of artifacts stay within the limit of their canvas, and leave the space that edits need",
  },
  {
    id: "deleted-stays-deleted",
    group: "work",
    promise: "The id of a deleted object is never used again",
  },
  {
    id: "a-card-keeps-its-group",
    group: "work",
    promise: "No object is left without the one in which it lies, and none lies in itself",
  },
  {
    id: "a-hand-keeps-its-card",
    group: "agents",
    promise:
      "No agent takes a card out of your hand. When you let go or your connection ends, the card is free only after your last edits are decided",
  },
  {
    id: "an-agent-sees-before-it-writes",
    group: "agents",
    promise: "An agent never overwrites a value that somebody else wrote and it has not seen",
  },
  {
    id: "an-agent-waits-to-be-asked",
    group: "agents",
    promise:
      "An agent begins only when a person of this site asks it, also after a kill, and says when it did nothing",
    alsoIn: ["lab/agent.ts", "lab/page/board.ts", "lab/server.ts"],
  },
  {
    id: "stop-is-final",
    group: "agents",
    promise: "After Stop, nothing more from the run is saved",
  },
  {
    id: "the-demo-reports-agent-failure",
    group: "agents",
    promise: "When the planner fails, the demo says so and lets you undo the work it saved",
    alsoIn: ["examples/main-demo/planner.ts"],
  },
  {
    id: "a-stop-reaches-the-agent",
    group: "agents",
    promise: "After Stop or undo, the agent stops its work",
  },
  {
    id: "an-artist-needs-a-new-grant",
    group: "agents",
    promise:
      "After a restart, an artist draws nothing until the room gives it a new grant, and then it can draw again",
    alsoIn: ["apps/artists/src/workerd.ts"],
  },
  {
    id: "an-artist-asks-only-its-host",
    group: "agents",
    promise:
      "During a drawing in local workerd, an artist sends HTTP requests only through what its host gave it",
    alsoIn: ["apps/artists/src/workerd.ts"],
  },
  {
    id: "an-artist-has-steps-for-nine-strokes",
    group: "agents",
    promise:
      "With one call per reply, an artist can observe, draw nine strokes and finish, and it gets no step with tools after that",
    alsoIn: ["apps/artists/src/limits.ts"],
  },
  {
    id: "a-line-back-to-its-start-stays-straight",
    group: "agents",
    promise: "A line that an artist draws straight back to its start stays straight",
    alsoIn: ["apps/artists/src/ink.ts"],
  },
  {
    id: "undo-keeps-later-work",
    group: "agents",
    promise: "Undo lists later work and says when a hold kept a field from going back",
  },
  {
    id: "undo-waits-its-turn",
    group: "agents",
    promise:
      "An undo sees all that its run changed until then, and never overtakes an earlier change of the same person on that page",
  },
  {
    id: "one-click-counts",
    group: "agents",
    promise: "A second click on Undo or Stop makes no second edit",
  },
  {
    id: "a-change-names-who-made-it",
    group: "agents",
    promise:
      "A saved change names who made it: the person, or the agent with its run and its person",
    alsoIn: ["lab/server.ts"],
  },
  {
    id: "an-agent-stays-below-its-person",
    group: "agents",
    promise: "A pass never gives an agent more permissions than its person",
  },
  {
    id: "same-canvas",
    group: "truth",
    promise: "Everyone sees the same canvas",
    alsoIn: ["lab/page/page.ts"],
  },
  {
    id: "a-guess-stays-a-guess",
    group: "truth",
    promise: "What a screen shows before the answer never becomes a saved fact",
  },
  {
    id: "no-claim-no-sending",
    group: "truth",
    promise: "A server whose claim ran out sends no more changes",
  },
  {
    id: "an-empty-list-is-true",
    group: "truth",
    promise:
      "A canvas says when it has loaded, also to an app that never waits for it, and counts what it leaves out",
  },
  {
    id: "an-old-page-says-so",
    group: "truth",
    promise: "A page that is too old for its server says so and stops trying",
  },
  {
    id: "a-page-says-why-it-waits",
    group: "truth",
    promise: "When your changes wait, the page says why",
  },
  {
    id: "a-client-id-has-one-owner",
    group: "access",
    promise: "Nobody takes the connection of another person",
  },
  {
    id: "agents-need-approval",
    group: "access",
    promise: "When the host requires approval, even a trusted agent cannot edit directly",
  },
  {
    id: "the-current-pass-decides",
    group: "access",
    promise: "A smaller pass stops new changes, and a saved edit still gets its first answer",
  },
  {
    id: "a-pass-that-is-over-counts-no-more",
    group: "access",
    promise: "When a pass is over, its page hears and saves nothing more, and loses no work",
  },
  {
    id: "removed-means-out",
    group: "access",
    promise: "After a removal, the person receives and saves nothing",
  },
  {
    id: "hidden-goes-to-nobody",
    group: "access",
    promise: "When an app hides an object, its content goes to nobody, and it can be shown again",
  },
  {
    id: "erased-means-gone",
    group: "access",
    promise:
      "What was in an erased object is in no entry and no snapshot any more, and the rest of the canvas stays as it was",
  },
  {
    id: "a-stranger-opens-nothing",
    group: "access",
    promise:
      "Nobody makes the server open or load a canvas without a good pass. A stranger costs it one check of a signature",
  },
  {
    id: "no-agents-on-a-network",
    group: "access",
    promise:
      "No agent works on a canvas that a network reaches, until a stopped agent can no longer start again with an old pass",
  },
  {
    id: "only-our-own-page-comes-in",
    group: "access",
    promise: "The local server has no login, so it answers only this computer and its own page",
    alsoIn: ["lab/server.ts"],
  },
  {
    id: "messages-are-checked",
    group: "access",
    promise: "A damaged or oversized message is refused",
    alsoIn: ["lab/server.ts"],
  },
  {
    id: "everybody-gets-a-turn",
    group: "others",
    promise: "Many edits of one person do not hold up the edits of the others",
  },
  {
    id: "nobody-floods-the-canvas",
    group: "others",
    promise: "One author saves only as much as everybody else can follow, and loses nothing",
  },
  {
    id: "a-slow-reader-costs-one-window",
    group: "others",
    promise:
      "A reader that does not confirm what it got costs the server one window and no more. Saved goes ahead of what waits, everybody else goes on, and a silent page is gone after 10 seconds",
  },
  {
    id: "many-readers-cost-little",
    group: "others",
    promise:
      "A message for many readers is encoded once. A drag goes out at once, then only its newest place in each round, and never after its drop. Who saw it also hears its end. One client cannot fill a round",
  },
  {
    id: "loading-leaves-little",
    group: "others",
    promise: "A canvas that was loaded takes the memory of its objects, and not of its long log",
  },
  {
    id: "what-is-gone-is-forgotten",
    group: "others",
    promise:
      "A page that left and a room that ended stay in no memory, except for the newest edits that trapped. The cache counts the cost of each older entry and drops late reads when the last reader leaves. A finished sleep or deferred run leaves no listener, and an answered device request leaves no timer. A stopped checker sends no late reads to its thread",
  },
  {
    id: "the-core-stays-small",
    group: "others",
    promise: "The core that every page downloads stays below its limit",
  },
  {
    id: "a-page-follows-its-canvas",
    group: "builders",
    promise:
      "A page in React renders only what changed, shares one open canvas, and says why it has none",
  },
  {
    id: "a-node-reads-as-written",
    group: "builders",
    promise: "An app reads the same values and pixels of a node that it wrote",
  },
  {
    id: "packages-work-alone",
    group: "builders",
    promise: "Every package works in an empty project, with only what it names",
    alsoIn: [
      "packages/client/package.json",
      "packages/core/package.json",
      "tools/pack/src/pack.ts",
    ],
  },
  {
    id: "two-versions-do-not-mix",
    group: "builders",
    promise: "A core of another version takes no input, and the error names both versions",
  },
  {
    id: "the-core-keeps-its-messages",
    group: "builders",
    promise: "No release and no other package gets the messages between the core and its host",
    alsoIn: [
      "packages/client/tsconfig.json",
      "packages/core/package.json",
      "tools/schema/src/protocol.ts",
    ],
  },
  {
    id: "a-problem-names-its-canvas",
    group: "builders",
    promise: "A problem that the operator hears of names the canvas that has it",
  },
  {
    id: "a-pointer-finds-what-is-under-it",
    group: "truth",
    promise:
      "A pointer finds the place that is painted under it, also right after the drawing is resized",
  },
  {
    id: "resize-a-shape",
    group: "truth",
    promise: "Moving a corner of a box or ellipse keeps the opposite corner in place",
  },
  {
    id: "a-click-moves-nothing",
    group: "truth",
    promise:
      "A click on a stroke, a card or a corner changes nothing when the hand slips, and a drag starts without a jump",
  },
  {
    id: "website-pen",
    group: "truth",
    promise: "The pen keeps the bends between the ends of a stroke",
  },
  {
    id: "the-next-tap-counts",
    group: "truth",
    promise:
      "Beside any drawing, a tap on a control counts after a quick stroke begun with the menus closed",
  },
  {
    id: "one-selection-press",
    group: "truth",
    promise: "Holding a selection shortcut changes the selection only once",
  },
  {
    id: "copy-selection",
    group: "truth",
    promise: "Copies keep the order and position of the selection, shifted together",
  },
  {
    id: "copy-together",
    group: "work",
    promise: "A drawing saves every copy in a selection together or none of them",
    alsoIn: ["apps/www/src/room/device.ts"],
  },
  {
    id: "private-group",
    group: "work",
    promise:
      "After a group move fails, a later edit can still save a stroke that another tab left alone",
    alsoIn: ["apps/www/src/room/device.ts"],
  },
  {
    id: "private-retry",
    group: "work",
    promise: "Retry keeps a move or stroke that was under way when a private save failed",
    alsoIn: ["apps/www/src/room/device.ts"],
  },
  {
    id: "choose-a-change",
    group: "work",
    promise: "The page offers a change you can send and keeps your choice when the list changes",
    alsoIn: ["apps/www/src/drawing/shared.ts"],
  },
  {
    id: "private-history",
    group: "work",
    promise:
      "A private save asks for strict durability, keeps the older history and stops at a damaged stroke. It reuses checks for unchanged ink when reading",
    alsoIn: ["apps/www/src/room/device.ts"],
  },
  {
    id: "pick-a-stroke",
    group: "truth",
    promise:
      "A press picks the ink under it first, then the top stroke within twelve pixels at any zoom",
  },
  {
    id: "return-to-the-drawing",
    group: "work",
    promise: "A full drawing keeps a place through a short disconnect and frees it on goodbye",
    alsoIn: ["apps/www/worker/door.ts", "apps/www/worker/seat.ts"],
  },
  {
    id: "keep-moving-cursors",
    group: "truth",
    promise: "When a page comes back, a cursor that kept moving stays connected",
    alsoIn: ["apps/www/worker/entrance.ts"],
  },
  {
    id: "a-cursor-comes-back",
    group: "truth",
    promise: "A returning cursor replaces its own connection and leaves the other tabs alone",
    alsoIn: [
      "apps/www/src/drawing/shared.ts",
      "apps/www/worker/door.ts",
      "apps/www/worker/entrance.ts",
    ],
  },
  {
    id: "cursors-through-churn",
    group: "truth",
    promise:
      "After a short stall, a page sees the newest cursors and clears those of people who left",
    alsoIn: ["apps/www/worker/presence.ts"],
  },
  {
    id: "website-startup",
    group: "builders",
    promise: "The website comparison flags a two second startup delay",
    alsoIn: ["apps/www/test/website-compare.ts"],
  },
  {
    id: "licenses-fit",
    group: "builders",
    promise: "We ship nothing with a license that we cannot ship",
    alsoIn: ["tools/license-policy.ts"],
  },
  {
    id: "guard-parts",
    group: "builders",
    promise:
      "Together the jobs plant each break once. Each job runs every control and reports every unreadable break",
    alsoIn: ["lab/guard/jobs.ts", "lab/guard/main.ts"],
  },
];

export const theSample = "the-sample-works";

export function mayBreak(promise: string, path: string): boolean {
  const also =
    promise === theSample
      ? ["lab/guard/sample/"]
      : (promises.find(({ id }) => id === promise)?.alsoIn ?? []);

  return (
    shipped.some((pattern) => pattern.test(path)) || also.some((each) => path.startsWith(each))
  );
}
