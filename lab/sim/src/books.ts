import { createHash } from "node:crypto";

import type { Kept } from "@sanguine.build/client";
import { largestName } from "@sanguine.build/core/inside";
import {
  type Change,
  type EditContent,
  encodeEditContent,
  KeptReason,
  type Sender,
  type Undo,
} from "@sanguine.build/proto/v1";

import {
  authorIn,
  type Canvas,
  decide,
  empty,
  endAccess as endCanvasAccess,
  isDoneBy,
  marksOf,
  readStored,
  say,
  sayEntry,
  sayTask,
  sayWriter,
  type Stored,
  type Task,
} from "./canvas.ts";
import type { Stage } from "./stage.ts";
import { nameOf, poison, senderOf } from "./story.ts";

type State = "asking" | "not taken" | "waiting" | "saved" | "refused" | "unknown" | "left" | "gone";

export type Said = {
  readonly state: "keeping" | "kept" | "sent" | "saved" | "refused" | "unknown" | "left";
  readonly position?: number | undefined;
  readonly reason?: string | undefined;
};

export type Edit = {
  readonly id: number;
  readonly tab: number;
  readonly sender: Sender;
  readonly task: Task;
  /** Of what the person asked for, without the name that the page gives it. */
  readonly content: string;
  /** Empty until the device has it, because the digest covers its name too. */
  digest: string;
  state: State;
  /** Its edit id, once the device has it. It stays the same on every try. */
  name: string;
  /** Its newest client id and number, once the device has them. */
  client: string;
  number: number | undefined;
  wasSent: boolean;
  /** A tab closed for good before it sent this. The end of a run goes out by itself, so it never is. */
  wasLeft: boolean;
  drops: number;
  /** An older copy of the device brought it back. */
  isRestored: boolean;
  /** How many entries the log had when the person made it. */
  readonly askedAt: number;
  /** The person sent this in the place of that one. */
  replaces: Edit | undefined;
  /** The person sends it again, and the device still has it as it was before that. */
  before: Before | undefined;
  /** A server told this person that the log does not have it. */
  isDenied: boolean;
  /** What a server said about earlier tries. An older copy of the device can still say it. */
  readonly older: { readonly refusals: Set<number>; isDenied: boolean };
  /** A server told this person that it cannot tell. */
  isUntold: boolean;
  /** The person dropped it or sent it again. */
  choice: "asked" | "done" | undefined;
  /** What a page said last about it. */
  said: Said | undefined;
  /** This page heard that it is stored, so its device may let go of it (E5). */
  isKnownSaved: boolean;
  /** Reasons that a server gave this person for it. */
  refusals: Set<number>;
  /** The fence of the server that refused it, and how many entries the log had at most by then. */
  readonly refusedAt: Array<{ readonly fence: number; readonly head: number }>;
};

type Before = Pick<
  Edit,
  "state" | "client" | "number" | "wasSent" | "wasLeft" | "said" | "isDenied" | "refusals"
> & {
  readonly choice?: "done";
};

export type KeptView = readonly [string, string, string, string, string, string];

export type ExpectedUndo = {
  readonly number: number;
  readonly back: number;
  readonly elsewhere: ReadonlyArray<string>;
  readonly kept: ReadonlyArray<KeptView>;
};

export type Removal = {
  readonly personId: string;
  readonly endsRuns: boolean;
  readonly position: number;
  readonly requestId: Uint8Array;
  readonly by: string;
};

export type Books = {
  readonly edits: ReadonlyMap<number, Edit>;
  readonly entries: ReadonlyArray<{ readonly entry: Stored; readonly bytes: Uint8Array }>;
  /** The canvas after each number of entries. */
  readonly canvases: ReadonlyArray<Canvas>;
  /** What the log left of each undone run, newest first. */
  readonly undos: () => ReadonlyArray<ExpectedUndo>;
  readonly removals: () => ReadonlyArray<Removal>;
  readonly isRemoved: (personId: string) => boolean;
  readonly removalAt: (position: number) => Removal | undefined;
  readonly add: (tab: number, id: number, task: Task, replaces: Edit | undefined) => void;
  /** The person sends the same edit again. */
  readonly addAgain: (edit: Edit) => void;
  readonly editsOf: (tab: number) => Array<Edit>;
  readonly placeOf: (edit: Edit) => number | undefined;
  /** Where somebody did what this edit asks about a run. */
  readonly donePlacesOf: (edit: Edit) => ReadonlyArray<number>;
  readonly who: (edit: Edit) => string;
  /** The oldest number that a client can ask about, as its last entry up to a position says it (E4). */
  readonly floorOf: (client: string, position: number) => number;
  /** The fence is that of the batch which has just reached the journal. */
  readonly readNew: (fence?: number) => void;
  /** Reads everything again. */
  readonly checkAll: () => void;
};

