/**
 * The calls of section 1 of `docs/rules.md`. The rules say what each answer means.
 *
 * A canvas id, a log, a history id, a batch id and the name of a snapshot are names. A name has at most 512 bytes, no half of
 * a surrogate pair and no U+0000. Every call throws an error on another one, before it asks the
 * database, and never answers `failed`. `withNames` does this for an adapter. Two names are the same
 * only when all their bytes are the same.
 */
export interface Journal {
  readonly commit: (batch: Batch) => Promise<Answer>;
  readonly read: (from: Place, after: number) => Promise<Reading>;
  /**
   * Asks which of these edits this log has. The answers have the order of the question, one for each
   * id, also when it stands there twice. `undefined` means that the log does not have the edit.
   *
   * - `head` is the head of the log. When it is lower than one that the caller knows, the answer came
   *   from an older copy of the database, and the caller asks again.
   * - `start` is the position where the log begins. It is the head and one more when no entry is there.
   *   An edit that the log does not have may still have been saved, if it can be from before that
   *   start: exactly when `madeAt < start - 1`.
   * - It stores nothing. With a fence, it should not wait for a commit or hold one up. In SQLite that
   *   needs WAL. Without a fence, it may wait until a copy of the database has what it shows (J12).
   * - It finds every edit from the start of the log on. It may also find an older one.
   * - In the log of an artifact, it never forgets an edit while that log exists.
   * - The history id is checked first. If it is not the present one, the answer is `restored`, also
   *   for a question without an edit. The fence of an owner is checked second, as in `read`.
   * - The history id, the fence, `head`, `start` and all answers come from one moment, so nothing is
   *   answered partly from before a commit or a restore.
   * - It throws an error when nobody has claimed the canvas, and when the store does not answer.
   *   Neither ever looks like "the log does not have it". The journal can be used after it.
   */
  readonly find: (from: Place, ids: ReadonlyArray<EditId>) => Promise<Finding>;
  /**
   * Asks if the claim still holds, and changes nothing that another call can see (J8). No answer
   * proves nothing. `held` also comes for a claim that ran out, as long as nobody took it.
   *
   * An adapter whose database can answer from an old primary must write here, because only a write
   * needs the copies of the database.
   */
  readonly renew: (owner: Owner) => Promise<"held" | "lost">;
}

/** A journal whose claims run out, so that several servers can share it (O2, O9). */
export interface ClaimingJournal extends Journal {
  /**
   * Asks for the canvas (O9). `held` changes nothing.
   *
   * `attempt` is a random id. The caller asks again with the same one when no answer came or an
   * error, and with a new one after an answer. When the claim of this attempt is still the newest,
   * the answer is that claim again, and it is extended (O11).
   */
  readonly claim: (
    canvas: string,
    address: string,
    attempt: string,
    why?: Why,
  ) => Promise<({ tag: "claimed" } & Claim) | Held>;
  /**
   * Extends the claim of each of these canvases, at most `mostOwners`. The answers have the order of
   * the question. An error proves nothing.
   *
   * - `held`: it lasts 5 seconds from now, also when it had run out and nobody took it.
   * - `lost`: there is a newer fence, another history or no such canvas.
   * - `busy`: another call works on this canvas, and nothing was extended. An adapter that locks each
   *   canvas alone answers this and does not wait, so one canvas that hangs does not cost the others
   *   their claims. SQLite locks the whole file, and waits for it as for every write.
   */
  readonly extend: (owners: ReadonlyArray<Owner>) => Promise<ReadonlyArray<Extension>>;
  /**
   * Ends this claim, so that the next server need not wait. It raises the fence, so nothing that is
   * still on its way counts any more. An owner that is not the newest changes nothing. With `isFree`
   * the owner says that no person can still count on a hold, so the next `claim` hears `wasFree` (H5).
   */
  readonly giveBack: (owner: Owner, isFree: boolean) => Promise<void>;
}

/** Whom a client id belongs to: a person, or an agent of a person in any of its runs. */
export type ClientOwner = {
  readonly id: string;
  readonly agent?: { readonly personId: string } | undefined;
};

/**
 * The client ids that the servers gave out (E1), in the database of the journal. Open the journal
 * first, because it creates the tables.
 */
export interface ClientIds {
  /** Stores a new id. It throws an error when this canvas already has it. */
  readonly remember: (canvas: string, client: string, owner: ClientOwner) => Promise<void>;
  /** Whether a server gave this id to this owner. An id of somebody else is as unknown as any other. */
  readonly knows: (canvas: string, client: string, owner: ClientOwner) => Promise<boolean>;
}

