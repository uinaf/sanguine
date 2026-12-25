import { KeptReason, RunEnd } from "../src/messages.ts";
import type { runDamages } from "../src/damage.ts";
import type { Author, Entry, FieldBack, Kept, Undo, UndoneObject, Value } from "../src/messages.ts";
import { same } from "../src/values.ts";
import { Names, sameAuthor } from "./fixture-frame.ts";
import type { OwnField } from "./fixture-frame.ts";

/** Each one breaks one sentence of SPEC.md about runs. The comment says what the core then does. */
export const wrongRuns = {
  kept_is_overwritten: "puts back what somebody else has changed since",
  undo_is_the_writer: "makes the one who asks the writer of what goes back",
  kept_not_listed: "does not say what it kept",
  kept_without_writer: "does not say who wrote what it kept",
  kept_by_who_asks: "names the one who asks as the writer of what it kept",
  second_undo_stored: "stores a second undo of a run",
  goes_back_to_nothing: "sets a field to nothing that was not there before",
  nothing_goes_away: "takes a field away that was set to nothing before",
  first_value_back: "gives back what stood there before the first write of the run",
  own_value_back: "gives back what the run itself had written before",
  value_without_its_writer: "gives back the newest value with the writer before the first write",
  follows_by_the_log: "looks at who wrote last in the log, not at the writer that was replaced",
  compares_values: "takes a value for the run's own when it is the same",
  same_agent_is_the_run: "takes another run of the agent for the run",
  same_person_is_the_run: "takes the person who is responsible for the run",
  deleted_not_listed: "does not say that an object is deleted",
  deleted_twice_listed: "lists a deleted object for each field",
  deleted_comes_back: "lists a deleted object as one that is there",
  created_is_undone_in_part: "undoes the fields of a run that created an object",
  delete_forgotten: "undoes the fields of a run that deleted an object",
  refused_create_counts: "does not undo a run whose create was refused",
  undo_leaves_the_run_open: "lets a run go on after its undo",
  late_edit_saved: "saves a late edit of a run in the next run of its agent",
  ended_run_goes_on: "saves an edit in a run that has ended",
  end_twice: "saves a second end of a run",
  ended_run_not_undone: "refuses the undo of a run that has ended",
  may_act_before_undone: "looks at who may act before it says that a run is undone",
  empty_undo_refused: "refuses the undo of a run that has nothing to put back",
  run_not_checked: "saves an edit in a run that nobody has started",
  agent_not_checked: "lets an agent act in the run of another agent",
  person_not_checked: "lets an agent act in a run for another person",
  by_hand_in_a_run: "lets a person act by hand in a run",
  missing_and_ended_mixed: "says that a run is missing when it is only not open",
  end_of_missing_saved: "saves the end of a run that nobody has started",
  person_starts: "starts a run for somebody who works by hand",
  start_in_a_run: "starts a run in another run",
  second_start: "takes a start with a name that it knows for the same run",
  start_not_settled: "forgets the number of a start that it loads",
  end_not_loaded: "does not notice that a run ends in an entry that it loads",
  run_seen_only_when_stored: "does not know a run that started in the same group",
  dropped_undo_counts: "remembers an undo that was dropped",
  dropped_start_stays: "remembers a start that was dropped",
  skips_undone_runs: "does not give back the value of a run that is undone",
  undo_limit_off_by_one: "refuses an undo that is exactly at the entry limit",
  half_an_undo: "keeps what a refused undo has put back",
  undo_above_object: "puts back a value that makes an object too large",
  kept_object_listed: "lists an object that an undo did not change",
  back_object_not_listed: "does not list an object that an undo changed",
  undo_in_the_guess: "shows an undo before it is stored",
  run_starts_in_the_guess: "starts a run in a preview",
  preview_stops_at_a_request: "leaves out what follows a request in a preview",
  request_number_free: "does not settle the number of a request in a preview",
  request_ignored: "saves the changes of an edit that also has a request",
  unknown_request_is_no_change: "says that an edit with an unknown request has no changes",
  unknown_reason_saved: "saves an end with a reason that it does not know",
  agent_becomes_a_person: "takes an agent without a run for a person",
  run_on_the_list: "puts the run on the list of an undo when no line names it",
} as const;

export type WrongRun = keyof typeof wrongRuns | `loads_${(typeof runDamages)[number]}`;

export const isWrongRun = (name: string): name is WrongRun =>
  name in wrongRuns || name.startsWith("loads_");

export interface OwnRun {
  readonly author: Author;
  readonly name: string;
  readonly state: "open" | "ended" | "undone";
  readonly undoneAt: number;
  readonly hasCreated: boolean;
  readonly hasDeleted: boolean;
}

interface Write {
  readonly run: number;
  readonly objectId: string;
  readonly name: string;
  readonly value: Value;
  readonly held: OwnField | undefined;
  readonly before: Write | null;
}

