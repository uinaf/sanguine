import { createHash } from "node:crypto";

import type { Difference, Item, Kept, Problem, WrittenObject } from "@sanguine.build/client";
import type { PagePicture } from "@sanguine.build/client/page";
import type { Answer } from "@sanguine.build/journal";
import {
  type AnswerOutcome,
  type Author,
  type Change,
  type ClientMessageKind,
  encodeClientMessage,
  encodeEditContent,
  encodeEntry,
  encodeServerMessage,
  type Hello,
  KeptReason,
  ReconnectReason,
  RefusalReason,
  type RefusedHeld,
  type SavedEdit,
  type ServerMessageKind,
  type StoredChange,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { taskOf } from "../src/canvas.ts";
import { watchGrants } from "../src/grants.ts";
import { newJudge } from "../src/judge.ts";
import { newRun } from "../src/stage.ts";
import { senderOf } from "../src/story.ts";
import { changesOf } from "../src/tab.ts";
import type { What } from "../src/verdict.ts";

type State = Item extends infer Each
  ? Each extends Item
    ? Omit<Each, "key" | "work">
    : never
  : never;

type Act = Parameters<typeof changesOf>[0];

const [Ann, Bo] = [{ id: senderOf({}, 1).id }, { id: senderOf({}, 2).id }];
const claim = { history: "history", fence: 1, head: 0, earlier: [], wasFree: true };

const text = (value: string) => ({ kind: { case: "text", value } }) as const;

const card = (name: string, mark: string, writer = Ann, maker = writer): WrittenObject => ({
  ...{
    id: name,
    type: "card",
    place: { parentId: "", order: Uint8Array.of(128) },
    point: { x: 0, y: 0 },
  },
  ...{ placeWriter: maker, pointWriter: maker },
  fields: ["mark", "place"].map((field) => ({ name: field, value: text(mark), writer })),
});

function must(
  encoded: { readonly ok: true; readonly bytes: Uint8Array } | { readonly ok: false },
): Uint8Array {
  if (!encoded.ok) {
    throw new Error("the case has something that cannot be sent");
  }

  return encoded.bytes;
}

const nameOf = (number: number) => ({
  ...{ madeIn: "history", madeAt: 0 },
  random: new Uint8Array(16).fill(number),
});

const keyFor = (number: number): string => Buffer.from(nameOf(number).random).toString("hex");

const byHand = (changes: ReadonlyArray<Change>) => ({ changes, run: 0, countsIn: "" });

const digestOf = (changes: ReadonlyArray<Change>, number: number): Uint8Array =>
  new Uint8Array(
    createHash("sha256")
      .update(must(encodeEditContent({ changes, run: 0, countsIn: "", ...nameOf(number) })))
      .digest(),
  );

function storedAs(
  changes: ReadonlyArray<Change>,
  writer: Author,
  before: WrittenObject | undefined,
): { changes: Array<StoredChange>; writers: Array<Author> } {
  const writers = [writer];
  let fields = before?.fields ?? [];

  const placeOf = (one: Author): number => {
    const isIt = (each: Author) => each.id === one.id && each.agent?.run === one.agent?.run;

    if (!writers.some(isIt)) {
      writers.push(one);
    }

    return writers.findIndex(isIt) + 1;
  };

  const stored = changes.map(({ kind }): StoredChange => {
    switch (kind.case) {
      case "create":
        return { kind: { case: "created", value: kind.value } };
      case "setField": {
        const { name, value } = kind.value.field;
        const old = fields.find((field) => field.name === name);

        fields = [...fields.filter((field) => field !== old), { name, value, writer }];

        return {
          kind: {
            case: "fieldSet",
            value: {
              ...kind.value,
              replaced: old?.value ?? { kind: { case: "nothing", value: {} } },
              replacedWriter: old === undefined ? 0 : placeOf(old.writer),
            },
          },
        };
      }

      case "delete": {
        const object = {
          ...{ id: kind.value.objectId, type: "card" },
          fields: fields
            .toSorted((one, other) => (one.name < other.name ? -1 : 1))
            .map((field) => ({ ...field, writer: placeOf(field.writer) })),
          ...{ place: { parentId: "", order: Uint8Array.of(128) }, point: { x: 0, y: 0 } },
          placeWriter: placeOf(before?.placeWriter ?? writer),
          pointWriter: placeOf(before?.pointWriter ?? writer),
        };

        return { kind: { case: "deleted", value: { object, ancestors: [] } } };
      }

      case "move": {
        const { objectId, place, point } = kind.value;

        return {
          kind: {
            case: "moved",
            value: {
              ...{ objectId, place, point },
              replacedPlace: before?.place ?? place,
              replacedPlaceWriter: placeOf(before?.placeWriter ?? writer),
              replacedPoint: before?.point ?? point,
              replacedPointWriter: placeOf(before?.pointWriter ?? writer),
            },
          },
        };
      }

      default:
        throw new Error("a change of an unknown kind");
    }
  });

  return { changes: stored, writers };
}

type Other = Partial<SavedEdit> & { author?: Author; before?: WrittenObject; savedAt?: number };

function entryOf(
  number: number,
  act: Act,
  { before, author = Ann, savedAt = 2, ...other }: Other = {},
  on = 1,
): Uint8Array {
  const asked = changesOf(act, on, number);
  const { changes, writers } = storedAs(asked, author, before);

  const edit = {
    ...{ clientId: "id", number, digest: digestOf(asked, number), oldestOpenEdit: 1, changes },
    ...other,
  };

  return must(encodeEntry({ format: 4, writers, savedAt, kind: { case: "edit", value: edit } }));
}

function requestOf(number: number, work: Parameters<typeof taskOf>[0]) {
  const { changes, run, countsIn, request } = taskOf(work, "history");

  const content = must(
    encodeEditContent({ changes: [...changes], run, countsIn, request, ...nameOf(number) }),
  );

  return {
    ...{ clientId: "id", number, oldestOpenEdit: 1 },
    digest: createHash("sha256").update(content).digest(),
  };
}

const mailOf = (kind: ServerMessageKind) => ({
  ...{ tab: 1, client: 1, line: "line", server: "server" },
  bytes: must(encodeServerMessage({ kind })),
});

const welcomeTo = (position: number): ServerMessageKind => ({
  case: "welcome",
  value: { clientId: "id", historyId: "history", position, you: Ann, unreadUpTo: 0 },
});

const mapOf = (objects: ReadonlyArray<WrittenObject>): PagePicture["objects"] =>
  new Map(objects.map((object) => [object.id, object]));

function court(authors?: Array<number>, planted?: Error) {
  const counts = new Map<string, number>();
  const agents = [0, 0];

  const run = newRun(
    { seed: 1, calm: true, tabs: 2, authors, agents, servers: 1, last: 1, lasts: 1, steps: [] },
    counts,
    { keepLines: false, isLenient: false },
  );

  const log: Array<Uint8Array> = [];
  let edits: Kept["edits"] = [];
  let unseen: Kept["unseen"] = [];

  let picture: PagePicture = {
    ...{ connection: "live", isWelcome: true, isStuck: false, isPaused: false, hasMore: false },
    ...{ runs: [], mayUndo: "yes" },
    ...{ isClosedTabPaused: false, isClosedTabTooLarge: false, isClosedTabUnreadable: false },
    ...{
      whyLate: null,
      noDevice: null,
      unreadUpTo: 0,
      you: Ann,
      objects: new Map(),
      list: [],
    },
  };

  let isWithoutCore = false;
  let isBusy = false;
  let failedCores = 0;
  let confirmedPosition = -1;
  const cards = new Map<string, WrittenObject>();

  const made = newJudge({
    ...{ stage: run.stage, canvas: "canvas", isPlanted: (error) => error === planted },
    read: (after) => log.slice(after),
    tabs: new Map([
      [
        1,
        {
          page: () => ({
            picture: () => picture,
            confirmed: () => ({ position: confirmedPosition }),
          }),
          isBusy: () => isBusy,
          isWithoutCore: () => isWithoutCore,
          failedCores: () => failedCores,
        },
      ],
    ]),
  });

  let told: PagePicture["objects"] = new Map();

  const judge: typeof made = {
    ...made,
    opens: (tab) => {
      told = new Map();
      made.opens(tab);
    },
  };

  const recordOf = (more: Partial<Kept>): Kept => ({
    ...{ person: "ann", clientId: "id", historyId: "history", nextNumber: 9, edits, unseen },
    ...more,
  });

  const keeps = (next: Kept["edits"], ended: Kept["unseen"] = unseen) => {
    edits = next;
    unseen = ended;
    judge.keeps(1, new Map([["own", recordOf({})]]));
  };

  const draws = (change: Partial<PagePicture>, wrong: Partial<Difference> = {}) => {
    const before = told;
    const next = { ...picture, ...change };

    const objects = [...next.objects.values()].map((object) => {
      const old = before.get(object.id);

      return JSON.stringify(old) === JSON.stringify(object) && old !== undefined ? old : object;
    });

    picture = { ...next, objects: mapOf(objects) };
    told = picture.objects;

    const { objects: after } = picture;
    const stayed = [...after.keys()].filter((id) => before.has(id));

    const news = {
      changed: new Set(stayed.filter((id) => before.get(id) !== after.get(id))),
      appeared: new Set([...after.keys()].filter((id) => !before.has(id))),
      went: new Set([...before.keys()].filter((id) => !after.has(id))),
      ...wrong,
    };

    judge.announces(1, news, picture);
    judge.look();
  };

  const slips = (change: Partial<PagePicture>) => {
    picture = { ...picture, ...change };
  };

  let server = "server";
  let line = "line";
  let asksFirst = true;

  const hears = (kind: ServerMessageKind, isLost = false) => {
    const isRefusal =
      kind.case === "refusedHeld" ||
      (kind.case === "answer" && kind.value.outcome.case === "refused");

    if (asksFirst && isRefusal) {
      judge.asksIfOwner(server)(true);
    }

    judge.left({ ...mailOf(kind), server, line });

    if (!isLost) {
      judge.hears({ ...mailOf(kind), server, line });
    }
  };

  const greets = (hello: Partial<Hello> = {}, oldestOpenEdit = edits[0]?.edit.number ?? 9) => {
    const value = {
      protocol: 7,
      clientId: "id",
      historyId: "history",
      position: 0,
      pass: "",
      page: nameOf(0).random,
      ...hello,
    };

    const bytes = must(encodeClientMessage({ oldestOpenEdit, kind: { case: "hello", value } }));

    judge.leavesPage({ tab: 1, client: 1, line, bytes });
    judge.arrives({ tab: 1, client: 1, line, server, bytes });
  };

  const welcomes = (position: number) => {
    hears(welcomeTo(position));
  };

  const listed = (number: number, state: State | undefined): PagePicture["list"] => {
    const [item] = picture.list.filter(({ key }) => key === keyFor(number));
    const others = picture.list.filter((each) => each !== item);

    return state === undefined || item === undefined
      ? others
      : [...others, { ...{ key: item.key, work: item.work }, ...state }];
  };

  const now = {
    agents,
    drawn: (id: string) => told.get(id),
    ...{ judge, log, keeps, draws, slips, hears, greets, welcomes, run, listed, recordOf, counts },
    asks: (number: number, act: Act, on = 1) => {
      const changes = changesOf(act, on, number);

      const edit = {
        clientId: "id",
        number,
        digest: digestOf(changes, number),
        changes,
        run: 0,
        countsIn: "",
        ...nameOf(number),
      };

      judge.asks(1, number, byHand(changes));
      keeps([...edits, { edit, state: "open" }]);
      judge.takes(number, keyFor(number));

      if (act === "delete") {
        cards.delete(`card ${on}`);
      } else if (act === "create" ? !cards.has(`card ${on}`) : cards.has(`card ${on}`)) {
        cards.set(`card ${on}`, card(`card ${on}`, `edit ${number}`));
      }

      draws({
        objects: new Map(cards),
        list: [
          ...picture.list,
          {
            key: keyFor(number),
            work: { kind: "changes", changes },
            state: "waiting",
            step: "kept",
          } as const,
        ],
      });
    },
    sends: (number: number, isSlow = false): (() => void) => {
      keeps(edits.map((each) => (each.edit.number === number ? { ...each, state: "sent" } : each)));
      draws({ list: listed(number, { state: "waiting", step: "sent" }) });

      return now.leaves(number, isSlow);
    },
    leaves: (number: number, isSlow = false): (() => void) => {
      const { edit } = edits.find((each) => each.edit.number === number) ?? {};

      if (edit === undefined) {
        throw new Error("the case sends an edit that the device does not have");
      }

      const bytes = must(
        encodeClientMessage({
          oldestOpenEdit: edits.find(({ state }) => state !== "saved")?.edit.number ?? 9,
          kind: { case: "edit", value: edit },
        }),
      );

      const arrives = () => {
        judge.arrives({ tab: 1, client: 1, line, server, bytes });
      };

      judge.leavesPage({ tab: 1, client: 1, line, bytes });

      if (!isSlow) {
        arrives();
      }

      return arrives;
    },
    says: (kind: ClientMessageKind, oldestOpenEdit = 1) => {
      const bytes = must(encodeClientMessage({ oldestOpenEdit, kind }));

      judge.leavesPage({ tab: 1, client: 1, line, bytes });
      judge.arrives({ tab: 1, client: 1, line, server, bytes });
    },
    asksAbout: (editNumber: number, madeAt = 0, random = editNumber) => {
      const question = { ...nameOf(random), editNumber, madeAt, digest: new Uint8Array(32) };

      const bytes = must(
        encodeClientMessage({ oldestOpenEdit: 9, kind: { case: "question", value: question } }),
      );

      judge.arrives({ tab: 1, client: 1, line, server, bytes });
    },
    stores: (entry: Uint8Array) => {
      log.push(entry);
      judge.look();
      judge.hasRead(server, log.length);
    },
    getsFromBo: (number: number, act: Act, before?: WrittenObject) => {
      judge.asks(2, number, byHand(changesOf(act, 1, number)));
      now.stores(
        entryOf(number, act, { ...(before && { before }), author: Bo, clientId: "other" }),
      );
      now.gives(log.length - 1);
    },
    gives: (after = 0, isLost = false) => {
      hears({ case: "entries", value: { after, entries: log.slice(after) } }, isLost);
    },
    hearsAgain: (kind: ServerMessageKind) => {
      judge.hears(mailOf(kind));
    },
    answers: (number: number, outcome: AnswerOutcome) => {
      hears({ case: "answer", value: { clientId: "id", editNumber: number, outcome } });
    },
    ends: (number: number, state: State, ...objects: ReadonlyArray<WrittenObject>) => {
      const how = asProblem(state);

      const ended = edits.flatMap(({ edit }) =>
        edit.number === number && how !== undefined ? [{ edit, how, historyId: "history" }] : [],
      );

      keeps(
        edits.filter(({ edit }) => edit.number !== number),
        [...unseen, ...ended],
      );
      draws({ objects: mapOf(objects), list: listed(number, state) });
    },
    changesEnd: (number: number, state: State | undefined) => {
      draws({ list: listed(number, state) });
    },
    losesItsCore: () => {
      isWithoutCore = true;
    },
    refusesWithoutAsking: () => {
      asksFirst = false;
    },
    goesTo: (next: string) => {
      server = next;
      line = `line to ${next}`;
      greets();
      welcomes(log.length);
    },
    passes: (ms: number) => {
      run.stage.after(ms, "time passes", () => {});
      void run.step();
    },
    works: (now: boolean) => {
      isBusy = now;
    },
    failsToOpenCores: (times: number) => {
      failedCores = times;
    },
    confirms: (position: number) => {
      confirmedPosition = position;
    },
  };

  judge.claims("server", claim);
  judge.hasRead("server", 0);
  judge.opens(1);
  judge.finds(1, "own", new Map());
  greets({ clientId: "", historyId: "" }, 1);
  welcomes(0);

  return now;
}

type Court = ReturnType<typeof court>;

function asProblem(state: State): Problem | undefined {
  switch (state.state) {
    case "unknown":
    case "left":
      return { state: state.state };
    case "refused":
      return state.reason === "not kept" ? undefined : { state: state.state, reason: state.reason };
    default:
      return undefined;
  }
}

const saved = (position: number): State => ({ state: "saved", position });

const refused = (reason: RefusalReason): State => ({
  ...{ state: "refused", reason },
  isFromBefore: false,
});

const savedAt = (position: number): AnswerOutcome => ({ case: "saved", value: { position } });

const removalRequest = (personId = "Ann", id = 1) => ({
  personId,
  endsRuns: true,
  by: "owner",
  requestId: new Uint8Array(16).fill(id),
});

const removalEntry = (request: ReturnType<typeof removalRequest>, savedAtTime = 2): Uint8Array =>
  must(
    encodeEntry({
      format: 6,
      writers: [],
      savedAt: savedAtTime,
      kind: { case: "accessEnded", value: { ...request } },
    }),
  );

test("a removed person may hear that an edit is saved before its entry, and then the connection ends", () => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));
  now.stores(removalEntry(removalRequest()));
  now.answers(1, savedAt(1));
  now.hears({ case: "reconnect", value: { reason: ReconnectReason.passNeeded } });
  expect(whats(now)).toEqual([]);
});

