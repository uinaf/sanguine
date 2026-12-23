import type { EditState, Kept, Picture } from "@sanguine.build/client";
import type { Answer, Batch, Claim } from "@sanguine.build/journal";
import {
  type Change,
  decodeEntry,
  decodeServerMessage,
  type Entry,
  RefusalReason,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

import { patience } from "../../../packages/room/src/commit.ts";
import type { Mail } from "./network.ts";
import type { Stage } from "./stage.ts";
import type { Disk } from "./storage.ts";
import { nameOf } from "./story.ts";

/** What one person asked for and what the page told them. */
type Edit = {
  readonly id: number;
  readonly tab: number;
  readonly changes: ReadonlyArray<Change>;
  number: number | undefined;
  /** `asking`: the page has not said yes. `not taken`: it said no, or it closed before the edit was kept. */
  told: "asking" | "not taken" | "taken" | "saved" | "refused";
  /** The look in which the page gave its last word. */
  endedIn: number;
};

type Stored = { entry: Entry; bytes: Uint8Array };

type Field = { value: string; writer: string };
type Card = { type: string; fields: Map<string, Field> };
export type Canvas = Map<string, Card>;

type Seen = {
  picture: Picture["objects"];
  /** The newest entry that this page showed in each field. A guess of its own does not count. */
  fields: Map<string, number>;
  cards: Set<string>;
  gone: Set<string>;
};

export type Attempt = {
  /** Does the room still wait for this answer? */
  readonly isAwaited: () => boolean;
  readonly hears: (answer: Answer) => void;
};

type Client = {
  readonly picture: () => Picture;
  readonly edit: (number: number) => { state: EditState; position?: number } | undefined;
};

export type Watched = {
  readonly client: () => Client | undefined;
  readonly kept: () => Kept | undefined;
};

export type Judge = {
  readonly asks: (tab: number, id: number, changes: ReadonlyArray<Change>) => void;
  readonly takes: (id: number, number: number) => void;
  readonly doesNotTake: (id: number, error: unknown) => void;
  readonly opens: (tab: number) => void;
  readonly closes: (tab: number, kept: Kept | undefined) => void;
  readonly claims: (server: string, claim: Claim) => void;
  readonly reads: (server: string, canvas: string, history: string, after: number) => void;
  readonly remembers: (server: string, client: string) => void;
  readonly sends: (server: string, batch: Batch) => Attempt;
  readonly left: (mail: Mail) => void;
  readonly reported: (who: string, problem: Error, tab?: number) => void;
  /** Compares everything again. Called after each event. */
  readonly look: () => void;
  readonly isQuiet: () => boolean;
  /** Everything must have ended by now. */
  readonly finish: () => void;
};

export type Court = {
  readonly stage: Stage;
  readonly disk: Disk;
  readonly canvas: string;
  readonly tabs: ReadonlyMap<number, Watched>;
  readonly isExplained: (error: unknown, tab: number | undefined) => boolean;
};

const plain = ({ kind }: Value): string =>
  kind.case === "text" ? kind.value : `a value of the kind ${kind.case}`;

const idIn = (text: string): number => Number(/^edit (\d+)$/u.exec(text)?.[1] ?? Number.NaN);

function marksOf({ kind }: StoredChange): Array<string> {
  switch (kind.case) {
    case "created":
      return kind.value.fields.map(({ value }) => plain(value));
    case "fieldSet":
      return [plain(kind.value.field.value)];
    default:
      return [];
  }
}

/** The change that a person asked for, or that the log stores, in the same words. */
function sayChange({ kind }: Change | StoredChange): string {
  switch (kind.case) {
    case "create":
    case "created": {
      const { objectId, type, fields } = kind.value;

      return `create ${type} ${objectId}: ${fields.map(({ name, value }) => `${name} = ${plain(value)}`).join(", ")}`;
    }

    case "setField":
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return `set ${field.name} of ${objectId} to ${plain(field.value)}`;
    }

    case "delete":
      return `delete ${kind.value.objectId}`;
    case "deleted":
      return `delete ${kind.value.object.id}`;
    default:
      return "a change of an unknown kind";
  }
}

const say = (changes: ReadonlyArray<Change | StoredChange>): string =>
  changes.map(sayChange).join("; ");

