import type { Kept, Problem } from "@sanguine.build/client";
import { type Edit as Asked, RefusalReason } from "@sanguine.build/proto/v1";

import { type Books, digestOf, type Edit, hex, keyOf, type Said } from "./books.ts";
import type { Records } from "./browser.ts";
import { sayTask } from "./canvas.ts";
import type { Stage } from "./stage.ts";
import { nameOf } from "./story.ts";

type Held = { readonly tab: string } & (
  | { readonly state: Kept["edits"][number]["state"] }
  | { readonly state: "ended"; readonly how: Problem }
);

type Known = {
  records: Records;
  held: ReadonlyMap<Edit, Held>;
  readonly mine: Map<string, Edit>;
  readonly tried: Map<string, Edit>;
  readUpTo: number;
  readonly behind: Set<string>;
  readonly answered: Set<Edit>;
};

export type Devices = {
  readonly of: (tab: number) => Known;
  readonly keeps: (tab: number, records: Records) => void;
  /** The page tried to write this record. */
  readonly tries: (tab: number, record: string, isKept: boolean) => void;
  /** The device is an older copy of itself again. */
  readonly goesBack: (tab: number, records: Records) => void;
  /** The device of this tab is a copy of that one now. */
  readonly copies: (tab: number, of: number, records: Records) => void;
  /** The edit of this person that a record or a message holds. */
  readonly own: (tab: number, held: Asked) => Edit | undefined;
  readonly saidOf: (tab: number, edit: Edit) => Said | undefined;
  readonly twinsOf: (edit: Edit) => ReadonlyArray<Edit>;
  /** Do the entries up to a position have another edit with its number? */
  readonly isUsed: (edit: Edit, position: number) => boolean;
};

export const about = ({ id, tab }: Edit) => ({ tab, about: `edit ${id}` });

export const nameOfReason = (reason: string | number): string =>
  Object.entries(RefusalReason).find(([, known]) => known === reason)?.[0] ?? String(reason);

export const sayEnd = ({ state, position, reason }: Said): string =>
  position === undefined
    ? reason === undefined
      ? state
      : `${state} (${reason})`
    : `${state} at ${position}`;

const saidOfKept = (how: Problem): Said =>
  how.state === "refused"
    ? { state: how.state, reason: nameOfReason(how.reason) }
    : { state: how.state === "asked" ? "sent" : how.state };

const isSame = ({ task, content, digest }: Edit, held: Asked): boolean =>
  sayTask(task) === sayTask(held) &&
  content === digestOf(held) &&
  hex(held.digest) === digestOf(held, held) &&
  (digest === "" || digest === hex(held.digest));

/** The page did not take an edit that the person sent again, so it is what it was before. */
export function undoAgain(edit: Edit): void {
  if (edit.before !== undefined) {
    Object.assign(edit, edit.before, { before: undefined });
  }
}

export const lineOf = (edit: Edit | undefined): ReadonlyArray<Edit> =>
  edit === undefined ? [] : [edit, ...lineOf(edit.replaces)];