test("after such an answer, a removed person hears no entry", () => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));
  now.stores(removalEntry(removalRequest()));
  now.answers(1, savedAt(1));
  now.gives(0);
  expect(whats(now)).toContain("saved before its entry");
});

test("a stored removal does not excuse a saved answer for an entry above the removal", () => {
  const now = court();
  const request = removalRequest();

  now.stores(removalEntry(request));
  now.judge.removalStored(request, 1, now.run.stage.now());
  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create", { savedAt: 3 }));
  now.answers(1, savedAt(2));
  expect(whats(now)).toContain("saved before its entry");
});

test("a removed person's undo done by another entry is not saved but not stored", () => {
  const now = court();
  const request = removalRequest();
  const { undo, kept, asked } = startsRun(now);

  now.judge.asks(1, 2, asked);
  now.keeps([{ edit: { ...asked, ...nameOf(2), ...requestOf(2, undo) }, state: "open" }]);
  now.draws({
    list: [
      ...now.listed(2, undefined),
      { key: keyFor(2), work: undo, state: "waiting", step: "kept" },
    ],
  });
  now.sends(2);
  now.stores(
    must(
      encodeEntry({
        ...{ ...kept, writers: [Ann] },
        kind: {
          case: "undo",
          value: { ...requestOf(2, undo), run: 1, objects: [], returned: [] },
        },
      }),
    ),
  );
  now.gives(0);
  now.answers(2, savedAt(2));
  now.ends(2, saved(2));
  now.judge.asks(1, 4, asked);
  now.draws({
    list: [...now.listed(2, saved(2)), { key: keyFor(4), work: undo, state: "saved", position: 2 }],
  });
  now.stores(removalEntry(request));
  now.judge.removalStored(request, 3, now.run.stage.now());
  now.slips({ connection: "offline" });
  now.judge.finish();
  expect(whats(now)).toEqual([]);
});

test("a stop is done when a removal ends its run", () => {
  const now = court();
  const request = removalRequest();
  const stop = { kind: "end", target: 1, reason: "stopped" } as const;
  const asked = taskOf(stop, "history");

  startsRun(now);
  now.judge.asks(1, 2, asked);
  now.keeps([{ edit: { ...asked, ...nameOf(2), ...requestOf(2, stop) }, state: "sent" }]);
  now.draws({ list: [{ key: keyFor(2), work: stop, state: "waiting", step: "sent" }] });
  now.stores(removalEntry(request, 3));
  now.gives(0);
  now.ends(2, saved(2));
  now.judge.removalStored(request, 2, now.run.stage.now());
  expect(whats(now)).toEqual([]);
});

test.for([
  ["another person", removalRequest("Bo")],
  ["no removal", undefined],
] as const)("a removal does not excuse a saved answer for %s", ([, request]) => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));

  if (request !== undefined) {
    now.stores(removalEntry(request));
  }

  now.answers(1, savedAt(1));
  expect(whats(now)).toEqual(["saved before its entry"]);
});

test("a removal does not excuse an answer for an entry that is not in the log", () => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.stores(removalEntry(removalRequest()));
  now.answers(1, savedAt(2));
  expect(whats(now)).toContain("left before it was stored");
});

const refusedFor = (reason: RefusalReason): AnswerOutcome => ({
  case: "refused",
  value: { reason },
});

function savesOne(now: Court): void {
  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));
  now.gives();
  now.answers(1, savedAt(1));
  now.ends(1, saved(1), card("card 1", "edit 1"));
}

function trapsOne(now: Court): void {
  now.asks(1, "trap");
  now.sends(1);
  now.judge.coreStops("server", [digestOf(changesOf("trap", 1, 1), 1)]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.ends(1, refused(RefusalReason.trapped));
  now.asks(2, "create");
}

function goesBackToARefusal(now: Court): void {
  refusesOne(now);

  const old = new Map([["own", now.recordOf({})]]);

  now.judge.claims("server", { ...claim, fence: 2 });
  now.judge.hasRead("server", 0);
  now.judge.closes(1);
  now.judge.goesBack(1, old);
  now.judge.asks(2, 2, byHand(changesOf("create", 1, 2)));
  now.stores(entryOf(2, "create", { author: Bo, clientId: "other" }));
  now.stores(entryOf(1, "move", { before: card("card 1", "edit 2", Bo, Ann) }));
  now.judge.opens(1);
  now.judge.finds(1, "own", old);
  now.draws({ connection: "hello" });
  now.greets({ historyId: "" });
  now.welcomes(2);
  now.gives();
}

const rowOf = (position: number, act: Act) => ({
  ...nameOf(position),
  ...{ position, digest: digestOf(changesOf(act, 1, position), position) },
});

const notInLog = (editNumber: number, random = editNumber, upTo = 1): ServerMessageKind => ({
  case: "found",
  value: {
    ...{ editNumber, random: nameOf(random).random },
    outcome: { case: "notInLog", value: { upTo } },
  },
});

const batch = (fence: number) => ({
  ...{ canvas: "canvas", log: "", history: "history", fence, expectedHead: 0, batchId: "batch" },
  entries: [new Uint8Array([1])],
});

function startsRun(now: Court) {
  const start = { kind: "start", name: "edit 3", plannedObjects: 0 } as const;
  const undo = { kind: "undo", target: 1 } as const;
  const kept = { format: 3, savedAt: 2 };
  const agent = { ...Bo, agent: { personId: Ann.id, run: 1 } };

  now.agents[1] = 1;
  now.judge.asks(2, 3, taskOf(start));
  now.stores(
    must(
      encodeEntry({
        ...{ ...kept, writers: [agent] },
        kind: {
          case: "runStarted",
          value: { ...requestOf(3, start), clientId: "other", name: "edit 3", plannedObjects: 0 },
        },
      }),
    ),
  );

  return { undo, kept, asked: taskOf(undo, "history") };
}

function sharesWithAnAgent(now: Court) {
  startsRun(now);
  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));
  now.gives();
  now.answers(1, savedAt(2));
  now.ends(1, saved(2), card("card 1", "edit 1"));

  return {
    agentMoves: () => {
      const changes = changesOf("move", 1, 4).map((change) => ({ ...change, seenUpTo: 2 }));

      now.judge.asks(2, 4, { changes, run: 1, countsIn: "history" });
      now.stores(
        entryOf(4, "move", {
          ...{ before: card("card 1", "edit 1"), clientId: "other" },
          author: { ...Bo, agent: { personId: Ann.id, run: 1 } },
        }),
      );
    },
  };
}

const heldFor = (number: number, held: RefusedHeld["held"] = []): ServerMessageKind => ({
  case: "refusedHeld",
  value: { clientId: "id", editNumber: number, held },
});

test("a grant that ended before group opening cannot justify a name", () => {
  const now = court();
  savesOne(now);
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.agents[0] = 2;
  now.asks(2, "move");
  now.sends(2);
  now.passes(4001);
  now.judge.openedGroup("server", [{ clientId: "id", number: 2 }], []);
  now.hears(
    heldFor(2, [
      { objectId: "card 1", holder: { id: senderOf(now.run.stage.story, 1).id }, leftMs: 10 },
    ]),
  );
  expect(whats(now)).toContain("refused for no hold");
});

test("a stored change still meets a hold from group opening after the page lets go", () => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);
  now.judge.openedGroup("server", [{ clientId: "other", number: 4 }], ["card 1"]);

  const bytes = entryOf(4, "move", {
    before: card("card 1", "edit 1"),
    clientId: "other",
    author: { ...Bo, agent: { personId: Ann.id, run: 1 } },
  });

  now.judge.sends("server", batchOf(1, "change", bytes, now.log.length));
  agentMoves();
  now.judge.look();
  expect(whats(now)).toContain("changed a card in a hand");
});