export type Extension = "held" | "lost" | "busy";

/**
 * Why a server asks while another claim lives. `stop` is for a Stop and for a removal, and the
 * server gives it also when no claim lives (O10).
 */
export type Why = { tag: "again"; owner: Owner } | { tag: "no_owner_there" } | { tag: "stop" };

/**
 * The address and the attempt of the claim that lives, and the time until it runs out. Both are
 * empty and no time is left when nobody owns the canvas, but the attempt of the caller is over.
 */
export type Held = { tag: "held"; address: string; attempt: string; leftMs: number };

/**
 * A history id that the canvas had before. `backTo` is the head of the canvas right after the
 * restore that replaced this history.
 */
export type Restore = { history: string; backTo: number };

/** `earlier` has one for each history id that the canvas had before this one, oldest first. */
export type Claim = {
  history: string;
  fence: number;
  head: number;
  earlier: ReadonlyArray<Restore>;
  /**
   * True when no person can still count on a hold from before this claim: the canvas is new, or its
   * last owner gave it back as free. False when it gave it back in another way, when a claim ran out, was taken or was ended by a restore, and in every answer to a
   * repeated question, because the journal does not remember what was there before (H5).
   */
  wasFree: boolean;
};

/**
 * What an edit gets when a person makes it, and keeps on every try: the position in the log that
 * the page had then, and 16 random bytes. Only both together name an edit.
 *
 * The position may be 0 for any edit of any log, and for all of them. The save of an artifact always
 * has 0, and its bytes come from a hash of its author and its save id.
 */
export type EditId = { madeAt: number; random: Uint8Array };

export type Known = { position: number; digest: Uint8Array };

export type Finding =
  | { tag: "found"; head: number; start: number; edits: ReadonlyArray<Known | undefined> }
  | Elsewhere;

export type Owner = { canvas: string; history: string; fence: number };

/**
 * `log` is empty for the canvas, or the id of an artifact. Only an owner gives a fence. Without one,
 * the fence is not checked.
 */
export type Place = { canvas: string; log: string; history: string; fence?: number };

/**
 * The database is not where the caller believes. `earlier` has every history that the canvas had
 * before this one, oldest first. A reader that does not find its own there has asked an older copy
 * of the database. It keeps its position and reads again (J11).
 */
export type Elsewhere =
  | { tag: "restored"; history: string; earlier: ReadonlyArray<string> }
  | { tag: "other_fence"; fence: number };

export type Batch = Owner & {
  log: string;
  expectedHead: number;
  batchId: string;
  entries: ReadonlyArray<Uint8Array>;
  /**
   * The edits among these entries, each with the position that its entry gets. The caller answers
   * for the position.
   *
   * - They are stored in the same transaction as the entries: all of both, or nothing. An edit that
   *   is alone in its batch counts too, and an entry without an edit needs none.
   * - No edit is stored twice in a log. If the log already has one of them, or one stands twice in
   *   this batch, nothing of the batch is stored, and the answer is `known`. It is never `failed`,
   *   because a caller sends a failed batch again, and that never helps here.
   * - The same batch again still answers `stored`, and stores nothing.
   */
  edits?: ReadonlyArray<EditId & Known>;
};

/**
 * The first line that is true gives the answer: `fenced`, `stored` for the last stored batch,
 * `conflict`, `known`. So `known` says that the claim held and that the head was right.
 *
 * `known` has one place for each edit of the batch, in its order. An edit that only stands twice in
 * the batch, and not in the log, has `undefined` there.
 *
 * An adapter says `too_large` only when a smaller batch could be stored.
 *
 * `full` says that the storage has no space left. It changes nothing for the batch: after `failed` it is
 * not stored, and after `unknown` nobody knows, as without a reason. SQLite says it mostly with `unknown`,
 * because it writes when it commits.
 */
export type Answer =
  | { tag: "stored"; head: number }
  | { tag: "fenced"; fence: number }
  | { tag: "conflict"; head: number }
  | { tag: "known"; edits: ReadonlyArray<Known | undefined> }
  | { tag: "failed"; reason: "unavailable" | "too_large" | "full" }
  | { tag: "unknown"; reason?: "full" };

/** While the last position is below `head`, the caller reads on from there. */
export type Reading =
  | { tag: "entries"; head: number; entries: Array<{ position: number; entry: Uint8Array }> }
  | { tag: "starts_at"; position: number }
  | Elsewhere;