type Objects = ReadonlyMap<string, { readonly fields: ReadonlyArray<OwnField> }>;

const inBytes = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

const nothing: Value = { kind: { case: "nothing", value: {} } };

export const runOf = ({ agent }: Author): number => agent?.run ?? 0;

/**
 * What the second core knows of runs. It keeps every write and walks back through them as U4 says,
 * where the model keeps one value for each field.
 */
export class RunBook {
  readonly #wrong: string | undefined;
  runs = new Map<number, OwnRun>();
  #last: Write | null = null;

  constructor(wrong: string | undefined) {
    this.#wrong = wrong;
  }

  copy(): RunBook {
    const book = new RunBook(this.#wrong);
    book.runs = new Map(this.runs);
    book.#last = this.#last;

    return book;
  }

  started(run: number, author: Author, name: string): void {
    this.runs.set(run, {
      author,
      name,
      state: "open",
      undoneAt: 0,
      hasCreated: false,
      hasDeleted: false,
    });
  }

  note(run: number, change: Partial<OwnRun>): void {
    const own = this.runs.get(run);

    if (own) {
      this.runs.set(run, { ...own, ...change });
    }
  }

  wrote(
    run: number,
    objectId: string,
    { name, value }: OwnField,
    held: OwnField | undefined,
  ): void {
    this.#last = { run, objectId, name, value, held, before: this.#last };
  }

  newestOpen(id: string): number | undefined {
    return [...this.runs].findLast(
      ([, { author, state }]) => author.id === id && state === "open",
    )?.[0];
  }

  /** What stops this author from acting, or null. */
  problem(author: Author): string | null {
    if (!author.agent) {
      return null;
    }

    const run = this.runs.get(author.agent.run);

    if (!run) {
      return author.agent.run === 0 ? "none" : "missing";
    }

    if (run.author.id !== author.id) {
      return "agent";
    }

    if (run.author.agent?.personId !== author.agent.personId) {
      return "person";
    }

    return run.state === "open" ? null : run.state;
  }

  #isOwn(field: OwnField, author: Author, last: Value | undefined): boolean {
    const { writer } = field;

    if (this.#wrong === "kept_is_overwritten") {
      return true;
    }

    if (this.#wrong === "compares_values" && last && same(field.value, last)) {
      return true;
    }

    if (this.#wrong === "same_agent_is_the_run" && writer.agent && writer.id === author.id) {
      return true;
    }

    const person = author.agent?.personId;

    return (
      sameAuthor(writer, author) ||
      (this.#wrong === "same_person_is_the_run" && !writer.agent && writer.id === person)
    );
  }

  #writesOf(run: number): ReadonlyMap<string, ReadonlyMap<string, ReadonlyArray<Write>>> {
    const objects = new Map<string, Map<string, Array<Write>>>();

    for (let one = this.#last; one; one = one.before) {
      if (one.run === run) {
        const names = objects.get(one.objectId) ?? new Map<string, Array<Write>>();
        objects.set(one.objectId, names);
        names.set(one.name, [...(names.get(one.name) ?? []), one]);
      }
    }

    return objects;
  }

  #followsItself(write: Write, author: Author): boolean {
    if (this.#wrong === "own_value_back") {
      return false;
    }

    if (this.#wrong !== "follows_by_the_log") {
      return write.held !== undefined && sameAuthor(write.held.writer, author);
    }

    for (let one = write.before; one; one = one.before) {
      if (one.objectId === write.objectId && one.name === write.name) {
        return one.run === write.run;
      }
    }