const cases: Readonly<Record<What, (now: Court) => ReadonlyArray<What> | void>> = {
  "wrong holds at group opening": ({ run }) => {
    const grants = watchGrants(run.stage);

    grants.opening([]);
    grants.check(["extra"]);
  },
  "changed a card in a hand": (now) => {
    const { agentMoves } = sharesWithAnAgent(now);

    now.judge.holds(1, 50, ["card 1"], () => true);
    agentMoves();
  },
  "refused for no hold": (now) => {
    now.agents[0] = 2;
    now.asks(1, "move");
    now.sends(1);
    now.hears(heldFor(1, [{ objectId: "card 1", holder: Bo, leftMs: 10 }]));

    return ["refused a good edit"];
  },
  "granted what nobody asked for": (now) => {
    now.hears({ case: "holdGranted", value: { grab: 1, lifeMs: 3750 } });
  },
  "a hold waited too long": (now) => {
    now.judge.mustHold(1, true);
    now.judge.mustHold(1, false);
  },
  "stored twice": (now) => {
    savesOne(now);
    now.asks(2, "move");
    now.sends(2);
    now.stores(entryOf(2, "move", { before: card("card 1", "edit 1") }));
    now.stores(entryOf(2, "move", { before: card("card 1", "edit 2") }));
  },
  "saved but not stored": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.ends(1, saved(1), card("card 1", "edit 1"));

    return ["the device lost an edit", "told before the device had it"];
  },
  "saved for another edit": (now) => {
    savesOne(now);
    now.asks(2, "move");
    now.sends(2);
    now.answers(2, savedAt(1));
  },
  "left before it was stored": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create"));
    now.judge.hasRead("server", 0);
    now.gives();
  },
  "saved before its entry": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create"));
    now.answers(1, savedAt(1));
  },
  "stored something else": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create", { digest: new Uint8Array(32) }));
  },
  "the time went back": (now) => {
    savesOne(now);
    now.asks(2, "move");
    now.sends(2);
    now.stores(entryOf(2, "move", { before: card("card 1", "edit 1"), savedAt: 1 }));
  },
  "stored a wrong edit": (now) => {
    now.asks(1, "move");
    now.sends(1);
    now.stores(entryOf(1, "move"));
  },
  "a deleted id came back": (now) => {
    savesOne(now);
    now.getsFromBo(2, "delete", card("card 1", "edit 1"));
    now.getsFromBo(3, "create");
  },
  "the log is damaged": (now) => {
    savesOne(now);
    now.log.length = 0;
    now.judge.finish();
  },
  "an old server wrote": (now) => {
    now.judge.claims("a newer server", { ...claim, fence: 2 });
    now.asks(1, "create");
    now.sends(1);
    now.log.push(entryOf(1, "create"));
    now.judge.reached({ ...batch(1), edits: [rowOf(1, "create")] }, 0, { tag: "stored", head: 1 });
  },
  "one id for two entries": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.log.push(entryOf(1, "create"));
    now.log.push(entryOf(1, "create"));

    const row = rowOf(1, "create");

    now.judge.reached({ ...batch(1), edits: [row, { ...row, position: 2 }] }, 0, {
      ...{ tag: "stored", head: 2 },
    });

    return ["stored twice", "stored a wrong edit"];
  },
  "stored without its id": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.log.push(entryOf(1, "create"));
    now.judge.reached(batch(1), 0, { tag: "stored", head: 1 });
  },
  "tried to store it again": (now) => {
    savesOne(now);
    now.asks(2, "move");
    now.sends(2);

    now.judge.reached({ ...batch(1), expectedHead: 1, edits: [rowOf(1, "create")] }, 1, {
      tag: "known",
      edits: [{ position: 1, digest: rowOf(1, "create").digest }],
    });
  },
  "says that it is not in the log": (now) => {
    savesOne(now);
    now.asksAbout(1);
    now.hears(notInLog(1));
  },
  "turned the newest server away": (now) => {
    now.judge.reached(batch(1), 0, { tag: "fenced", fence: 2 });
  },
  "sent after it closed": (now) => {
    now.judge.stops("server");
    now.gives();
  },
  "spoke about the canvas of another server": (now) => {
    now.judge.claims("a newer server", { ...claim, fence: 2 });
    now.hears({ case: "dragsOver", value: {} });
  },
  "refused but stored": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create"));
    now.answers(1, refusedFor(RefusalReason.objectExists));
  },
  "refused a good edit": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.answers(1, refusedFor(RefusalReason.objectExists));
  },
  "refused without asking": (now) => {
    now.refusesWithoutAsking();
    now.asks(1, "move");
    now.sends(1);
    now.answers(1, refusedFor(RefusalReason.objectMissing));
  },
  "refused before its entry": (now) => {
    now.judge.asks(2, 2, byHand(changesOf("create", 1, 2)));
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(2, "create", { author: Bo, clientId: "other" }));
    now.answers(1, refusedFor(RefusalReason.objectExists));
  },
  "an answer that nobody gave": (now) => {
    now.asks(1, "move");
    now.sends(1);
    now.answers(1, refusedFor(RefusalReason.objectMissing));
    now.ends(1, refused(RefusalReason.trapped));
  },
  "wrong position": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create"));
    now.gives();
    now.answers(1, savedAt(1));
    now.ends(1, saved(2), card("card 1", "edit 1"));
  },
  "an end changed": (now) => {
    savesOne(now);
    now.changesEnd(1, refused(RefusalReason.unavailable));
  },
  "the page forgot an edit": (now) => {
    savesOne(now);
    now.changesEnd(1, undefined);
  },
  "two answers for one edit": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.draws({
      list: [
        ...now.listed(1, { state: "waiting", step: "sent" }),
        ...now.listed(1, { state: "waiting", step: "sent" }),
      ],
    });
  },
  "gave up on an edit": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.gives();
    now.ends(1, { state: "unknown", isFromBefore: false });
  },
  "the device lost an edit": (now) => {
    now.asks(1, "create");
    now.keeps([]);
  },
  "the device holds another edit": (now) => {
    const changes = changesOf("move", 2, 1);

    now.judge.asks(1, 1, byHand(changesOf("move", 1, 1)));
    now.keeps([
      {
        edit: {
          clientId: "id",
          number: 1,
          digest: digestOf(changes, 1),
          changes,
          run: 0,
          countsIn: "",
          ...nameOf(1),
        },
        state: "open",
      },
    ]);
  },
  "the device holds an edit twice": (now) => {
    now.asks(1, "create");

    const { edits } = now.recordOf({});

    now.judge.keeps(
      1,
      new Map([
        ["own", now.recordOf({})],
        ["closed", now.recordOf({ edits })],
      ]),
    );
  },
  "a saved edit stays on the device": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.judge.closes(1);
    now.judge.opens(1);
    now.stores(entryOf(1, "create"));
    now.judge.finds(1, "a new tab", new Map([["own", now.recordOf({})]]));
    now.gives();
    now.draws({ objects: mapOf([card("card 1", "edit 1")]), list: [] });
    now.judge.finish();

    return ["never ended", "the page forgot an edit"];
  },
  "sent out of order": (now) => {
    now.asks(1, "create");
    now.asks(2, "move");
    now.sends(2);
    now.sends(1);
  },
  "names an open edit as done": (now) => {
    now.asks(1, "create");
    now.judge.leavesPage({
      ...{ tab: 1, client: 1, line: "line" },
      bytes: must(
        encodeClientMessage({
          oldestOpenEdit: 2,
          kind: {
            case: "hello",
            value: {
              protocol: 7,
              clientId: "id",
              historyId: "history",
              position: 0,
              pass: "",
              page: nameOf(0).random,
            },
          },
        }),
      ),
    });
  },
  "names an ended edit as open": (now) => {
    savesOne(now);
    now.greets({}, 1);
  },
  "an undo went first": (now) => {
    const { undo, asked, kept } = startsRun(now);

    now.asks(1, "create");
    now.judge.asks(1, 2, asked);
    now.keeps([
      ...now.recordOf({}).edits,
      { edit: { ...asked, ...nameOf(2), ...requestOf(2, undo) }, state: "open" },
    ]);
    now.draws({
      list: [
        ...now.listed(2, undefined),
        { key: keyFor(2), work: undo, state: "waiting", step: "kept" },
      ],
    });
    now.stores(
      must(
        encodeEntry({
          ...{ ...kept, writers: [Ann] },
          kind: {
            case: "undo",
            value: { ...requestOf(2, undo), run: 1, objects: [], returned: [] },
          },
        }),
      ),
    );
    now.stores(entryOf(1, "create"));
  },
  "sent too soon after a trap": (now) => {
    trapsOne(now);
    now.passes(59_999);
    now.sends(2);
  },
  "one number for two edits": (now) => {
    savesOne(now);
    now.judge.asks(2, 2, byHand(changesOf("create", 2, 2)));
    now.stores(entryOf(2, "create", { author: Bo, number: 1 }, 2));
  },
  "welcomed to an older canvas": (now) => {
    savesOne(now);
    now.passes(1);
    now.greets();
    now.welcomes(0);
  },
  "asks for the wrong entries": (now) => {
    savesOne(now);
    now.greets({ position: 2 });
  },
  "wrong about its core": (now) => {
    now.draws({ isStuck: true });
  },
  "a choice was lost": (now) => {
    now.asks(1, "move");
    now.sends(1);
    now.answers(1, refusedFor(RefusalReason.objectMissing));
    now.ends(1, refused(RefusalReason.objectMissing));

    const settle = now.judge.drops(1, keyFor(1));

    now.keeps([], []);
    settle(true);
    now.draws({});
  },
  "retry before lookup": (now) => {
    leaveEdit(now);
    now.judge.asksAgain(1, keyFor(1));
  },
  "sent without the person": (now) => {
    now.asks(1, "create");
    now.judge.closes(1);
    now.judge.opens(1);
    now.judge.finds(1, "a new tab", new Map([["own", now.recordOf({})]]));
    now.leaves(1);
  },
  "sent before the device had it": (now) => {
    now.asks(1, "create");
    now.leaves(1);
  },
  "told before the device had it": (now) => {
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create"));
    now.gives();
    now.answers(1, savedAt(1));
    now.changesEnd(1, saved(1));
  },
  "live without a core": (now) => {
    now.losesItsCore();
    now.judge.look();
  },
  "never ended": (now) => {
    now.asks(1, "create");
    now.judge.finish();

    return ["canvases differ"];
  },
  "never live again": (now) => {
    now.draws({ connection: "offline" });
    now.judge.finish();
  },
  "canvases differ": (now) => {
    savesOne(now);
    now.getsFromBo(2, "move", card("card 1", "edit 1"));
    now.judge.finish();
  },
  "went back": (now) => {
    savesOne(now);
    now.getsFromBo(2, "move", card("card 1", "edit 1"));
    now.draws({ objects: mapOf([card("card 1", "edit 2", Bo, Ann)]) });
    now.draws({ objects: mapOf([card("card 1", "edit 1")]) });

    return ["went back"];
  },
  "shows a wrong canvas": (now) => {
    savesOne(now);
    now.draws({
      objects: mapOf([
        { ...card("card 1", "edit 1"), fields: card("card 1", "edit 1").fields.slice(1) },
      ]),
    });
  },
  "shows what is not stored": (now) => {
    now.draws({ objects: mapOf([card("card 1", "edit 9")]) });
  },
  "hears of other changes": (now) => {
    now.draws({ objects: mapOf([card("card 1", "edit 1")]) }, { appeared: new Set() });

    return ["shows what is not stored"];
  },
  "changed in place": (now) => {
    savesOne(now);

    Object.assign(now.drawn("card 1") ?? {}, { fields: card("card 1", "edit 1", Bo).fields });
    now.draws({});

    return ["shows a wrong canvas", "shows a wrong canvas"];
  },
  "wrong run list": (now) => {
    sharesWithAnAgent(now).agentMoves();

    const undo = undoesTheRun(now);

    asksToHold(now, 1, false, 2);
    grants(now, 1);
    undo.comes();
    now.confirms(now.log.length + 1);
    undo.isStored(KeptReason.held);
    now.draws({ runs: [] });
  },
  "reads everything again": (now) => {
    now.judge.readsNews(1, { isFirst: true, isWhole: true });
    now.judge.readsNews(1, { isFirst: false, isWhole: false });
    now.judge.readsNews(1, { isFirst: false, isWhole: true });
  },
  "a change was not announced": (now) => {
    now.draws({});
    now.slips({ connection: "offline" });
    now.judge.look();
  },
  "wrote after removal": (now) => {
    const request = removalRequest();

    now.stores(removalEntry(request));
    now.judge.removalStored(request, 1, now.run.stage.now());
    now.asks(1, "create");
    now.sends(1);
    now.stores(entryOf(1, "create"));
  },
  "removal entry is wrong": (now) => {
    const request = removalRequest();
    const other = removalRequest("Bo", 2);

    now.stores(removalEntry(other));
    now.judge.removalStored(request, 1, now.run.stage.now());
  },
  "content after removal": (now) => {
    const request = removalRequest();

    now.stores(removalEntry(request));
    now.judge.removalStored(request, 1, now.run.stage.now());
    now.gives(0);
  },
  "removed person lost an edit": (now) => {
    const request = removalRequest();

    now.stores(removalEntry(request));
    now.judge.removalStored(request, 1, now.run.stage.now());
    now.slips({ connection: "offline" });
    now.asks(1, "create");
    const edit = now.judge.editAt(1, "id", 1);

    if (edit === undefined) {
      throw new Error("the case has no edit");
    }

    edit.choice = "done";
    now.keeps([]);
    edit.choice = undefined;
    now.judge.finish();
  },
  "removed page stayed connected": (now) => {
    const request = removalRequest();

    now.stores(removalEntry(request));
    now.judge.removalStored(request, 1, now.run.stage.now());
    now.judge.finish();
  },
};

const whats = ({ run }: Court): ReadonlyArray<string> =>
  run.troubles().map((trouble) => ("what" in trouble ? trouble.what : trouble.seen));

test.each(Object.entries(cases))("the judge finds: %s", (what, play) => {
  const now = court();

  const others = play(now) ?? [];

  expect(whats(now).toSorted()).toEqual([what, ...others].toSorted());
});

function usesNumberOne(now: Court): void {
  const changes = changesOf("move", 1, 1);

  const value = {
    clientId: "id",
    number: 1,
    digest: digestOf(changes, 1),
    changes,
    run: 0,
    countsIn: "",
    ...nameOf(1),
  };

  const bytes = must(encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "edit", value } }));

  now.judge.arrives({ tab: 1, client: 1, line: "line", server: "server", bytes });
}

function refusesTheSecondCard(now: Court): void {
  now.asks(1, "delete");
  now.sends(1);
  now.asks(2, "create");
  now.sends(2);
  now.asks(3, "create");
  now.sends(3);
  now.goesTo("server");
  now.leaves(1);
  now.leaves(2);
  now.leaves(3);
  now.stores(entryOf(2, "create"));
  now.gives();
  now.answers(3, refusedFor(RefusalReason.objectExists));
}

