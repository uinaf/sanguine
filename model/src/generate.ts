import { largestName } from "@sanguine.build/core/inside";
import {
  frameDamages,
  generatedDamages,
  runDamages,
  runsAsStored,
  strangeField,
  unknownValue,
} from "./damage.ts";
import type { Damage } from "./damage.ts";
import { cutNames, misfitNames } from "./damage-parts.ts";
import { objectSize, valueSize, viewObjects } from "./document.ts";
import type { Document } from "./document.ts";
import { idLimit, lastNumber, maxBytes, maxSize, RunEnd, valueLimit } from "./messages.ts";
import { usualTime } from "./messages.ts";
import type {
  Author,
  Change,
  Create,
  Edit,
  Field,
  From,
  Place,
  Point,
  Proposal,
  RunRequest,
  Sender,
  Value,
} from "./messages.ts";
import { isTreeDamage } from "./damage-tree.ts";
import { atTop, farPoint, keyOf, longestKey, make, move, remove, reorder } from "./placing.ts";
import { isWriter0 } from "./raw.ts";
import { clientOf, openModel } from "./model.ts";
import type { Model } from "./model.ts";
import { Random } from "./random.ts";
import { changesTurns, checkTurns, generatedTurns, Run, strangeInputs } from "./run.ts";
import { isOpen } from "./runs.ts";
import { upTo } from "./seen.ts";
import type { Question } from "./host.ts";
import type { Op, Wrong } from "./run.ts";
import { byBytes, nothing, same, sortedIds, textSize, valueOf } from "./values.ts";
import type { NamedObject } from "./writers.ts";

type Kind = "plain" | "deep" | "pages" | "crowd" | "large" | "work";

const strangeTexts = [
  "Card",
  "\u00e9",
  "e\u0301",
  "\uff5e",
  "\u{10000}",
  "\u0000",
  "__proto__",
  "constructor",
  "a\nb",
  " a",
  "\ufeffa",
  "x".repeat(idLimit),
  `${"x".repeat(idLimit - 1)}y`,
  "\u00e9".repeat(idLimit / 2),
] as const;

const scripts = [
  "\u041c\u044b \u0432\u043c\u0435\u0441\u0442\u0435. ",
  "\u0646\u0631\u0633\u0645 \u0645\u0639\u0627 ",
  "\u00e9x",
  "\u6211\u4eec",
  "\u{1fa78}\u{1f3a8}",
  "a\u011f\u6f22\u{1fa78}",
];

const longTexts = scripts.flatMap((script) =>
  [258, 346, 700].map((length) => script.repeat(length).slice(0, length)),
);

const valueTexts = [...strangeTexts, ...longTexts] as const;

const alikeNames = ["a", "A", " a", "\u00e9", "e\u0301", "aa"];

const commonNumbers = [
  0,
  1,
  -1,
  2,
  3,
  63,
  64,
  65,
  100,
  127,
  128,
  129,
  255,
  256,
  -64,
  -65,
  -128,
  8191,
  8192,
  16_383,
  16_384,
  32_767,
  32_768,
  65_535,
  65_536,
  2 ** 31 - 1,
  2 ** 31,
  -(2 ** 31),
  2 ** 32,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
] as const;

export const generate = (seed: number, steps: number): ReadonlyArray<Op> => {
  const random = new Random(seed);
  const first = random.weighted({ plain: 74, deep: 5, pages: 3, crowd: 9, large: 9 });
  const isWork = first === "plain" && new Random(seed ^ 0x4d_4d_4d_4d).chance(45);
  const kind = isWork ? "work" : first;

  const world = new World(
    random,
    new Random(seed ^ 0x5a_5a_5a_5a),
    new Random(seed ^ 0x3c_3c_3c_3c),
    new Random(seed ^ 0x69_69_69_69),
    new Random(seed ^ 0x17_17_17_17),
    new Random(seed ^ 0x2b_2b_2b_2b),
    new Random(seed ^ 0x47_47_47_47),
    new Random(seed ^ 0x6e_6e_6e_6e),
    seed % 4 === 1,
    kind,
  );

  const most = { plain: steps, work: steps, deep: steps, pages: 30, crowd: steps, large: 14 }[kind];

  return Array.from({ length: Math.min(steps, most) }, () => [
    world.nextOp(),
    ...world.questions(),
    ...world.snapshots(),
  ]).flat();
};

interface Client {
  readonly id: string;
  readonly sent: Array<Proposal>;
  next: number;
  oldest: number;
}

interface Actor {
  readonly sender: Sender;
  readonly run: number;
}

const byHand: Actor = { sender: { id: "ann" }, run: 0 };

type Parents = ReadonlyMap<string, string>;

const parentsIn = (document: Document): Map<string, string> =>
  new Map([...document.objects].map(([id, { place }]) => [id, place.parentId]));

const follow = (parents: Map<string, string>, { kind }: Change): void => {
  if (kind.case === "create" || (kind.case === "move" && parents.has(kind.value.objectId))) {
    parents.set(kind.value.objectId, kind.value.place.parentId);
  }

  if (kind.case === "delete") {
    parents.delete(kind.value.objectId);
  }
};

const childrenOf = (parents: Parents, id: string): ReadonlyArray<string> =>
  [...parents].flatMap(([child, parent]) => (parent === id ? [child] : []));

interface Sight {
  readonly parents: Map<string, string>;
  readonly screen: Parents;
}

class World {
  readonly #random: Random;
  readonly #frames: Random;
  readonly #seen: Random;
  readonly #holds: Random;
  readonly #hasHolds: boolean;
  readonly #parts: Random;
  readonly #trees: Random;
  readonly #passes: Random;
  readonly #ends: Random;
  readonly #screens = new Map<string, Document>();
  readonly #kind: Kind;
  readonly #run = new Run<Model>(openModel());
  readonly #clients: ReadonlyArray<Client>;
  readonly #removalClient: Client = { id: "removal", sent: [], next: 1, oldest: 1 };
  readonly #people: readonly [Sender, ...Array<Sender>];
  readonly #agents: readonly [Sender, ...Array<Sender>];
  readonly #ids: Array<string>;
  readonly #names: readonly [string, ...Array<string>];
  readonly #asksAlways: boolean;
  #made = 0;
  #removalMade = 0;
  #time = usualTime;
  readonly #pending: Array<Op> = [];
  readonly #hasEnds: boolean;