function apply(
  canvas: Canvas,
  { author, changes }: Entry,
  before: (change: StoredChange) => void = () => {},
): void {
  for (const change of changes) {
    const { kind } = change;

    before(change);

    if (kind.case === "created") {
      const { objectId, type, fields } = kind.value;

      canvas.set(objectId, {
        type,
        fields: new Map(
          fields.map(({ name, value }) => [name, { value: plain(value), writer: author.id }]),
        ),
      });
    } else if (kind.case === "fieldSet") {
      const { objectId, field } = kind.value;

      canvas.get(objectId)?.fields.set(field.name, { value: plain(field.value), writer: author.id });
    } else if (kind.case === "deleted") {
      canvas.delete(kind.value.object.id);
    }
  }
}

const sayCanvas = (canvas: Canvas): string =>
  [...canvas]
    .map(
      ([id, { type, fields }]) =>
        `${type} ${id} { ${[...fields]
          .map(([name, { value, writer }]) => `${name}: ${value} by ${writer}`)
          .toSorted()
          .join(", ")} }`,
    )
    .toSorted()
    .join("\n") || "nothing";

const shown = ({ objects }: Picture): Canvas =>
  new Map(
    objects.map(({ id, type, fields }) => [
      id,
      {
        type,
        fields: new Map(
          fields.map(({ name, value, writer }) => [
            name,
            { value: plain(value), writer: writer.id },
          ]),
        ),
      },
    ]),
  );

const isEqual = (one: Uint8Array, other: Uint8Array | undefined): boolean =>
  other !== undefined && Buffer.compare(one, other) === 0;

type Open = { batch: Batch; attempt: number; sentAt: number; heard: Answer["tag"] | undefined };

type Owner = { claim: Claim; open: Open | undefined; isUnsure: boolean; isOver: boolean };