const closer: Readonly<Record<string, { found: What; play: (now: Court) => void }>> = {
  "a page that is live still calls a stored edit refused after its device went back": {
    found: "refused but stored",
    play: (now) => {
      goesBackToARefusal(now);
      now.draws({ connection: "live", objects: mapOf([card("card 1", "edit 1", Ann, Bo)]) });
    },
  },
  "an edit is refused before one that came earlier": {
    found: "refused a good edit",
    play: (now) => {
      now.asks(1, "create", 2);
      now.sends(1);
      now.asks(2, "move", 2);
      now.sends(2);
      now.answers(2, refusedFor(RefusalReason.objectMissing));
      now.judge.sends("server", batchOf(1, "batch", entryOf(1, "create", {}, 2)));
    },
  },
  "an edit is refused before an earlier one that then comes again": {
    found: "refused a good edit",
    play: (now) => {
      now.asks(1, "create", 2);
      now.sends(1);
      now.asks(2, "move", 2);
      now.sends(2);
      now.answers(2, refusedFor(RefusalReason.objectMissing));
      now.leaves(1);
      now.judge.sends("server", batchOf(1, "batch", entryOf(1, "create", {}, 2)));
    },
  },
  "an edit is refused before an earlier one that could have been refused, and is stored later": {
    found: "refused a good edit",
    play: (now) => {
      refusesTheSecondCard(now);
      expect(whats(now)).toEqual([]);

      const before = card("card 1", "edit 2");

      now.judge.sends("server", batchOf(1, "batch", entryOf(1, "delete", { before })));
    },
  },
  "an edit is refused while an earlier one that could have been refused is in an open batch": {
    found: "refused a good edit",
    play: (now) => {
      now.asks(1, "delete");
      now.sends(1);
      now.asks(2, "create");
      now.sends(2);
      now.asks(3, "create");
      now.sends(3);
      now.goesTo("server");
      now.leaves(1);
      now.leaves(2);
      now.leaves(3);
      now.judge
        .sends("server", batchOf(1, "first", entryOf(2, "create")))
        .hears({ tag: "stored", head: 1 });
      now.stores(entryOf(2, "create"));
      now.gives();

      const before = card("card 1", "edit 2");

      now.judge.sends("server", batchOf(1, "second", entryOf(1, "delete", { before }), 1));
      now.answers(3, refusedFor(RefusalReason.objectExists));
    },
  },
  "an edit is refused before an earlier one that nobody could refuse": {
    found: "refused a good edit",
    play: (now) => {
      now.asks(1, "create", 2);
      now.sends(1);
      now.asks(2, "move", 2);
      now.sends(2);
      now.answers(2, refusedFor(RefusalReason.objectMissing));
    },
  },
  "an edit is refused although an earlier one of its group is stored": {
    found: "refused a good edit",
    play: (now) => {
      now.asks(1, "create", 2);
      now.sends(1);
      now.asks(2, "move", 2);
      now.sends(2);
      now.judge.sends("server", batchOf(1, "batch", entryOf(1, "create", {}, 2)));
      now.stores(entryOf(1, "create", {}, 2));
      now.gives();
      now.answers(2, refusedFor(RefusalReason.objectMissing));
    },
  },
  "a sent edit leaves the device when only the log has it": {
    found: "the device lost an edit",
    play: (now) => {
      now.asks(1, "create");
      now.sends(1);
      now.stores(entryOf(1, "create"));
      now.gives(0, true);
      now.keeps([]);
    },
  },
  "an undo leaves the device when only the log has it": {
    found: "the device lost an edit",
    play: (now) => {
      const { undo, kept, asked } = startsRun(now);

      now.gives();
      now.judge.asks(1, 2, asked);
      now.keeps([{ edit: { ...asked, ...nameOf(2), ...requestOf(2, undo) }, state: "sent" }]);
      now.draws({ list: [{ key: keyFor(2), work: undo, state: "waiting", step: "sent" }] });
      now.stores(
        must(
          encodeEntry({
            ...{ ...kept, writers: [Ann] },
            kind: {
              case: "undo",
              value: { ...requestOf(2, undo), run: 1, objects: [], returned: [] },
            },
          }),
        ),
      );
      now.gives(1, true);
      now.keeps([]);
    },
  },
  "a page that worked on without its core is still live when it rests": {
    found: "live without a core",
    play: (now) => {
      now.works(true);
      now.losesItsCore();
      now.judge.look();
      expect(whats(now)).toEqual([]);
      now.works(false);
      now.judge.look();
    },
  },
  "an edit that stops the core is stored": {
    found: "stored a wrong edit",
    play: (now) => {
      savesOne(now);
      now.judge.asks(2, 2, byHand(changesOf("trap", 1, 2)));
      now.stores(
        entryOf(2, "trap", {
          ...{ before: card("card 1", "edit 1"), author: Bo, clientId: "other" },
        }),
      );
    },
  },
  "a group is stored inside itself": {
    found: "stored a wrong edit",
    play: (now) => {
      savesOne(now);
      now.getsFromBo(2, "put into itself", card("card 1", "edit 1"));
    },
  },
  "a server takes another edit under a number that it refused": {
    found: "one number for two edits",
    play: (now) => {
      now.asks(1, "move");
      now.sends(1);
      now.answers(1, refusedFor(RefusalReason.objectMissing));
      now.judge.sends("server", {
        ...batch(1),
        entries: [entryOf(2, "create", { number: 1 })],
      });
    },
  },
  "a page asks for the entries of another history": {
    found: "asks for the wrong entries",
    play: (now) => {
      savesOne(now);
      now.greets({ position: 1, historyId: "another" });
    },
  },
  "a page hides that it gets no core": {
    found: "wrong about its core",
    play: (now) => {
      now.failsToOpenCores(4);
      now.judge.look();
      expect(whats(now)).toEqual([]);
      now.failsToOpenCores(5);
      now.judge.look();
    },
  },
};

test("a refusal is right when nobody heard that the edit before it was refused too", () => {
  const now = court();

  now.asks(1, "create", 2);
  now.sends(1);
  now.asks(2, "move", 2);
  now.sends(2);
  now.judge.sends("server", batchOf(1, "failed", entryOf(1, "create", {}, 2))).hears(tooLarge);

  const outcome = refusedFor(RefusalReason.tooLarge);

  now.hears({ case: "answer", value: { clientId: "id", editNumber: 1, outcome } }, true);
  now.answers(2, refusedFor(RefusalReason.objectMissing));
  expect(whats(now)).toEqual([]);
  now.greets();
  now.welcomes(0);
  now.leaves(1);
  now.judge.sends("server", batchOf(1, "batch", entryOf(1, "create", {}, 2)));
  expect(whats(now)).toEqual([]);
});

test("a refusal is right when the network brings the edit before it later", () => {
  const now = court();

  now.asks(1, "create", 2);

  const arrives = now.sends(1, true);

  now.asks(2, "move", 2);
  now.sends(2);
  arrives();
  now.answers(2, refusedFor(RefusalReason.objectMissing));
  expect(whats(now)).toEqual([]);
});

test("a refusal is right when the edit before it was refused too, and its answer still waits", () => {
  const now = court();

  refusesTheSecondCard(now);
  now.answers(1, refusedFor(RefusalReason.objectMissing));
  expect(whats(now)).toEqual([]);
});

test.each<[string, (now: Court) => void, RefusalReason]>([
  [
    "its number was used before",
    (now) => {
      usesNumberOne(now);
      now.asks(1, "create", 2);
      now.sends(1);
    },
    RefusalReason.numberReused,
  ],
  [
    "it is too large",
    (now) => {
      now.asks(1, "create", 2);
      now.sends(1);
      now.judge.sends("server", batchOf(1, "failed", entryOf(1, "create", {}, 2))).hears(tooLarge);
    },
    RefusalReason.tooLarge,
  ],
])("a refusal is right when the edit before it is refused because %s", (_, sendsFirst, reason) => {
  const now = court();

  sendsFirst(now);
  now.asks(2, "move", 2);
  now.sends(2);
  now.answers(2, refusedFor(RefusalReason.objectMissing));
  now.answers(1, refusedFor(reason));
  expect(whats(now)).toEqual([]);
});

test("a refusal is right when somebody else makes the card after it, and an earlier edit still waits", () => {
  const now = court();

  now.asks(1, "create", 2);
  now.sends(1);
  now.asks(2, "move", 1);
  now.sends(2);
  now.getsFromBo(3, "create");
  now.answers(2, refusedFor(RefusalReason.objectMissing));
  expect(whats(now)).toEqual([]);
});

test("an edit that comes again keeps its place before one that had its answer when it came first", () => {
  const now = court();

  now.asks(1, "delete");
  now.sends(1);
  now.answers(1, refusedFor(RefusalReason.objectMissing));
  now.getsFromBo(3, "create");
  now.asks(2, "create");
  now.sends(2);
  now.goesTo("server");
  now.gives();
  now.leaves(1);
  now.leaves(2);
  now.answers(2, refusedFor(RefusalReason.objectExists));
  expect(whats(now)).toEqual([]);
});

test.each(Object.entries(closer))("the judge finds: %s", (_, { found, play }) => {
  const now = court();

  play(now);

  expect(whats(now)).toEqual([found]);
});

test("a device that went back may call a stored edit refused until its page is live", () => {
  const now = court();

  goesBackToARefusal(now);
  expect(whats(now)).toEqual([]);
  now.keeps([], []);
  now.ends(1, saved(2), card("card 1", "edit 1", Ann, Bo));
  now.draws({ connection: "live" });
  expect(whats(now)).toEqual([]);
});

test("a page that crashes may forget a refused edit that it has just read in the log", () => {
  const now = court();

  goesBackToARefusal(now);
  now.keeps([], []);
  now.judge.closes(1);
  now.judge.opens(1);
  now.judge.finds(1, "own", new Map([["own", now.recordOf({})]]));
  now.draws({ connection: "hello", list: [] });
  expect(whats(now)).toEqual([]);
});

test("a page sends what still waits, also when its device could not note that one is saved", () => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.asks(2, "move");
  now.stores(entryOf(1, "create"));
  now.gives();
  now.greets();
  now.welcomes(1);
  now.sends(2);
  expect(whats(now)).toEqual([]);
});

test("a page that is welcomed twice may send its edits twice", () => {
  const now = court();

  now.asks(1, "create");
  now.asks(2, "move");
  now.sends(1);
  now.sends(2);
  now.leaves(1);
  now.leaves(2);
  expect(whats(now)).toEqual([]);
});

test("an edit that an older copy lacks is the same one when a newer copy has it", () => {
  const now = court();

  refusesOne(now);

  const newer = new Map([["own", now.recordOf({})]]);

  now.judge.closes(1);
  now.judge.goesBack(1, new Map([["own", now.recordOf({ unseen: [] })]]));
  now.judge.goesBack(1, newer);
  now.judge.opens(1);
  now.judge.finds(1, "own", newer);
  now.draws({});

  expect(whats(now)).toEqual([]);
});

const entriesOf = ({ log }: Court): ServerMessageKind => ({
  case: "entries",
  value: { after: 0, entries: log },
});

const follows = (after: number, position: number): Error =>
  new Error("the tab starts again", {
    cause: new Error(`the next entries follow ${after}, and this tab has ${position}`),
  });

const reports = ({ judge }: Court, problem: Error) => {
  judge.reported("Ann.1", problem, { tab: 1, client: 1 });
};

test("a disturbed message excuses the one report that it must cause", () => {
  const now = court();

  savesOne(now);
  now.hearsAgain(entriesOf(now));
  reports(now, follows(0, 1));

  expect(whats(now)).toEqual([]);

  reports(now, follows(0, 1));

  expect(whats(now)).toEqual([
    "Ann.1: the tab starts again, because the next entries follow 0, and this tab has 1",
  ]);
});

test.for([
  { name: "a doubled welcome", disturbs: () => welcomeTo(0) },
  { name: "a doubled entry", disturbs: entriesOf },
])("$name excuses no other report", ({ disturbs }) => {
  const now = court();

  savesOne(now);
  now.hearsAgain(disturbs(now));
  reports(now, new Error("send queue crashed"));

  expect(whats(now)).toEqual(["Ann.1: send queue crashed"]);
});

test("a server sends each entry once on a connection, in order", () => {
  const now = court();

  savesOne(now);
  now.gives();

  expect(whats(now)).toEqual([
    "server sends the entries after 0 on line, and it only sent those up to 1 (E9)",
  ]);
});

test("the judge finds nothing when every edit ends well", () => {
  const now = court();

  savesOne(now);
  now.asks(2, "create");
  now.sends(2);
  now.draws({});
  now.answers(2, refusedFor(RefusalReason.objectExists));
  now.ends(2, refused(RefusalReason.objectExists), card("card 1", "edit 1"));
  now.judge.finish();

  expect(whats(now)).toEqual([]);
});

function refusesOne(now: Court): void {
  now.asks(1, "move");
  now.sends(1);
  now.answers(1, refusedFor(RefusalReason.objectMissing));
  now.ends(1, refused(RefusalReason.objectMissing));
}

test("a drop that fails does not stop a later one of the same edit", () => {
  const now = court();

  refusesOne(now);

  const [first, second] = [now.judge.drops(1, keyFor(1)), now.judge.drops(1, keyFor(1))];

  first(false);
  now.keeps([], []);
  second(true);
  now.changesEnd(1, undefined);

  expect(whats(now)).toEqual([]);
});

test("an object that went may not count as changed", () => {
  const now = court();

  savesOne(now);
  now.draws({ objects: new Map() }, { changed: new Set(["card 1"]), went: new Set() });

  expect(whats(now)).toContain("hears of other changes");
});

test.each([
  ["who placed it", { placeWriter: Bo }],
  ["who moved it", { pointWriter: Bo }],
  ["its point", { point: { x: 1, y: 0 } }],
  ["its order", { place: { parentId: "", order: Uint8Array.of(129) } }],
  ["its group", { place: { parentId: "card 2", order: Uint8Array.of(128) } }],
])("the judge finds a card of which only %s is wrong", (_, change) => {
  const now = court();

  savesOne(now);
  now.draws({ objects: mapOf([{ ...card("card 1", "edit 1"), ...change }]) });

  expect(whats(now)).toEqual(["shows a wrong canvas"]);
});

function leaveEdit(now: Court) {
  now.asks(1, "create");
  const old = new Map([["own", now.recordOf({})]]);
  now.judge.closes(1);
  now.judge.opens(1);
  now.judge.finds(1, "new", old);
  now.ends(1, { state: "left", isFromBefore: false });
}

test.each(["missing", "previous connection", "wrong edit", "current connection"])(
  "a retry of a closed tab needs an absence on this connection: %s",
  (reply) => {
    const now = court();
    leaveEdit(now);

    if (reply !== "missing") {
      now.hears(notInLog(1, reply === "wrong edit" ? 2 : 1, 0));
    }

    if (reply === "previous connection") {
      now.greets({ clientId: "", historyId: "" }, 1);
      now.welcomes(0);
    }

    now.judge.asksAgain(1, keyFor(1));
    expect(whats(now)).toEqual(reply === "current connection" ? [] : ["retry before lookup"]);
  },
);

