const findings = {
  "retry before lookup": [
    "every-edit-ends",
    "a closed tab's unsent edit waits for an absence on this connection (E12)",
  ],
  "stored twice": ["no-edit-twice", "every edit is stored at most once"],
  "one id for two entries": ["no-edit-twice", "no two entries have the same edit id (E3)"],
  "stored without its id": [
    "no-edit-twice",
    "the log keeps the id, the position and the digest of each edit with its entry",
  ],
  "tried to store it again": [
    "no-edit-twice",
    "a server never sends an edit that the log or the same batch already has",
  ],
  "says that it is not in the log": [
    "no-edit-twice",
    "a server says so only when the log has no such edit up to that position",
  ],
  "saved but not stored": ["saved-stays-saved", "an edit that is saved is in the log"],
  "left before it was stored": ["saved-stays-saved", "a server sends only what the log holds"],
  "saved for another edit": ["saved-stays-saved", '"saved" is about the edit in the log'],
  "stored something else": ["saved-stays-saved", "the log holds the edit that the person made"],
  "the time went back": ["saved-stays-saved", "no entry is older than the one before it"],
  "the log is damaged": ["saved-stays-saved", "every stored entry stays as it is"],
  "refused but stored": ["every-edit-ends", "an edit that is refused is never in the log"],
  "wrong position": ["every-edit-ends", "the answer names the position in the log"],
  "the page forgot an edit": [
    "every-edit-ends",
    "an edit is on the list until it is settled and seen",
  ],
  "gave up on an edit": ["every-edit-ends", "each edit ends as saved or refused"],
  "the device lost an edit": ["every-edit-ends", "the device keeps an edit until its answer"],
  "an end changed": ["every-edit-ends", "an edit that has ended keeps its end"],
  "an answer that nobody gave": ["every-edit-ends", "the page says what the server said"],
  "two answers for one edit": ["every-edit-ends", "the list has each edit of the person once"],
  "refused a good edit": ["every-edit-ends", "a refusal is true"],
  "refused without asking": [
    "every-edit-ends",
    "a server refuses only after the journal says that its claim still holds (J8)",
  ],
  "the device holds another edit": [
    "every-edit-ends",
    "the device holds exactly what the person asked for",
  ],
  "the device holds an edit twice": [
    "no-edit-twice",
    "the device holds each edit in one place, and never beside the one that took its place",
  ],
  "sent without the person": [
    "every-edit-ends",
    "an edit that a closed tab never sent waits for the person",
  ],
  "sent out of order": [
    "every-edit-ends",
    "a page sends its open edits in their own order, and only a stop goes before them",
  ],
  "an undo went first": [
    "every-edit-ends",
    "an undo is stored after what the person changed before it (E14)",
  ],
  "sent too soon after a trap": [
    "every-edit-ends",
    "a client whose edit trapped sends nothing for a minute (R3)",
  ],
  "names an open edit as done": [
    "every-edit-ends",
    "a page names no number as done that its device may still send",
  ],
  "names an ended edit as open": [
    "every-edit-ends",
    "a page names the oldest edit that its device may still send",
  ],
  "one number for two edits": ["every-edit-ends", "a number belongs to one edit"],
  "a saved edit stays on the device": [
    "every-edit-ends",
    "the record of a closed tab goes when all its edits have ended",
  ],
  "a choice was lost": ["every-edit-ends", "an edit that the person settled stays away"],
  "sent before the device had it": [
    "every-edit-ends",
    "the device holds an edit as sent before it is sent",
  ],
  "told before the device had it": [
    "every-edit-ends",
    "a person hears an end after the device has it",
  ],
  "live without a core": ["every-edit-ends", "a page whose core stopped gets a new one"],
  "saved before its entry": [
    "same-canvas",
    "the entry of an edit leaves before its answer, unless the reader has to confirm something first",
  ],
  "sent after it closed": [
    "no-claim-no-sending",
    "a server that gave up its claim sends nothing more",
  ],
  "spoke about the canvas of another server": [
    "no-claim-no-sending",
    "a server whose canvas another one has says nothing more about it (O3)",
  ],
  "refused before its entry": [
    "same-canvas",
    "the entries that a refusal is about leave before it",
  ],
  "an old server wrote": ["old-server-writes-nothing", "only the newest claim can write"],
  "turned the newest server away": ["every-edit-ends", "the journal takes the newest claim (O1)"],
  "a deleted id came back": [
    "deleted-stays-deleted",
    "the id of a deleted card is never used again",
  ],
  "stored a wrong edit": ["wrong-edits-change-nothing", "an edit that breaks a rule is not stored"],
  "never ended": ["every-edit-ends", "each edit ends after the bad day"],
  "never live again": [
    "same-canvas",
    "a page is live soon after its server and its network are well",
  ],
  "welcomed to an older canvas": [
    "same-canvas",
    "a welcome names every entry that its server knows",
  ],
  "asks for the wrong entries": [
    "same-canvas",
    "a page asks for what follows the entries that it has",
  ],
  "wrong about its core": [
    "same-canvas",
    "a page says that it gets no core after five failures in a row, and never before",
  ],
  "canvases differ": ["same-canvas", "each page shows what the log gives"],
  "went back": ["same-canvas", "a page never goes back to something older"],
  "shows a wrong canvas": [
    "same-canvas",
    "a page shows stored work with its own open edits on top",
  ],
  "a change was not announced": ["same-canvas", "the page is told about each new picture"],
  "hears of other changes": [
    "same-canvas",
    "the page is told exactly which objects changed, appeared and went",
  ],
  "wrong run list": [
    "undo-keeps-later-work",
    "the page lists each run and what its undo kept, as the log gives it",
  ],
  "changed in place": ["same-canvas", "an object that changes is a new value"],
  "reads everything again": ["same-canvas", "only the first answer of a core has the whole canvas"],
  "changed a card in a hand": [
    "a-hand-keeps-its-card",
    "no agent and no undo changes a card while a person can count on the hold of it",
  ],
  "wrong holds at group opening": [
    "a-hand-keeps-its-card",
    "the core gets exactly the holds at the start of the group (H1)",
  ],
  "refused for no hold": [
    "a-hand-keeps-its-card",
    "an agent hears held only while somebody can hold the card (H8, H9)",
  ],
  "granted what nobody asked for": [
    "a-hand-keeps-its-card",
    "a grant answers a question on this connection, and is no longer than a hold (H4)",
  ],
  "a hold waited too long": [
    "a-hand-keeps-its-card",
    "a hold that waits goes before the next group (H12), and comes when everything is well",
  ],
  "shows what is not stored": [
    "a-guess-stays-a-guess",
    "a page shows only stored work and its own open edits",
  ],
  "wrote after removal": [
    "removed-means-out",
    "no entry after removal belongs to a removed person or their agents (S4, S9, S16)",
  ],
  "removal entry is wrong": [
    "removed-means-out",
    "a stored removal has no writer and names the person, runs and request id",
  ],
  "content after removal": [
    "removed-means-out",
    "no canvas content is sent to a removed person or their agents after removal is stored (S4, W7)",
  ],
  "removed person lost an edit": [
    "removed-means-out",
    "an edit that is not saved stays on the device of a removed person (S5, E5)",
  ],
  "removed page stayed connected": [
    "removed-means-out",
    "a removed person's connection closes after the truth about their open edits (S5)",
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
  /** Whom it happened to. */
  readonly tab?: number | undefined;
  /** What it is about, such as "missing: place of card 2". */
  readonly about?: string | undefined;
};

export type Where = Pick<Broken, "tab" | "about">;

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
  /** No promise broke, but the run proves nothing: a case never occurred, or it only noted a crash. */
  incomplete: 6,
} as const;

export function broken(what: What, seen: string, where: Where = {}): Broken {
  const [promise, expected] = findings[what];

  return { tag: "broken", promise, what, expected, seen, ...where };
}

/** Two troubles with the same name are one failure, also after the story got smaller. */
export const nameOfTrouble = (trouble: Trouble): string =>
  trouble.tag === "broken"
    ? [trouble.what, trouble.tab ?? "", trouble.about ?? ""].join(" | ")
    : `${trouble.tag} | ${trouble.seen.replaceAll(/\d+/gu, "#")}`;

/** Troubles that a person reads as one group. */
export const kindOf = (trouble: Trouble): string =>
  trouble.tag === "broken"
    ? [trouble.what, ...(/^(?:missing|extra|changed)(?=:)/u.exec(trouble.about ?? "") ?? [])].join(
        ", ",
      )
    : trouble.tag;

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
