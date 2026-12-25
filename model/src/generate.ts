import { frameDamages, generatedDamages, strangeField, unknownValue } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { objectSize, valueSize, viewObjects } from "./document.ts";
import type { Document } from "./document.ts";
import { idLimit, lastNumber, maxBytes, maxSize, valueLimit } from "./messages.ts";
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
  Value,
} from "./messages.ts";
import { isTreeDamage } from "./damage-tree.ts";
import { atTop, farPoint, keyOf, longestKey, make, move, remove, reorder } from "./placing.ts";
import { isWriter0 } from "./raw.ts";
import { clientOf, openModel } from "./model.ts";
import type { Model } from "./model.ts";
import { Random } from "./random.ts";
import { changesTurns, generatedTurns, Run, strangeInputs } from "./run.ts";
import type { Question } from "./host.ts";
import type { Op } from "./run.ts";
import { byBytes, nothing, same, textSize, valueOf } from "./values.ts";
import type { NamedObject } from "./writers.ts";

type Kind = "plain" | "deep" | "pages" | "crowd" | "large";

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
  const kind = random.weighted({ plain: 74, deep: 5, pages: 3, crowd: 9, large: 9 });

  const world = new World(
    random,
    new Random(seed ^ 0x5a_5a_5a_5a),
    new Random(seed ^ 0x3c_3c_3c_3c),
    kind,
  );

  const most = { plain: steps, deep: steps, pages: 30, crowd: steps, large: 14 }[kind];

  return Array.from({ length: Math.min(steps, most) }, () => [
    world.nextOp(),
    ...world.questions(),
  ]).flat();
};