test.each([
  "checking again",
  "still connected",
  "still welcome",
  "another error",
  "no work",
  "old work",
  "unchanged retry",
  "original missing",
  "wrong key",
  "not checking",
  "another refusal",
  "no lookup",
])("when a changed retry loses its lookup before the device takes it: %s", (how) => {
  const now = court();
  leaveEdit(now);

  if (how !== "no lookup") {
    now.hears(notInLog(1, 1, 0));
  }

  const changes = changesOf("create", 1, how === "unchanged retry" ? 1 : 2);
  now.judge.asks(1, 2, byHand(changes), keyFor(1));

  if (how === "original missing") {
    now.keeps([], []);
  }

  const refused: Item = {
    key: keyFor(how === "wrong key" ? 2 : 1),
    work: { kind: "changes", changes: how === "old work" ? changesOf("create", 1, 1) : changes },
    state: "refused",
    reason: how === "another refusal" ? "not saved" : "not kept",
    isChecking: how !== "not checking",
    isFromBefore: false,
  };

  now.slips({
    connection: how === "still connected" ? "live" : "offline",
    isWelcome: how === "still welcome",
    list: how === "no work" ? [] : [refused],
  });

  const cause = new Error(
    how === "another error" ? "queue failed" : "the closed-tab edit has not been confirmed absent",
  );

  now.judge.doesNotTake(2, new Error("the page does not take it", { cause }));
  const expected = `edit 2 of Ann: the page does not take it, because ${cause.message}`;

  if (how === "original missing") {
    expect(whats(now)).toEqual(["the device lost an edit", expected]);

    return;
  }

  expect(whats(now)).toEqual(
    how === "checking again" ? [] : how === "no lookup" ? ["retry before lookup"] : [expected],
  );
});

test("a retry that the device did not keep still hears a new absence", () => {
  const failure = new Error("not kept");
  const now = court(undefined, failure);

  leaveEdit(now);
  now.hears(notInLog(1, 1, 0));
  now.judge.asksAgain(1, keyFor(1));
  now.judge.doesNotTake(1, failure);
  now.draws({ list: now.listed(1, { state: "refused", reason: "not kept", isFromBefore: false }) });
  now.hears(notInLog(1, 1, 0));
  now.draws({ list: now.listed(1, { state: "left", isFromBefore: false }) });
  now.judge.asksAgain(1, keyFor(1));

  expect(whats(now)).toEqual([]);
});

test.each([true, false])("a changed retry loses its lookup twice, second absence: %s", (again) => {
  const now = court();
  const key = keyFor(1);
  leaveEdit(now);

  for (const id of [2, 3]) {
    if (id === 2 || again) {
      now.hears(notInLog(1, 1, 0));
    }

    const changes = changesOf("create", 1, id);
    now.judge.asks(1, id, byHand(changes), key);

    const item = {
      key,
      work: { kind: "changes", changes },
      state: "refused",
      reason: "not kept",
      isChecking: true,
      isFromBefore: false,
    } as const;

    now.slips({ connection: "offline", isWelcome: false, list: [item] });
    const cause = new Error("the closed-tab edit has not been confirmed absent");
    now.judge.doesNotTake(id, new Error("the page does not take it", { cause }));
    now.draws({ list: [item] });

    if (id === 2) {
      now.greets({ clientId: "", historyId: "" }, 1);
      now.welcomes(0);
    }
  }

  expect(whats(now)).toEqual(again ? [] : ["retry before lookup"]);
});

test.each(["drop", "send", "queued"])(
  "a separate retry leaves the original alone after %s",
  (how) => {
    const failure = new Error("not kept");
    const now = court(undefined, failure);
    const { judge } = now;
    refusesOne(now);

    const original = now.listed(1, refused(RefusalReason.objectMissing));
    const changes = changesOf("create", 1, 2);
    const key = "new/2";
    const work = { kind: "changes", changes } as const;

    judge.asks(1, 2, byHand(changes), keyFor(1));
    judge.doesNotTake(2, failure);
    const retry = { key, work, state: "refused", reason: "not kept", isFromBefore: false } as const;
    now.draws({ list: [{ ...retry, key: keyFor(1) }] });
    const pending = how === "queued" ? judge.drops(1, keyFor(1)) : undefined;
    now.draws({ list: [...original, retry] });

    if (how !== "send") {
      (pending ?? judge.drops(1, key))(true);
      now.draws({ list: original });
    } else {
      expect(judge.asksAgain(1, key)).toBe(2);

      const edit = {
        ...nameOf(2),
        ...{
          clientId: "id",
          number: 2,
          digest: digestOf(changes, 2),
          changes,
          run: 0,
          countsIn: "",
        },
      };

      now.keeps([{ edit, state: "open" }]);
      judge.takes(2, keyFor(2));
      now.draws({
        objects: mapOf([card("card 1", "edit 2")]),
        list: [...original, { key: keyFor(2), work, state: "waiting", step: "kept" }],
      });
    }

    expect(whats(now)).toEqual([]);
    now.changesEnd(1, undefined);
    expect(whats(now)).toContain("the page forgot an edit");
  },
);

test("a changed retry that the device did not take leaves the original row as not kept", () => {
  const failure = new Error("not kept");
  const now = court(undefined, failure);
  const { judge } = now;

  refusesOne(now);
  judge.asksAgain(1, keyFor(1));
  judge.doesNotTake(1, failure);
  const notKept = { state: "refused", reason: "not kept", isFromBefore: false } as const;
  now.draws({ list: now.listed(1, notKept) });

  const changes = changesOf("create", 1, 2);
  judge.asks(1, 2, byHand(changes), keyFor(1));
  judge.doesNotTake(2, failure);

  const retry = {
    key: "new/3",
    work: { kind: "changes", changes },
    ...notKept,
  } as const;

  now.draws({ list: [...now.listed(1, notKept), retry] });

  expect(whats(now)).toEqual([]);
});

test("a drop that worked counts, also when sending the same edit again failed", () => {
  const now = court();
  const { judge } = now;

  now.asks(1, "create");

  const [open] = now.recordOf({}).edits;

  if (open === undefined) {
    throw new Error("the device does not have the edit");
  }

  const old = new Map([["own", now.recordOf({ edits: [open] })]]);
  const left = { edit: open.edit, how: { state: "left" }, historyId: "history" } as const;

  const item = {
    key: keyFor(1),
    work: { kind: "changes", changes: open.edit.changes },
    state: "left",
    isFromBefore: false,
  } as const;

  const keepsUnseen = (unseen: Kept["unseen"]) => {
    judge.keeps(1, new Map([["new", now.recordOf({ edits: [], unseen })]]));
  };

  now.sends(1);
  now.stores(entryOf(1, "create"));
  judge.closes(1);
  judge.goesBack(1, old);
  judge.opens(1);
  judge.finds(1, "new", old);
  keepsUnseen([left]);
  now.draws({ connection: "hello", objects: new Map(), list: [item] });
  now.hears(notInLog(1, 1, 0));

  const settle = judge.drops(1, keyFor(1));

  judge.asks(1, 2, byHand(changesOf("create", 1, 2)), keyFor(1));
  keepsUnseen([]);
  settle(true);
  judge.doesNotTake(2, new Error("not kept"));
  judge.closes(1);
  judge.opens(1);
  judge.finds(1, "new", new Map([["new", now.recordOf({ edits: [], unseen: [] })]]));
  now.draws({ list: [] });

  expect(whats(now)).toEqual([]);
});

test.each([
  { drop: "worked", found: [] },
  { drop: "failed", found: ["the page forgot an edit"] },
])("a page closes while an edit goes again, and its earlier drop $drop", ({ drop, found }) => {
  const now = court();
  const { judge } = now;
  const isDone = drop === "worked";

  refusesOne(now);

  const settle = judge.drops(1, keyFor(1));

  judge.asksAgain(1, keyFor(1));

  if (isDone) {
    now.keeps([], []);
  }

  settle(isDone);
  judge.closes(1);
  judge.opens(1);
  now.draws({ list: [] });

  expect(whats(now)).toEqual(found);
});

test.each([
  { who: "somebody else", authors: [1, 2], times: 1 },
  { who: "the author's other device", authors: [2, 2], times: undefined },
])("a drop after $who changed the card is counted: $times", ({ authors, times }) => {
  const now = court(authors);

  now.asks(1, "create");
  now.judge.asks(2, 2, byHand(changesOf("create", 1, 2)));
  now.stores(entryOf(2, "create", { author: Bo, clientId: "other" }));
  now.ends(1, { state: "left", isFromBefore: false });
  now.judge.drops(1, keyFor(1));

  expect(now.counts.get("person dropped: left")).toBe(1);
  expect(now.counts.get("person dropped after someone else changed the card")).toBe(times);
});

test("an edit that nobody could drop stays on the device", () => {
  const now = court();

  refusesOne(now);

  const [first, second] = [now.judge.drops(1, keyFor(1)), now.judge.drops(1, keyFor(1))];

  first(false);
  second(false);
  now.keeps([], []);

  expect(whats(now)).toEqual(["the device lost an edit"]);
});

test.for([
  { name: "may miss a saved card that it never drew", isDrawn: false, found: [] },
  { name: "keeps a saved card that it drew", isDrawn: true, found: ["shows a wrong canvas"] },
])("a page without a core $name", ({ isDrawn, found }) => {
  const now = court();
  const changes = changesOf("create", 1, 1);

  const edit = {
    clientId: "id",
    number: 1,
    digest: digestOf(changes, 1),
    changes,
    run: 0,
    countsIn: "",
    ...nameOf(1),
  };

  const item = { key: keyFor(1), work: { kind: "changes", changes } } as const;

  now.losesItsCore();
  now.draws({ connection: "hello" });
  now.judge.asks(1, 1, byHand(changes));
  now.keeps([{ edit, state: "sent" }]);
  now.judge.takes(1, keyFor(1));
  now.draws({
    objects: mapOf(isDrawn ? [card("card 1", "edit 1")] : []),
    list: [{ ...item, state: "waiting", step: "sent" }],
  });
  now.leaves(1);
  now.stores(entryOf(1, "create"));
  now.gives();
  now.answers(1, savedAt(1));
  now.keeps([{ edit, state: "saved" }]);
  now.draws({ objects: new Map(), list: [{ ...item, state: "saved", position: undefined }] });

  expect(whats(now)).toEqual(found);
});

test.for([
  { name: "only when the device refused the note", isFull: true, found: [] },
  { name: "never by itself", isFull: false, found: ["told before the device had it"] },
])("a page says saved before its device has it $name", ({ isFull, found }) => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));
  now.gives();
  now.answers(1, savedAt(1));

  if (isFull) {
    now.judge.tries(1, "own", false);
  }

  now.changesEnd(1, saved(1));

  expect(whats(now)).toEqual(found);
});

const failed = { tag: "failed", reason: "unavailable" } as const;
const tooLarge = { tag: "failed", reason: "too_large" } as const;
const unknown = { tag: "unknown" } as const;

const batchOf = (fence: number, id: string, bytes: Uint8Array, expectedHead = 0) => ({
  ...{ canvas: "canvas", log: "", history: "history", expectedHead },
  ...{ fence, batchId: id, entries: [bytes] },
});

const bosBatch = batchOf(1, "batch", entryOf(2, "create", { author: Bo, clientId: "other" }));

function storesForBo(now: Court, hears: (answer: Answer) => void): void {
  now.stores(bosBatch.entries[0] ?? new Uint8Array());
  hears({ tag: "stored", head: 1 });
}

const proofs: Record<string, { does: (now: Court) => void; isProof: boolean }> = {
  "the journal says that it holds, after the edit came": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("server")(true);
    },
    isProof: true,
  },
  "the journal says that it is lost": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("server")(false);
    },
    isProof: false,
  },
  "the journal does not answer": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("server");
    },
    isProof: false,
  },
  "the server asked before the edit came and hears it later": {
    does: (now) => {
      const hears = now.judge.asksIfOwner("server");

      now.sends(1);
      hears(true);
    },
    isProof: false,
  },
  "another server asks": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("next")(true);
    },
    isProof: false,
  },
  "a batch is stored that left after the edit came": {
    does: (now) => {
      now.sends(1);
      storesForBo(now, now.judge.sends("server", bosBatch).hears);
    },
    isProof: true,
  },
  "a batch is stored that left before the edit came": {
    does: (now) => {
      const { hears } = now.judge.sends("server", bosBatch);

      now.sends(1);
      storesForBo(now, hears);
    },
    isProof: false,
  },
  "a batch that left before the edit came goes again and is stored": {
    does: (now) => {
      now.judge.sends("server", bosBatch).hears(unknown);
      now.sends(1);
      storesForBo(now, now.judge.sends("server", bosBatch).hears);
    },
    isProof: false,
  },
  "a batch is too large": {
    does: (now) => {
      now.sends(1);
      now.judge.sends("server", bosBatch).hears(tooLarge);
    },
    isProof: false,
  },
};

test.each(Object.entries(proofs))("before a refusal, %s", (_, { does, isProof }) => {
  const now = court();

  now.refusesWithoutAsking();
  now.judge.asks(2, 2, byHand(changesOf("create", 1, 2)));
  now.asks(1, "move", 2);
  does(now);
  now.answers(1, refusedFor(RefusalReason.objectMissing));

  expect(whats(now)).toEqual(isProof ? [] : ["refused without asking"]);
});

const missing = refusedFor(RefusalReason.objectMissing);

test.each([
  { name: "the same reason", reason: RefusalReason.objectMissing, seen: [] },
  { name: "another one", reason: RefusalReason.objectExists, seen: ["refused a good edit"] },
])("a server gives a refusal again, also when it is not true any more: $name", (each) => {
  const now = court();

  now.asks(1, "move");
  now.sends(1);
  now.answers(1, missing);
  now.getsFromBo(2, "create");

  const edits = now.recordOf({}).edits.map(({ edit }) => ({ edit, state: "sent" }) as const);

  now.keeps(edits.map((open) => ({ ...open, edit: { ...open.edit, number: 2 } })));
  now.leaves(2);
  now.keeps(edits);
  now.leaves(1);
  now.answers(1, refusedFor(each.reason));

  expect(whats(now)).toEqual(each.seen);
});

test.each([
  { name: "one that the page has left", number: 1, seen: [] },
  { name: "the one of now", number: 2, seen: ["refused but stored"] },
])("a refusal of an edit that is stored counts by its number: $name", ({ number, seen }) => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);

  const edits = now.recordOf({}).edits.map(({ edit }) => ({
    ...{ edit: { ...edit, number: 2 }, state: "sent" as const },
  }));

  now.keeps(edits);
  now.leaves(2);
  now.stores(entryOf(1, "create", { number: 2 }));
  now.answers(number, refusedFor(RefusalReason.tooLarge));

  expect(whats(now).filter((what) => what.startsWith("refused"))).toEqual(seen);
});

