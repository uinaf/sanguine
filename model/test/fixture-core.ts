import type { Core } from "../src/core.ts";
import {
  decodeCoreInput,
  decodeEntry,
  DropReason,
  encodeCoreOutput,
  encodeEntry,
  Fault,
  maxSize,
  RefusalReason,
  StateCopy,
} from "../src/messages.ts";
import type {
  Answer,
  Author,
  Change,
  ClientRecord,
  CoreInput,
  CoreInputKind,
  CoreOutputKind,
  Create,
  Delete,
  Entry,
  Field,
  Move,
  Place,
  Proposal,
  ReadChanges,
  SetField,
  SetOrder,
  SetPoint,
  SettledNumber,
  StoredChange,
  Value,
} from "../src/messages.ts";
import { isBytes } from "../src/values.ts";
import type { Part } from "../src/values.ts";
import {
  FixtureChanges,
  FixtureKnown,
  changesOfEntries,
  isWrongChange,
} from "./fixture-changes.ts";
import type { WrongChange } from "./fixture-changes.ts";
import {
  authorLast,
  isWrongFrame,
  Names,
  numbersIn,
  PageWriter,
  sameAuthor,
} from "./fixture-frame.ts";
import type { OwnField, OwnObject, WrongFrame } from "./fixture-frame.ts";
import {
  childrenOf,
  compared,
  isWrongTree,
  keyOf,
  listedOf,
  movedTo,
  put,
  take,
  TreeRules,
} from "./fixture-tree.ts";
import type { Held, Scene, Tree, WrongTree } from "./fixture-tree.ts";
import { changeAt, parse, write } from "./tree.ts";

/** Each one breaks one promise of SPEC.md. The comment says what the core then does. */
export const wrongAnswers = {
  one_value: "stores 128 as 129",
  resend_saved_twice: "does not know a number that it has saved",
  digest_ends_only: "compares only the last two bytes of a digest",
  digest_ignored: "gives the first answer also to another digest",
  highest_number_only: "treats every number below the highest one as settled",
  forgotten_is_refused: "refuses a forgotten number",
  floor_not_capped: "takes an oldest open number above the edit's own number",
  reused_raises_floor: "raises the floor for a reused number",
  refusal_leaves_early: "sends refusals before the batch is stored",
  forget_keeps_decided: "does not take the decided copy back when it forgets a group",
  confirmed_too_early: "confirms the group before it is stored",
  shared_between_cores: "refuses ids that another core has deleted",
  full_object_stays: "refuses to delete an object near the limit",
  drop_keeps_group: "keeps the decided copy after a drop",
  drop_not_remembered: "forgets the refusals of a batch that was too large",
  late_head_accepted: "confirms the open group for any head",
  full_entry_not_loaded: "refuses to load an entry that is exactly at the limit",
  limits_not_loaded: "loads an entry that is above a limit",
  load_limit_off_by_one: "loads an entry that is 1 above the limit",
  unknown_part_ignored: "decides although the input has an unknown field outside the edit",
  unknown_field_copied: "writes the unknown field of a loaded entry into the next new one",
  unknown_field_passed_on: "sends stored entries out with an unknown field",
  empty_decide_released: "answers an empty group with an empty release",
  deleted_id_returns: "lets a deleted id come back",
  half_an_edit: "keeps the first changes of a refused edit",
  same_value_skipped: "keeps the old writer when the value is the same",
  replaced_from_start: "stores the value from before the edit as replaced",
  nothing_removes_field: "drops a field that is set to nothing",
  javascript_order: "sorts objects the way JavaScript does",
  characters_not_bytes: "counts characters in the size of an object",
  entry_limit_off_by_one: "refuses an entry that is exactly at the limit",
  thousand_changes_refused: "refuses an edit with 1,000 changes",
  size_before_changes: "looks at the entry size before all changes are checked",
  unknown_kept: "saves an edit with an unknown field",
  entry_not_checked: "does not compare the replaced value of a loaded entry",
  entry_writer_not_checked: "does not compare the writers in a loaded entry",
  names_have_no_size: "leaves the names out of the size of a write",
  half_a_load: "keeps the good entries of a load that has a bad one",
  bad_entry_first: "looks at the entries before the position",
  preview_settles: "settles the refusals of a preview",
  preview_stacks: "starts a preview from the preview before it",
  empty_load_keeps_preview: "keeps the preview after a load without entries",
  read_ends_preview: "ends the preview when another copy is read",
  interrupted_read_goes_on: "gives the next page after another input",
  settled_numbers_cut: "lists only 256 settled numbers of a client",
  client_twice_on_page: "gives one client in two records on one page",
  floor_lost_on_split: "gives floor 1 on a page when the client goes on on the next one",
  unknown_field_sent: "gives every output an unknown field",
  reading_not_restarted: "goes on with the reading before when page 0 is asked again",
  first_page_alone_skips: "leaves the objects out when only the first page is read",
  first_page_alone_empty: "gives an empty page when only the first page is read",
  page_never_ends: "gives the first page again and always says more",
  page_repeats_object: "gives the last object of a page again on the next one",
  decide_keeps_reading: "gives the next page after decide",
  preview_keeps_reading: "gives the next page after preview",
  load_keeps_reading: "gives the next page after load",
  stored_keeps_reading: "gives the next page after stored",
  dropped_keeps_reading: "gives the next page after dropped",
  undecodable_keeps_reading: "gives the next page after bytes that end too early",
  wrong_page_keeps_reading: "gives the next page after a page that did not follow",
  same_page_twice: "gives the last page again when it is asked again",
  deleted_id_lost: "leaves out a deleted id at the end of a page",
  late_name_not_checked: "does not compare the field names of a deleted object in a loaded entry",
  added_field_not_checked: "takes a deleted object with one field too many in a loaded entry",
  late_value_not_checked: "compares only the first value of a deleted object in a loaded entry",
  new_name_has_no_size: "leaves the name of a new field out of the size of an object",
  loaded_id_returns: "lets an id come back when its delete was loaded",
  deleted_id_loaded: "loads an entry that creates a deleted id",
  unknown_before_no_changes: "refuses an empty edit for its unknown field",
} as const;

export type WrongAnswer = keyof typeof wrongAnswers;

export const isWrongAnswer = (name: string): name is WrongAnswer => name in wrongAnswers;

interface Settled {
  digest: Uint8Array;
  outcome: SettledNumber["outcome"];
}

interface FixtureClient {
  floor: number;
  settled: Map<number, Settled>;
}

interface Sheet extends Tree {
  head: number;
  time: number;
  clients: Map<string, FixtureClient>;
}

interface Group {
  savedAt: number;
  proposals: ReadonlyArray<Proposal>;
  answers: Array<Answer>;
  entries: Array<Uint8Array>;
}

interface Refusal {
  readonly refusal: number;
}

interface Lists {
  objects: ReadonlyArray<OwnObject>;
  ids: ReadonlyArray<string>;
  records: ReadonlyArray<ClientRecord>;
}

interface Decided {
  readonly entries: Array<Uint8Array>;
  readonly savedAt: number;
}

interface Sized {
  readonly type: string;
  readonly fields: ReadonlyArray<Field>;
  readonly place: Place;
}

type Wrong = WrongAnswer | WrongChange | WrongFrame | WrongTree;

const partsInAPage = 3;
const deletedIn = new WeakMap<object, Set<string>>();