export const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

export const isEqual = (one: Uint8Array, other: Uint8Array | undefined): boolean =>
  other !== undefined && Buffer.compare(one, other) === 0;

export const keyOf = (client: string, number: number): string => `${client} ${number}`;

type Name = Pick<EditContent, "madeIn" | "madeAt" | "random">;

export type Held = Kept["edits"][number];

export function digestOf(task: Task, name: Name = largestName): string {
  const { changes, run, countsIn, request } = task;
  const { madeIn, madeAt, random } = name;

  const content = encodeEditContent({
    ...{ changes, run, countsIn, request },
    ...{ madeIn, madeAt, random },
  });

  if (!content.ok) {
    throw new Error(`a story has an edit that cannot be sent: ${content.refusal.field}`);
  }

  return createHash("sha256").update(content.bytes).digest("hex");
}

const isPoison = ({ kind }: Change): boolean =>
  kind.case === "setField" && kind.value.field.name === poison;

const sayDigest = (digest: string): string => digest.slice(0, 8);

const placedWhy: ReadonlyArray<string | undefined> = [
  undefined,
  "changed",
  undefined,
  "held",
  undefined,
  "blocked",
];

const fieldWhy = ["", "changed", "", "held", "", "", "objectFull"];
const objectWhy = ["", "", "deleted", "held", "inUse"];

const keptOf = (
  line: Undo["objects"][number],
  after: Canvas,
  by: (place: number) => string,
): Array<KeptView> => {
  const { objectId: id, keptFields, objectStays } = line;
  const place = placedWhy[line.placeStays];
  const point = placedWhy[line.pointStays];

  return [
    ...(place === undefined ? [] : [[id, "place", place, "", "", by(line.placeWriter)] as const]),
    ...(point === undefined ? [] : [[id, "point", point, "", "", by(line.pointWriter)] as const]),
    ...keptFields.map(({ field, reason }) => {
      const now = after.cards.get(id)?.fields.get(field);

      return [
        id,
        "field",
        fieldWhy[reason] ?? "objectFull",
        field,
        now?.value ?? "a missing field",
        now?.writer ?? "nobody",
      ] as const;
    }),
    ...(objectStays === KeptReason.unspecified
      ? []
      : [
          [
            id,
            "object",
            objectWhy[objectStays] ?? "inUse",
            "",
            "",
            objectStays === KeptReason.deleted ? "" : by(line.objectWriter),
          ] as const,
        ]),
  ];
};

const undoOf = (undo: Undo, writers: Stored["writers"], after: Canvas): ExpectedUndo => {
  const by = (place: number): string => sayWriter(writers[place - 1]);

  return {
    number: undo.run,
    back: undo.objects.reduce(
      (sum, line) =>
        sum +
        line.back.length +
        Number(line.place !== undefined) +
        Number(line.point !== undefined) +
        Number(line.removed),
      undo.returned.length,
    ),
    elsewhere: undo.returned.flatMap(({ object, elsewhere }) =>
      object !== undefined && elsewhere ? [object.id] : [],
    ),
    kept: undo.objects.flatMap((line) => keptOf(line, after, by)),
  };
};