test("a refusal under a number that the page has left is wrong when the edit was in the log before it came", () => {
  const now = court();

  now.asks(1, "create");

  const edits = now.recordOf({}).edits.map(({ edit }) => ({ edit, state: "sent" }) as const);

  now.keeps(edits.map((open) => ({ ...open, edit: { ...open.edit, number: 2 } })));
  now.leaves(2);
  now.stores(entryOf(1, "create", { number: 2 }));
  now.keeps(edits);
  now.leaves(1);
  now.keeps(edits.map((open) => ({ ...open, edit: { ...open.edit, number: 2 } })));
  now.leaves(2);
  now.answers(1, refusedFor(RefusalReason.tooLarge));

  expect(whats(now).filter((what) => what.startsWith("refused"))).toEqual(["refused but stored"]);
});

test("a refusal under a new number is judged by the canvas on which that copy came", () => {
  const now = court();

  now.asks(1, "move");
  now.sends(1);

  const edits = now.recordOf({}).edits.map(({ edit }) => ({
    ...{ edit: { ...edit, number: 2 }, state: "sent" as const },
  }));

  now.getsFromBo(2, "create");
  now.keeps(edits);
  now.leaves(2);
  now.answers(2, missing);

  expect(whats(now)).toEqual(["refused a good edit"]);
});

const secondCopies: Record<string, { does: (now: Court) => void; seen: Array<string> }> = {
  "no new question": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("server")(true);
      now.answers(1, missing);
      now.leaves(1);
      now.answers(1, missing);
    },
    seen: ["refused without asking"],
  },
  "a new question": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("server")(true);
      now.answers(1, missing);
      now.leaves(1);
      now.judge.asksIfOwner("server")(true);
      now.answers(1, missing);
    },
    seen: [],
  },
  "one question after both copies": {
    does: (now) => {
      now.sends(1);
      now.leaves(1);
      now.judge.asksIfOwner("server")(true);
      now.answers(1, missing);
      now.answers(1, missing);
    },
    seen: [],
  },
  "a question between the copies, and only the first one is refused": {
    does: (now) => {
      now.sends(1);
      now.judge.asksIfOwner("server")(true);
      now.leaves(1);
      now.answers(1, missing);
    },
    seen: [],
  },
};

test.each(Object.entries(secondCopies))(
  "an edit that comes twice on one connection: %s",
  (_, { does, seen }) => {
    const now = court();

    now.refusesWithoutAsking();
    now.asks(1, "move");
    does(now);

    expect(whats(now)).toEqual(seen);
  },
);

test.each(["objectMissing", "tooLarge", "trapped", "numberReused"] as const)(
  "a server also asks before it refuses for %s",
  (reason) => {
    const now = court();

    now.refusesWithoutAsking();
    now.asks(1, "move");
    now.sends(1);
    now.answers(1, refusedFor(RefusalReason[reason]));

    expect(whats(now)).toContain("refused without asking");
  },
);

const nextServer: Record<string, { act: Act; does: (now: Court) => void; found: Array<What> }> = {
  "too large is right when its batch failed": {
    act: "create",
    does: (now) => {
      now.leaves(1);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(tooLarge);
      now.answers(1, refusedFor(RefusalReason.tooLarge));
    },
    found: [],
  },
  "too large is right again when the edit comes a second time": {
    act: "create",
    does: (now) => {
      now.leaves(1);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(tooLarge);
      now.answers(1, refusedFor(RefusalReason.tooLarge));
      now.leaves(1);
      now.answers(1, refusedFor(RefusalReason.tooLarge));
    },
    found: [],
  },
  "too large is wrong when an earlier answer was unknown": {
    act: "create",
    does: (now) => {
      now.leaves(1);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(unknown);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(tooLarge);
      now.answers(1, refusedFor(RefusalReason.tooLarge));
    },
    found: ["refused a good edit"],
  },
  "too large is wrong when the database was only not there": {
    act: "create",
    does: (now) => {
      now.leaves(1);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(failed);
      now.answers(1, refusedFor(RefusalReason.tooLarge));
    },
    found: ["refused a good edit"],
  },
  "too large is wrong without a batch": {
    act: "create",
    does: (now) => {
      now.leaves(1);
      now.answers(1, refusedFor(RefusalReason.tooLarge));
    },
    found: ["refused a good edit"],
  },
  "unavailable is wrong, also when every attempt failed": {
    act: "create",
    does: (now) => {
      now.leaves(1);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(failed);
      now.judge.sends("next", batchOf(2, "new", entryOf(1, "create"))).hears(failed);
      now.answers(1, refusedFor(RefusalReason.unavailable));
    },
    found: ["refused a good edit"],
  },
  "a missing card is no reason when it was there before the edit came": {
    act: "move",
    does: (now) => {
      now.getsFromBo(2, "create");
      now.leaves(1);
      now.answers(1, refusedFor(RefusalReason.objectMissing));
    },
    found: ["refused a good edit"],
  },
  "a core of the dead server that stopped is no reason": {
    act: "create",
    does: (now) => {
      now.judge.coreStops("server", [digestOf(changesOf("create", 1, 1), 1)]);
      now.leaves(1);
      now.answers(1, refusedFor(RefusalReason.trapped));
    },
    found: ["refused a good edit"],
  },
  "a number that only the dead server saw twice is no reason": {
    act: "create",
    does: (now) => {
      usesNumberOne(now);
      now.leaves(1);
      now.answers(1, refusedFor(RefusalReason.numberReused));
    },
    found: ["refused a good edit"],
  },
};

test.each(Object.entries(nextServer))("at the next server, %s", (_, { act, does, found }) => {
  const now = court();

  now.asks(1, act);
  now.sends(1);
  now.judge.sends("server", batchOf(1, "old", entryOf(1, "create")));
  now.judge.claims("next", { ...claim, fence: 2 });
  now.judge.hasRead("next", 0);
  now.goesTo("next");
  does(now);

  expect(whats(now)).toEqual(found);
});

test.each([
  { name: "an older fence", old: { fence: 1 } },
  { name: "an older history", old: { fence: 2, history: "older" } },
])("a server with $name may hear that it is fenced", ({ old }) => {
  const now = court();

  now.judge.claims("next", { ...claim, fence: 2 });
  now.judge.reached({ ...batch(1), ...old }, 0, { tag: "fenced", fence: 2 });

  expect(whats(now)).toEqual([]);
});

test("a client whose edit trapped may not send right after it", () => {
  const now = court();

  trapsOne(now);
  now.sends(2);

  expect(whats(now)).toEqual(["sent too soon after a trap"]);
});