class FixtureCore implements Core {
  readonly #wrong: Wrong | undefined;
  readonly #changes: FixtureChanges;
  readonly #tree: TreeRules;
  #confirmed: Sheet = {
    head: 0,
    time: 0,
    objects: new Map(),
    deleted: new Set(),
    inside: new Map(),
    clients: new Map(),
  };

  #decided: Sheet = copyOf(this.#confirmed);
  #shown: Sheet = copyOf(this.#confirmed);
  #group: Group | null = null;
  #lastRead: number | null = null;
  #hasStrangeEntry = false;
  #reading: { copy: number; page: number; lists: Lists; writer: PageWriter } | null = null;
  readonly #runs = new Map<number, Author>();

  readonly #deletedAnywhere: Set<string>;
  readonly #loadedDeleted = new Set<string>();
  #isGuessing = false;
  #began: Array<string> = [];
  #refused: Array<string> = [];

  constructor(wrong: Wrong | undefined, attempt: object) {
    this.#wrong = wrong;
    this.#changes = new FixtureChanges(wrong);
    this.#tree = new TreeRules(wrong);
    this.#deletedAnywhere = deletedIn.get(attempt) ?? new Set();
    deletedIn.set(attempt, this.#deletedAnywhere);
  }

  readonly step = (bytes: Uint8Array): Uint8Array => {
    const output = this.#answer(bytes);

    return this.#wrong === "unknown_field_sent" ? withStrangeField(output) : output;
  };

  #answer(bytes: Uint8Array): Uint8Array {
    const input = decodeCoreInput(bytes);

    const isKnown =
      input.ok && (this.#wrong === "unknown_part_ignored" || !hasStrangePart(input.value));

    const kind = isKnown ? input.value.kind : null;
    const asked = input.ok && input.value.kind.case === "changes" ? input.value.kind.value : null;

    if (asked) {
      return encode(this.#whatChanged(asked, kind === null));
    }

    if (kind?.case === "read") {
      const isBusy = this.#reading !== null || this.#changes.isReading();
      const isRefused = isBusy && kind.value.page === 0;

      if (isRefused && this.#wrong === "read_start_refused") {
        this.#reading = null;

        return encode(fault(Fault.readInterrupted));
      }

      if (this.#wrong !== "read_keeps_changes") {
        this.#changes.endReading();
      }

      const isOther = kind.value.copy !== StateCopy.shown;

      if (isOther && this.#wrong === "read_ends_preview") {
        this.#shown = copyOf(this.#confirmed);
      }

      const isSame = this.#lastRead === kind.value.copy && kind.value.page === 0;
      const isAgain = isSame && kind.value.copy === StateCopy.shown;
      this.#lastRead = kind.value.copy;

      if (isSame && isOther && this.#wrong === "first_page_alone_skips") {
        return encode(this.#skipObjects(kind.value.copy));
      }

      if (isAgain && this.#wrong === "first_page_alone_empty") {
        return encode({ case: "shown", value: { objects: [], more: false, writers: [] } });
      }

      const output = this.#read(kind.value.copy, kind.value.page);

      if (output.case !== "fault") {
        this.#changes.readAll(this.#world().shown);
      }

      return encode(output);
    }

    this.#lastRead = null;

    const last = input.ok ? kind?.case : "undecodable";
    const isKept = last !== undefined && this.#wrong === `${last}_keeps_reading`;

    if (this.#wrong !== "interrupted_read_goes_on" && !isKept) {
      this.#reading = null;
    }

    if (this.#wrong !== `${last}_keeps_changes`) {
      this.#changes.endReading();
    }

    if (!kind) {
      this.#changes.failed(null);

      return encode(fault(Fault.unreadable));
    }

    const group = this.#group?.entries ?? [];
    const was = this.#wrong === "preview_end_compares" ? this.#world().shown : new Map();
    this.#began = [];
    this.#refused = [];
    const output = this.#take(kind);

    if (output.case !== "fault" && kind.case !== "preview") {
      const isKept =
        this.#wrong === "empty_load_keeps_preview" &&
        kind.case === "load" &&
        kind.value.entries.length === 0;

      if (!isKept) {
        this.#shown = copyOf(this.#confirmed);
      }
    }

    const loaded = kind.case === "load" ? kind.value.entries : [];

    if (output.case === "fault") {
      this.#changes.failed(output.value === Fault.badEntry ? this.#idsOf(loaded) : null);

      return encode(output);
    }

    const isEarly = this.#wrong === "decided_too_early" && output.case === "toStore";
    const isGiven = kind.case === "stored" || this.#wrong === "dropped_group_listed";
    const early = isEarly ? output.value.entries : [];
    const own = this.#idsOf([...loaded, ...(isGiven ? group : []), ...early]);
    const listed = { own, began: this.#began, entries: loaded.length };
    this.#changes.took(kind.case, listed, this.#world(), was);

    if (this.#refused.length > 0) {
      this.#changes.count(this.#refused);
    }

    return encode(output);
  }

  #idsOf(entries: ReadonlyArray<Uint8Array>): ReadonlyArray<string> {
    return listedOf(this.#wrong, changesOfEntries(entries), this.#confirmed.objects);
  }

  #world() {
    return {
      shown: this.#objectsOf(this.#shown),
      confirmed: this.#objectsOf(this.#confirmed),
      deleted: this.#confirmed.deleted,
    };
  }

  #objectsOf({ objects }: Sheet): ReadonlyMap<string, OwnObject> {
    return new Map(
      [...objects]
        .toSorted(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
        .map(([id, object]) => [id, { id, ...object }]),
    );
  }

  #whatChanged({ after, page }: ReadChanges, isStrange: boolean): CoreOutputKind {
    const reading = this.#reading;
    const isKept = this.#wrong === "changes_keeps_read";
    this.#reading = isKept ? reading : null;
    const isWrongPage = !this.#changes.follows(after, page);

    if (isStrange && !(isWrongPage && this.#wrong === "page_before_unknown")) {
      if (this.#wrong !== "strange_changes_keeps_changes") {
        this.#changes.endReading();
      }

      return fault(Fault.unreadable);
    }

    if (this.#group && this.#wrong === "fault_while_group_open") {
      this.#changes.endReading();

      return fault(Fault.batchOpen);
    }

    if (this.#wrong === "changes_ends_preview") {
      this.#shown = copyOf(this.#confirmed);
    }

    const answer = this.#changes.page(after, page, this.#world());

    if (answer) {
      return { case: "changes", value: answer };
    }

    if (this.#wrong === "bad_changes_keeps_read") {
      this.#reading = reading;
    }

    return fault(Fault.readInterrupted);
  }

  #preview(proposals: ReadonlyArray<Proposal>): CoreOutputKind {
    const known = new FixtureKnown(this.#wrong);

    const lasting =
      this.#wrong === "known_raises_floor" ? this.#confirmed : copyOf(this.#confirmed);

    const isFixed = this.#wrong !== "known_raises_floor";
    const { head } = this.#confirmed;
    let isBlocked = false;
    const guessed = { entries: [], savedAt: 1 };
    this.#isGuessing = true;

    for (const proposal of proposals) {
      const { clientId, number, digest, changes } = proposal.edit;
      const sheet = this.#wrong === "known_from_guess" ? this.#shown : this.#confirmed;
      const client = sheet.clients.get(clientId);
      const settled = client?.settled.get(number);
      const isKnown = client !== undefined && (number < client.floor || settled !== undefined);

      if (isKnown) {
        const own = isFixed
          ? { ...lasting, clients: new Map([[clientId, copyOfClient(client)]]) }
          : lasting;

        const outcome = this.#decideOne(own, proposal, undefined, guessed);
        const isReused = settled !== undefined && Buffer.compare(settled.digest, digest) !== 0;
        known.add(proposal, outcome, settled?.outcome, isReused, head);
      }

      const isRepeated = this.#shown.clients.get(clientId)?.settled.has(number) ?? false;
      const isLeftOut = isRepeated && this.#wrong !== "repeated_guess_listed";
      const outcome = this.#decideOne(this.#shown, proposal, undefined, guessed);
      const ids = this.#applied(changes, outcome.case === "saved" && !isLeftOut, isKnown);
      isBlocked ||= outcome.case !== "saved" && this.#wrong === "refused_guess_blocks_later";
      this.#began.push(...(isBlocked ? [] : ids));

      if (outcome.case === "refused" && this.#wrong === "cap_counts_refused_edit") {
        this.#refused.push(...this.#idsIn(changes));
      }
    }

    this.#isGuessing = false;
    this.#decided = isFixed ? this.#decided : copyOf(this.#confirmed);
    const { answers } = known;

    return answers.length === 0
      ? { case: "done", value: {} }
      : { case: "known", value: { answers } };
  }

  #idsIn(changes: ReadonlyArray<Change>): ReadonlyArray<string> {
    return listedOf(this.#wrong, changes, this.#shown.objects);
  }

  #applied(
    changes: ReadonlyArray<Change>,
    isSaved: boolean,
    isKnown: boolean,
  ): ReadonlyArray<string> {
    if (isKnown) {
      return this.#wrong === "saved_edit_listed" ? this.#idsIn(changes) : [];
    }

    if (isSaved || this.#wrong === "refused_edit_listed") {
      return this.#idsIn(changes);
    }

    return this.#wrong === "half_edit_listed" && changes.length > 1
      ? this.#idsIn(changes.slice(0, 1))
      : [];
  }

  #take(input: CoreInputKind): CoreOutputKind {
    if (input.case === "load") {
      return this.#load(input.value.after, input.value.entries);
    }

    if (input.case === "decide") {
      if (this.#group) {
        return fault(Fault.batchOpen);
      }

      return this.#decide(input.value.proposals, input.value.savedAt);
    }

    if (input.case === "preview") {
      if (this.#group) {
        return fault(Fault.batchOpen);
      }

      if (this.#wrong !== "preview_stacks") {
        this.#shown = copyOf(this.#confirmed);
      }

      const output = this.#preview(input.value.proposals);

      if (this.#wrong === "preview_settles") {
        for (const [id, client] of this.#shown.clients) {
          const isRefused = [...client.settled.values()].some(
            (one) => one.outcome.case === "refused",
          );

          if (!isRefused) {
            continue;
          }

          this.#confirmed.clients.set(id, copyOfClient(client));
          this.#decided.clients.set(id, copyOfClient(client));
        }
      }

      return output;
    }

    if (input.case === "stored") {
      if (!this.#group) {
        return fault(Fault.noBatch);
      }

      const { answers, entries } = this.#group;

      if (input.value.head !== this.#decided.head && this.#wrong !== "late_head_accepted") {
        return fault(Fault.wrongHead);
      }

      const after = this.#confirmed.head;
      this.#tree.passed(this.#confirmed.objects);
      this.#confirmed = copyOf(this.#decided);
      this.#group = null;
      const early = this.#wrong === "refusal_leaves_early";

      return {
        case: "released",
        value: {
          answers: early ? answers.filter(({ outcome }) => outcome.case !== "refused") : answers,
          toSend: {
            after,
            entries:
              this.#wrong === "unknown_field_passed_on" ? entries.map(withStrangeField) : entries,
          },
        },
      };
    }

    if (input.case === "dropped") {
      return this.#drop(input.value.head, input.value.reason);
    }

    return fault(Fault.unreadable);
  }

  #drop(head: number, reason: number): CoreOutputKind {
    const known: Array<number> = [DropReason.forget, DropReason.unavailable, DropReason.tooLarge];

    if (!known.includes(reason)) {
      return fault(Fault.unreadable);
    }

    if (!this.#group) {
      return fault(Fault.noBatch);
    }

    if (head !== this.#decided.head) {
      return fault(Fault.wrongHead);
    }

    const { proposals, savedAt } = this.#group;
    this.#group = null;

    if (this.#wrong === "forget_keeps_decided" && reason === DropReason.forget) {
      return { case: "done", value: {} };
    }

    if (this.#wrong === "drop_keeps_group" && reason !== DropReason.forget) {
      this.#confirmed = copyOf(this.#decided);
    }

    this.#tree.wasDropped(this.#decided.objects);
    this.#decided = copyOf(this.#confirmed);

    if (reason === DropReason.forget) {
      return { case: "done", value: {} };
    }

    const refusal =
      reason === DropReason.unavailable ? RefusalReason.unavailable : RefusalReason.tooLarge;

    const { answers } = this.#decideAll(this.#decided, proposals, savedAt, refusal);

    if (this.#wrong === "drop_not_remembered") {
      this.#decided = copyOf(this.#confirmed);
    }

    this.#confirmed = copyOf(this.#decided);

    return { case: "released", value: { answers } };
  }

  #decide(proposals: ReadonlyArray<Proposal>, savedAt: number): CoreOutputKind {
    const { answers, entries } = this.#decideAll(this.#decided, proposals, savedAt);

    if (entries.length === 0) {
      this.#confirmed = copyOf(this.#decided);
      const isEmpty = answers.length === 0 && this.#wrong !== "empty_decide_released";

      return isEmpty ? { case: "done", value: {} } : { case: "released", value: { answers } };
    }

    this.#group = { savedAt, proposals, answers, entries };
    const expectedHead = this.#confirmed.head;

    if (this.#wrong === "confirmed_too_early") {
      this.#confirmed = copyOf(this.#decided);
    }

    return { case: "toStore", value: { expectedHead, entries } };
  }

  #decideAll(sheet: Sheet, proposals: ReadonlyArray<Proposal>, savedAt: number, refusal?: number) {
    const answers: Array<Answer> = [];
    const entries: Array<Uint8Array> = [];

    for (const proposal of proposals) {
      const outcome = this.#decideOne(sheet, proposal, refusal, { entries, savedAt });
      const { clientId, number } = proposal.edit;
      answers.push({ clientId, editNumber: number, outcome });
    }

    return { answers, entries };
  }

  #decideOne(
    sheet: Sheet,
    { author, oldestOpenEdit, edit }: Proposal,
    refusal: number | undefined,
    written: Decided,
  ): Answer["outcome"] {
    const { clientId, number, digest } = edit;
    const client: FixtureClient = sheet.clients.get(clientId) ?? { floor: 1, settled: new Map() };

    const capped =
      this.#wrong === "floor_not_capped" ? oldestOpenEdit : Math.min(oldestOpenEdit, number);

    const raise = (): void => {
      sheet.clients.set(clientId, client);
      client.floor = Math.max(client.floor, capped);

      for (const old of client.settled.keys()) {
        if (old < client.floor) {
          client.settled.delete(old);
        }
      }
    };

    if (number < client.floor) {
      return this.#wrong === "forgotten_is_refused"
        ? refused(RefusalReason.numberReused)
        : { case: "forgotten", value: {} };
    }

    const settled = client.settled.get(number);
    const isUnknown = this.#wrong === "resend_saved_twice" && settled?.outcome.case === "saved";

    if (settled && !isUnknown) {
      const from = this.#wrong === "digest_ends_only" ? 30 : 0;
      const isSame = Buffer.compare(settled.digest.slice(from), digest.slice(from)) === 0;

      if (!isSame && this.#wrong !== "digest_ignored") {
        if (this.#wrong === "reused_raises_floor") {
          raise();
        }

        return refused(RefusalReason.numberReused);
      }

      raise();

      return settled.outcome;
    }

    if (this.#wrong === "highest_number_only" && number < Math.max(0, ...client.settled.keys())) {
      return refused(RefusalReason.numberReused);
    }

    raise();

    const outcome =
      refusal === undefined ? this.#save(sheet, author, edit, written) : refused(refusal);

    client.settled.set(number, { digest, outcome });

    return outcome;
  }

  #save(
    sheet: Sheet,
    author: Author,
    edit: Proposal["edit"],
    { entries, savedAt }: Decided,
  ): Settled["outcome"] {
    if (this.#wrong === "unknown_before_no_changes" && edit.unknown) {
      return refused(RefusalReason.unknownKind);
    }

    if (edit.changes.length === 0) {
      return refused(RefusalReason.noChanges);
    }

    if (edit.changes.length >= 1000 && this.#wrong === "thousand_changes_refused") {
      return refused(RefusalReason.editTooLarge);
    }

    const hasField = edit.unknown !== undefined || edit.changes.some(hasStrangeField);

    if (edit.changes.some(hasStrangeKind) || (hasField && this.#wrong !== "unknown_kept")) {
      return refused(RefusalReason.unknownKind);
    }

    if (this.#wrong === "older_time_refuses" && savedAt < sheet.time) {
      return refused(RefusalReason.unavailable);
    }

    const start = copyOf(sheet);
    const stored: Array<StoredChange> = [];
    const names = new Names(this.#wrong, author);
    let size = 1024;

    const tooLarge = (): boolean =>
      size > maxSize.entry - (this.#wrong === "entry_limit_off_by_one" ? 1 : 0);

    for (const [at, change] of edit.changes.entries()) {
      const later = edit.changes.slice(at + 1, this.#looksAhead ? undefined : at + 1);
      const scene = { tree: sheet, start, later, isLoad: false, isGuess: this.#isGuessing };
      const result = this.#change(scene, author, change, names);

      if ("refusal" in result) {
        if (this.#wrong !== "half_an_edit") {
          this.#restore(sheet, start);
        }

        this.#tree.wasRefused(edit.changes);

        return refused(result.refusal);
      }

      stored.push(result);
      size += this.#sizeOfStored(result);

      if (this.#wrong === "size_before_changes" && tooLarge()) {
        break;
      }
    }

    const reason = this.#tree.atTheEnd(sheet);

    if (reason !== null) {
      this.#restore(sheet, start);

      return refused(reason);
    }

    if (this.#wrong === "writers_in_size") {
      size += names.list.reduce((sum, { id }) => sum + Buffer.byteLength(id), 0);
    }

    if (tooLarge()) {
      this.#restore(sheet, start);

      return refused(RefusalReason.editTooLarge);
    }

    sheet.head += 1;

    const { clientId, number, digest } = edit;
    const isLast = this.#wrong === "author_not_first";
    const changes = isLast ? stored.map((change) => authorLast(names.list, change)) : stored;

    const entry: Entry = {
      format: this.#wrong === "old_format" ? 2 : 3,
      writers: this.#listOf(names, stored),
      savedAt: this.#timeOf(savedAt, sheet, entries.length),
      kind: { case: "edit", value: { clientId, number, digest, changes } },
    };

    sheet.time = entry.savedAt;
    const bytes = encodeEntry(entry);

    if (!bytes.ok) {
      throw new Error(`entry: ${bytes.refusal.reason} ${bytes.refusal.field}`);
    }

    const isCopied = this.#wrong === "unknown_field_copied" && this.#hasStrangeEntry;
    entries.push(isCopied ? withStrangeField(bytes.bytes) : bytes.bytes);

    return { case: "saved", value: { position: sheet.head } };
  }

  #timeOf(savedAt: number, { time }: Sheet, earlier: number): number {
    if (this.#wrong === "time_left_out") {
      return 1;
    }

    return this.#wrong === "time_corrected"
      ? Math.max(time, savedAt)
      : savedAt + (this.#wrong === "time_goes_on" ? earlier : 0);
  }

  #listOf({ list }: Names, stored: ReadonlyArray<StoredChange>): ReadonlyArray<Author> {
    if (this.#wrong === "author_not_first") {
      return [...list.slice(1), ...list.slice(0, 1)];
    }

    const isNamed = stored.some(({ kind }) => kind.case !== "deleted");

    const isLeftOut = this.#wrong === "author_must_be_named" && list.length === 1 && !isNamed;

    return isLeftOut ? [] : list;
  }

  #restore(sheet: Sheet, start: Sheet): void {
    sheet.objects = new Map(start.objects);
    sheet.deleted = new Set(start.deleted);
    sheet.inside = new Map(start.inside);
  }

  get #looksAhead(): boolean {
    return this.#wrong === "parent_from_a_later_change" || this.#wrong === "writers_by_object";
  }

  #first(seen: number | null, other: number | null): Refusal | null {
    const refusal = this.#wrong === "from_checked_last" ? (other ?? seen) : (seen ?? other);

    return refusal === null ? null : { refusal };
  }

  #change(scene: Scene, author: Author, change: Change, names: Names): StoredChange | Refusal {
    const { kind } = change;
    const { tree: sheet, start } = scene;

    if (kind.case === "unknown") {
      return { refusal: RefusalReason.unknownKind };
    }

    const { objectId } = kind.value;
    const object = sheet.objects.get(objectId);
    const early = this.#tree.first(scene, change);

    if (early !== null) {
      return { refusal: early };
    }

    if (sheet.deleted.has(objectId)) {
      const canReturn =
        this.#wrong === "deleted_id_returns" ||
        (this.#wrong === "loaded_id_returns" && this.#loadedDeleted.has(objectId)) ||
        (this.#wrong === "deleted_id_loaded" && scene.isLoad);

      const isBack = canReturn && kind.case === "create" && !object;

      if (!isBack) {
        return { refusal: RefusalReason.objectDeleted };
      }
    }

    if (this.#wrong === "shared_between_cores") {
      if (this.#deletedAnywhere.has(objectId)) {
        return { refusal: RefusalReason.objectDeleted };
      }

      if (kind.case === "delete" && object) {
        this.#deletedAnywhere.add(objectId);
      }
    }

    if (kind.case === "create") {
      return object
        ? { refusal: RefusalReason.objectExists }
        : this.#create(scene, author, kind.value);
    }

    if (!object) {
      return { refusal: RefusalReason.objectMissing };
    }

    switch (kind.case) {
      case "delete":
        return this.#delete(scene, author, kind.value, object, names);
      case "move":
        return this.#move(scene, author, kind.value, object, names);
      case "setPoint":
        return this.#drag(scene, author, kind.value, object, names);
      case "setOrder":
        return this.#reorder(scene, author, kind.value, object, names);
      case "setField":
        return this.#set(sheet, start, author, kind.value, object, names);
    }
  }

  #create(
    scene: Scene,
    author: Author,
    { objectId, type, fields: given, place, point }: Create,
  ): StoredChange | Refusal {
    const nowhere = this.#tree.mayLie(scene, objectId, place, false);

    if (nowhere !== null) {
      return { refusal: nowhere };
    }

    const fields: Array<OwnField> = [];

    for (const { name, value } of given) {
      if (fields.some((field) => field.name === name)) {
        return { refusal: RefusalReason.fieldTwice };
      }

      fields.push({ name, value: this.#kept(value), writer: author });
    }

    const late =
      this.#tree.afterContent(scene, objectId, place) ?? this.#tree.ofKey(scene, objectId, place);

    if (late !== null) {
      return { refusal: late };
    }

    const own = {
      place: { parentId: place.parentId, order: keyOf(this.#wrong, place.order) },
      point: { x: point.x, y: point.y },
    };

    const object: Held = {
      type,
      fields: sorted(fields),
      place: own.place,
      placeWriter: author,
      point: own.point,
      pointWriter: author,
    };

    if (this.#size(objectId, object) > maxSize.canvasObject) {
      return { refusal: RefusalReason.objectTooLarge };
    }

    put(scene.tree, objectId, object);
    const plain = fields.map(({ name, value }) => ({ name, value }));

    return { kind: { case: "created", value: { objectId, type, fields: plain, ...own } } };
  }

  #delete(
    scene: Scene,
    author: Author,
    value: Delete,
    object: Held,
    names: Names,
  ): StoredChange | Refusal {
    const { objectId } = value;
    const { tree } = scene;

    const refusal = this.#first(
      this.#tree.seen(scene, "delete", value, object),
      this.#tree.mayDelete(scene, objectId),
    );

    if (refusal) {
      return refusal;
    }

    const isStuck = this.#size(objectId, object) > maxSize.canvasObject - 1024;

    if (isStuck && this.#wrong === "full_object_stays") {
      return { refusal: RefusalReason.editTooLarge };
    }

    const isOther = this.#wrong === "deleted_without_place_writer";
    const own = { id: objectId, ...object, ...(isOther && { placeWriter: author }) };
    const ancestors = this.#tree.ancestors(scene, objectId);
    const written = names.object(own);

    for (const { id } of this.#wrong === "ancestor_names_a_writer" ? ancestors : []) {
      names.place(tree.objects.get(id)?.placeWriter ?? author);
    }

    const goes = this.#wrong === "children_go_too" ? childrenOf(tree.objects, objectId) : [];

    for (const child of goes) {
      const inner = tree.objects.get(child);

      if (inner) {
        this.#delete(scene, author, { objectId: child, from: inner.place }, inner, names);
      }
    }

    take(tree, objectId);

    return { kind: { case: "deleted", value: { object: written, ancestors } } };
  }

  #move(
    scene: Scene,
    author: Author,
    value: Move,
    object: Held,
    names: Names,
  ): StoredChange | Refusal {
    const { objectId, place, point } = value;
    const { tree, start } = scene;

    const refusal = this.#first(
      this.#tree.seen(scene, "move", value, object, place.parentId),
      this.#tree.mayLie(scene, objectId, place, true) ?? this.#tree.ofKey(scene, objectId, place),
    );

    if (refusal) {
      return refusal;
    }

    const given = {
      place: { parentId: place.parentId, order: place.order },
      point: { x: point.x, y: point.y },
    };

    const next = movedTo(this.#wrong, object, given, author);

    if (this.#size(objectId, next) > maxSize.canvasObject) {
      return { refusal: RefusalReason.objectTooLarge };
    }

    const isFromStart = this.#wrong === "replaced_from_the_start";
    const old = (isFromStart ? start.objects.get(objectId) : undefined) ?? object;
    const [placeWriter, pointWriter] = names.both(old.placeWriter, old.pointWriter);
    put(tree, objectId, next);
    this.#tree.left(object);

    const small = this.#smallMove(objectId, object, next, placeWriter, pointWriter);

    if (small) {
      return small;
    }

    const written =
      this.#wrong === "move_writes_the_children" ? childrenOf(tree.objects, objectId) : [];

    for (const child of written) {
      const inner = tree.objects.get(child);

      if (inner) {
        put(tree, child, { ...inner, placeWriter: author });
      }
    }

    return {
      kind: {
        case: "moved",
        value: {
          objectId,
          place: next.place,
          point: next.point,
          replacedPlace: old.place,
          replacedPlaceWriter: placeWriter,
          replacedPoint: old.point,
          replacedPointWriter: pointWriter,
        },
      },
    };
  }

  #smallMove(
    objectId: string,
    { place, point }: Held,
    next: Held,
    placeWriter: number,
    pointWriter: number,
  ): StoredChange | null {
    const { order } = next.place;
    const isSamePoint = point.x === next.point.x && point.y === next.point.y;
    const isSameOrder = Buffer.compare(place.order, order) === 0;

    if (place.parentId !== next.place.parentId) {
      return null;
    }

    if (this.#wrong === "move_inside_is_an_order" && isSamePoint && !isSameOrder) {
      const value = { objectId, order, replaced: place.order, replacedWriter: placeWriter };

      return { kind: { case: "orderSet", value } };
    }

    if (this.#wrong === "move_inside_is_a_point" && !isSamePoint && isSameOrder) {
      const value = {
        objectId,
        point: next.point,
        replaced: point,
        replacedWriter: pointWriter,
      };

      return { kind: { case: "pointSet", value } };
    }

    return null;
  }

  #drag(
    scene: Scene,
    author: Author,
    value: SetPoint,
    object: Held,
    names: Names,
  ): StoredChange | Refusal {
    const { objectId } = value;
    const refusal = this.#tree.seen(scene, "setPoint", value, object);

    if (refusal !== null) {
      return { refusal };
    }

    const isSorted =
      this.#wrong === "writers_by_object" &&
      scene.later.some(({ kind }) => kind.case === "setOrder" && kind.value.objectId === objectId);

    if (isSorted) {
      names.place(object.placeWriter);
    }

    const point = { x: value.point.x, y: value.point.y };
    const isBoth = this.#wrong === "drag_writes_the_place";
    const placeWriter = isBoth ? author : object.placeWriter;
    put(scene.tree, objectId, { ...object, placeWriter, point, pointWriter: author });
    const replacedWriter = names.place(object.pointWriter);

    return {
      kind: {
        case: "pointSet",
        value: { objectId, point, replaced: object.point, replacedWriter },
      },
    };
  }

  #reorder(
    scene: Scene,
    author: Author,
    value: SetOrder,
    object: Held,
    names: Names,
  ): StoredChange | Refusal {
    const { objectId } = value;
    const { parentId, order: replaced } = object.place;

    const refusal =
      this.#tree.seen(scene, "setOrder", value, object) ??
      this.#tree.ofKey(scene, objectId, { parentId, order: value.order });

    if (refusal !== null) {
      return { refusal };
    }

    const order = keyOf(this.#wrong, value.order);
    const isBoth = this.#wrong === "order_writes_the_point";
    const pointWriter = isBoth ? author : object.pointWriter;
    const place = { parentId, order };
    put(scene.tree, objectId, { ...object, place, placeWriter: author, pointWriter });
    const replacedWriter = names.place(object.placeWriter);

    return { kind: { case: "orderSet", value: { objectId, order, replaced, replacedWriter } } };
  }

  #set(
    sheet: Tree,
    start: Scene["start"],
    author: Author,
    { objectId, field }: SetField,
    object: Held,
    names: Names,
  ): StoredChange | Refusal {
    const { name } = field;
    const value = this.#kept(field.value);
    const old = object.fields.find((one) => one.name === name);
    const others = object.fields.filter((one) => one.name !== name);

    const isSkipped =
      this.#wrong === "same_value_skipped" &&
      old &&
      JSON.stringify(old.value) === JSON.stringify(value);

    const writer = isSkipped ? old.writer : author;
    const isRemoved = this.#wrong === "nothing_removes_field" && value.kind.case === "nothing";
    const fields = isRemoved ? others : sorted([...others, { name, value, writer }]);
    const isNameless = this.#wrong === "new_name_has_no_size" && !old;
    const next = { ...object, fields };
    const size = this.#size(objectId, next) - (isNameless ? Buffer.byteLength(name) : 0);

    if (size > maxSize.canvasObject) {
      return { refusal: RefusalReason.objectTooLarge };
    }

    put(sheet, objectId, next);

    const before =
      this.#wrong === "replaced_from_start"
        ? start.objects.get(objectId)?.fields.find((one) => one.name === name)
        : old;

    return {
      kind: {
        case: "fieldSet",
        value: {
          objectId,
          field: { name, value },
          replaced: before?.value ?? { kind: { case: "nothing", value: {} } },
          replacedWriter: this.#replacedWriter(before, object, names),
        },
      },
    };
  }

  #replacedWriter(before: OwnField | undefined, object: Held, names: Names): number {
    if (!before) {
      return this.#wrong === "nobody_is_the_author" ? 1 : 0;
    }

    if (this.#wrong === "nothing_has_no_writer" && before.value.kind.case === "nothing") {
      return 0;
    }

    if (this.#wrong === "new_writer_as_replaced") {
      return 1;
    }

    const number = names.place(before.writer);

    if (this.#wrong === "unused_writer") {
      names.fields(object.fields);
    }

    return number;
  }

  #isSameList(names: Names, entry: Entry, changes: ReadonlyArray<StoredChange>): boolean {
    const own = names.list;
    const { writers } = entry;

    if (this.#wrong === "list_not_compared" || this.#wrong === "entry_writer_not_checked") {
      return true;
    }

    if (this.#wrong === "unused_not_seen") {
      return own.every((author, at) => sameAuthor(author, writers[at]));
    }

    if (this.#wrong === "order_not_compared") {
      return (
        writers.length === own.length &&
        sameAuthor(own[0] ?? { id: "" }, writers[0]) &&
        own.every((author) => writers.some((writer) => sameAuthor(author, writer)))
      );
    }

    if (this.#wrong === "twice_not_seen") {
      const used = new Set([1, ...changes.flatMap(numbersIn)]);

      const once = writers.filter(
        (writer, at) => writers.findIndex((one) => sameAuthor(one, writer)) === at,
      );

      return (
        writers.every((_, at) => used.has(at + 1)) &&
        once.length === own.length &&
        own.every((author, at) => sameAuthor(author, once[at]))
      );
    }

    return (
      writers.length === own.length && own.every((author, at) => sameAuthor(author, writers[at]))
    );
  }

  #resolved(change: StoredChange, writers: ReadonlyArray<Author>): string {
    const authors = numbersIn(change).map((number) => {
      const author = writers[number - 1];

      return author ? [author.id, author.agent?.run, author.agent?.personId] : number;
    });

    return JSON.stringify([authors, this.#plain(change, true)]);
  }

  #isSameChange(ownChange: StoredChange, loadedChange: StoredChange, hadWriter0: boolean): boolean {
    const isLoose = this.#wrong !== "load_allows_no_place_writer" || hadWriter0;
    const wrong = isLoose ? this.#wrong : undefined;
    const again = compared(wrong, ownChange);
    const stored = compared(wrong, loadedChange);

    if (again.kind.case !== "deleted" || stored.kind.case !== "deleted") {
      return this.#plain(again) === this.#plain(stored);
    }

    const held = again.kind.value.object.fields;
    const { object } = stored.kind.value;

    const fields = object.fields.flatMap((field, at) => {
      const own = held[at];

      if (!own) {
        return this.#wrong === "added_field_not_checked" ? [] : [field];
      }

      const name = this.#wrong === "late_name_not_checked" ? own.name : field.name;
      const isLate = this.#wrong === "late_value_not_checked" && at > 0;

      return [{ ...field, name, value: isLate ? own.value : field.value }];
    });

    const all = stored.kind.value.ancestors;
    const isOneLess = again.kind.value.ancestors.length === all.length + 1;
    const isAdded = isOneLess && this.#wrong === "load_allows_fewer_ancestors";
    const ancestors = isAdded ? [...all, ...again.kind.value.ancestors.slice(-1)] : all;
    const value = { ...stored.kind.value, object: { ...object, fields }, ancestors };

    return this.#plain(again) === this.#plain({ ...stored, kind: { case: "deleted", value } });
  }

  #plain(stored: StoredChange, isWithoutWriters = false): string {
    return JSON.stringify(stored, (key, value: Part) => {
      const isLeftOut =
        /writer$/iu.test(key) && (isWithoutWriters || this.#wrong === "entry_writer_not_checked");

      const isIgnored =
        (key === "replacedWriter" && this.#wrong === "numbers_not_compared") ||
        (key === "writer" && this.#wrong === "deleted_writers_not_compared");

      if (key === "unknown" || isLeftOut || isIgnored) {
        return undefined;
      }

      return isBytes(value) ? Buffer.from(value).toString("hex") : value;
    });
  }

  #sizeOfStored(stored: StoredChange): number {
    const { kind } = stored;

    if (kind.case === "created") {
      return this.#size(kind.value.objectId, kind.value);
    }

    if (kind.case === "deleted") {
      const { object, ancestors } = kind.value;
      const isLeftOut = this.#wrong === "ancestors_not_in_size";

      return this.#size(object.id, object) + (isLeftOut ? 0 : 256 * ancestors.length);
    }

    const isNameless = this.#wrong === "names_have_no_size" && kind.case === "fieldSet";
    const names = isNameless ? kind.value.objectId.length + kind.value.field.name.length : 0;

    const isSmall =
      (kind.case === "moved" && this.#wrong === "move_as_small_as_an_order") ||
      (kind.case === "orderSet" && this.#wrong === "order_as_small_as_a_point");

    return sizeOfStored(stored) - names - (isSmall ? 256 : 0);
  }

  #kept(value: Value): Value {
    const { kind } = value;

    if (kind.case === "nothing") {
      return { kind: { case: "nothing", value: {} } };
    }

    if (this.#wrong === "one_value" && kind.case === "whole" && kind.value === 128) {
      return { kind: { case: "whole", value: 129 } };
    }

    return { kind };
  }

  #size(id: string, { type, fields, place }: Sized): number {
    const count = (text: string): number =>
      this.#wrong === "characters_not_bytes" ? text.length : Buffer.byteLength(text);

    const extra = this.#wrong === "key_in_size" ? place.order.length + count(place.parentId) : 0;

    return (
      sizeOf(id, type, fields, count) + extra - (this.#wrong === "place_not_in_size" ? 256 : 0)
    );
  }

  #load(after: number, entries: ReadonlyArray<Uint8Array>): CoreOutputKind {
    if (this.#group) {
      return fault(Fault.batchOpen);
    }

    const isLate = after !== this.#confirmed.head;

    if (isLate && this.#wrong !== "bad_entry_first") {
      return fault(Fault.wrongPosition);
    }

    const sheet = copyOf(this.#confirmed);

    for (const bytes of entries) {
      const plain = decodeEntry(bytes);
      const isPatched = !plain.ok && this.#wrong === "load_allows_no_place_writer";
      const entry = isPatched ? decodeEntry(withoutWriter0(bytes)) : plain;

      if (this.#isSkipped(entry)) {
        sheet.head += 1;
        continue;
      }

      const isStrange =
        this.#wrong === "unknown_field_refused" && Buffer.from(bytes).includes(strangeField);

      if (!entry.ok || isStrange || !this.#apply(sheet, entry.value, isPatched)) {
        this.#tree.wasBad(sheet.objects);

        if (this.#wrong === "half_a_load") {
          this.#confirmed = sheet;
          this.#decided = copyOf(sheet);
          this.#shown = copyOf(sheet);
        }

        return fault(Fault.badEntry);
      }
    }

    if (isLate) {
      return fault(Fault.wrongPosition);
    }

    if (entries.length > 0) {
      this.#tree.passed(this.#confirmed.objects);
    }

    this.#hasStrangeEntry ||= entries.some((bytes) => Buffer.from(bytes).includes(strangeField));
    this.#confirmed = sheet;
    this.#decided = copyOf(sheet);

    return { case: "done", value: {} };
  }

  #isSkipped(entry: ReturnType<typeof decodeEntry>): boolean {
    return entry.ok
      ? entry.value.kind.case === "unknown" && this.#wrong === "unknown_entry_skipped"
      : this.#wrong === "unreadable_entry_skipped";
  }

  #isGoodFrame({ format, savedAt }: Entry, author: Author, { time }: Sheet): boolean {
    const isKnown =
      format === 3 ||
      (format === 2 && ["older_format_loaded", "old_format"].includes(this.#wrong ?? "")) ||
      (format === 4 && this.#wrong === "newer_format_loaded");

    const { agent } = author;
    const first = agent && (this.#runs.get(agent.run) ?? author);

    if (agent && first) {
      this.#runs.set(agent.run, first);
    }

    const isRefused =
      (this.#wrong === "older_time_refused" && savedAt < time) ||
      (this.#wrong === "run_for_two_refused" && first && !sameAuthor(author, first));

    return isKnown && !isRefused;
  }

  #apply(sheet: Sheet, entry: Entry, hadWriter0: boolean): boolean {
    const [author] = entry.writers;

    if (entry.kind.case !== "edit" || !author || !this.#isGoodFrame(entry, author, sheet)) {
      return false;
    }

    const { clientId, number: editNumber, digest, changes } = entry.kind.value;
    const names = new Names(this.#wrong, author);
    const client: FixtureClient = sheet.clients.get(clientId) ?? { floor: 1, settled: new Map() };

    if (changes.length === 0) {
      return false;
    }

    if (editNumber < client.floor || client.settled.has(editNumber)) {
      return false;
    }

    const size = changes.reduce((sum, change) => sum + this.#sizeOfStored(change), 1024);

    const above = this.#wrong === "load_limit_off_by_one" ? 1 : 0;
    const below = this.#wrong === "full_entry_not_loaded" ? 1 : 0;
    const limit = maxSize.entry + above - below;

    if (size > limit && this.#wrong !== "limits_not_loaded") {
      return false;
    }

    const draft = copyOf(sheet);

    for (const [at, stored] of changes.entries()) {
      const change = asked(stored);

      if (!change || JSON.stringify(stored).includes('"case":"unknown"')) {
        return false;
      }

      const rest = this.#looksAhead ? changes.slice(at + 1) : [];
      const later = rest.flatMap((one) => asked(one) ?? []);
      const scene = { tree: draft, start: sheet, later, isLoad: true, isGuess: false };
      const again = this.#change(scene, author, change, names);

      if ("refusal" in again) {
        return false;
      }

      const isSame = ["order_not_compared", "twice_not_seen"].includes(this.#wrong ?? "")
        ? this.#resolved(again, names.list) === this.#resolved(stored, entry.writers)
        : this.#isSameChange(again, stored, hadWriter0);

      if (this.#wrong !== "entry_not_checked" && !isSame) {
        return false;
      }
    }

    if (this.#wrong !== "entry_not_checked" && !this.#isSameList(names, entry, changes)) {
      return false;
    }

    for (const { kind } of changes) {
      if (kind.case === "deleted") {
        this.#loadedDeleted.add(kind.value.object.id);
      }
    }

    sheet.head += 1;
    sheet.time = entry.savedAt;
    sheet.objects = draft.objects;
    sheet.deleted = draft.deleted;
    sheet.inside = draft.inside;
    const outcome = { case: "saved", value: { position: sheet.head } } as const;
    client.settled.set(editNumber, { digest, outcome });
    sheet.clients.set(clientId, client);

    return true;
  }

  #read(copy: number, page: number): CoreOutputKind {
    const sheet = {
      [StateCopy.confirmed]: this.#confirmed,
      [StateCopy.decided]: this.#decided,
      [StateCopy.shown]: this.#shown,
    }[copy];

    const last = this.#reading;
    this.#reading = null;

    if (!sheet) {
      return fault(Fault.unreadable);
    }

    const isTwice = this.#wrong === "same_page_twice" && last?.page === page;

    if (page > 0 && (last?.copy !== copy || (last.page + 1 !== page && !isTwice))) {
      this.#reading = this.#wrong === "wrong_page_keeps_reading" ? last : null;

      return fault(Fault.readInterrupted);
    }

    const isOld = page > 0 || this.#wrong === "reading_not_restarted";
    const { objects, ids, records } = isOld && last ? last.lists : this.#lists(sheet, copy);
    const isEndless = this.#wrong === "page_never_ends" && objects.length > 0;
    const start = isEndless ? 0 : page * partsInAPage;
    const end = start + partsInAPage;

    const inPage = <T>(list: ReadonlyArray<T>, before: number): ReadonlyArray<T> =>
      list.slice(Math.max(0, start - before), Math.max(0, end - before));

    const more = isEndless || end < objects.length + ids.length + records.length;

    const writer = (page > 0 && last?.writer) || new PageWriter(this.#wrong, "copy");

    if (more) {
      this.#reading = { copy, page, lists: { objects, ids, records }, writer };
    }

    const isRepeated = this.#wrong === "page_repeats_object" && start > 0 && start < objects.length;
    const found = isRepeated ? objects.slice(start - 1, end) : inPage(objects, 0);

    const written = writer.page(found);

    if (copy === StateCopy.shown) {
      return { case: "shown", value: { ...written, more } };
    }

    const before = objects.length + ids.length;

    const isCut =
      this.#wrong === "deleted_id_lost" && more && end > objects.length && end <= before;

    const inTwo = inPage(records, before);
    const next = records[end - before]?.clientId;

    const clients = joined(inTwo).map((client) =>
      this.#wrong === "floor_lost_on_split" && client.clientId === next
        ? { ...client, floor: 1 }
        : client,
    );

    return {
      case: "view",
      value: {
        head: sheet.head,
        ...written,
        deletedIds: inPage(ids, objects.length).slice(0, isCut ? -1 : undefined),
        clients: this.#wrong === "client_twice_on_page" ? inTwo : clients,
        more,
      },
    };
  }

  #skipObjects(copy: number): CoreOutputKind {
    const page = this.#read(copy, 0);

    if (page.case !== "view" || page.value.objects.length === 0) {
      return page;
    }

    const sheet = copy === StateCopy.decided ? this.#decided : this.#confirmed;
    const { records } = this.#lists(sheet, copy);
    const clients = joined(records).slice(0, 1);

    return clients.length === 0
      ? page
      : {
          case: "view",
          value: { ...page.value, objects: [], writers: [], deletedIds: [], clients, more: true },
        };
  }

  #lists(sheet: Sheet, copy: number): Lists {
    const order =
      this.#wrong === "javascript_order"
        ? (a: string, b: string) => (a < b ? -1 : 1)
        : (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

    const objects = [...sheet.objects]
      .toSorted(([a], [b]) => order(a, b))
      .map(([id, object]): OwnObject => ({ id, ...object }));

    const isShown = copy === StateCopy.shown;
    const ids = isShown ? [] : [...sheet.deleted].toSorted(order);
    const clients = isShown ? [] : [...sheet.clients].toSorted(([a], [b]) => order(a, b));

    const records = clients.flatMap(([clientId, client]) => {
      const settled = [...client.settled]
        .toSorted(([a], [b]) => a - b)
        .map(([number, one]): SettledNumber => ({ number, ...one }))
        .slice(0, this.#wrong === "settled_numbers_cut" ? 256 : undefined);

      const cut = Math.max(1, Math.ceil(settled.length / 2));

      return Array.from({ length: cut }, (_, at): ClientRecord => {
        return { clientId, floor: client.floor, settled: settled.slice(2 * at, 2 * at + 2) };
      });
    });

    return { objects, ids, records };
  }
}

const strangeField = Uint8Array.of(0xa0, 6, 1);

const withStrangeField = (bytes: Uint8Array): Uint8Array => Buffer.concat([bytes, strangeField]);

const joined = (records: ReadonlyArray<ClientRecord>): ReadonlyArray<ClientRecord> => {
  const clients = new Map<string, ClientRecord>();

  for (const record of records) {
    const settled = [...(clients.get(record.clientId)?.settled ?? []), ...record.settled];
    clients.set(record.clientId, { ...record, settled });
  }

  return [...clients.values()];
};

const writers0: ReadonlyArray<readonly [path: ReadonlyArray<number>, field: number]> = [
  [[5], 4],
  [[6], 4],
  [[4], 5],
  [[4], 7],
  [[3, 1], 5],
  [[3, 1], 7],
];

/** Says 1 for each writer of a place or a point that is 0. An entry that ends too early stays. */
const withoutWriter0 = (entry: Uint8Array): Uint8Array => {
  const nodes = parse(entry, "Entry");

  if (Buffer.compare(write(nodes), entry) !== 0) {
    return entry;
  }

  const right = writers0.reduce(
    (all, [path, field]) =>
      changeAt(all, [4, 4, ...path], (inner) =>
        inner.map((node) =>
          node.number === field && node.tag === "amount" && node.amount === 0n
            ? { ...node, amount: 1n }
            : node,
        ),
      ),
    nodes,
  );

  return write(right);
};

const copyOf = ({ head, time, objects, deleted, inside, clients }: Sheet): Sheet => ({
  head,
  time,
  objects: new Map(objects),
  deleted: new Set(deleted),
  inside: new Map(inside),
  clients: new Map([...clients].map(([id, client]) => [id, copyOfClient(client)])),
});

const copyOfClient = ({ floor, settled }: FixtureClient): FixtureClient => ({
  floor,
  settled: new Map(settled),
});

const refused = (reason: number) => ({ case: "refused", value: { reason } }) as const;

const fault = (value: number): CoreOutputKind => ({ case: "fault", value });

const sorted = (fields: ReadonlyArray<OwnField>): ReadonlyArray<OwnField> =>
  fields.toSorted((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));

const asked = ({ kind }: StoredChange): Change | null => {
  const from = { parentId: "" };

  switch (kind.case) {
    case "created":
      return { kind: { case: "create", value: kind.value } };
    case "deleted":
      return { kind: { case: "delete", value: { objectId: kind.value.object.id, from } } };
    case "moved": {
      const { objectId, place, point } = kind.value;

      return { kind: { case: "move", value: { objectId, place, point } } };
    }

    case "pointSet": {
      const { objectId, point } = kind.value;

      return { kind: { case: "setPoint", value: { objectId, from, point } } };
    }

    case "orderSet": {
      const { objectId, order } = kind.value;

      return { kind: { case: "setOrder", value: { objectId, from, order } } };
    }

    case "fieldSet": {
      const { objectId, field } = kind.value;

      return { kind: { case: "setField", value: { objectId, field } } };
    }

    case "unknown":
      return null;
  }
};

const sizeOf = (
  id: string,
  type: string,
  fields: ReadonlyArray<Field>,
  count = (text: string): number => Buffer.byteLength(text),
): number => {
  let size = 512 + count(id) + count(type);

  for (const { name, value } of fields) {
    size += 256 + count(name) + contentOf(value, count);
  }

  return size;
};

const contentOf = (
  { kind }: Value,
  count = (text: string): number => Buffer.byteLength(text),
): number => {
  if (kind.case === "text") {
    return count(kind.value);
  }

  return kind.case === "data" ? kind.value.length : 0;
};

const sizeOfStored = ({ kind }: StoredChange): number => {
  switch (kind.case) {
    case "pointSet":
      return 256 + Buffer.byteLength(kind.value.objectId);
    case "orderSet":
      return 512 + Buffer.byteLength(kind.value.objectId);
    case "moved":
      return 768 + Buffer.byteLength(kind.value.objectId);
    case "fieldSet": {
      const { objectId, field, replaced } = kind.value;
      const names = Buffer.byteLength(objectId) + Buffer.byteLength(field.name);

      return 256 + names + contentOf(field.value) + contentOf(replaced);
    }

    case "created":
    case "deleted":
    case "unknown":
      return 0;
  }
};

const hasStrangePart = (input: CoreInput): boolean => {
  if (input.unknown) {
    return true;
  }

  const { kind } = input;

  if (kind.case === "unknown" || kind.value.unknown) {
    return true;
  }

  if (kind.case !== "decide" && kind.case !== "preview") {
    return false;
  }

  return kind.value.proposals.some(
    ({ author, unknown }) => author.unknown ?? author.agent?.unknown ?? unknown,
  );
};

const fieldsOf = ({ kind }: Change): ReadonlyArray<Field> => {
  if (kind.case === "create") {
    return kind.value.fields;
  }

  return kind.case === "setField" ? [kind.value.field] : [];
};

const hasStrangeKind = (change: Change): boolean =>
  change.kind.case === "unknown" ||
  fieldsOf(change).some(({ value }) => value.kind.case === "unknown");

interface Known {
  readonly unknown?: Uint8Array | undefined;
}

const partsOf = ({ kind }: Change): ReadonlyArray<Known | undefined> => {
  switch (kind.case) {
    case "create":
      return [kind.value.place, kind.value.point];
    case "move":
      return [kind.value.from, kind.value.place, kind.value.point];
    case "setPoint":
      return [kind.value.from, kind.value.point];
    case "setOrder":
    case "delete":
      return [kind.value.from];
    case "setField":
    case "unknown":
      return [];
  }
};

const hasStrangeField = (change: Change): boolean =>
  change.unknown !== undefined ||
  (change.kind.case !== "unknown" && change.kind.value.unknown !== undefined) ||
  partsOf(change).some((part) => part?.unknown !== undefined) ||
  fieldsOf(change).some(
    ({ unknown, value }) =>
      (unknown ?? value.unknown) !== undefined ||
      (value.kind.case === "nothing" && value.kind.value.unknown !== undefined),
  );

const encode = (kind: CoreOutputKind): Uint8Array => {
  const output = encodeCoreOutput({ kind });

  if (output.ok) {
    return output.bytes;
  }

  throw new Error(`output: ${output.refusal.reason} ${output.refusal.field}`);
};

export const openCore = (wrong?: string, attempt: object = {}): Core => {
  if (wrong === undefined) {
    return new FixtureCore(undefined, attempt);
  }

  if (isWrongAnswer(wrong) || isWrongChange(wrong) || isWrongFrame(wrong) || isWrongTree(wrong)) {
    return new FixtureCore(wrong, attempt);
  }

  throw new Error(`no wrong answer has the name ${wrong}`);
};