  constructor(
    random: Random,
    frames: Random,
    seen: Random,
    parts: Random,
    holds: Random,
    trees: Random,
    passes: Random,
    ends: Random,
    hasEnds: boolean,
    kind: Kind,
  ) {
    this.#random = random;
    this.#trees = trees;
    this.#passes = passes;
    this.#ends = ends;
    this.#hasEnds = hasEnds;
    this.#frames = frames;
    this.#seen = seen;
    this.#parts = parts;
    this.#holds = holds;
    this.#hasHolds = holds.chance(60);
    this.#kind = kind;
    this.#asksAlways = random.chance(50);
    const clients = kind === "crowd" ? random.between(20, 45) : random.between(1, 4);
    const areAlike = random.chance(35);
    this.#clients = Array.from({ length: clients }, (_, at) => {
      const strange = random.chance(20) ? random.pick(strangeTexts).slice(0, 20) : "client";
      const id = (areAlike && alikeNames[at]) || `${strange}${at}`;

      return { id, sent: [], next: 1, oldest: 1 };
    });
    const strange = random.pick(strangeTexts);
    this.#people = [{ id: "ann" }, { id: "Ann" }, { id: "bot" }, { id: strange }];
    this.#agents = [
      { id: "bot", agent: { personId: "ann" } },
      { id: "bot", agent: { personId: "ben" } },
      { id: "ann", agent: { personId: "ann" } },
      { id: strange, agent: { personId: frames.pick(strangeTexts) } },
      { id: "a".repeat(idLimit), agent: { personId: "a".repeat(idLimit) } },
    ];
    this.#ids = [...alikeNames, "ab", random.pick(strangeTexts), "\uff5e1", "\u{10000}1"];
    this.#names = [
      "x",
      "X",
      "xy",
      random.pick(strangeTexts),
      "\u00e9",
      "e\u0301",
      "\uff5e",
      "\u{10000}",
    ];
  }

  nextOp(): Op {
    const pending = this.#pending.shift();

    if (pending !== undefined) {
      return this.#send(pending);
    }

    if (this.#hasEnds && this.#ends.chance(16)) {
      return this.#send(this.#endAccess());
    }

    return this.#send(this.#kind === "pages" ? this.#opOverPages() : this.#chooseOp());
  }

  #send(op: Op): Op {
    const work = this.#run.plan(op, openModel());

    if (op.tag === "read" && (op.copy === "changes" || op.turn === "changes_started")) {
      this.#run.readOutOfTurn(op, openModel());
    }

    if (work.fresh) {
      this.#run.restart(openModel());
    }

    for (const sent of work.inputs) {
      this.#run.send(sent);
    }

    return op;
  }

  #endAccess(): Op {
    const state = this.#run.core.state();
    const personId = this.#pickPerson();
    const endsRuns = this.#ends.chance(50);
    const op: Op = { tag: "endAccess", personId, endsRuns };

    if (state.open !== null || state.confirmed.head === lastNumber) {
      return op;
    }

    const ended = state.confirmed.head + 1;

    this.#pending.push({ tag: "stored", headOff: 0 }, ...this.#afterEnd(personId, ended));

    return op;
  }

  #pickPerson(): string {
    const state = this.#run.core.state();
    const open = state.open?.proposals ?? [];

    const openRuns = [...state.decided.runs.values()].flatMap(({ author, state: run }) =>
      run.tag === "open" && author.agent !== undefined ? [author.agent.personId] : [],
    );

    const openEdits = [
      ...open.map(({ sender }) => sender.agent?.personId ?? sender.id),
      ...this.#clients.flatMap(({ sent }) =>
        sent.slice(-4).map(({ sender }) => sender.agent?.personId ?? sender.id),
      ),
    ];

    const agentPeople = [
      ...this.#agents.flatMap(({ agent }) => (agent === undefined ? [] : [agent.personId])),
      ...openRuns,
    ];

    const removed = [...state.decided.ends.keys()];
    const people = [...this.#people.map(({ id }) => id), ...agentPeople, ...openEdits];

    const candidates = [
      ...openRuns,
      ...openRuns,
      ...agentPeople,
      ...openEdits,
      ...openEdits,
      ...removed,
      ...removed,
      ...people,
    ];

    return this.#ends.pickFrom(candidates) ?? "ann";
  }

  #afterEnd(personId: string, ended: number): ReadonlyArray<Op> {
    const old = ended > 0 ? this.#ends.between(0, ended - 1) : 0;
    const isAtEnd = this.#ends.chance(50);
    const fresh = isAtEnd ? ended : ended + this.#ends.between(1, 3);
    const agents = this.#agents.filter(({ agent }) => agent?.personId === personId);
    const agent = this.#ends.pickFrom(agents);

    const stale = this.#removalProposal({ id: personId }, old, {
      changes: [this.#removalCreate()],
      run: 0,
    });

    const other = this.#removalProposal({ id: "stranger" }, undefined, {
      changes: [this.#removalCreate()],
      run: 0,
    });

    const staleAgent = agent
      ? this.#removalProposal(agent, old, { changes: [this.#removalCreate()], run: 0 })
      : undefined;

    const freshPerson = this.#removalProposal({ id: personId }, fresh, {
      changes: [this.#removalCreate()],
      run: 0,
    });

    const freshAgent = agent
      ? this.#removalProposal(agent, fresh, { changes: [this.#removalCreate()], run: 0 })
      : undefined;

    const staleGroup = [stale, ...(staleAgent ? [staleAgent] : []), other];
    const freshGroup = [freshPerson, ...(freshAgent ? [freshAgent] : [])];

    return [
      { tag: "decide", proposals: staleGroup },
      { tag: "decide", proposals: freshGroup },
    ];
  }

  #removalCreate(): Change {
    this.#removalMade += 1;

    return make(`rem${this.#removalMade}`, "", {
      hex: "80",
      point: { x: this.#removalMade, y: 0 },
      fields: [],
    });
  }

  #removalProposal(
    sender: Sender,
    passPosition: number | undefined,
    { changes, run }: { readonly changes: ReadonlyArray<Change>; readonly run: number },
  ): Proposal {
    const client = this.#removalClient;
    const number = client.next;
    const digest = new Uint8Array(32);

    client.next += 1;
    this.#removalMade += 1;
    digest.set([this.#removalMade >>> 8, this.#removalMade & 255], 0);
    digest.set([this.#ends.between(0, 255)], 31);

    const edit: Edit = {
      clientId: client.id,
      number,
      digest,
      changes,
      run,
      countsIn: "",
      ...largestName,
    };

    const can = {
      canView: true,
      canEdit: true,
      canSuggest: false,
      canComment: false,
      canAdmin: false,
      canApprove: false,
      canExport: false,
    };

    return {
      sender,
      oldestOpenEdit: 1,
      edit,
      ...(passPosition === undefined ? null : { can, passPosition }),
    };
  }

  questions(): ReadonlyArray<Op> {
    const random = this.#random;

    if (!this.#asksAlways && random.chance(70)) {
      return [];
    }

    const next = random.weighted({ own: 87, lost: 6, zero: 4, other: 3 });
    const { number } = this.#run.host;

    const question: Question = {
      after:
        next === "zero"
          ? "zero"
          : next === "other"
            ? random.pick([number + 1, number + 2, Math.max(0, number - 1), lastNumber])
            : "own",
      isLost: next === "lost" || (next !== "own" && random.chance(50)),
    };

    this.#run.ask(question);

    return [{ tag: "changes", ...question }];
  }

  snapshots(): ReadonlyArray<Op> {
    const random = this.#parts;
    const isLarge = this.#kind === "large" || this.#kind === "pages";

    if (!random.chance(isLarge ? 60 : 30)) {
      return [];
    }

    const next = random.weighted({ part: 77, open: 10, check: 10, late_part: 3 });

    if (next === "part") {
      const turns = { next: 40, start: 25, rest: 25, skipped: 5, stopped: 5 };

      return [{ tag: "part", turn: random.weighted(turns) }];
    }

    if (next === "late_part") {
      const op: Op = { tag: "late_part" };

      for (const sent of this.#run.plan(op, openModel()).inputs) {
        this.#run.send(sent);
      }

      return [op];
    }

    if (next === "check") {
      const by = random.chance(75) ? "replay" : "itself";

      return [{ tag: "check", by, wrong: this.#wrong() }];
    }

    const op: Op = {
      tag: "open",
      misfit: random.chance(50) ? "none" : (random.pickFrom(misfitNames) ?? "none"),
      ...(random.chance(30) && { cut: random.pickFrom(cutNames) ?? "at_every_place" }),
      after: random.pick([0, 0, 1, 2, 5]),
      landed: random.chance(50),
    };

    const { inputs } = this.#run.plan(op, openModel());
    this.#run.restart(openModel());

    for (const sent of inputs) {
      this.#run.send(sent);
    }

    return [op];
  }

  #wrong(): Wrong {
    const random = this.#parts;

    const next = random.weighted({
      nothing: 15,
      cut: 10,
      other: 50,
      misfit: 10,
      turn: 10,
      behind: 5,
    });

    switch (next) {
      case "other":
        return { tag: "other", at: random.between(0, 1_000_000) };
      case "cut":
        return { tag: "cut", cut: random.pickFrom(cutNames) ?? "at_every_place" };
      case "misfit":
        return { tag: "misfit", misfit: random.pickFrom(misfitNames) ?? "one_missing" };
      case "turn":
        return { tag: "turn", turn: random.pick(checkTurns) };
      case "nothing":
      case "behind":
        return { tag: next };
    }
  }

  #opOverPages(): Op {
    const { log, open } = this.#run;

    if (open.length === 0 && this.#objects().length > 0 && this.#random.chance(20)) {
      return this.#decide(this.#muchWork());
    }

    if (log.length > 0) {
      return this.#random.chance(65) ? this.#readOutOfTurn() : this.#chooseOp();
    }

    return open.length > 0
      ? { tag: "stored", headOff: 0 }
      : { tag: "decide", proposals: this.#moreThanOnePage(), savedAt: this.#savedAt() };
  }

  #readOutOfTurn(): Op {
    const random = this.#random;
    const copy = random.pick(["confirmed", "decided", "shown", "changes"] as const);
    const turn = copy === "changes" ? random.pick(changesTurns) : random.pick(generatedTurns);

    return { tag: "read", copy, turn };
  }

  #chooseOp(): Op {
    const random = this.#random;

    if (random.chance(2)) {
      return { tag: "strange", what: random.pickFrom(cheapInputs) ?? "empty" };
    }

    if (random.chance(4)) {
      return this.#readOutOfTurn();
    }

    if (this.#run.forgotten.length > 0 && random.chance(40)) {
      return this.#restart();
    }

    const isOpen = this.#run.open.length > 0;

    const next = isOpen
      ? random.weighted({ stored: 66, dropped: 18, decide: 3, preview: 3, load: 3, restart: 7 })
      : random.weighted({ decide: 60, preview: 15, load: 15, restart: 4, stored: 3, dropped: 3 });

    switch (next) {
      case "decide":
        return this.#decide(this.#group());
      case "preview":
        return { tag: "preview", proposals: this.#group() };
      case "stored":
        return { tag: "stored", headOff: this.#headOff() };
      case "dropped": {
        const answer = random.pick(["forget", "forget", "tooLarge"] as const);

        return { tag: "dropped", headOff: this.#headOff(), answer };
      }

      case "load": {
        const undo = random.chance(15) ? this.#undoToDamage() : null;

        if (undo) {
          return undo;
        }

        const inside = random.chance(50) ? "none" : random.pick(generatedDamages);
        const isFrame = inside !== "none" && this.#frames.chance(40);
        const damage = isFrame ? this.#frames.pick(frameDamages) : inside;
        const some = random.chance(12) ? [] : this.#proposals(random.between(1, 3));
        const proposals = [...some, ...this.#editToDamage(damage)];
        const afterOff = random.chance(88) ? 0 : random.pick([-1, 1]);

        const heldIds = this.#heldIds(proposals);

        return { tag: "load", proposals, damage, afterOff, savedAt: this.#savedAt(), heldIds };
      }

      case "restart":
        return this.#restart();
    }
  }

  #decide(proposals: ReadonlyArray<Proposal>): Op {
    const heldIds = this.#heldIds(proposals);
    const { head } = this.#run.core.state().confirmed;

    const grants = proposals.map((proposal) => {
      if (!this.#passes.chance(35)) {
        return proposal;
      }

      return {
        ...proposal,
        passPosition: this.#passes.between(0, head),
        can: {
          canView: true,
          canEdit: this.#passes.chance(85),
          canAdmin: false,
          canApprove: false,
          canExport: false,
          canComment: false,
          canSuggest: false,
        },
      };
    });

    return { tag: "decide", proposals: grants, savedAt: this.#savedAt(), heldIds };
  }

  #heldIds(proposals: ReadonlyArray<Proposal>): ReadonlyArray<string> {
    const holds = this.#holds;

    if (!this.#hasHolds || holds.chance(65)) {
      return [];
    }

    const { document, runs } = this.#run.core.state().decided;
    const edits = proposals.map(({ edit }) => edit);

    const written = edits.flatMap(({ changes }) =>
      changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId])),
    );

    const undone = edits.flatMap(({ request }) =>
      request?.kind.case === "undoRun"
        ? [...(runs.get(request.kind.value.run)?.wrote?.keys() ?? [])]
        : [],
    );

    const from = {
      written,
      undone: undone.length > 0 ? undone : written,
      live: [...document.objects.keys()],
      gone: [...document.deleted, "missing"],
    };

    return sortedIds(
      Array.from({ length: holds.pick([1, 1, 2, 3]) }, () => {
        const next = holds.weighted({ written: 45, undone: 35, live: 12, gone: 8 });

        return holds.pickFrom(from[next]) ?? "missing";
      }),
    );
  }

  #savedAt(): number {
    const frames = this.#frames;
    const next = frames.weighted({ same: 45, later: 40, older: 7, first: 4, last: 4 });

    if (next === "later") {
      this.#time += frames.pick([1, 1, 100, 1_798_140_000_000]);
    }

    return {
      same: this.#time,
      later: this.#time,
      older: Math.max(1, this.#time - frames.between(1, 2000)),
      first: 1,
      last: lastNumber,
    }[next];
  }

  #restart(): Op {
    const random = this.#random;

    return { tag: "restart", landed: random.chance(50), chunk: random.pick([0, 0, 1, 3]) };
  }

  #headOff(): number {
    const random = this.#random;

    return random.chance(88) ? 0 : random.pick([-1, -1, 1, -this.#run.open.length]);
  }

  #group(): ReadonlyArray<Proposal> {
    const random = this.#random;

    if (this.#kind === "large") {
      return this.#proposals(random.between(1, 2));
    }

    if (random.chance(10)) {
      return this.#numbersBelowAnAnswer();
    }

    if (this.#kind === "crowd" && random.chance(40)) {
      return this.#proposals(random.between(20, 40));
    }

    const several = random.between(5, random.chance(10) ? 24 : 8);

    return this.#proposals(random.pick([0, 1, 1, 1, 1, 2, 2, 3, 4, several]));
  }

  #moreThanOnePage(): ReadonlyArray<Proposal> {
    const objects = Math.ceil(maxBytes.view / limit) + this.#random.between(2, 8);

    return this.#proposals(1).flatMap((proposal) =>
      Array.from({ length: Math.ceil(objects / 3) }, (_, at) => {
        const changes = Array.from({ length: 3 }, () => this.#createOf(limit, new Map()));

        return withChanges(proposal, at + 1, changes);
      }),
    );
  }

  #muchWork(): ReadonlyArray<Proposal> {
    const random = this.#random;
    const [first] = this.#clients;

    return this.#objects().flatMap(({ id, place, fields }) => {
      const name = random.pickFrom(fields)?.name ?? "x";

      const change = {
        delete: remove(id, place.parentId),
        shorten: set(id, name, this.#value()),
        add: set(id, "new", nothing),
        moved: remove(id, "elsewhere"),
      }[random.weighted({ delete: 60, shorten: 15, add: 15, moved: 10 })];

      return first
        ? [withChanges(this.#newProposal(first, []), this.#number(first), [change])]
        : [];
    });
  }

  #proposals(count: number): ReadonlyArray<Proposal> {
    const random = this.#random;
    const proposals: Array<Proposal> = [];

    for (let at = 0; at < count; at += 1) {
      const twin = random.chance(8) ? random.pickFrom(proposals) : undefined;
      proposals.push(twin ?? this.#proposal(proposals));
    }

    return proposals;
  }

  #proposal(before: ReadonlyArray<Proposal>): Proposal {
    const random = this.#random;
    const client = random.pickFrom(this.#clients);

    if (!client) {
      throw new Error("a world has at least one client");
    }

    const old = random.chance(30) ? this.#oldProposal(client) : undefined;
    const proposal = old ?? this.#newProposal(client, before);
    client.sent.push(proposal);

    return proposal;
  }

  #editToDamage(damage: Damage): ReadonlyArray<Proposal> {
    if (isTreeDamage(damage) || isWriter0(damage)) {
      return this.#treeToDamage();
    }

    const target = this.#random.pickFrom(this.#objects().filter(({ fields }) => fields.length > 1));
    const field = this.#random.pickFrom(target?.fields ?? []);
    const isDelete = damage.startsWith("deleted");
    const isFrame = frameDamages.some((name) => name === damage);

    if (!target || !field || !(isDelete || isFrame || damage.startsWith("replaced"))) {
      return [];
    }

    const name = damage === "replaced_writer_added" ? "nobody wrote this" : field.name;
    const write = set(target.id, name, this.#value());
    const both = [write, remove(target.id, target.place.parentId)];
    const changes = isFrame ? both : both.filter((_, at) => at === (isDelete ? 1 : 0));

    const edit = withChanges(this.#proposal([]), lastNumber - 2, changes, this.#actor());

    return [upTo(edit, this.#run.core.state().decided.head)];
  }

  #undoToDamage(): Op | null {
    const random = this.#random;
    const { runs } = this.#run.core.state().decided;
    const good = [...runs].filter(([, run]) => run.state.tag !== "undone");
    const [run] = random.pickFrom(good.filter(([, { wrote }]) => (wrote?.size ?? 0) > 0)) ?? [];

    if (run === undefined) {
      return null;
    }

    const { sender, run: acting } = this.#actor();
    const plain = withChanges(this.#proposal([]), lastNumber - 2, []);
    const request: RunRequest = { kind: { case: "undoRun", value: { run } } };
    const proposal = { ...plain, sender, edit: { ...plain.edit, run: acting, request } };
    const damage = random.pick([...runDamages, ...runsAsStored]);
    const proposals = [proposal];
    const heldIds = this.#heldIds(proposals);

    return { tag: "load", proposals, damage, afterOff: 0, savedAt: this.#savedAt(), heldIds };
  }

  #treeToDamage(): ReadonlyArray<Proposal> {
    const parents = parentsIn(this.#document());
    const root = this.#newId();
    const top = this.#trees.pickFrom([...parents.keys()]) ?? "";
    const [inner, last, other] = ["inner", "last", "other"].map((name) => `${name}${this.#made}`);

    if (inner === undefined || last === undefined || other === undefined) {
      throw new Error("three names give three ids");
    }

    const first = this.#proposal([]);
    const next = this.#proposal([]);

    const changes = [
      make(root, top, this.#where()),
      make(inner, root, this.#where()),
      make(last, inner, this.#where()),
      make(other, "", this.#where()),
    ];

    const writes = [
      this.#dragOf(last, inner),
      this.#orderOf(last, inner),
      make(`new${this.#made}`, root, this.#where()),
      move(inner, null, root, this.#where()),
      this.#dragOf(last, inner),
      move(other, "", root, this.#where()),
      remove(last, inner),
      remove(inner, root),
    ];

    return [withChanges(first, lastNumber - 4, changes), withChanges(next, lastNumber - 3, writes)];
  }

  #numbersBelowAnAnswer(): ReadonlyArray<Proposal> {
    const random = this.#random;

    const found = this.#clients.flatMap((client) => {
      const { floor, settled } = clientOf(this.#run.core.state().decided, client.id);

      return client.sent.flatMap((first) => {
        const { number, digest } = first.edit;
        const isAnswer = same(settled.get(number)?.digest, digest);
        const free = number - 1;

        return isAnswer && free >= floor && !settled.has(free) ? [{ client, first, free }] : [];
      });
    });

    const one = random.pickFrom(found);

    if (!one) {
      return this.#proposals(1);
    }

    const { client, first, free } = one;
    const { number } = first.edit;
    const next = this.#newProposal(client, []);

    return [
      { ...first, oldestOpenEdit: random.pick([number, number, free]) },
      { ...next, oldestOpenEdit: 1, edit: { ...next.edit, number: free } },
    ];
  }

  #oldProposal(client: Client): Proposal | undefined {
    const random = this.#random;
    const { floor } = clientOf(this.#run.core.state().decided, client.id);
    const atFloor = client.sent.filter(({ edit }) => edit.number === floor);
    const below = client.sent.filter(({ edit }) => edit.number < floor);
    const from = random.pick([client.sent, client.sent.slice(-4), atFloor, below]);
    const first = random.pickFrom(from) ?? random.pickFrom(client.sent);

    if (!first) {
      return undefined;
    }

    const { edit } = first;

    const oldestOpenEdit = random.chance(50)
      ? first.oldestOpenEdit
      : this.#oldestOpen(client, edit.number);

    const again = (change: Partial<Edit>): Proposal => ({
      ...first,
      oldestOpenEdit,
      edit: { ...edit, ...change },
    });

    if (random.chance(25)) {
      return again({ digest: this.#otherDigest(edit.digest) });
    }

    return again(random.chance(25) ? { changes: this.#changes([], client) } : {});
  }

  #newProposal(client: Client, before: ReadonlyArray<Proposal>): Proposal {
    const random = this.#random;
    const number = this.#number(client);

    const { sender, run, ...work } = this.#work(before, client);

    const edit: Edit = {
      clientId: client.id,
      number,
      digest: this.#digest(),
      run,
      countsIn: "",
      ...largestName,
      ...work,
    };

    return this.#withSeen({
      sender,
      oldestOpenEdit: this.#oldestOpen(client, number),
      edit: random.chance(8) ? this.#withUnknownPart(edit, before) : edit,
    });
  }

  #withSeen(proposal: Proposal): Proposal {
    const random = this.#seen;
    const { head, document } = this.#run.core.state().decided;

    if (!proposal.sender.agent && random.chance(90)) {
      return proposal;
    }

    const changes = proposal.edit.changes.map((change): Change => {
      const last = lastWrite(document, change);

      const seenUpTo = {
        head,
        last,
        before: Math.max(0, last - 1),
        any: random.between(0, head),
        above: head + random.between(1, 2),
      }[
        random.weighted({
          head: this.#kind === "work" ? 700 : 78,
          last: 8,
          before: 6,
          any: 6,
          above: 2,
        })
      ];

      return { ...change, seenUpTo };
    });

    const countsIn = random.pick(["h1", "h1", "h2", ""]);

    return { ...proposal, edit: { ...proposal.edit, changes, countsIn } };
  }

  #work(
    before: ReadonlyArray<Proposal>,
    client: Client,
  ): Actor & Pick<Edit, "changes" | "request"> {
    const random = this.#random;
    const { decided } = this.#run.core.state();
    const open = [...decided.runs].filter(([run]) => isOpen(decided.runs, run)).length;
    const isWork = this.#kind === "work";
    const start = open < 2 ? (isWork ? 25 : 9) : 2;

    const next = random.weighted({
      changes: 100,
      start,
      end: 3,
      undo: decided.runs.size > 0 ? (isWork ? 5 : 9) : 1,
    });

    if (next === "changes") {
      if (isWork) {
        const isEmpty = this.#parents(before).size < 4;
        const actor = isEmpty ? byHand : this.#actor(before);

        return { ...actor, changes: this.#sharedWork(before, client) };
      }

      const actor = this.#actor(before);

      const isLarge = this.#kind === "large";

      return {
        ...actor,
        changes: isLarge
          ? this.#largeChanges(before)
          : this.#changes(before, client, isQuiet(actor)),
      };
    }

    if (next === "start") {
      return this.#start();
    }

    const actor = this.#actor(before);
    const run = this.#target(before);
    const reason = random.pick([RunEnd.finished, RunEnd.stopped, RunEnd.failed]);
    const changes = random.chance(3) ? this.#changes(before, client) : [];

    return next === "end"
      ? { ...actor, changes, request: { kind: { case: "endRun", value: { run, reason } } } }
      : { ...actor, changes, request: { kind: { case: "undoRun", value: { run } } } };
  }

  #start(): Actor & Pick<Edit, "changes" | "request"> {
    const random = this.#random;
    const isGood = random.chance(92);
    const name = random.pick(["Move by a week", "a", random.pick(strangeTexts)]);
    const plannedObjects = random.pick([0, 0, 1, 2 ** 32 - 1]);

    return {
      sender: isGood || random.chance(50) ? random.pick(this.#agents) : random.pick(this.#people),
      run: isGood || random.chance(50) ? 0 : this.#target([]),
      changes: [],
      request: { kind: { case: "startRun", value: { name, plannedObjects } } },
    };
  }

  #actor(before: ReadonlyArray<Proposal> = []): Actor {
    const random = this.#random;

    const next = random.weighted(
      this.#kind === "work" ? { person: 37, open: 60, any: 3 } : { person: 45, open: 45, any: 10 },
    );

    if (next === "any") {
      const sender = random.pick([random.pick(this.#people), ...this.#agents, ...this.#agents]);

      return { sender, run: random.chance(20) ? 0 : this.#target(before) };
    }

    const { head, runs } = this.#run.core.state().decided;

    const open = [...runs].flatMap(
      ([
        run,
        {
          author: { id, agent },
        },
      ]): ReadonlyArray<Actor> =>
        agent && isOpen(runs, run)
          ? [{ sender: { id, agent: { personId: agent.personId } }, run }]
          : [],
    );

    const coming = before.flatMap(({ sender, edit }, at): ReadonlyArray<Actor> =>
      edit.request?.kind.case === "startRun" ? [{ sender, run: head + at + 1 }] : [],
    );

    const found = next === "open" ? random.pickFrom([...open, ...coming]) : undefined;

    return found ?? { ...byHand, sender: random.pick(this.#people) };
  }

  #target(before: ReadonlyArray<Proposal>): number {
    const random = this.#random;
    const { head, runs } = this.#run.core.state().decided;
    const all = [...runs];
    const undone = all.filter(([, { state }]) => state.tag === "undone");
    const others = all.filter(([, { state }]) => state.tag !== "undone");
    const next = random.weighted({ other: 72, undone: 14, coming: 8, missing: 6 });

    if (next === "coming") {
      return head + random.between(1, before.length + 1);
    }

    if (next === "missing") {
      return random.pick([1, head + 1, lastNumber]);
    }

    return random.pickFrom(next === "undone" ? undone : others)?.[0] ?? random.between(1, head + 1);
  }

  #withUnknownPart(edit: Edit, before: ReadonlyArray<Proposal>): Edit {
    const random = this.#random;

    if (edit.request || random.chance(5)) {
      return { ...edit, ...this.#strangeRequest() };
    }

    return random.chance(10)
      ? { ...edit, unknown: strangeField }
      : { ...edit, changes: [this.#strangeChange(before)] };
  }

  #strangeRequest(): Partial<Edit> {
    const unknown = strangeField;
    const run = this.#target([]);
    const start = { name: "a", plannedObjects: 0 };

    const request = this.#random.pick<RunRequest>([
      { kind: { case: "unknown" } },
      { kind: { case: "unknown" }, unknown },
      { kind: { case: "undoRun", value: { run } }, unknown },
      { kind: { case: "undoRun", value: { run, unknown } } },
      { kind: { case: "endRun", value: { run, reason: 4 } } },
      { kind: { case: "endRun", value: { run, reason: RunEnd.stopped, unknown } } },
      { kind: { case: "startRun", value: { ...start, unknown } } },
    ]);

    return { changes: [], request };
  }

  #strangeChange(before: ReadonlyArray<Proposal>): Change {
    const random = this.#random;
    const unknown = strangeField;
    const newId = this.#newId();
    const objectId = random.pickFrom(this.#liveObjects(before))?.id ?? newId;
    const plain: Field = { name: "x", value: nothing };

    const field = random.pick<Field>([
      { ...plain, unknown },
      { ...plain, value: { ...nothing, unknown } },
      { ...plain, value: valueOf({ case: "nothing", value: { unknown } }) },
      { ...plain, value: unknownValue },
    ]);

    const from = { parentId: this.#parents(before).get(objectId) ?? "" };
    const { place, point } = atTop;
    const strangeFrom = { ...from, unknown };
    const strangePlace = { ...place, unknown };
    const strangePoint = { ...point, unknown };
    const fresh = { ...atTop, objectId: newId, type: "t", fields: [] };

    return random.pick<Change>([
      { ...create(fresh), unknown },
      { ...remove(objectId, from.parentId), unknown },
      { kind: { case: "unknown" }, seenUpTo: 0, unknown },
      { kind: { case: "unknown" }, seenUpTo: 0 },
      create({ ...fresh, unknown }),
      create({ ...fresh, fields: [field] }),
      create({ ...fresh, place: strangePlace }),
      create({ ...fresh, point: strangePoint }),
      { kind: { case: "setField", value: { objectId, field: plain, unknown } }, seenUpTo: 0 },
      { kind: { case: "setField", value: { objectId, field } }, seenUpTo: 0 },
      { kind: { case: "setPoint", value: { objectId, from, point, unknown } }, seenUpTo: 0 },
      { kind: { case: "setPoint", value: { objectId, from: strangeFrom, point } }, seenUpTo: 0 },
      { kind: { case: "setPoint", value: { objectId, from, point: strangePoint } }, seenUpTo: 0 },
      {
        kind: { case: "setOrder", value: { objectId, from, order: place.order, unknown } },
        seenUpTo: 0,
      },
      {
        kind: { case: "setOrder", value: { objectId, from: strangeFrom, order: place.order } },
        seenUpTo: 0,
      },
      { kind: { case: "move", value: { objectId, place, point, unknown } }, seenUpTo: 0 },
      { kind: { case: "move", value: { objectId, from: strangeFrom, place, point } }, seenUpTo: 0 },
      { kind: { case: "move", value: { objectId, place: strangePlace, point } }, seenUpTo: 0 },
      { kind: { case: "move", value: { objectId, place, point: strangePoint } }, seenUpTo: 0 },
      { kind: { case: "delete", value: { objectId, from, unknown } }, seenUpTo: 0 },
      { kind: { case: "delete", value: { objectId, from: strangeFrom } }, seenUpTo: 0 },
    ]);
  }

  #number(client: Client): number {
    const random = this.#random;

    if (random.chance(1)) {
      return lastNumber - random.between(0, 1);
    }

    if (random.chance(8)) {
      return random.between(1, client.next);
    }

    if (random.chance(10)) {
      client.next += random.pick([1, 2, 5, 255, 256, 2 ** 32]);
    }

    const number = client.next;
    client.next += 1;

    return number;
  }

  #oldestOpen(client: Client, number: number): number {
    const random = this.#random;
    const choice = random.weighted({ same: 55, raise: 20, own: 8, above: 5, first: 12 });

    if (choice === "first") {
      return 1;
    }

    if (choice === "own") {
      return number;
    }

    if (choice === "above") {
      return Math.min(number + random.between(1, 3), lastNumber);
    }

    if (choice === "raise" && number > client.oldest && number < client.next) {
      client.oldest = random.between(client.oldest, number);
    }

    return client.oldest;
  }

  #digest(): Uint8Array {
    this.#made += 1;
    const digest = new Uint8Array(32);

    if (this.#random.chance(30)) {
      return digest.map(() => this.#random.between(0, 255));
    }

    if (this.#random.chance(80)) {
      digest.set([this.#made >>> 8, this.#made & 255], this.#random.between(0, 30));
    }

    return digest;
  }

  #otherDigest(digest: Uint8Array): Uint8Array {
    const at = this.#random.between(0, digest.length - 1);

    return digest.with(at, (digest[at] ?? 0) ^ 1);
  }

  #liveObjects(before: ReadonlyArray<Proposal>): ReadonlyArray<NamedObject> {
    const coming = before.flatMap(({ edit }) => createdIn(edit.changes));

    return [...this.#objects(), ...coming];
  }

  #document(): Document {
    return this.#run.core.state().decided.document;
  }

  #objects(): ReadonlyArray<NamedObject> {
    return viewObjects(this.#document());
  }

  #parents(before: ReadonlyArray<Proposal>): Map<string, string> {
    const parents = parentsIn(this.#document());

    for (const change of before.flatMap(({ edit }) => edit.changes)) {
      follow(parents, change);
    }

    return parents;
  }

  #screenOf({ id }: Client): Parents {
    const old = this.#screens.get(id);
    const screen = old && this.#trees.chance(65) ? old : this.#document();
    this.#screens.set(id, screen);

    return parentsIn(screen);
  }

  #from(id: string, { parents, screen }: Sight): string {
    const next = this.#trees.weighted({ right: 82, screen: 14, other: 4 });
    const right = parents.get(id) ?? screen.get(id) ?? "";

    return {
      right,
      screen: screen.get(id) ?? right,
      other: this.#trees.pickFrom(["", ...parents.keys()]) ?? "",
    }[next];
  }

  #parentFor(id: string, { parents, screen }: Sight): string {
    const trees = this.#trees;
    const all = [...parents.keys()];

    if (this.#kind === "deep" && trees.chance(50)) {
      return trees.pickFrom(all.slice(-3)) ?? "";
    }

    const next = trees.weighted({ top: 34, live: 48, screen: 8, dead: 4, missing: 2, itself: 2 });
    const dead = [...this.#document().deleted].toSorted(byBytes);

    return {
      top: "",
      live: trees.pickFrom(all) ?? "",
      screen: trees.pickFrom([...screen.keys()]) ?? "",
      dead: trees.pickFrom(dead) ?? "",
      missing: "missing",
      itself: id,
    }[next];
  }

  #point(): Point {
    const trees = this.#trees;

    const near = (): number =>
      trees.pick([0, 0, 1, -1, 63, -64, 64, 8192, trees.between(-9999, 9999)]);

    return trees.chance(8)
      ? trees.pick([farPoint, { x: farPoint.y, y: farPoint.x }])
      : { x: near(), y: near() };
  }

  #key(): string {
    const trees = this.#trees;
    const some = Array.from({ length: trees.between(1, 3) }, () => trees.between(0, 255));

    return trees.chance(6)
      ? Buffer.from(longestKey).toString("hex")
      : trees.pick(["80", "80", "8000", "40", "00", "ff", Buffer.from(some).toString("hex")]);
  }

  #where(): { readonly hex: string; readonly point: Point } {
    return { hex: this.#key(), point: this.#point() };
  }

  #placed(id: string, sight: Sight): { readonly place: Place; readonly point: Point } {
    const parentId = this.#parentFor(id, sight);

    return { place: { parentId, order: keyOf(this.#key()) }, point: this.#point() };
  }

  #dragOf(objectId: string, parentId: string): Change {
    const from: From = { parentId };

    return {
      kind: { case: "setPoint", value: { objectId, from, point: this.#point() } },
      seenUpTo: 0,
    };
  }

  #orderOf(objectId: string, parentId: string): Change {
    const from: From = { parentId };

    return {
      kind: { case: "setOrder", value: { objectId, from, order: keyOf(this.#key()) } },
      seenUpTo: 0,
    };
  }

  #chain(): ReadonlyArray<Change> {
    this.#made += 1;
    const id = (level: number): string => (level === 0 ? "" : `c${this.#made}-${level}`);

    return Array.from({ length: this.#trees.pick([64, 64, 65, 61, 40]) }, (_, level) =>
      make(id(level + 1), id(level), this.#where()),
    );
  }

  #removeAll(id: string, { parents, screen }: Sight): ReadonlyArray<Change> {
    const known = this.#trees.chance(70) ? parents : screen;

    const inside = childrenOf(known, id).flatMap((child) =>
      this.#removeAll(child, { parents, screen }),
    );

    return [...inside, remove(id, known.get(id) ?? "")];
  }

  #changes(
    before: ReadonlyArray<Proposal>,
    client: Client,
    isSetOnly = false,
  ): ReadonlyArray<Change> {
    const random = this.#random;
    const sight = { parents: this.#parents(before), screen: this.#screenOf(client) };

    if (random.chance(4)) {
      return [];
    }

    if (!isSetOnly && random.chance(6)) {
      return this.#story();
    }

    if (this.#kind === "deep" && this.#trees.chance(sight.parents.size < 40 ? 60 : 5)) {
      return this.#chain();
    }

    const root = this.#trees.pickFrom([...sight.parents.keys()]);

    if (root !== undefined && this.#trees.chance(6)) {
      return this.#removeAll(root, sight);
    }

    const live = this.#liveObjects(before);
    const count = random.pick([1, 1, 1, 1, 2, 2, 3, random.between(4, 12)]);
    const changes: Array<Change> = [];

    for (let at = 0; at < count; at += 1) {
      const change = this.#change(live, changes, isSetOnly, sight);
      follow(sight.parents, change);
      changes.push(change);
    }

    return changes;
  }

  #sharedWork(before: ReadonlyArray<Proposal>, client: Client): ReadonlyArray<Change> {
    const random = this.#random;
    const sight = { parents: this.#parents(before), screen: this.#screenOf(client) };

    return Array.from({ length: random.pick([1, 1, 1, 2, 3]) }, () => {
      const change = this.#sharedChange(sight);
      follow(sight.parents, change);

      return change;
    });
  }

  #sharedChange(sight: Sight): Change {
    const random = this.#random;
    const ids = [...sight.parents.keys()].slice(0, 6);
    const id = random.pickFrom(ids);

    const next = random.weighted({
      ...{ move: 30, drag: 20, order: 14, set: 14, delete: 7 },
      create: ids.length < 4 ? 300 : 5,
    });

    if (id === undefined || next === "create") {
      const objectId = this.#newId();

      return create({ objectId, type: "t", ...this.#placed(objectId, sight), fields: [] });
    }

    const from = this.#from(id, sight);

    switch (next) {
      case "move":
        return move(id, from, this.#parentFor(id, sight), this.#where());
      case "drag":
        return this.#dragOf(id, from);
      case "order":
        return this.#orderOf(id, from);
      case "delete":
        return remove(id, from);
      case "set":
        return set(id, random.pick(["x", "y"]), this.#value());
    }
  }

  #story(): ReadonlyArray<Change> {
    const objectId = this.#newId();
    const name = this.#random.pick(this.#names);
    const inner = this.#newId();
    const made = make(objectId, "", this.#where());
    const child = make(inner, objectId, this.#where());
    const write = (): Change => set(objectId, name, this.#value());

    return this.#random.pick<ReadonlyArray<Change>>([
      [made, write(), write(), remove(objectId)],
      [made, remove(objectId), made],
      [made, write(), write()],
      [made, made],
      [made, remove(objectId), write()],
      [made, child, remove(inner, objectId), remove(objectId)],
      [made, child, remove(objectId)],
      [child, made],
      [made, child, move(inner, objectId, "", this.#where()), move(objectId, "", inner)],
      [made, child, move(objectId, "", inner), move(inner, objectId, "")],
      [made, remove(objectId), child],
    ]);
  }

  #commonField(live: ReadonlyArray<NamedObject>): Change | null {
    const object = this.#random.pickFrom(live.slice(0, 2));
    const name = this.#random.pickFrom(this.#names.slice(0, 2));

    return object && name ? set(object.id, name, this.#value()) : null;
  }

  #change(
    live: ReadonlyArray<NamedObject>,
    earlier: ReadonlyArray<Change>,
    isSetOnly: boolean,
    sight: Sight,
  ): Change {
    const random = this.#random;
    const objects = [...live, ...createdIn(earlier)];
    const common = random.chance(isSetOnly ? 60 : 20) ? this.#commonField(live) : null;

    if (common) {
      return common;
    }

    const kind = isSetOnly
      ? "set"
      : random.weighted({
          set: 34,
          drag: 9,
          order: 8,
          move: 17,
          create: live.length < 4 ? 50 : 22,
          delete: 12,
        });

    if (kind === "create") {
      const objectId = random.chance(88) ? this.#newId() : this.#objectId(objects);
      const type = random.pick(["t", "card", "Card", "\u0000", random.pick(strangeTexts)]);

      return create({ objectId, type, ...this.#placed(objectId, sight), fields: this.#fields() });
    }

    const objectId = this.#objectId(objects);

    const target = objects.find(({ id }) => id === objectId);
    const isSame = this.#trees.chance(8);

    switch (kind) {
      case "delete":
        return remove(objectId, this.#from(objectId, sight));
      case "drag": {
        const change = this.#dragOf(objectId, this.#from(objectId, sight));

        return isSame && target && change.kind.case === "setPoint"
          ? {
              kind: { case: "setPoint", value: { ...change.kind.value, point: target.point } },
              seenUpTo: 0,
            }
          : change;
      }

      case "order": {
        const from = this.#from(objectId, sight);

        return isSame && target
          ? reorder(objectId, from, Buffer.from(target.place.order).toString("hex"))
          : this.#orderOf(objectId, from);
      }

      case "move": {
        const from = this.#trees.chance(35) ? null : this.#from(objectId, sight);
        const { place, point } = isSame && target ? target : this.#placed(objectId, sight);
        const hex = Buffer.from(place.order).toString("hex");

        return move(objectId, from, place.parentId, { hex, point });
      }

      case "set":
    }

    const field = random.pickFrom(live.find(({ id }) => id === objectId)?.fields ?? []);

    if (field && random.chance(12)) {
      return set(objectId, field.name, field.value);
    }

    const name = field && random.chance(50) ? field.name : random.pick(this.#names);

    return set(objectId, name, this.#value());
  }

  #objectId(objects: ReadonlyArray<NamedObject>): string {
    const random = this.#random;
    const choice = random.weighted({ live: 84, dead: 10, missing: 6 });

    if (choice === "live") {
      return random.pickFrom(objects)?.id ?? "missing";
    }

    if (choice === "missing") {
      return "missing";
    }

    return random.pickFrom([...this.#document().deleted].toSorted(byBytes)) ?? "missing";
  }

  #newId(): string {
    const random = this.#random;
    const unused = random.pickFrom(this.#ids);

    if (unused !== undefined && random.chance(70)) {
      this.#ids.splice(this.#ids.indexOf(unused), 1);

      return unused;
    }

    this.#made += 1;

    return `o${this.#made}`;
  }

  #fields(): ReadonlyArray<Field> {
    const random = this.#random;
    const names = Array.from({ length: random.between(0, 4) }, () => random.pick(this.#names));
    const fields = [...new Set(names)].map((name) => ({ name, value: this.#value() }));
    const [first] = fields;

    return first && random.chance(6) ? [...fields, { ...first, value: this.#value() }] : fields;
  }

  #value(): Value {
    const random = this.#random;

    switch (random.weighted({ nothing: 12, flag: 12, whole: 46, text: 18, data: 12 })) {
      case "nothing":
        return nothing;
      case "flag":
        return valueOf({ case: "flag", value: random.chance(50) });
      case "whole":
        return valueOf({ case: "whole", value: this.#whole() });
      case "text": {
        const value = random.pick(["", "Hello", random.pick(valueTexts), random.pick(valueTexts)]);

        return valueOf({ case: "text", value });
      }

      case "data": {
        const value = new Uint8Array(random.pick([0, 0, 1, 2, 9, 33]));

        return valueOf({ case: "data", value: value.map(() => random.between(0, 255)) });
      }
    }
  }

  #whole(): number {
    const random = this.#random;

    if (random.chance(65)) {
      return random.pick(commonNumbers);
    }

    if (random.chance(80)) {
      return random.between(-300, 300);
    }

    return random.between(-(2 ** 31), 2 ** 31);
  }

  #largeChanges(before: ReadonlyArray<Proposal>): ReadonlyArray<Change> {
    const random = this.#random;
    const off = random.pick([-1, 0, 0, 1, 1, 200]);
    const live = this.#liveObjects(before);
    const parents = this.#parents(before);
    const target = random.pickFrom(live.filter((object) => objectSize(object) > limit / 2));
    const next = random.weighted({ create: 30, grow: 22, delete: 20, entry: 18, writes: 10 });

    if (next === "entry") {
      return this.#fullEntry(off, parents);
    }

    if (next === "delete" && target) {
      return this.#trees.chance(60)
        ? this.#removeAll(target.id, { parents, screen: parents })
        : [remove(target.id, parents.get(target.id))];
    }

    if (next === "writes" && target) {
      return this.#repeatedWrites(target, random.between(0, 1));
    }

    if (next === "grow" && target) {
      return [this.#growTo(target, limit + off)];
    }

    return [this.#createOf(limit + off, parents)];
  }

  #createOf(size: number, parents: Parents): Change {
    const objectId = this.#newId();
    const names = ["l1", "l2", "l3", "l4"];
    const empty = names.map((name) => ({ name, value: nothing }));
    const left = size - objectSize({ id: objectId, type: "t", fields: empty });
    const share = Math.floor(left / names.length);

    const fields = names.map((name, at) => ({
      name,
      value: this.#filler(at === 0 ? left - share * (names.length - 1) : share),
    }));

    const parentId = this.#trees.chance(50)
      ? ""
      : (this.#trees.pickFrom([...parents.keys()]) ?? "");

    return make(objectId, parentId, { ...this.#where(), fields });
  }

  #growTo(object: NamedObject, size: number): Change {
    const name = this.#random.pickFrom(object.fields)?.name ?? "l1";
    const others = object.fields.filter((field) => field.name !== name);
    const rest = objectSize({ ...object, fields: [...others, { name, value: nothing }] });

    return set(object.id, name, this.#filler(Math.max(0, size - rest)));
  }

  #fullEntry(off: number, parents: Parents): ReadonlyArray<Change> {
    const full = Array.from({ length: 3 }, () => this.#createOf(limit, parents));
    const last = this.#createOf(maxSize.entry + off - 1024 - 3 * limit, parents);

    return this.#random.chance(15)
      ? [...full, last, set("missing", "x", nothing)]
      : [...full, last];
  }

  #repeatedWrites(object: NamedObject, extra: number): ReadonlyArray<Change> {
    const field = object.fields.find(({ value }) => valueSize(value) > 0);

    if (!field) {
      return [remove(object.id, object.place.parentId)];
    }

    return repeatedWrites(object.id, field, extra);
  }

  #filler(size: number): Value {
    const random = this.#random;
    const wanted = Math.min(size, valueLimit);

    if (random.chance(20)) {
      return valueOf({ case: "data", value: new Uint8Array(wanted).fill(7) });
    }

    if (random.chance(35)) {
      const value = "\u00e9".repeat(wanted >> 1) + "x".repeat(wanted & 1);

      return valueOf({ case: "text", value });
    }

    return valueOf({ case: "text", value: "x".repeat(wanted) });
  }
}

const limit = maxSize.canvasObject;

const isQuiet = ({ run }: Actor): boolean => run % 4 === 1;

const withChanges = (
  { edit: { clientId, digest }, ...proposal }: Proposal,
  number: number,
  changes: ReadonlyArray<Change>,
  { sender, run }: Actor = byHand,
): Proposal => ({
  ...proposal,
  sender,
  oldestOpenEdit: 1,
  edit: { clientId, number, digest, changes, run, countsIn: "", ...largestName },
});

const cheapInputs = strangeInputs.filter(
  (what) =>
    what !== "entry_of_too_many_bytes" &&
    what !== "too_many_items_together" &&
    what !== "too_many_held_ids",
);

const create = (value: Create): Change => ({ kind: { case: "create", value }, seenUpTo: 0 });

const set = (objectId: string, name: string, value: Value): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value } } },
  seenUpTo: 0,
});

const lastWrite = ({ objects }: Document, { kind }: Change): number => {
  const object = kind.case === "unknown" ? undefined : objects.get(kind.value.objectId);

  if (!object) {
    return 0;
  }

  const { goneAt, placeAt, pointAt, fields } = object;

  switch (kind.case) {
    case "setField":
      return fields.get(kind.value.field.name)?.at ?? goneAt;
    case "setPoint":
      return pointAt;
    case "setOrder":
      return placeAt;
    case "move":
      return Math.max(placeAt, pointAt);
    case "delete":
      return Math.max(goneAt, placeAt, pointAt, ...[...fields.values()].map(({ at }) => at));
    case "create":
    case "unknown":
      return 0;
  }
};

const nobody: Author = { id: "nobody" };

const createdIn = (changes: ReadonlyArray<Change>): ReadonlyArray<NamedObject> =>
  changes.flatMap(({ kind }) =>
    kind.case === "create"
      ? [
          {
            ...{ id: kind.value.objectId, type: kind.value.type, fields: [] },
            ...{ place: kind.value.place, point: kind.value.point },
            ...{ placeWriter: nobody, pointWriter: nobody },
          },
        ]
      : [],
  );

/** As many writes of the value that is already there as one entry holds, and some more. */
export const repeatedWrites = (id: string, field: Field, extra: number): ReadonlyArray<Change> => {
  const cost = 256 + textSize(id) + textSize(field.name) + 2 * valueSize(field.value);
  const fit = Math.floor((maxSize.entry - 1024) / cost);

  return Array.from({ length: fit + extra }, () => set(id, field.name, field.value));
};