test("a trap counts only when the client has taken the answer", () => {
  const now = court();

  now.asks(1, "trap");
  now.sends(1);
  now.judge.coreStops("server", [digestOf(changesOf("trap", 1, 1), 1)]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.passes(6000);
  now.asks(2, "create", 2);
  now.sends(2);

  expect(whats(now)).toEqual([]);
});

test("an edit with the same random bytes and another place is another edit", () => {
  const now = court();

  savesOne(now);
  now.asksAbout(2, 1, 1);
  now.hears(notInLog(2, 1));

  expect(whats(now)).toEqual([]);
});

test("a batch may name its edits in any order", () => {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.asks(2, "move");
  now.sends(2);
  now.log.push(entryOf(1, "create"));
  now.log.push(entryOf(2, "move", { before: card("card 1", "edit 1") }));

  now.judge.reached({ ...batch(1), edits: [rowOf(2, "move"), rowOf(1, "create")] }, 0, {
    ...{ tag: "stored", head: 2 },
  });

  expect(whats(now)).toEqual([]);
});

test.each([
  { name: "after the minute", waits: 60_000, again: false },
  { name: "a minute after the first of two equal answers", waits: 60_000, again: true },
])("a client whose edit trapped may send $name", ({ waits, again }) => {
  const now = court();

  trapsOne(now);
  now.passes(waits - 1000);

  if (again) {
    now.answers(1, refusedFor(RefusalReason.trapped));
  }

  now.passes(1000);
  now.sends(2);

  expect(whats(now)).toEqual([]);
});

test.each([
  { name: "59,990 ms after the first answer is too soon", waits: 59_985, isTooSoon: true },
  { name: "59,996 ms after the second answer is right", waits: 59_996, isTooSoon: false },
])("when a page hears of one trap twice, 5 ms apart, a send $name", ({ waits, isTooSoon }) => {
  const now = court();

  now.asks(1, "trap");
  now.sends(1);
  now.judge.coreStops("server", [digestOf(changesOf("trap", 1, 1), 1)]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.passes(5);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.ends(1, refused(RefusalReason.trapped));
  now.asks(2, "create");
  now.passes(waits);
  now.sends(2);

  expect(whats(now)).toEqual(isTooSoon ? ["sent too soon after a trap"] : []);
});

test("a minute counts from the answer that the client takes, on its next connection", () => {
  const now = court();

  now.asks(1, "trap");
  now.sends(1);
  now.judge.coreStops("server", [digestOf(changesOf("trap", 1, 1), 1)]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.passes(2000);
  now.goesTo("server");
  now.leaves(1);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.ends(1, refused(RefusalReason.trapped));
  now.asks(2, "create");
  now.passes(59_000);
  now.sends(2);

  expect(whats(now)).toEqual(["sent too soon after a trap"]);
});

test.each([
  {
    name: "may send soon when it never took the answer and sent that edit again on a new connection",
    act: "create" as const,
    found: [],
    does: (now: Court) => {
      now.goesTo("server");
      now.leaves(1);
      now.stores(entryOf(1, "create"));
      now.gives();
      now.answers(1, savedAt(1));
      now.ends(1, saved(1), card("card 1", "edit 1"));
    },
  },
  {
    name: "may not send soon when it sent that edit again on the same connection",
    act: "trap" as const,
    found: ["sent too soon after a trap"],
    does: (now: Court) => {
      now.leaves(1);
      now.ends(1, refused(RefusalReason.trapped));
    },
  },
  {
    name: "may not send another edit soon on a new connection",
    act: "trap" as const,
    found: ["sent too soon after a trap"],
    does: (now: Court) => {
      now.ends(1, refused(RefusalReason.trapped));
      now.goesTo("server");
    },
  },
])("a page that was told of a trap $name", ({ act, does, found }) => {
  const now = court();

  now.asks(1, act);
  now.sends(1);
  now.judge.coreStops("server", [digestOf(changesOf(act, 1, 1), 1)]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  does(now);
  now.asks(2, "create", 2);
  now.sends(2);

  expect(whats(now)).toEqual(found);
});

test("a page that took the answer to a trap may not send that edit again on a new connection", () => {
  const now = court();

  const changes = changesOf("trap", 1, 1);

  const edit = {
    clientId: "id",
    number: 1,
    digest: digestOf(changes, 1),
    changes,
    run: 0,
    countsIn: "",
    ...nameOf(1),
  };

  now.asks(1, "trap");
  now.sends(1);
  now.judge.coreStops("server", [edit.digest]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.ends(1, refused(RefusalReason.trapped));
  now.goesTo("server");
  now.judge.leavesPage({
    ...{ tab: 1, client: 1, line: "line to server" },
    bytes: must(
      encodeClientMessage({
        oldestOpenEdit: 9,
        kind: { case: "edit", value: edit },
      }),
    ),
  });

  expect(whats(now)).toEqual(["sent before the device had it", "sent too soon after a trap"]);
});

test("a page that sends one trapped edit again still waits for another one", () => {
  const now = court();

  now.asks(1, "trap");
  now.asks(2, "trap", 2);
  now.sends(1);
  now.sends(2);
  now.judge.coreStops("server", [digestOf(changesOf("trap", 1, 1), 1)]);
  now.judge.coreStops("server", [digestOf(changesOf("trap", 2, 2), 2)]);
  now.answers(1, refusedFor(RefusalReason.trapped));
  now.answers(2, refusedFor(RefusalReason.trapped));
  now.ends(1, refused(RefusalReason.trapped));
  now.goesTo("server");
  now.leaves(2);

  expect(whats(now)).toEqual(["sent too soon after a trap"]);
});

test("a number that trapped counts also when a new client id has the same number open", () => {
  const now = court();
  const changes = changesOf("create", 2, 2);

  const edit = {
    clientId: "new",
    number: 1,
    digest: digestOf(changes, 2),
    changes,
    run: 0,
    countsIn: "",
    ...nameOf(2),
  };

  trapsOne(now);
  now.judge.keeps(
    1,
    new Map([["own", now.recordOf({ clientId: "new", edits: [{ edit, state: "sent" }] })]]),
  );
  now.judge.leavesPage({
    ...{ tab: 1, client: 1, line: "line" },
    bytes: must(encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "edit", value: edit } })),
  });

  expect(whats(now)).toContain("sent too soon after a trap");
});

test("a second refusal needs its own reason when it comes from the next server", () => {
  const now = court();

  now.asks(1, "move");
  now.sends(1);
  now.answers(1, refusedFor(RefusalReason.objectMissing));
  now.judge.claims("next", { ...claim, fence: 2 });
  now.judge.hasRead("next", 0);
  now.goesTo("next");
  now.getsFromBo(2, "create");
  now.leaves(1);
  now.answers(1, refusedFor(RefusalReason.objectMissing));

  expect(whats(now)).toEqual(["refused a good edit"]);
});

test("a refusal waits for the device, also when the device is full", () => {
  const now = court();

  now.asks(1, "move");
  now.sends(1);
  now.answers(1, refusedFor(RefusalReason.objectMissing));
  now.judge.tries(1, "own", false);
  now.changesEnd(1, refused(RefusalReason.objectMissing));

  expect(whats(now)).toEqual(["told before the device had it"]);
});

test("a server may not send a new batch while the last one has to go again", () => {
  const now = court();

  now.judge.sends("server", batchOf(1, "new", entryOf(1, "create"))).hears(failed);
  now.judge.sends("server", batchOf(1, "other", entryOf(1, "create")));

  expect(whats(now)).toEqual(["server sends other while nobody knows about new (J1)"]);
});

const partsOf = (whole: Uint8Array): Array<ServerMessageKind> =>
  [0, 10].map((offset) => ({
    case: "part",
    value: {
      ...{ position: 1, offset, size: whole.length },
      bytes: whole.slice(offset, offset === 0 ? 10 : whole.length),
    },
  }));

function largeEntry() {
  const now = court();

  now.asks(1, "create");
  now.sends(1);
  now.stores(entryOf(1, "create"));

  const [first = expect.fail(), last = expect.fail()] = partsOf(now.log[0] ?? expect.fail());

  return { now, first, last };
}

test("an entry that comes in parts counts from its last part on", () => {
  const whole = largeEntry();

  whole.now.hears(whole.first);
  whole.now.hears(whole.last);
  whole.now.answers(1, savedAt(1));
  expect(whats(whole.now)).toEqual([]);

  const half = largeEntry();

  half.now.hears(half.first);
  half.now.answers(1, savedAt(1));
  expect(whats(half.now)).toEqual(["saved before its entry"]);
});

const forgets = { forgets: true, unreadable: new Set<string>() };
const second = entryOf(2, "create", { author: Bo, clientId: "other" });

const stopsAt = (digest: Uint8Array) => ({
  forgets: false,
  unreadable: new Set([Buffer.from(digest).toString("hex")]),
});

test.for([
  ["an older entry, in a room that forgets", 0, forgets, false],
  ["the newest batch, in a room that forgets", 2, forgets, true],
  ["an older entry, in a room that keeps all", 0, undefined, true],
  [
    "what stands before an entry that stops the core",
    0,
    stopsAt(digestOf(changesOf("create", 1, 2), 2)),
    false,
  ],
  ["that entry", 1, stopsAt(digestOf(changesOf("create", 1, 2), 2)), true],
  ["with an entry of another canvas that stops the core", 0, stopsAt(new Uint8Array(32)), true],
] as const)("a room reads only what it does not have: %s", ([, after, may, isTrouble]) => {
  const now = court();

  now.stores(entryOf(1, "create", { author: Bo, clientId: "other" }));
  now.stores(second);
  now.judge.asksToRead("server", "canvas", "history", after, may);
  expect(whats(now).some((line) => line.endsWith("what it has (W1)"))).toBe(isTrouble);
});

test("a room that has said where the canvas stops reads nothing before it again", () => {
  const now = court();
  const digest = digestOf(changesOf("create", 1, 2), 2);

  now.stores(entryOf(1, "create", { author: Bo, clientId: "other" }));
  now.stores(second);
  now.judge.canOnlyRead("server", 1, stopsAt(digest).unreadable);
  now.judge.asksToRead("server", "canvas", "history", 0, stopsAt(digest));
  expect(whats(now).some((line) => line.endsWith("what it has (W1)"))).toBe(true);
});

test.for([
  ["while the room reads them", ["asks"], []],
  ["without a read", [], ["saved before its entry"]],
  ["after the read", ["asks", "gets"], ["saved before its entry"]],
] as const)("saved comes before older entries %s", ([, steps, trouble]) => {
  const now = court();
  const own = entryOf(1, "create");

  now.asks(1, "create");
  now.sends(1);
  now.stores(own);

  const does = {
    asks: () => now.judge.asksToRead("server", "canvas", "history", 0, forgets),
    gets: () => {
      now.judge.hasReadOlder("server", 0);
    },
  };

  for (const step of steps) {
    does[step]();
  }

  now.answers(1, savedAt(1));
  expect(whats(now)).toEqual(trouble);
});

test("saved does not come before the newest entry while the room reads older ones for somebody else", () => {
  const now = court();
  const own = entryOf(1, "move", { before: card("card 1", "edit 2", Bo, Ann) });

  now.getsFromBo(2, "create");
  now.asks(1, "move");
  now.sends(1);

  const batch = now.judge.sends("server", batchOf(1, "own", own, 1));

  now.stores(own);
  now.judge.hasRead("server", 1);
  batch.hears({ tag: "stored", head: 2 });
  now.judge.asksToRead("server", "canvas", "history", 0, forgets);
  now.answers(1, savedAt(2));
  expect(whats(now)).toEqual(["saved before its entry"]);
});

test.for([
  ["the entry that it forgot", 0, false],
  ["the newest one, which it has", 1, true],
] as const)("after a late answer to an older batch, a room reads %s", ([, after, isTrouble]) => {
  const now = court();
  const older = entryOf(1, "create", { author: Bo, clientId: "other" });

  now.stores(older);
  now.stores(second);
  now.judge.hasRead("server", 0);

  const late = now.judge.sends("server", batchOf(1, "older", older));

  now.judge.sends("server", batchOf(1, "older", older)).hears({ tag: "stored", head: 1 });
  now.judge.sends("server", batchOf(1, "newer", second, 1)).hears({ tag: "stored", head: 2 });
  late.hears({ tag: "stored", head: 1 });
  now.judge.asksToRead("server", "canvas", "history", after, forgets);
  expect(whats(now).some((line) => line.endsWith("what it has (W1)"))).toBe(isTrouble);
});

test("saved may come before its entry only while the reader has something to confirm", () => {
  const { now, first } = largeEntry();

  now.hears({ case: "mark", value: { bytes: new Uint8Array(8) } });
  now.hears(first);
  now.answers(1, savedAt(1));
  expect(whats(now)).toEqual([]);
});

test.for([
  ["an entry says so", true],
  ["only a message says so", false],
] as const)("an edit is forgotten when %s", ([, hasEntry]) => {
  const now = court();

  now.asks(1, "move");
  now.asks(2, "create", 2);
  now.sends(1);
  now.greets({}, 2);

  if (hasEntry) {
    now.stores(entryOf(2, "create", { oldestOpenEdit: 2 }, 2));
  }

  now.answers(1, { case: "forgotten", value: { upTo: 0 } });

  expect(now.counts.has("answer forgotten")).toBe(true);
  expect(whats(now).includes("gave up on an edit")).toBe(!hasEntry);
});

const asksToHold = (now: Court, grab: number, over = false, oldest = 1): void => {
  now.says({ case: "hold", value: { grab, objectIds: over ? [] : ["card 1"], over } }, oldest);
};

const grants = (now: Court, grab: number, lifeMs = 3750): void => {
  now.hears({ case: "holdGranted", value: { grab, lifeMs } });
};

test.for([
  ["agent first", true, 1],
  ["drop first", false, 1],
  ["agent first after expiry", true, 5000],
  ["drop first after expiry", false, 5000],
] as const)("a release and two entries in one batch: %s", ([, agentFirst, delay]) => {
  const now = court();

  sharesWithAnAgent(now);
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.judge.holds(1, 50, ["card 1"], () => true);
  now.asks(5, "move");
  now.sends(5);
  now.judge.letsGo(1, 50);
  asksToHold(now, 1, true, 5);
  now.passes(delay);

  const author = { ...Bo, agent: { personId: Ann.id, run: 1 } };

  const changes = changesOf("move", 1, 4).map((change) => ({
    ...change,
    seenUpTo: agentFirst ? 2 : 3,
  }));

  now.judge.asks(2, 4, { changes, run: 1, countsIn: "history" });

  const move = entryOf(4, "move", {
    author,
    clientId: "other",
    before: card("card 1", agentFirst ? "edit 1" : "edit 5"),
  });

  const drop = entryOf(5, "move", {
    before: agentFirst ? card("card 1", "edit 4", author, Ann) : card("card 1", "edit 1"),
  });

  now.log.push(...(agentFirst ? [move, drop] : [drop, move]));
  now.judge.look();
  expect(whats(now)).toEqual(agentFirst ? ["changed a card in a hand"] : []);
});

function sendAgentEdit(now: Court, number: number, act: Act, target: number): void {
  const changes = changesOf(act, target, number);

  const edit = {
    ...byHand(changes),
    ...nameOf(number),
    clientId: "id",
    number,
    digest: digestOf(changes, number),
  };

  now.agents[0] = 2;
  now.judge.asks(1, number, byHand(changes));
  now.keeps([{ edit, state: "sent" }]);
  now.leaves(number);
}

test.for([
  ["same owner", "server", 1, false],
  ["new claim on the same server", "server", 2, false],
  ["another server", "other", 2, false],
  ["after the current group ends", "server", 1, true],
] as const)("a late stored reply and a new grant: %s", ([, server, fence, settled]) => {
  const now = court();
  const first = batchOf(1, "first", entryOf(1, "create"));

  now.asks(1, "create");
  now.sends(1);
  const late = now.judge.sends("server", first);

  now.stores(entryOf(1, "create"));
  now.judge.sends("server", first).hears({ tag: "stored", head: 1 });
  now.gives();
  now.answers(1, savedAt(1));
  now.ends(1, saved(1), card("card 1", "edit 1"));

  if (fence === 2) {
    now.judge.claims(server, { ...claim, fence, head: 1 });
    now.judge.hasRead(server, 1);
    now.goesTo(server);
  }

  sendAgentEdit(now, 7, "create", 2);
  const current = now.judge.sends(server, batchOf(fence, "second", entryOf(7, "create", {}, 2), 1));

  late.hears({ tag: "stored", head: 1 });

  if (settled) {
    current.hears({ tag: "stored", head: 2 });
  }

  now.agents[0] = 0;
  asksToHold(now, 1, false, 7);
  grants(now, 1);
  expect(whats(now)).toEqual(settled ? [] : ["granted what nobody asked for"]);
});

test.for(["new owner", "same group", "still open"] as const)(
  "a grant after a retry: %s",
  (caseOf) => {
    const now = court();
    const batch = batchOf(1, "agent", entryOf(7, "create", {}, 2));

    sendAgentEdit(now, 7, "create", 2);
    const first = now.judge.sends("server", batch);
    now.judge.sends("server", batch);

    if (caseOf === "new owner") {
      now.judge.claims("server", { ...claim, fence: 2 });
      now.judge.hasRead("server", 0);
    } else if (caseOf === "same group") {
      first.hears({ tag: "stored", head: 1 });
    }

    now.agents[0] = 0;
    asksToHold(now, 1, false, 7);
    grants(now, 1);
    expect(whats(now)).toEqual(caseOf === "still open" ? ["granted what nobody asked for"] : []);
  },
);

test("a retry can be the first delivery of a settled hold refusal", () => {
  const now = court();
  const edit = { clientId: "id", number: 2 };
  savesOne(now);
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  sendAgentEdit(now, 2, "move", 1);
  now.judge.openedGroup("server", [edit], ["card 1"]);
  now.judge.settledRefusal("server", edit);
  now.passes(5000);
  now.leaves(2);
  now.judge.openedGroup("server", [edit], []);
  now.hears(heldFor(2));
  expect(whats(now)).toEqual([]);
});

test("a retry can hear held without names after the hold ends", () => {
  const now = court();

  savesOne(now);
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  sendAgentEdit(now, 2, "move", 1);
  now.hears(heldFor(2, [{ objectId: "card 1", holder: Ann, leftMs: 10 }]), true);
  now.passes(5000);
  now.leaves(2);
  now.hears(heldFor(2));
  expect(whats(now)).toEqual([]);
});

test.for([
  ["no names", false, 1, [], false],
  ["the object", false, 1, [1], false],
  ["only an unrelated object", false, 1, [2], true],
  ["a valid name then an unrelated one", false, 1, [1, 2], true],
  ["an unrelated name then a valid one", false, 1, [2, 1], true],
  ["the unchanged parent", true, 1, [2], false],
  ["the unchanged child", true, 2, [1], false],
  ["both in the same group", true, 1, [1, 2], false],
] as const)("a held refusal names %s", ([, grouped, target, names, wrong]) => {
  const now = court();

  now.judge.asks(2, 1, byHand(changesOf("create", 2, 1)));
  now.stores(entryOf(1, "create", { author: Bo, clientId: "other" }, 2));
  now.gives();
  now.getsFromBo(2, grouped ? "create in a group" : "create");
  asksToHold(now, 1);
  grants(now, 1);
  now.judge.arrives({
    tab: 2,
    client: 1,
    server: "server",
    line: "Bo",
    bytes: must(
      encodeClientMessage({
        oldestOpenEdit: 1,
        kind: { case: "hold", value: { grab: 1, objectIds: ["card 2"], over: false } },
      }),
    ),
  });
  now.judge.left({
    ...mailOf({ case: "holdGranted", value: { grab: 1, lifeMs: 3750 } }),
    tab: 2,
    line: "Bo",
  });
  sendAgentEdit(now, 4, "move", target);
  now.hears(
    heldFor(
      4,
      names.map((id) => ({
        objectId: `card ${id}`,
        holder: id === 1 ? Ann : Bo,
        leftMs: 10,
      })),
    ),
  );
  expect(whats(now)).toEqual(wrong ? ["refused for no hold"] : []);
});

test("an agent may change a card when nobody counts on a hold of it", () => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);

  now.judge.holds(1, 50, ["card 2"], () => true);
  now.judge.holds(1, 51, ["card 1"], () => false);
  agentMoves();
  expect(whats(now)).toEqual([]);
});

test("a hold is lost when a side of its connection knows the end, until a new one is granted", () => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);

  now.judge.holds(1, 50, ["card 1"], () => true);
  now.judge.losesHolds(1, "tab");
  agentMoves();
  expect(whats(now)).toEqual([]);

  const next = court();
  const other = sharesWithAnAgent(next);

  next.judge.holds(1, 50, ["card 1"], () => true);
  next.judge.losesHolds(1, "tab");
  next.goesTo("server");
  asksToHold(next, 1, false, 9);
  grants(next, 1);
  other.agentMoves();
  expect(whats(next)).toEqual(["changed a card in a hand"]);
});

