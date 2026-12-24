const findings = {
  "stored twice": ["no-edit-twice", "every edit is stored at most once"],
  "saved but not stored": ["saved-stays-saved", "an edit that is saved is in the log"],
  "left before it was stored": ["saved-stays-saved", "a server sends only what the log holds"],
  "stored something else": ["saved-stays-saved", "the log holds the edit that the person made"],
  "the log is damaged": ["saved-stays-saved", "every stored entry stays as it is"],
  "refused but stored": ["every-edit-ends", "an edit that is refused is never in the log"],
  "wrong position": ["every-edit-ends", "the answer names the position in the log"],
  "the page forgot an edit": ["every-edit-ends", "the page has an answer for each edit"],
  "gave up on an edit": ["every-edit-ends", "each edit ends as saved or refused"],
  "the device lost an edit": ["every-edit-ends", "the device keeps an edit until its answer"],
  "an end was taken back": ["every-edit-ends", "an edit that has ended is never open again"],
  "a deleted id came back": [
    "deleted-stays-deleted",
    "the id of a deleted card is never used again",
  ],
  "stored a wrong edit": ["wrong-edits-change-nothing", "an edit that breaks a rule is not stored"],
  "never ended": ["every-edit-ends", "each edit ends after the bad day"],
  "never live again": ["same-canvas", "each page is live after the bad day"],
  "canvases differ": ["same-canvas", "each page shows what the log gives"],
  "went back": ["same-canvas", "a page never goes back to something older"],
  "shows what is not stored": [
    "a-guess-stays-a-guess",
    "a page shows only stored work and its own open edits",
  ],
} as const;

export type What = keyof typeof findings;

export type PromiseId = (typeof findings)[What][0];

export const promiseOf = (name: string): PromiseId | undefined =>
  Object.values(findings)
    .map(([promise]) => promise)
    .find((promise) => promise === name);

export type Broken = {
  readonly tag: "broken";
  readonly promise: PromiseId;
  readonly what: What;
  readonly expected: string;
  readonly seen: string;
};

/** Every way in which a story can go wrong. Only `broken` is a verdict of the judge. */
export type Trouble =
  | Broken
  | { readonly tag: "misused"; readonly seen: string }
  | { readonly tag: "crashed"; readonly seen: string }
  | { readonly tag: "timed out"; readonly seen: string };

export const exitCodes = {
  kept: 0,
  /** Not 1, because Node ends with 1 when a script crashes. */
  broken: 20,
  "could not run": 2,
  crashed: 3,
  "timed out": 4,
  misused: 5,
  /** The stories are good, but the run is not complete: a case never occurred. */
  incomplete: 6,
} as const;

export function broken(what: What, seen: string): Broken {
  const [promise, expected] = findings[what];

  return { tag: "broken", promise, what, expected, seen };
}

/** Two troubles of the same kind have the same name. */
export const kindOf = (trouble: Trouble): string =>
  trouble.tag === "broken" ? trouble.what : trouble.tag;

export const tellTrouble = (trouble: Trouble): string =>
  trouble.tag === "broken"
    ? `Broken promise ${trouble.promise}: ${trouble.what}\n  Expected: ${trouble.expected}\n  Seen: ${trouble.seen}`
    : `No verdict, ${trouble.tag}\n  Seen: ${trouble.seen}`;

/** A broken promise counts more than a run that did not get to a verdict. */
export function codeOf(troubles: ReadonlyArray<Trouble>): number {
  const tags = new Set(troubles.map(({ tag }) => tag));

  for (const tag of ["broken", "misused", "crashed", "timed out"] as const) {
    if (tags.has(tag)) {
      return exitCodes[tag];
    }
  }

  return exitCodes.kept;
}
