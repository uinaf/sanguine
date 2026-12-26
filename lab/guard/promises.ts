export type Promised = {
  id: string;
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
    promise: "A saved edit is never lost",
    alsoIn: ["lab/page/board.ts", "lab/page/page.ts", "lab/storage.ts"],
  },
  {
    id: "no-edit-twice",
    promise: "No edit happens twice",
  },
  {
    id: "every-edit-ends",
    promise: "Every edit ends as saved or refused, or as unknown after a restore, and that is true",
    alsoIn: ["lab/budget.ts", "lab/page/page.ts", "lab/page/pause.ts"],
  },
  {
    id: "a-change-names-who-made-it",
    promise:
      "A saved change names who made it: the person, or the agent with its run and its person",
    alsoIn: ["lab/server.ts"],
  },
  {
    id: "an-agent-sees-before-it-writes",
    promise: "An agent never overwrites a value that somebody else wrote and it has not seen",
  },
  {
    id: "an-agent-waits-to-be-asked",
    promise:
      "An agent begins only when a person of this site asks it, also after a kill, and says when it did nothing",
    alsoIn: ["lab/agent.ts", "lab/page/board.ts", "lab/server.ts"],
  },
  {
    id: "wrong-edits-change-nothing",
    promise: "An edit that breaks a rule or a limit is refused, and changes nothing",
  },
  {
    id: "old-server-writes-nothing",
    promise: "A late write from an old server is refused",
  },
  {
    id: "a-client-id-has-one-owner",
    promise: "Nobody takes the connection of another person",
  },
  {
    id: "no-claim-no-sending",
    promise: "A server whose claim ran out sends no more changes",
  },
  {
    id: "stop-is-final",
    promise: "After Stop, nothing more from the run is saved",
  },
  {
    id: "a-stop-reaches-the-agent",
    promise: "After Stop or undo, the agent stops its work",
  },
  {
    id: "undo-keeps-later-work",
    promise: "Undo keeps later work and lists it",
  },
  {
    id: "undo-waits-its-turn",
    promise:
      "An undo sees all that its run changed until then, and never overtakes an earlier change of the same person on that page",
  },
  {
    id: "one-click-counts",
    promise: "A second click on Undo or Stop makes no second edit",
  },
  {
    id: "a-restore-ends-every-run",
    promise:
      "After a restore, every page shows the restored canvas. No older run goes on, and its work never counts for another run",
  },
  {
    id: "a-pass-that-is-over-counts-no-more",
    promise: "When a pass is over, its page hears and saves nothing more, and loses no work",
  },
  {
    id: "everybody-gets-a-turn",
    promise: "Many edits of one person do not hold up the edits of the others",
  },
  {
    id: "nobody-floods-the-canvas",
    promise: "One author saves only as much as everybody else can follow, and loses nothing",
  },
  {
    id: "same-canvas",
    promise: "Everyone sees the same canvas",
    alsoIn: ["lab/page/page.ts"],
  },
  {
    id: "bad-log-is-refused",
    promise: "A stored log that does not fit is refused, and nothing of it is loaded",
  },
  {
    id: "a-snapshot-is-checked-first",
    promise:
      "A canvas opens only from a snapshot that was checked, and never empty because one is damaged",
  },
  {
    id: "a-broken-log-can-be-read",
    promise:
      "A canvas with an entry that stops the core can still be read, and says that it saves nothing",
  },
  {
    id: "a-revision-never-changes",
    promise: "A revision never changes, and its name never finds another one",
  },
  {
    id: "files-leave-room",
    promise:
      "The files of artifacts stay within the limit of their canvas, and leave the space that edits need",
  },
  {
    id: "a-guess-stays-a-guess",
    promise: "What a screen shows before the answer never becomes a saved fact",
  },
  {
    id: "deleted-stays-deleted",
    promise: "The id of a deleted object is never used again",
  },
  {
    id: "a-card-keeps-its-group",
    promise: "No object is left without the one in which it lies, and none lies in itself",
  },
  {
    id: "packages-work-alone",
    promise: "Every package works in an empty project, with only what it names",
    alsoIn: [
      "packages/client/package.json",
      "packages/core/package.json",
      "tools/pack/src/pack.ts",
    ],
  },
  {
    id: "a-node-reads-as-written",
    promise: "An app reads the same values and pixels of a node that it wrote",
  },
  {
    id: "only-our-own-page-comes-in",
    promise: "The local server has no login, so it answers only this computer and its own page",
    alsoIn: ["lab/server.ts"],
  },
  {
    id: "an-empty-list-is-true",
    promise:
      "A canvas says when it has loaded, also to an app that never waits for it, and counts what it leaves out",
  },
  {
    id: "an-old-page-says-so",
    promise: "A page that is too old for its server says so and stops trying",
  },
  {
    id: "a-page-follows-its-canvas",
    promise:
      "A page in React renders only what changed, shares one open canvas, and says why it has none",
  },
  {
    id: "two-versions-do-not-mix",
    promise: "A core of another version takes no input, and the error names both versions",
  },
  {
    id: "the-core-keeps-its-messages",
    promise: "No release and no other package gets the messages between the core and its host",
    alsoIn: [
      "packages/client/tsconfig.json",
      "packages/core/package.json",
      "tools/schema/src/protocol.ts",
    ],
  },
  {
    id: "messages-are-checked",
    promise: "A damaged or oversized message is refused",
    alsoIn: ["lab/server.ts"],
  },
  {
    id: "the-core-stays-small",
    promise: "The core that every page downloads stays below its limit",
  },
  {
    id: "what-is-gone-is-forgotten",
    promise:
      "A page that left and a room that ended stay in no memory, except for the newest edits that trapped. A sleep that is over leaves no listener on the signal of its page, connection or room",
  },
  {
    id: "a-trap-holds-back-its-sender",
    promise:
      "After an edit stopped the core, the other edits of its sender wait for a minute. Everybody else goes on, and no edit is lost",
  },
  {
    id: "many-readers-cost-little",
    promise:
      "A message for many readers is encoded once. A drag goes out at once, then only its newest place in each round, and never after its drop. Who saw it also hears its end. One client cannot fill a round",
  },
  {
    id: "a-stranger-opens-nothing",
    promise:
      "Nobody makes the server open or load a canvas without a good pass. A stranger costs it one check of a signature",
  },
  {
    id: "a-hand-keeps-its-card",
    promise:
      "No agent takes a card out of your hand. When you let go or your connection ends, the card is free only after your last edits are decided",
  },
  {
    id: "only-the-sent-edit-is-stored",
    promise:
      "A room stores an entry only when its changes are those of the edit that it received. Until then the edit stays not saved, and three people with such an edit close the canvas",
  },
  {
    id: "a-slow-reader-costs-one-window",
    promise:
      "A reader that does not confirm what it got costs the server one window and no more. Saved goes ahead of what waits, everybody else goes on, and a silent page is gone after 10 seconds",
  },
  {
    id: "loading-leaves-little",
    promise: "A canvas that was loaded takes the memory of its objects, and not of its long log",
  },
  {
    id: "a-problem-names-its-canvas",
    promise: "A problem that the operator hears of names the canvas that has it",
  },
  {
    id: "an-agent-stays-below-its-person",
    promise: "A pass never gives an agent more permissions than its person",
  },
  {
    id: "licenses-fit",
    promise: "We ship nothing with a license that we cannot ship",
    alsoIn: ["tools/license-policy.ts"],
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