test.each([
  ["still waits", false, ["changed a card in a hand"]],
  ["is refused", true, []],
])("after a release, the card is kept while the last edit %s", (_, isRefused, found) => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);

  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.judge.holds(1, 50, ["card 1"], () => true);
  now.asks(5, "nothing", 2);
  now.sends(5);
  now.judge.letsGo(1, 50);
  asksToHold(now, 1, true, 5);

  if (isRefused) {
    now.answers(5, refusedFor(RefusalReason.noChanges));
  }

  agentMoves();
  expect(whats(now)).toEqual(found);
});

test("a release does not wait for an edit of a client blocked by a trap", () => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);

  now.judge.coreStops("server", [digestOf(changesOf("create", 1, 1), 1)]);

  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.judge.holds(1, 50, ["card 1"], () => true);
  now.asks(5, "nothing", 2);
  now.sends(5);
  now.judge.letsGo(1, 50);
  asksToHold(now, 1, true, 5);

  agentMoves();
  expect(whats(now)).toEqual([]);
});

const refusals = (now: Court): ReadonlyArray<string> =>
  whats(now).filter((what) => what === "refused a good edit");

test.each<[string, (now: Court) => void, ReadonlyArray<string>]>([
  ["while the hold runs", () => {}, []],
  [
    "4 seconds after the last question",
    (now) => {
      now.passes(4001);
    },
    ["refused a good edit"],
  ],
  [
    "after the release",
    (now) => {
      asksToHold(now, 1, true, 9);
      now.passes(1);
    },
    ["refused a good edit"],
  ],
])("the refusal of an agent that comes %s", (_, later, found) => {
  const now = court();

  savesOne(now);
  now.agents[0] = 2;
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  later(now);
  now.asks(2, "move");
  now.sends(2);
  now.hears(heldFor(2));
  expect(refusals(now)).toEqual(found);
});

test("a release waits for the edits that came before it, so a refusal is right until then", () => {
  const now = court();

  savesOne(now);
  now.agents[0] = 2;
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.asks(2, "nothing", 2);
  now.sends(2);
  asksToHold(now, 1, true, 2);
  now.passes(9000);
  now.asks(3, "move");
  now.sends(3);
  now.hears(heldFor(3));
  expect(refusals(now)).toEqual([]);
  now.answers(2, refusedFor(RefusalReason.noChanges));
  now.passes(1);
  now.asks(4, "move");
  now.sends(4);
  now.hears(heldFor(4));
  expect(refusals(now)).toEqual(["refused a good edit"]);
});

test("a release that came in time keeps an agent away until the edits before it are decided", () => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);
  let isGranted = true;

  asksToHold(now, 1, false, 9);
  now.judge.holds(1, 50, ["card 1"], () => isGranted);
  grants(now, 1);
  now.asks(5, "nothing", 2);
  now.sends(5);
  asksToHold(now, 1, true, 5);
  now.judge.letsGo(1, 50);
  isGranted = false;
  now.passes(9000);
  agentMoves();
  expect(whats(now)).toContain("changed a card in a hand");
});

test("an agent gets no hold", () => {
  const now = court();

  now.agents[0] = 2;
  asksToHold(now, 1);
  grants(now, 1);
  expect(whats(now)).toEqual(["granted what nobody asked for"]);
});

test("a grant that the page hears after its server ended the connection brings no hold back", () => {
  const now = court();
  const { agentMoves } = sharesWithAnAgent(now);

  asksToHold(now, 1, false, 9);
  now.judge.holds(1, 50, ["card 1"], () => true);
  grants(now, 1);
  now.judge.losesHolds(1, "server");
  now.hearsAgain({ case: "holdGranted", value: { grab: 1, lifeMs: 3750 } });
  agentMoves();
  expect(whats(now)).toEqual([]);
});

function undoesTheRun(now: Court, isRead = false) {
  const undo = { kind: "undo", target: 1 } as const;
  const asked = taskOf(undo, "history");
  const run = { ...Bo, agent: { personId: Ann.id, run: 1 } };

  if (!isRead) {
    now.gives(now.log.length - 1);
  }

  now.judge.asks(1, 2, asked);
  now.keeps([{ edit: { ...asked, ...nameOf(2), ...requestOf(2, undo) }, state: "sent" }]);
  now.draws({
    objects: mapOf([
      isRead ? card("card 1", "edit 5", Bo, Ann) : card("card 1", "edit 4", run, Ann),
    ]),
    runs: [
      {
        number: 1,
        name: "edit 3",
        agent: Bo.id,
        person: Ann.id,
        startedAt: 2,
        plannedObjects: 0,
        changedObjects: 1,
        state: { case: "open" },
      },
    ],
    list: [
      ...now.listed(2, undefined),
      { key: keyFor(2), work: undo, state: "waiting", step: "sent" },
    ],
  });

  return {
    comes: () => {
      now.leaves(2);
    },
    isStored: (reason: KeptReason, server = "server", fence = 1, writer: Author = run) => {
      const keptFields = ["mark", "place"].map((field) => ({ field, reason, writer: 2 }));

      const entry = must(
        encodeEntry({
          ...{ format: 4, savedAt: 2, writers: [Ann, writer] },
          kind: {
            case: "undo",
            value: {
              ...{ ...requestOf(2, undo), run: 1 },
              objects: [
                {
                  ...{ objectId: "card 1", back: [], keptFields },
                  ...{
                    placeStays: 0,
                    placeWriter: 0,
                    pointStays: 0,
                    pointWriter: 0,
                    objectStays: 0,
                    objectWriter: 0,
                    removed: false,
                  },
                },
              ],
              returned: [],
            },
          },
        }),
      );

      now.judge
        .sends(server, batchOf(fence, "the undo", entry, now.log.length))
        .hears({ tag: "stored", head: now.log.length + 1 });
      now.log.push(entry);

      const object = now.drawn("card 1");

      if (object === undefined) {
        throw new Error("there is no card 1");
      }

      const kept = keptFields.map(({ field, reason }) => {
        const nowField = object.fields.find(({ name }) => name === field);

        if (nowField === undefined) {
          throw new Error(`there is no field ${field}`);
        }

        return {
          object: "card 1",
          gone: undefined,
          what: "field" as const,
          why:
            reason === KeptReason.changed
              ? ("changed" as const)
              : reason === KeptReason.held
                ? ("held" as const)
                : ("objectFull" as const),
          field,
          value: nowField.value,
          writer: nowField.writer,
        };
      });

      const position = now.log.length;

      now.draws({
        runs: [
          {
            number: 1,
            name: "edit 3",
            agent: Bo.id,
            person: Ann.id,
            startedAt: 2,
            plannedObjects: 0,
            changedObjects: 1,
            stoppedAt: { position, at: 2 },
            state: {
              case: "undone",
              position,
              by: Ann,
              at: 2,
              back: 0,
              elsewhere: [],
              kept,
            },
          },
        ],
      });
    },
  };
}

test.each([
  ["the server that stores it", false, []],
  ["the server before it", true, ["refused for no hold"]],
])("an undo leaves a card that was held at %s", (_, isTakenOver, found) => {
  const now = court();

  sharesWithAnAgent(now).agentMoves();

  const undo = undoesTheRun(now);

  asksToHold(now, 1, false, 2);
  grants(now, 1);
  undo.comes();

  if (isTakenOver) {
    now.judge.claims("next", { ...claim, fence: 2, head: now.log.length });
    now.judge.hasRead("next", now.log.length);
    now.goesTo("next");
    undo.comes();
    undo.isStored(KeptReason.held, "next", 2);
  } else {
    undo.isStored(KeptReason.held);
  }

  expect(whats(now)).toEqual(found);
});

test("a grab that got no answer before the takeover excuses no undo", () => {
  const now = court();

  sharesWithAnAgent(now).agentMoves();

  const undo = undoesTheRun(now);

  asksToHold(now, 1, false, 2);
  now.judge.claims("next", { ...claim, fence: 2, head: now.log.length });
  now.judge.hasRead("next", now.log.length);
  now.goesTo("next");
  undo.comes();
  undo.isStored(KeptReason.held, "next", 2);
  expect(whats(now)).toEqual(["refused for no hold"]);
});

test.each([
  ["changed", KeptReason.changed, []],
  ["held", KeptReason.held, ["stored something else"]],
])("an undo calls a held field that somebody else has written since %s", (_, reason, found) => {
  const now = court();

  sharesWithAnAgent(now).agentMoves();
  const run = { ...Bo, agent: { personId: Ann.id, run: 1 } };

  now.gives(now.log.length - 1);
  now.agents[1] = 0;
  now.getsFromBo(5, "move", card("card 1", "edit 4", run, Ann));

  const undo = undoesTheRun(now, true);

  asksToHold(now, 1, false, 2);
  grants(now, 1);
  undo.comes();
  undo.isStored(reason, "server", 1, Bo);
  expect(whats(now)).toEqual(found);
});

test.each([
  ["the time less the margin", 3750, []],
  ["the whole time", 4000, ["granted what nobody asked for"]],
])("the page of a hold is told %s", (_, lifeMs, found) => {
  const now = court();

  asksToHold(now, 1);
  grants(now, 1, lifeMs);
  expect(whats(now)).toEqual(found);
});

test.each([
  ["since it was open", false, ["granted what nobody asked for"]],
  ["from before", true, []],
])(
  "a grant leaves while a change of an agent is open, for a page that asked %s",
  (_, isFirst, found) => {
    const now = court();

    sharesWithAnAgent(now);
    now.agents[0] = 1;

    const bytes = entryOf(7, "create", {}, 2);

    if (isFirst) {
      asksToHold(now, 1, false, 9);
    }

    now.asks(7, "create", 2);
    now.sends(7);
    now.judge.sends("server", batchOf(1, "of an agent", bytes, now.log.length));

    if (!isFirst) {
      asksToHold(now, 1, false, 9);
    }

    now.agents[0] = 0;
    grants(now, 1);
    expect(whats(now).filter((what) => what === "granted what nobody asked for")).toEqual(found);
  },
);

test.each([
  ["still holds it", false, []],
  ["let it go before the edit came", true, ["refused for no hold"]],
])("a refusal names somebody who %s", (_, isOver, found) => {
  const now = court();

  savesOne(now);
  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.says({ case: "hold", value: { grab: 2, objectIds: ["card 1"], over: false } }, 9);
  grants(now, 2);

  if (isOver) {
    asksToHold(now, 1, true, 9);
    asksToHold(now, 2, true, 9);
    now.passes(1);
  }

  now.agents[0] = 2;
  now.asks(2, "move");
  now.sends(2);

  now.hears(
    heldFor(2, [
      { objectId: "card 1", holder: { id: senderOf(now.run.stage.story, 1).id }, leftMs: 10 },
    ]),
  );
  expect(whats(now).filter((what) => what === "refused for no hold")).toEqual(found);
});

test("a hold on an id that no object has does not cover a move into its id", () => {
  const now = court();
  const start = { kind: "start", name: "edit 3", plannedObjects: 0 } as const;

  now.says({ case: "hold", value: { grab: 1, objectIds: ["card 2"], over: false } }, 9);
  grants(now, 1);
  now.passes(1);
  now.agents[0] = 2;

  const agent = { ...Ann, agent: { personId: Bo.id, run: 1 } };
  const value = { ...requestOf(3, start), name: "edit 3", plannedObjects: 0 };

  now.judge.asks(1, 3, taskOf(start));
  now.stores(
    must(
      encodeEntry({
        ...{ format: 4, savedAt: 2, writers: [agent] },
        kind: { case: "runStarted", value },
      }),
    ),
  );
  now.gives();
  now.getsFromBo(1, "create");
  now.getsFromBo(2, "move", card("card 1", "edit 1", Bo));

  const changes = changesOf("put into a group", 1, 4, new Map([["card 1", ""]])).map((change) => ({
    ...change,
    seenUpTo: 1,
  }));

  const task = { changes, run: 1, countsIn: "history" };
  const content = must(encodeEditContent({ ...task, ...nameOf(4) }));
  const digest = createHash("sha256").update(content).digest();

  now.judge.asks(1, 4, task);
  now.keeps([
    { edit: { ...task, ...nameOf(4), clientId: "id", number: 4, digest }, state: "sent" },
  ]);
  now.leaves(4);
  now.judge.openedGroup("server", [{ clientId: "id", number: 4 }], ["card 2"]);
  now.hears({
    case: "answer",
    value: { clientId: "id", editNumber: 4, outcome: refusedFor(RefusalReason.changed) },
  });

  expect(refusals(now)).toEqual([]);
});

test.each([
  ["held", RefusalReason.held, []],
  ["changed", RefusalReason.changed, ["refused a good edit"]],
])("an agent with an old reading of a held card hears %s", (_, reason, found) => {
  const now = court();
  const start = { kind: "start", name: "edit 3", plannedObjects: 0 } as const;

  asksToHold(now, 1, false, 9);
  grants(now, 1);
  now.passes(1);
  now.agents[0] = 2;

  const agent = { ...Ann, agent: { personId: Bo.id, run: 1 } };
  const value = { ...requestOf(3, start), name: "edit 3", plannedObjects: 0 };

  now.judge.asks(1, 3, taskOf(start));
  now.stores(
    must(
      encodeEntry({
        ...{ format: 4, savedAt: 2, writers: [agent] },
        kind: { case: "runStarted", value },
      }),
    ),
  );
  now.gives();
  now.getsFromBo(1, "create");
  now.getsFromBo(2, "move", card("card 1", "edit 1", Bo));

  const changes = changesOf("move", 1, 4).map((change) => ({ ...change, seenUpTo: 2 }));
  const task = { changes, run: 1, countsIn: "history" };
  const content = must(encodeEditContent({ ...task, ...nameOf(4) }));
  const digest = createHash("sha256").update(content).digest();

  now.judge.asks(1, 4, task);
  now.keeps([
    { edit: { ...task, ...nameOf(4), clientId: "id", number: 4, digest }, state: "sent" },
  ]);
  now.leaves(4);
  now.hears(
    reason === RefusalReason.held
      ? heldFor(4)
      : {
          case: "answer",
          value: { clientId: "id", editNumber: 4, outcome: refusedFor(reason) },
        },
  );
  expect(refusals(now)).toEqual(found);
});