/**
 * The snapshots of a canvas: P2, P7 and P8 of `docs/rules.md`. No room opens from one yet (#41).
 *
 * A snapshot has a name that nobody has used before, and parts with the numbers from 0 on. Give it
 * each part as `packPart` of `@sanguine.build/proto/v1/pack` made it. The journal never looks into a
 * part. It keeps a digest of these bytes, so that it finds a damaged one.
 *
 * Every step can be sent again when its answer is lost. It says `done` and changes nothing, as long as
 * no later step has come in between.
 * Every call that takes an `Owner` checks the history id and the fence first, in the same transaction.
 * After `not_now` nothing has changed.
 */
export interface Snapshots {
  /**
   * `not_now` while another snapshot waits for its check, after two wrong ones in a row, for a name
   * that still has parts, and at a position without an entry in the log or not above the newest checked
   * snapshot. It gives up every other snapshot that is still being written.
   */
  readonly beginSnapshot: (owner: Owner, name: string, position: number) => Promise<Done>;
  /**
   * `not_now` when this snapshot is not being written any more. It needs no fence, because nobody
   * reads the part before the snapshot is published.
   */
  readonly writePart: (part: SnapshotPart & { bytes: Uint8Array }) => Promise<Done>;
  /** `not_now` unless exactly `parts` parts are there. */
  readonly publishSnapshot: (owner: Owner, name: string, parts: number) => Promise<Done>;
  /** Also removes the wrong snapshots before a good one. `not_now` when it does not wait for a check. */
  readonly storeVerdict: (owner: Owner, name: string, isGood: boolean) => Promise<Done>;
  /**
   * - `damaged`: the owner has seen that it is. `not_now` for a wrong one. Also for a checked one when
   *   the log does not start at entry 1 any more and no other checked one could open the canvas.
   * - `replaced`: `not_now` unless two newer ones are checked. The owner has just read both.
   *
   * From then on nobody finds it. Its parts go with `deleteLeftover`.
   */
  readonly removeSnapshot: (
    owner: Owner,
    name: string,
    why: "damaged" | "replaced",
  ) => Promise<Done>;
  /**
   * The operator has looked at these wrong snapshots, and allows the next one (P2). They go away, so
   * keep a copy of what you still need. It takes no fence, because the operator owns nothing. No
   * name is used twice, so a late or doubled call never allows more than what the operator saw.
   *
   * It does nothing for a name that is gone. `not_now` under another history id, and when one of them is there and is not wrong.
   */
  readonly allowSnapshots: (
    place: Pick<Owner, "canvas" | "history">,
    wrong: ReadonlyArray<string>,
  ) => Promise<Exclude<Done, { tag: "fenced" }>>;
  /** Deletes one part that nobody can read any more. Its owner does something else between two. */
  readonly deleteLeftover: (canvas: string) => Promise<Deleted>;
  /** All that were published, the newest first. The checks and the errors are those of `find`. */
  readonly listSnapshots: (from: SnapshotPlace) => Promise<SnapshotList>;
  /**
   * `gone` means that the list does not have this snapshot any more: begin again with the newest one.
   * `damaged` means that it is in the list, and this part is missing or is not what was written. It
   * throws an error for a number that this snapshot never had.
   */
  readonly readPart: (from: SnapshotPlace, name: string, number: number) => Promise<PartReading>;
}

export type SnapshotPart = { canvas: string; name: string; number: number };

export type SnapshotPlace = Omit<Place, "log">;

/** The answers that `commit` has too mean the same here. */
export type Done =
  | { tag: "done" }
  | { tag: "not_now" }
  | Extract<Answer, { tag: "fenced" | "failed" | "unknown" }>;

export type Deleted =
  | { tag: "deleted" | "nothing_left" }
  | Extract<Answer, { tag: "failed" | "unknown" }>;

export type Snapshot = {
  name: string;
  position: number;
  state: "stored" | "checked" | "wrong";
  parts: number;
};

/** `head` and `start` are those of the log of the canvas, from the same moment. */
export type SnapshotList =
  | { tag: "snapshots"; head: number; start: number; snapshots: ReadonlyArray<Snapshot> }
  | Elsewhere;

export type PartReading =
  | { tag: "part"; bytes: Uint8Array }
  | { tag: "damaged" }
  | { tag: "gone" }
  | Elsewhere;