interface Client {
  readonly id: string;
  readonly sent: Array<Proposal>;
  next: number;
  oldest: number;
}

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
  readonly #trees: Random;
  readonly #screens = new Map<string, Document>();
  readonly #kind: Kind;
  readonly #run = new Run<Model>(openModel);
  readonly #clients: ReadonlyArray<Client>;
  readonly #authors: readonly [Author, ...Array<Author>];
  readonly #ids: Array<string>;
  readonly #names: readonly [string, ...Array<string>];
  readonly #asksAlways: boolean;
  #made = 0;
  #time = usualTime;

  constructor(random: Random, frames: Random, trees: Random, kind: Kind) {
    this.#random = random;
    this.#trees = trees;
    this.#frames = frames;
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
    this.#authors = [
      { id: "ann" },
      { id: "Ann" },
      { id: "bot" },
      { id: strange },
      ...[7, 8].map((run) => ({ id: "bot", agent: { run, personId: "ann" } })),
      { id: "bot", agent: { run: 8, personId: "ben" } },
      { id: "ann", agent: { run: 7, personId: "ann" } },
      { id: strange, agent: { run: 1, personId: frames.pick(strangeTexts) } },
      { id: "a".repeat(idLimit), agent: { run: lastNumber, personId: "a".repeat(idLimit) } },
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
    const op = this.#kind === "pages" ? this.#opOverPages() : this.#chooseOp();
    const work = this.#run.plan(op);

    if (op.tag === "read" && (op.copy === "changes" || op.turn === "changes_started")) {
      this.#run.readOutOfTurn(op.copy, op.turn);
    }

    if (work.fresh) {
      this.#run.restart();
    }

    for (const sent of work.inputs) {
      this.#run.send(sent);
    }

    return op;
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

  #opOverPages(): Op {
    const { log, open } = this.#run;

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
        return { tag: "decide", proposals: this.#group(), savedAt: this.#savedAt() };
      case "preview":
        return { tag: "preview", proposals: this.#group() };
      case "stored":
        return { tag: "stored", headOff: this.#headOff() };
      case "dropped": {
        const answer = random.pick(["forget", "forget", "unavailable", "tooLarge"] as const);

        return { tag: "dropped", headOff: this.#headOff(), answer };
      }

      case "load": {
        const inside = random.chance(50) ? "none" : random.pick(generatedDamages);
        const isFrame = inside !== "none" && this.#frames.chance(40);
        const damage = isFrame ? this.#frames.pick(frameDamages) : inside;
        const some = random.chance(12) ? [] : this.#proposals(random.between(1, 3));
        const proposals = [...some, ...this.#editToDamage(damage)];
        const afterOff = random.chance(88) ? 0 : random.pick([-1, 1]);

        return { tag: "load", proposals, damage, afterOff, savedAt: this.#savedAt() };
      }

      case "restart":
        return this.#restart();
    }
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
        const edit = { ...proposal.edit, number: at + 1, changes };

        return { ...proposal, oldestOpenEdit: 1, edit };
      }),
    );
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
    const proposal = this.#proposal([]);
    const edit = { ...proposal.edit, number: lastNumber - 2, changes };

    return [{ ...proposal, oldestOpenEdit: 1, edit }];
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

    return [
      { ...first, oldestOpenEdit: 1, edit: { ...first.edit, number: lastNumber - 4, changes } },
      {
        ...next,
        oldestOpenEdit: 1,
        edit: { ...next.edit, number: lastNumber - 3, changes: writes },
      },
    ];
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

    const edit: Edit = {
      clientId: client.id,
      number,
      digest: this.#digest(),
      changes: this.#kind === "large" ? this.#largeChanges(before) : this.#changes(before, client),
    };

    return {
      author: random.pick(this.#authors),
      oldestOpenEdit: this.#oldestOpen(client, number),
      edit: random.chance(8) ? this.#withUnknownPart(edit, before) : edit,
    };
  }

  #withUnknownPart(edit: Edit, before: ReadonlyArray<Proposal>): Edit {
    const random = this.#random;

    return random.chance(10)
      ? { ...edit, unknown: strangeField }
      : { ...edit, changes: [this.#strangeChange(before)] };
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
      { kind: { case: "unknown" }, unknown },
      { kind: { case: "unknown" } },
      create({ ...fresh, unknown }),
      create({ ...fresh, fields: [field] }),
      create({ ...fresh, place: strangePlace }),
      create({ ...fresh, point: strangePoint }),
      { kind: { case: "setField", value: { objectId, field: plain, unknown } } },
      { kind: { case: "setField", value: { objectId, field } } },
      { kind: { case: "setPoint", value: { objectId, from, point, unknown } } },
      { kind: { case: "setPoint", value: { objectId, from: strangeFrom, point } } },
      { kind: { case: "setPoint", value: { objectId, from, point: strangePoint } } },
      { kind: { case: "setOrder", value: { objectId, from, order: place.order, unknown } } },
      { kind: { case: "setOrder", value: { objectId, from: strangeFrom, order: place.order } } },
      { kind: { case: "move", value: { objectId, place, point, unknown } } },
      { kind: { case: "move", value: { objectId, from: strangeFrom, place, point } } },
      { kind: { case: "move", value: { objectId, place: strangePlace, point } } },
      { kind: { case: "move", value: { objectId, place, point: strangePoint } } },
      { kind: { case: "delete", value: { objectId, from, unknown } } },
      { kind: { case: "delete", value: { objectId, from: strangeFrom } } },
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

    return { kind: { case: "setPoint", value: { objectId, from, point: this.#point() } } };
  }

  #orderOf(objectId: string, parentId: string): Change {
    const from: From = { parentId };

    return { kind: { case: "setOrder", value: { objectId, from, order: keyOf(this.#key()) } } };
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

  #changes(before: ReadonlyArray<Proposal>, client: Client): ReadonlyArray<Change> {
    const random = this.#random;
    const sight = { parents: this.#parents(before), screen: this.#screenOf(client) };

    if (random.chance(4)) {
      return [];
    }

    if (random.chance(6)) {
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
      const change = this.#change(live, changes, sight);
      follow(sight.parents, change);
      changes.push(change);
    }

    return changes;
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

  #change(live: ReadonlyArray<NamedObject>, earlier: ReadonlyArray<Change>, sight: Sight): Change {
    const random = this.#random;
    const objects = [...live, ...createdIn(earlier)];

    const kind = random.weighted({
      set: 34,
      drag: 9,
      order: 8,
      move: 17,
      create: live.length < 4 ? 50 : 22,
      delete: 12,
    });

    if (kind === "create") {
      const objectId = random.chance(88) ? this.#newId() : this.#target(objects);
      const type = random.pick(["t", "card", "Card", "\u0000", random.pick(strangeTexts)]);

      return create({ objectId, type, ...this.#placed(objectId, sight), fields: this.#fields() });
    }

    const objectId = this.#target(objects);

    const target = objects.find(({ id }) => id === objectId);
    const isSame = this.#trees.chance(8);

    switch (kind) {
      case "delete":
        return remove(objectId, this.#from(objectId, sight));
      case "drag": {
        const change = this.#dragOf(objectId, this.#from(objectId, sight));

        return isSame && target && change.kind.case === "setPoint"
          ? { kind: { case: "setPoint", value: { ...change.kind.value, point: target.point } } }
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

  #target(objects: ReadonlyArray<NamedObject>): string {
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
        const value = random.pick([
          "",
          "Hello",
          random.pick(strangeTexts),
          random.pick(strangeTexts),
        ]);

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

const cheapInputs = strangeInputs.filter(
  (what) => what !== "entry_of_too_many_bytes" && what !== "too_many_items_together",
);

const create = (value: Create): Change => ({ kind: { case: "create", value } });

const set = (objectId: string, name: string, value: Value): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value } } },
});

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