export function newJudge({ stage, disk, canvas, tabs, isExplained }: Court): Judge {
  const { fail, object, saw, now } = stage;
  const edits = new Map<number, Edit>();
  const log: Array<Stored> = [];
  const stored: Canvas = new Map();
  const positions = new Map<number, number>();
  const deleted = new Map<string, number>();
  const seen = new Map<number, Seen>();
  const owners = new Map<string, Owner>();
  const batches = new Set<string>();
  const clients = new Set<string>();
  const clientOf = new Map<string, string>();
  const lineOf = new Map<string, string>();
  /** Refusals on their way to a page. It may close after it wrote them down and before it says so. */
  const refusals = new Set<string>();
  let looks = 0;

  const expect = (isRight: boolean, why: string) => {
    if (!isRight) {
      object("misused", why);
    }
  };

  const who = ({ id, tab }: Edit): string => `edit ${id} of ${nameOf(tab)}`;

  /** What the log may not hold, whatever the core said. */
  function mayStore({ kind }: StoredChange, edit: Edit, position: number): void {
    if (kind.case === "deleted") {
      deleted.set(kind.value.object.id, position);
    }

    const wrong = (why: string) => {
      fail("stored a wrong edit", `${who(edit)} is entry ${position}, and ${why}`);
    };

    if (kind.case === "created") {
      const { objectId, fields } = kind.value;

      if (deleted.has(objectId)) {
        fail("a deleted id came back", `${who(edit)} creates ${objectId} again`);
      } else if (stored.has(objectId)) {
        wrong(`${objectId} exists already`);
      } else if (new Set(fields.map(({ name }) => name)).size < fields.length) {
        wrong(`it sets a field of ${objectId} twice`);
      }
    } else if (kind.case !== "unknown") {
      const id = kind.case === "fieldSet" ? kind.value.objectId : kind.value.object.id;

      if (!stored.has(id)) {
        wrong(`${id} does not exist`);
      }
    }
  }

  function readNew(): void {
    for (const bytes of disk.read(log.length)) {
      const position = log.length + 1;
      const decoded = decodeEntry(bytes);

      if (!decoded.ok) {
        fail("the log is damaged", `entry ${position} cannot be read`);

        return;
      }

      const entry = decoded.value;
      const ids = new Set(entry.changes.flatMap(marksOf).map(idIn));
      const [id = Number.NaN] = ids;
      const edit = edits.get(id);

      log.push({ entry, bytes });

      if (edit === undefined || ids.size !== 1) {
        fail("stored something else", `nobody asked for entry ${position}: ${say(entry.changes)}`);

        return;
      }

      apply(stored, entry, (change) => {
        mayStore(change, edit, position);
      });

      const first = positions.get(id);

      if (first !== undefined) {
        fail("stored twice", `${who(edit)} is entry ${first} and entry ${position}`);
      } else if (edit.told === "refused" || edit.told === "not taken") {
        fail("refused but stored", `${who(edit)} was ${edit.told}, and now it is entry ${position}`);
      } else if (
        say(edit.changes) !== say(entry.changes) ||
        entry.author.id !== nameOf(edit.tab)
      ) {
        fail(
          "stored something else",
          `${who(edit)} is stored as "${say(entry.changes)}" by ${entry.author.id}`,
        );
      }

      positions.set(id, position);
    }
  }

  /** From now on the page knows that this edit is stored, so what it shows of it must stay. */
  function confirm({ id, tab }: Edit, position: number): void {
    const before = seen.get(tab);

    for (const card of before?.picture ?? []) {
      for (const field of card.fields) {
        if (idIn(plain(field.value)) === id) {
          before?.fields.set(`${field.name} of ${card.id}`, position);
          before?.cards.add(card.id);
        }
      }
    }
  }

  function hearEdit(edit: Edit, client: Client): void {
    if ((edit.told === "saved" || edit.told === "refused") && edit.number !== undefined) {
      const again = client.edit(edit.number)?.state;

      if (again === "open" || again === "sent") {
        fail("an end was taken back", `${who(edit)} was ${edit.told}, and now it is ${again}`);
      }
    }

    if (edit.told !== "taken" || edit.number === undefined) {
      return;
    }

    const state = client.edit(edit.number);
    const position = positions.get(edit.id);

    switch (state?.state) {
      case "open":
      case "sent":
        saw(`edit ${state.state}`);
        break;
      case "saved":
        edit.told = "saved";
        saw("edit saved");

        if (position === undefined) {
          fail("saved but not stored", `the page says that ${who(edit)} is saved`);
        } else if (state.position !== undefined && state.position !== position) {
          fail("wrong position", `${who(edit)} is entry ${position}, and not ${state.position}`);
        } else {
          confirm(edit, position);
        }

        break;
      case "refused":
        edit.told = "refused";
        edit.endedIn = looks;
        saw("edit refused");

        if (position !== undefined) {
          fail(
            "refused but stored",
            `the page says that ${who(edit)} is refused, and it is entry ${position}`,
          );
        }

        break;
      case undefined:
        fail("the page forgot an edit", `it has no answer for ${who(edit)}`);
        break;
      default:
        fail(
          "gave up on an edit",
          `the page says "${state?.state}" for ${who(edit)}, and nothing was restored or forgotten`,
        );
    }
  }

  function lookAt(tab: number, client: Client): void {
    const before = seen.get(tab);
    const picture = client.picture();

    saw(`connection ${picture.connection}`);

    if (before === undefined || before.picture === picture.objects) {
      return;
    }

    before.picture = picture.objects;

    const name = nameOf(tab);
    const cards = new Set(picture.objects.map(({ id }) => id));

    for (const { id, fields } of picture.objects) {
      if (before.gone.has(id)) {
        fail("went back", `${name} saw that ${id} was deleted, and now it is there again`);
      }

      for (const field of fields) {
        const edit = edits.get(idIn(plain(field.value)));
        const isGuess = edit?.tab === tab && (edit.told === "asking" || edit.told === "taken");

        if (isGuess || (edit?.tab === tab && edit.endedIn === looks)) {
          continue;
        }

        const position = positions.get(edit?.id ?? Number.NaN);
        const key = `${field.name} of ${id}`;
        const last = before.fields.get(key) ?? 0;

        if (position === undefined) {
          fail("shows what is not stored", `${name} sees ${plain(field.value)} as ${key}`);
        } else if (position < last) {
          fail("went back", `${name} saw entry ${last} as ${key}, and now entry ${position}`);
        } else {
          before.fields.set(key, position);
          before.cards.add(id);
        }
      }
    }

    for (const id of before.cards) {
      if (!cards.has(id)) {
        const isHidden = [...edits.values()].some(
          (edit) =>
            edit.tab === tab &&
            (edit.told === "taken" || edit.told === "asking" || edit.endedIn === looks) &&
            edit.changes.some(
              ({ kind }) => kind.case === "delete" && kind.value.objectId === id,
            ),
        );

        if (!isHidden && deleted.has(id)) {
          before.gone.add(id);
          before.cards.delete(id);
        } else if (!isHidden) {
          fail("went back", `${name} saw ${id}, and now it is not there. Nobody deleted it`);
        }
      }
    }
  }

  /** A refusal for a trouble of the journal needs more than one attempt, for one entry alone. */
  function expectRefusal(server: string, reason: string): void {
    const last = owners.get(server)?.open;

    if ((reason !== "unavailable" && reason !== "tooLarge") || last?.heard !== "failed") {
      return;
    }

    expect(
      last.attempt > 1,
      `${server} says "${reason}" after one attempt, and must send the same batch again`,
    );
    expect(
      reason !== "tooLarge" || last.batch.entries.length === 1,
      `${server} says "tooLarge" for ${last.batch.entries.length} entries, and must try each edit alone`,
    );
  }

  function left({ tab, line, server, bytes }: Mail): void {
    readNew();

    const decoded = decodeServerMessage(bytes);

    if (!decoded.ok) {
      object("misused", `a message to ${nameOf(tab)} cannot be read`);

      return;
    }

    const { kind } = decoded.value;
    const client = clientOf.get(line);
    const newest = lineOf.get(`${server} ${client}`);

    if (client !== undefined && newest !== line && kind.case !== "reconnect") {
      object("misused", `${server} still talks on ${line}, and ${newest} is newer (E7)`);
    }

    switch (kind.case) {
      case "welcome":
        clientOf.set(line, kind.value.clientId);
        lineOf.set(`${server} ${kind.value.clientId}`, line);

        if (kind.value.position > log.length) {
          fail(
            "left before it was stored",
            `the server names position ${kind.value.position}, and the log has ${log.length} entries`,
          );
        }

        break;
      case "entries":
        for (const [index, entry] of kind.value.entries.entries()) {
          const position = kind.value.after + index + 1;

          if (!isEqual(entry, log[position - 1]?.bytes)) {
            fail(
              "left before it was stored",
              `${nameOf(tab)} is sent entry ${position}, and the log does not have it like that`,
            );
          }
        }

        break;
      case "answer": {
        const { clientId, editNumber, outcome } = kind.value;

        const at = log.findIndex(
          ({ entry }) => entry.clientId === clientId && entry.editNumber === editNumber,
        );

        if (outcome.case === "saved" && at + 1 !== outcome.value.position) {
          fail(
            "left before it was stored",
            `${nameOf(tab)} is told that edit number ${editNumber} is saved at ${outcome.value.position}, and the log says ${at + 1}`,
          );
        }

        if (outcome.case === "refused") {
          const reason =
            Object.entries(RefusalReason).find(([, known]) => known === outcome.value.reason)?.[0] ??
            String(outcome.value.reason);

          saw(`refused ${reason}`);
          refusals.add(`${tab} ${editNumber}`);
          expectRefusal(server, reason);

          if (at !== -1 && outcome.value.reason !== RefusalReason.numberReused) {
            fail(
              "refused but stored",
              `${nameOf(tab)} is told "${reason}" for edit number ${editNumber}, and it is entry ${at + 1}`,
            );
          }
        } else {
          saw(`answer ${outcome.case}`);
        }

        break;
      }

      default:
        saw(`server says ${kind.case}`);
    }
  }

  return {
    left,
    asks: (tab, id, changes) => {
      saw("edit asked");
      edits.set(id, {
        ...{ id, tab, changes },
        ...{ number: undefined, told: "asking", endedIn: 0 },
      });
    },
    takes: (id, number) => {
      const edit = edits.get(id);

      if (edit !== undefined) {
        edit.number = number;
        edit.told = "taken";
      }
    },
    doesNotTake: (id, error) => {
      const edit = edits.get(id);

      if (edit !== undefined) {
        edit.told = "not taken";
        edit.endedIn = looks;
        saw("edit not taken");

        const isEarly = Error.isError(error) && error.message === "the canvas has not loaded yet";

        if (!isEarly && !isExplained(error, edit.tab)) {
          object("crashed", `the page does not take ${who(edit)}: ${sayError(error)}`);
        }
      }
    },
    opens: (tab) => {
      seen.set(tab, {
        ...{ picture: [], fields: new Map() },
        ...{ cards: new Set(), gone: new Set() },
      });
    },
    closes: (tab, kept) => {
      for (const edit of edits.values()) {
        if (edit.tab === tab && (edit.told === "asking" || edit.told === "taken")) {
          const found = kept?.edits.find(({ edit: { changes } }) => changes === edit.changes);

          if (found !== undefined) {
            edit.told = "taken";
            edit.number = found.edit.number;
          } else if (edit.told === "asking") {
            edit.told = "not taken";
          } else if (positions.has(edit.id)) {
            edit.told = "saved";
          } else if (refusals.has(`${tab} ${edit.number}`)) {
            edit.told = "refused";
          } else {
            fail("the device lost an edit", `${who(edit)} has no answer, and the device dropped it`);
          }
        }
      }
    },
    claims: (server, claim) => {
      owners.set(server, { claim, open: undefined, isUnsure: false, isOver: false });
    },
    reads: (server, wanted, history, after) => {
      const owner = owners.get(server);

      expect(
        wanted === canvas && owner !== undefined && history === owner.claim.history && after === 0,
        `${server} reads "${wanted}" after ${after} without a claim (O1)`,
      );
    },
    remembers: (server, client) => {
      expect(client !== "" && !clients.has(client), `${server} gives out the id "${client}" again`);
      clients.add(client);
    },
    sends: (server, batch) => {
      const owner = owners.get(server);

      const next: Open = {
        ...{ batch, sentAt: now(), heard: undefined },
        attempt: (owner?.open?.attempt ?? 0) + 1,
      };

      if (owner === undefined || owner.isOver) {
        object("misused", `${server} commits and owns nothing`);

        return { isAwaited: () => false, hears: () => {} };
      }

      const { open, claim } = owner;

      expect(
        batch.canvas === canvas &&
          batch.history === claim.history &&
          batch.fence === claim.fence &&
          batch.entries.length > 0,
        `${server} commits something that its claim does not cover`,
      );

      if (open?.batch.batchId === batch.batchId) {
        owner.isUnsure ||= open.heard !== "failed";
        saw("batch sent again");
        expect(
          open.batch.expectedHead === batch.expectedHead &&
            open.batch.entries.length === batch.entries.length &&
            open.batch.entries.every((entry, index) => isEqual(entry, batch.entries[index])),
          `${server} sends other entries as ${batch.batchId} (J2)`,
        );
      } else {
        expect(!batches.has(batch.batchId), `${server} uses ${batch.batchId} for a new batch (J2)`);
        expect(
          open === undefined || (open.heard === "failed" && !owner.isUnsure),
          `${server} sends ${batch.batchId} while nobody knows about ${open?.batch.batchId} (J1)`,
        );
        batches.add(batch.batchId);
        next.attempt = 1;
        owner.isUnsure = false;
      }

      owner.open = next;

      const isAwaited = () => owner.open === next && now() - next.sentAt < patience.answerMs;

      return {
        isAwaited,
        hears: ({ tag }) => {
          if (!isAwaited()) {
            return;
          }

          next.heard = tag;
          owner.isUnsure ||= tag === "unknown";
          owner.isOver = tag === "fenced" || tag === "conflict";

          if (tag === "stored") {
            owner.open = undefined;
          }
        },
      };
    },
    reported: (name, problem, tab) => {
      saw(tab === undefined ? "server reported a problem" : "page reported a problem");
      stage.note(`${name} reports: ${sayError(problem)}`);

      if (!isExplained(problem, tab)) {
        object("crashed", `${name}: ${sayError(problem)}`);
      }
    },
    look: () => {
      looks += 1;
      readNew();

      for (const [tab, { client }] of tabs) {
        const open = client();

        if (open !== undefined) {
          for (const edit of edits.values()) {
            if (edit.tab === tab) {
              hearEdit(edit, open);
            }
          }

          lookAt(tab, open);
        }
      }
    },
    isQuiet: () =>
      [...edits.values()].every(({ told }) => told !== "asking" && told !== "taken") &&
      [...tabs.values()].every(({ client }) => {
        const picture = client()?.picture();

        return picture?.connection === "live" && picture.open.length === 0;
      }),
    finish: () => {
      const all = disk.read(0);

      if (
        all.length !== log.length ||
        !all.every((bytes, index) => isEqual(bytes, log[index]?.bytes))
      ) {
        fail("the log is damaged", "an entry that was stored before is gone or different");
      }

      for (const edit of edits.values()) {
        if (edit.told === "asking" || edit.told === "taken") {
          fail("never ended", `${who(edit)} is still open`);
        } else if (edit.told === "saved" && !positions.has(edit.id)) {
          fail("saved but not stored", `${who(edit)} is not in the log`);
        }
      }

      const expected: Canvas = new Map();

      for (const { entry } of log) {
        apply(expected, entry);
      }

      for (const [tab, { client }] of tabs) {
        const picture = client()?.picture();

        if (picture?.connection !== "live") {
          fail("never live again", `${nameOf(tab)} is ${picture?.connection ?? "without a page"}`);
        } else if (sayCanvas(shown(picture)) !== sayCanvas(expected)) {
          fail(
            "canvases differ",
            `${nameOf(tab)} sees:\n${sayCanvas(shown(picture))}\nThe log gives:\n${sayCanvas(expected)}`,
          );
        }
      }
    },
  };
}

export function sayError(error: unknown): string {
  if (!Error.isError(error)) {
    return String(error);
  }

  return error.cause === undefined
    ? error.message
    : `${error.message}, because ${sayError(error.cause)}`;
}