/** `read` gives what is stored after a position. */
export function openBooks(
  { story, fail, saw }: Stage,
  read: (after: number) => ReadonlyArray<Uint8Array>,
  heldFor?: (bytes: Uint8Array) => ReadonlySet<string> | undefined,
): Books {
  const edits = new Map<number, Edit>();
  const entries: Array<{ entry: Stored; bytes: Uint8Array }> = [];
  const canvases: Array<Canvas> = [empty];
  const places = new Map<number, number>();
  const devices = new Map<string, Set<number>>();
  const numbers = new Map<string, { position: number; digest: string }>();
  const removals: Array<Removal> = [];
  const who = ({ id, tab }: Edit): string => `edit ${id} of ${nameOf(tab)}`;
  const order = ({ id }: Edit): number => [...edits.keys()].indexOf(id);

  function check(
    edit: Edit,
    entry: Stored,
    position: number,
    fence: number,
    bytes: Uint8Array,
  ): void {
    const { tab, id, sender, task } = edit;
    const about = { tab, about: `edit ${id}` };
    const before = canvases[position - 1] ?? empty;
    const first = places.get(id);
    const decision = decide(before, edit, heldFor?.(bytes) ?? entry.heldBack);

    if (first !== undefined) {
      fail("stored twice", `${who(edit)} is entry ${first} and entry ${position}`, about);
    } else if (
      (edit.state === "refused" && !edit.isRestored) ||
      edit.state === "not taken" ||
      (edit.wasLeft && !edit.isRestored)
    ) {
      fail(
        "refused but stored",
        `${who(edit)} was ${edit.state}, and now it is entry ${position}`,
        about,
      );
    }

    if (task.changes.some(isPoison)) {
      fail(
        "stored a wrong edit",
        `${who(edit)} is entry ${position}, and it stops the core`,
        about,
      );
    }

    const author =
      task.request?.kind.case === "startRun"
        ? authorIn(sender, position)
        : authorIn(sender, task.run);

    const personId = sender.agent?.personId ?? sender.id;
    const removed = removals.find((one) => one.personId === personId && one.position < position);

    if (removed !== undefined) {
      fail(
        "wrote after removal",
        `${who(edit)} is entry ${position}, and ${personId} was removed at entry ${removed.position}`,
        about,
      );
    }

    const asked = task.request === undefined ? say(task.changes) : sayTask({ ...task, run: 0 });
    const said = entry.about ?? say(entry.changes);

    if (asked !== said || entry.author !== author) {
      fail(
        "stored something else",
        `${who(edit)} is stored as "${said}" by ${entry.author}`,
        about,
      );
    } else if (edit.digest !== "" && hex(entry.digest) !== edit.digest) {
      fail(
        "stored something else",
        `${who(edit)} is stored with the digest ${sayDigest(hex(entry.digest))}, and its own is ${sayDigest(edit.digest)}`,
        about,
      );
    } else if (!decision.ok && decision.reasons.has("objectDeleted")) {
      fail("a deleted id came back", `${who(edit)} is entry ${position}`, about);
    } else if (!decision.ok) {
      fail(
        "stored a wrong edit",
        `${who(edit)} is entry ${position}, and ${decision.undoneAt === undefined ? `it must be refused: ${[...decision.reasons].join(", ")}` : `entry ${decision.undoneAt} undid the run before`}`,
        about,
      );
    } else if (decision.stored.join("; ") !== sayEntry(entry)) {
      fail(
        "stored something else",
        `entry ${position} says "${sayEntry(entry)}", and it did "${decision.stored.join("; ")}"`,
        about,
      );
    }

    const wasRefusedBefore = (undo: Edit): boolean =>
      edit.refusedAt.some(
        (refusal) => refusal.fence < fence && refusal.head < (places.get(undo.id) ?? 0),
      );

    const later = [...edits.values()].filter(
      (other) =>
        other.tab === tab &&
        other.task.request?.kind.case === "undoRun" &&
        places.has(other.id) &&
        order(other) > order(edit),
    );

    const undo = later.find((each) => !wasRefusedBefore(each));

    if (undo === undefined && later.length > 0) {
      saw("stored after an undo, because an older server had refused it");
    }

    if (undo !== undefined && !edit.isRestored && task.request?.kind.case !== "endRun") {
      fail(
        "an undo went first",
        `${who(edit)} is entry ${position}, and ${who(undo)} came after it and is entry ${places.get(undo.id)}`,
        about,
      );
    }

    canvases.push({ ...(decision.ok ? decision.canvas : before), head: position });
    places.set(id, first ?? position);
    devices.set(sender.id, (devices.get(sender.id) ?? new Set()).add(tab));

    if ((devices.get(sender.id)?.size ?? 0) > 1) {
      saw("author stored from two devices");
    }
  }

  function findEnd({ digest, about }: Stored): Edit | undefined {
    const same = [...edits.values()].filter(
      ({ digest: own, task }) =>
        own === hex(digest) && task.request !== undefined && sayTask({ ...task, run: 0 }) === about,
    );

    return same.find(({ id }) => !places.has(id)) ?? same[0];
  }

  return {
    ...{ edits, entries, canvases, who },
    removals: () => removals.map((one) => ({ ...one, requestId: new Uint8Array(one.requestId) })),
    isRemoved: (personId) => removals.some((one) => one.personId === personId),
    removalAt: (position) => removals.find((one) => one.position === position),
    undos: () =>
      entries
        .flatMap(({ entry }, index) =>
          entry.entryKind.case === "undo"
            ? [undoOf(entry.entryKind.value, entry.writers, canvases[index + 1] ?? empty)]
            : [],
        )
        .toSorted((one, other) => other.number - one.number),
    add: (tab, id, task, replaces) => {
      const own = structuredClone(task);

      edits.set(id, {
        ...{
          id,
          tab,
          sender: senderOf(story, tab),
          task: own,
          content: digestOf(own),
          digest: "",
          state: "asking",
          name: "",
          client: "",
        },
        ...{ number: undefined, wasSent: false, wasLeft: false, isRestored: false },
        drops: 0,
        older: { refusals: new Set(), isDenied: false },
        ...{ before: undefined, isDenied: false, isUntold: false, isKnownSaved: false },
        ...{ askedAt: entries.length, replaces, choice: undefined, said: undefined },
        ...{ refusals: new Set(), refusedAt: [] },
      });
    },
    addAgain: (edit) => {
      const { state, client, number, wasSent, wasLeft, said, isDenied, refusals } = edit;

      for (const reason of refusals) {
        edit.older.refusals.add(reason);
      }

      edit.older.isDenied ||= isDenied;

      if (number !== undefined) {
        edit.before = { state, client, number, wasSent, wasLeft, said, isDenied, refusals };
      }

      Object.assign(edit, {
        ...{ state: "asking", client: "", number: undefined, wasSent: false, wasLeft: false },
        ...{ said: undefined, isDenied: false, refusals: new Set(), choice: undefined },
      });
      edits.delete(edit.id);
      edits.set(edit.id, edit);
    },
    editsOf: (tab) => [...edits.values()].filter((edit) => edit.tab === tab),
    placeOf: ({ id }) => places.get(id),
    floorOf: (client, position) =>
      entries.slice(0, position).findLast(({ entry }) => entry.clientId === client)?.entry
        .oldestOpenEdit ?? 1,
    donePlacesOf: ({ task }) =>
      task.request === undefined
        ? []
        : entries.flatMap(({ entry }, index) =>
            isDoneBy(task, entry, canvases[index], canvases[index + 1]) ? [index + 1] : [],
          ),
    readNew: (fence = 0) => {
      for (const bytes of read(entries.length)) {
        const position = entries.length + 1;
        const entry = readStored(bytes);

        if (entry === undefined) {
          fail("the log is damaged", `entry ${position} cannot be read`);

          return;
        }

        if (entry.savedAt < (entries.at(-1)?.entry.savedAt ?? 1)) {
          fail(
            "the time went back",
            `entry ${position} has an older time than the entry before it`,
          );
        }

        if (entry.entryKind.case === "accessEnded") {
          const access = entry.accessEnded;

          if (access === undefined || entry.writers.length !== 0) {
            fail("removal entry is wrong", `entry ${position} has an end of access with writers`);

            return;
          }

          removals.push({
            personId: access.personId,
            endsRuns: access.endsRuns,
            position,
            requestId: new Uint8Array(access.requestId),
            by: access.by,
          });
          entries.push({ entry, bytes: bytes.slice() });
          canvases.push(
            endCanvasAccess(canvases.at(-1) ?? empty, access.personId, access.endsRuns, position),
          );
          saw("removal stored");
          continue;
        }

        const marks = marksOf(entry);
        const [id = Number.NaN] = marks;
        const edit = edits.get(id) ?? (entry.about === undefined ? undefined : findEnd(entry));
        const key = keyOf(entry.clientId, entry.number);
        const digest = hex(entry.digest);
        const other = numbers.get(key);

        if (other !== undefined && other.digest !== digest) {
          fail(
            "one number for two edits",
            `entry ${other.position} and entry ${position} are both number ${entry.number} of "${entry.clientId}"`,
            { about: `number ${entry.number}` },
          );
        }

        numbers.set(key, other ?? { position, digest });
        entries.push({ entry, bytes: bytes.slice() });

        if (edit === undefined || marks.size > 1) {
          fail(
            "stored something else",
            `nobody asked for entry ${position}: ${entry.about ?? say(entry.changes)}`,
          );
          canvases.push({ ...(canvases.at(-1) ?? empty), head: position });
        } else {
          check(edit, entry, position, fence, bytes);
        }
      }
    },
    checkAll: () => {
      const all = read(0);

      if (
        all.length !== entries.length ||
        !all.every((bytes, index) => isEqual(bytes, entries[index]?.bytes))
      ) {
        fail("the log is damaged", "an entry that was stored before is gone or different");
      }
    },
  };
}