export function watchDevices({ fail, saw }: Stage, books: Books): Devices {
  const { edits, entries, editsOf, placeOf, donePlacesOf, who } = books;
  const devices = new Map<number, Known>();
  const sharers = new Map<string, Set<string>>();

  const of = (tab: number): Known => {
    const known = devices.get(tab) ?? {
      ...{ records: new Map(), held: new Map(), mine: new Map(), tried: new Map() },
      ...{ readUpTo: 0, answered: new Set(), behind: new Set() },
    };

    devices.set(tab, known);

    return known;
  };

  const twinsOf = (edit: Edit): Array<Edit> =>
    [...edits.values()].filter(
      (other) =>
        other.client === edit.client &&
        other.number === edit.number &&
        other.digest === edit.digest,
    );

  function own(tab: number, held: Asked): Edit | undefined {
    const { mine, tried } = of(tab);
    const name = hex(held.random);
    const known = mine.get(name);

    if (known !== undefined && !isSame(known, held)) {
      return undefined;
    }

    const next =
      known ??
      editsOf(tab).find(
        (edit) => edit.state === "asking" && edit.number === undefined && isSame(edit, held),
      );

    const last = next?.before ?? next;

    if (next !== undefined && (last?.number !== held.number || last.client !== held.clientId)) {
      const key = keyOf(held.clientId, held.number);

      next.name = name;
      next.madeIn = held.madeIn;
      next.before = undefined;
      next.number = held.number;
      next.client = held.clientId;
      next.digest = hex(held.digest);
      next.refusals = twinsOf(next).find((twin) => twin !== next)?.refusals ?? next.refusals;
      mine.set(name, next);
      tried.set(key, next);
      sharers.set(key, (sharers.get(key) ?? new Set()).add(next.digest));
    }

    return next;
  }

  const isShared = (client: string, number: number): boolean =>
    (sharers.get(keyOf(client, number))?.size ?? 0) > 1;

  function checkChoice({ held, behind }: Known, edit: Edit): void {
    const now = held.get(edit);

    if (edit.choice !== "done" || now === undefined) {
      return;
    }

    if (
      edit.state === "saved" &&
      placeOf(edit) !== undefined &&
      now.state !== "ended" &&
      behind.has(now.tab)
    ) {
      saw("a dismissed note is still on the device");

      return;
    }

    fail("a choice was lost", `the device still holds ${who(edit)}`, about(edit));
  }

  function tries(tab: number, record: string, isKept: boolean): void {
    const device = of(tab);

    if (!isKept) {
      device.behind.add(record);

      return;
    }

    device.behind.delete(record);

    for (const edit of device.held.keys()) {
      checkChoice(device, edit);
    }
  }

  function keeps(tab: number, records: Records): void {
    const device = of(tab);
    const before = device.held;
    const held = new Map<Edit, Held>();

    for (const [name, { edits: open, unseen }] of records) {
      const all = [
        ...open.map(({ edit, state }) => [edit, { tab: name, state }] as const),
        ...unseen.map(({ edit, how }) => [edit, { tab: name, state: "ended", how }] as const),
      ];

      for (const [each, where] of all) {
        const edit = own(tab, each);

        if (edit === undefined) {
          fail(
            "the device holds another edit",
            `the device of ${nameOf(tab)} holds "${sayTask(each)}" as number ${each.number}`,
            { tab, about: `number ${each.number}` },
          );
        } else if (held.has(edit)) {
          fail(
            "the device holds an edit twice",
            `the device holds ${who(edit)} as ${held.get(edit)?.state} and as ${where.state}`,
            about(edit),
          );
        } else {
          held.set(edit, where);
        }
      }
    }

    device.records = records;
    device.held = held;

    for (const [edit, { tab: owner }] of held) {
      const last = before.get(edit)?.tab;

      if (last !== undefined && last !== owner) {
        edit.isKnownSaved = false;
      }

      for (const older of lineOf(edit.replaces)) {
        older.choice = "done";
      }
    }

    for (const edit of device.mine.values()) {
      if (held.has(edit)) {
        checkChoice(device, edit);
      } else if (
        edit.choice === "asked" &&
        before.has(edit) &&
        ((before.get(edit)?.state === "ended" && !edit.isKnownSaved) || placeOf(edit) === undefined)
      ) {
        edit.choice = "done";
      } else if (
        before.has(edit) &&
        edit.state !== "gone" &&
        !(edit.state === "asking" && edit.drops > 0) &&
        edit.choice === undefined &&
        !edit.isKnownSaved &&
        !device.answered.has(edit) &&
        !donePlacesOf(edit).some((place) => place <= device.readUpTo)
      ) {
        fail(
          "the device lost an edit",
          `${who(edit)} is ${edit.state}, and the device dropped it before the page heard that it is saved`,
          about(edit),
        );
      }
    }
  }

  const isUsed = ({ client, number = 0, digest }: Edit, position: number): boolean =>
    isShared(client, number) &&
    entries
      .slice(0, position)
      .some(
        ({ entry }) =>
          entry.clientId === client && entry.number === number && hex(entry.digest) !== digest,
      );

  const saidOf = (tab: number, edit: Edit): Said | undefined => {
    const now = of(tab).held.get(edit);

    if (now === undefined) {
      return undefined;
    }

    switch (now.state) {
      case "ended":
        return saidOfKept(now.how);
      case "open":
        return { state: "kept" };
      default:
        return { state: now.state };
    }
  };

  function goesBack(tab: number, records: Records): void {
    const { mine, tried } = of(tab);

    const back = new Map<string, { edit: Asked; state: string }>();

    for (const { edits: open, unseen } of records.values()) {
      for (const { edit, state } of open) {
        back.set(hex(edit.random), { edit, state });
      }

      for (const { edit, how } of unseen) {
        back.set(hex(edit.random), { edit, state: how.state });
      }
    }

    mine.clear();
    tried.clear();

    for (const edit of editsOf(tab)) {
      undoAgain(edit);

      const now = back.get(edit.name);

      if (now !== undefined && isSame(edit, now.edit) && !mine.has(edit.name)) {
        mine.set(edit.name, edit);
        edit.isDenied ||= edit.older.isDenied;

        for (const reason of edit.older.refusals) {
          edit.refusals.add(reason);
        }

        edit.client = now.edit.clientId;
        edit.number = now.edit.number;
        tried.set(keyOf(edit.client, edit.number), edit);
        edit.state = "waiting";
        edit.said = undefined;
        edit.choice = undefined;
        edit.isRestored = true;
        edit.isKnownSaved = false;
        edit.wasSent = now.state !== "open" && now.state !== "left";
        edit.wasLeft = now.state === "left";
      } else {
        edit.state = "gone";
      }
    }

    keeps(tab, records);
  }

  function copies(tab: number, from: number, records: Records): void {
    const mine = new Set(editsOf(tab).map(({ name }) => name));

    for (const edit of of(from).held.keys()) {
      if (!mine.has(edit.name)) {
        books.addTwin(tab, edit);
      }
    }

    goesBack(tab, records);
  }

  return { of, keeps, tries, goesBack, copies, own, saidOf, twinsOf, isUsed };
}