    return false;
  }

  #earlier(writes: ReadonlyArray<Write>, author: Author): OwnField | undefined {
    const newest = writes.find((write) => !this.#followsItself(write, author));
    const first = writes.at(-1);

    if (this.#wrong === "first_value_back") {
      return first?.held;
    }

    const found = newest?.held;

    if (this.#wrong === "value_without_its_writer" && found && first?.held) {
      return { ...found, writer: first.held.writer };
    }

    const by = this.runs.get(found ? runOf(found.writer) : 0);

    if (this.#wrong === "skips_undone_runs" && found && by?.state === "undone") {
      return this.#beforeRun(runOf(found.writer), writes[0]);
    }

    return found;
  }

  #beforeRun(run: number, like: Write | undefined): OwnField | undefined {
    for (let one = this.#last; one; one = one.before) {
      if (one.run === run && one.objectId === like?.objectId && one.name === like.name) {
        return one.held;
      }
    }

    return undefined;
  }

  /** The lines of an undo and the fields that each object then has. */
  undo(run: number, by: Author, objects: Objects, names: Names) {
    const own = this.runs.get(run);
    const lines: Array<UndoneObject> = [];
    const next = new Map<string, ReadonlyArray<OwnField>>();
    const all = this.#writesOf(run);

    if (!own) {
      return { lines, next };
    }

    for (const objectId of [...all.keys()].toSorted(inBytes)) {
      const object = objects.get(objectId);
      const wrote = all.get(objectId) ?? new Map<string, ReadonlyArray<Write>>();

      if (!object) {
        lines.push(...this.#gone(objectId, wrote.size));
        continue;
      }

      const back: Array<FieldBack> = [];
      const kept: Array<OwnField> = [];
      const fields = new Map(object.fields.map((field) => [field.name, field]));

      for (const name of [...wrote.keys()].toSorted(inBytes)) {
        const field = fields.get(name);
        const writes = wrote.get(name) ?? [];

        if (!field) {
          throw new Error(`nobody holds ${name}, which the run wrote`);
        }

        if (!this.#isOwn(field, own.author, writes[0]?.value)) {
          kept.push(field);
          continue;
        }

        const earlier = this.#changed(name, this.#earlier(writes, own.author), by);

        if (earlier) {
          fields.set(name, earlier);
        } else {
          fields.delete(name);
        }

        back.push({
          name,
          ...(earlier && { value: earlier.value }),
          writer: earlier ? names.place(earlier.writer) : 0,
          replaced: field.value,
        });
      }

      const keptParts = kept.map(({ name, writer }): Kept => ({
        field: name,
        reason: KeptReason.changed,
        writer: this.#keptWriter(writer, by, names),
      }));

      const isListed = this.#wrong !== "kept_not_listed";

      if (isListed || back.length > 0) {
        lines.push({ objectId, back, keptParts: isListed ? keptParts : [] });
      }

      next.set(
        objectId,
        [...fields.values()].toSorted((a, b) => inBytes(a.name, b.name)),
      );
    }

    return { lines, next };
  }

  #keptWriter(writer: Author, by: Author, names: Names): number {
    if (this.#wrong === "kept_not_listed" || this.#wrong === "kept_without_writer") {
      return 0;
    }

    return names.place(this.#wrong === "kept_by_who_asks" ? by : writer);
  }

  #changed(name: string, earlier: OwnField | undefined, by: Author): OwnField | undefined {
    if (!earlier) {
      const isKept = this.#wrong === "goes_back_to_nothing";

      return isKept ? { name, value: nothing, writer: by } : undefined;
    }

    if (this.#wrong === "nothing_goes_away" && earlier.value.kind.case === "nothing") {
      return undefined;
    }

    return this.#wrong === "undo_is_the_writer" ? { ...earlier, writer: by } : earlier;
  }

  #gone(objectId: string, fields: number): ReadonlyArray<UndoneObject> {
    const gone: Kept = { field: "", reason: KeptReason.deleted, writer: 0 };

    if (this.#wrong === "deleted_not_listed") {
      return [];
    }

    if (this.#wrong === "deleted_comes_back") {
      return [{ objectId, back: [], keptParts: [{ ...gone, field: "x" }] }];
    }

    const count = this.#wrong === "deleted_twice_listed" ? fields : 1;

    return [{ objectId, back: [], keptParts: Array.from({ length: count }, () => gone) }];
  }

  /** Each point of "An entry fits" that this entry breaks, by the name of the damage that shows it. */
  brokenPoints(
    { kind, writers }: Entry,
    author: Author,
    position: number,
    objects: Objects,
    deleted: ReadonlySet<string>,
  ): ReadonlyArray<string> {
    const broken = new Set<string>();

    const mark = (name: string, isBroken: boolean): void => {
      if (isBroken) {
        broken.add(name);
      }
    };

    if (kind.case === "runStarted") {
      mark("start_by_hand", !author.agent);
      mark("start_at_another_place", author.agent !== undefined && author.agent.run !== position);
      mark("list", writers.length !== 1);

      return [...broken];
    }

    const problem = this.problem(author);
    mark("acting_run_other", problem === "missing" || problem === "none");
    mark("acting_agent_other", problem === "agent");
    mark("acting_person_other", problem === "person");
    mark("acting_run_of_before", problem === "ended" || problem === "undone");

    if (kind.case === "runEnded") {
      const target = this.runs.get(kind.value.run);
      mark("target_run_missing", !target);
      mark("target_run_of_before", target !== undefined && target.state !== "open");
      mark("end_reason_unknown", !isIn(RunEnd, kind.value.reason));
      mark("end_writer_more", writers.length !== 1);
    }

    if (kind.case === "undo") {
      const target = this.runs.get(kind.value.run);
      mark("target_run_missing", !target);
      mark("target_run_of_before", target?.state === "undone");
      this.#checkLines(kind.value, writers, target?.author, objects, deleted, mark);
    }

    return [...broken];
  }

  #checkLines(
    { objects: lines }: Undo,
    writers: ReadonlyArray<Author>,
    target: Author | undefined,
    objects: Objects,
    deleted: ReadonlySet<string>,
    mark: (name: string, isBroken: boolean) => void,
  ): void {
    const ids = lines.map(({ objectId }) => objectId);
    mark("undo_line_twice", hasTwice(ids));
    mark("undo_lines_swapped", isMixed(ids));
    const used = new Names(undefined, writers[0]);

    const isOfRun = (writer: Author | undefined): boolean =>
      writer !== undefined && target !== undefined && sameAuthor(writer, target);

    for (const { objectId, back, keptParts } of lines) {
      const held = objects.get(objectId)?.fields;
      const [only] = keptParts;

      if (deleted.has(objectId)) {
        mark("undo_deleted_with_back", back.length > 0);
        mark("undo_deleted_with_two", keptParts.length > 1);
        mark("undo_line_empty", keptParts.length === 0);
        mark("undo_deleted_with_name", only !== undefined && only.field !== "");
        mark("undo_deleted_reason", only?.reason === KeptReason.changed);
        mark("undo_deleted_reason_unknown", !isIn(KeptReason, only?.reason ?? 0));
        mark("undo_deleted_writer", only !== undefined && only.writer !== 0);
        continue;
      }

      if (!held) {
        mark(only?.field === "" ? "undo_line_added" : "undo_line_of_nothing", true);
        used.place(writers[(only?.writer ?? 0) - 1] ?? writers[0] ?? { id: "" });
        continue;
      }

      if (back.length === 0 && only?.field === "" && only.reason === KeptReason.deleted) {
        mark("undo_line_as_deleted", true);
        continue;
      }

      const wentBack = back.map(({ name }) => name);
      const stayed = keptParts.map(({ field }) => field);
      mark("undo_line_empty", back.length + keptParts.length === 0);
      mark("undo_back_twice", hasTwice(wentBack));
      mark("undo_back_swapped", isMixed(wentBack));
      mark("undo_kept_twice", hasTwice(stayed));
      mark("undo_kept_swapped", isMixed(stayed));
      mark(
        "undo_in_back_and_kept",
        wentBack.some((name) => stayed.includes(name)),
      );

      for (const { name, value, writer: number, replaced } of back) {
        const field = held.find((one) => one.name === name);
        const writer = writers[number - 1];
        const isOwn = field !== undefined && isOfRun(field.writer);
        mark("undo_back_missing_field", !field);
        mark("undo_back_of_another", field !== undefined && !isOwn);
        mark("undo_back_replaced", isOwn && !same(field.value, replaced));
        mark("undo_back_without_writer", value !== undefined && number === 0);
        mark("undo_back_without_value", value === undefined && number !== 0);
        mark("undo_back_to_the_run", value !== undefined && isOfRun(writer));
        mark("list", number !== 0 && !writer);

        if (writer) {
          used.place(writer);
        }
      }

      for (const { field: name, reason, writer: number } of keptParts) {
        const field = held.find((one) => one.name === name);
        const writer = writers[number - 1];
        const isTwice = wentBack.includes(name);
        const isSame = field && writer && sameAuthor(field.writer, writer);
        mark("undo_kept_without_name", name === "");
        mark("undo_kept_missing_field", name !== "" && !field);
        mark("undo_kept_deleted", reason === KeptReason.deleted);
        mark("undo_kept_reason_unknown", !isIn(KeptReason, reason));
        mark("undo_kept_without_writer", number === 0);
        mark("undo_kept_of_the_run", !isTwice && isOfRun(writer));
        mark("undo_kept_writer_other", !isTwice && !!field && !!writer && !isSame);
        mark("list", number !== 0 && !writer);

        if (writer) {
          used.place(writer);
        }
      }
    }

    this.#checkList(used.list, writers, mark);
  }

  #checkList(
    used: ReadonlyArray<Author>,
    writers: ReadonlyArray<Author>,
    mark: (name: string, isBroken: boolean) => void,
  ): void {
    const once = writers.filter(
      (writer, at) => writers.findIndex((one) => sameAuthor(one, writer)) === at,
    );

    const isAllUsed = once.every((writer) => used.some((one) => sameAuthor(one, writer)));
    const isInOrder = used.every((author, at) => sameAuthor(author, once[at]));
    mark("undo_writer_twice", once.length < writers.length);
    mark("undo_run_listed", !isAllUsed);
    mark("undo_kept_writers_first", isAllUsed && !isInOrder);
  }
}

const isIn = (reasons: object, reason: number): boolean => Object.values(reasons).includes(reason);

const hasTwice = (names: ReadonlyArray<string>): boolean => new Set(names).size < names.length;

const isMixed = (names: ReadonlyArray<string>): boolean =>
  names.some((name, at) => at > 0 && inBytes(names[at - 1] ?? "", name) > 0);
