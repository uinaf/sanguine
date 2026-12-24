import type { Change } from "@sanguine.build/proto/v1";

import { openBooks } from "./books.ts";
import type { Caller, Mail } from "./network.ts";
import { type Owners, watchOwners } from "./owners.ts";
import { type People, watchPeople, type Watched } from "./people.ts";
import type { Stage } from "./stage.ts";
import type { Disk } from "./storage.ts";

/** Knows what was asked for, stored, sent and shown, each from its own copy. */
export type Judge = Omit<
  People,
  "sends" | "look" | "mustBeLive" | "finish" | "editAt" | "wasLive" | "listedAs"
> &
  Omit<Owners, "arrived"> & {
    /** `replaces` is the key of the item that the person sends again. */
    readonly asks: (
      tab: number,
      id: number,
      changes: ReadonlyArray<Change>,
      replaces?: string,
    ) => void;
    readonly doesNotTake: (id: number, error: Error) => void;
    readonly leavesPage: (mail: Omit<Mail, "server">) => void;
    readonly arrives: (mail: Mail) => void;
    readonly reported: (who: string, problem: Error, from?: From) => void;
    readonly stored: () => number;
    /** Compares everything again. Called after each event. */
    readonly look: () => void;
    readonly mustBeLive: (tab: number) => void;
    readonly isQuiet: () => boolean;
    /** Everything must have ended by now. */
    readonly finish: () => void;
  };

type From = Pick<Caller, "tab" | "client">;

export type Court = {
  readonly stage: Stage;
  readonly disk: Disk;
  readonly canvas: string;
  readonly tabs: ReadonlyMap<number, Watched>;
  readonly isExplained: (error: Error, from: From | undefined) => boolean;
};

export function newJudge({ stage, disk, canvas, tabs, isExplained }: Court): Judge {
  const { object, saw } = stage;
  const books = openBooks(stage, disk);
  const people = watchPeople(stage, books);
  const owners = watchOwners(stage, books, people, canvas);

  const early = new Set<number>();

  return {
    ...people,
    ...owners,
    stored: () => books.entries.length,
    asks: (tab, id, changes, replaces) => {
      saw("edit asked");
      books.add(tab, id, changes, people.listedAs(tab, replaces));

      if (!people.wasLive(tab)) {
        early.add(id);
      }
    },
    doesNotTake: (id, error) => {
      const edit = books.edits.get(id);

      if (edit?.state !== "asking") {
        return;
      }

      edit.state = "not taken";
      saw("edit not taken");

      if (!early.has(id) && !isExplained(error, undefined)) {
        object("crashed", `${books.who(edit)}: ${sayError(error)}`);
      }
    },
    leavesPage: people.sends,
    arrives: (mail) => {
      owners.arrived(mail);
    },
    reported: (name, problem, from) => {
      saw(from === undefined ? "server reported a problem" : "page reported a problem");
      stage.note(`${name} reports: ${sayError(problem)}`);

      if (!isExplained(problem, from)) {
        object("crashed", `${name}: ${sayError(problem)}`);
      }
    },
    look: () => {
      books.readNew();

      for (const [tab, watched] of tabs) {
        people.look(tab, watched);
      }
    },
    mustBeLive: (tab) => {
      const watched = tabs.get(tab);

      if (watched !== undefined) {
        people.mustBeLive(tab, watched);
      }
    },
    isQuiet: () =>
      [...books.edits.values()].every(({ state }) => state !== "asking" && state !== "waiting") &&
      [...tabs.values()].every(({ page }) => {
        const picture = page()?.picture();

        return (
          picture?.connection === "live" &&
          !picture.hasMore &&
          picture.list.every(
            (item) =>
              item.state !== "waiting" && (item.state !== "saved" || item.position !== undefined),
          )
        );
      }),
    finish: () => {
      books.checkAll();

      for (const [tab, watched] of tabs) {
        people.finish(tab, watched);
      }
    },
  };
}

/** An error and everything that caused it. */
export function chainOf(error: Error): ReadonlyArray<Error> {
  const chain = [error];

  for (let next = error.cause; Error.isError(next); next = next.cause) {
    chain.push(next);
  }

  return chain;
}

export const sayError = (error: Error): string =>
  chainOf(error)
    .map(({ message }) => message)
    .join(", because ");
