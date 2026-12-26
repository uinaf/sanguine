import { openBooks } from "./books.ts";
import type { Task } from "./canvas.ts";
import { type Devices, watchDevices } from "./devices.ts";
import { sayError } from "./errors.ts";
import type { Caller, Mail } from "./network.ts";
import { type Owners, watchOwners } from "./owners.ts";
import { type People, watchPeople, type Watched } from "./people.ts";
import type { Stage } from "./stage.ts";
import { type Talks, watchTalks } from "./talks.ts";

/** One for each canvas. Knows what was asked for, stored, sent and shown, from its own copies. */
export type Judge = Omit<
  People,
  | (
      | "look"
      | "mustBeLive"
      | "finish"
      | "editAt"
      | "listedAs"
      | "isOwn"
      | "historyOf"
      | "welcomedIn"
    )
  | ("recordsOf" | "isWelcome")
> &
  Pick<Devices, "keeps" | "tries" | "goesBack" | "copies"> &
  Pick<Talks, "hears"> &
  Omit<Owners, "arrived" | "restored" | "historyOf"> & {
    /** The operator takes the canvas back. `goBack` does it on the disk. */
    readonly restores: (history: string, backTo: number, goBack: () => void) => void;
    /** `replaces` is the key of the item that the person sends again. */
    readonly asks: (tab: number, id: number, task: Task, replaces?: string) => void;
    /** The person sends an item again as it is. Gives the edit, which stays the same one. */
    readonly asksAgain: (tab: number, key: string) => number | undefined;
    readonly doesNotTake: (id: number, error: Error) => void;
    /** A person took these cards in the hand. `isGranted` asks the page, at any time. */
    readonly holds: (
      tab: number,
      id: number,
      cards: ReadonlyArray<string>,
      isGranted: () => boolean,
    ) => void;
    /** The edits that the page made before this still belong to the hold. */
    readonly letsGo: (tab: number, id: number) => void;
    /** A side of the connection knows that it is over. */
    readonly losesHolds: (tab: number) => void;
    readonly leavesPage: (mail: Omit<Mail, "server">) => void;
    readonly arrives: (mail: Mail) => void;
    readonly reported: (who: string, problem: Error, from?: From) => void;
    readonly stored: () => number;
    readonly present: () => string;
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
  /** What the disk has of this canvas after a position. */
  readonly read: (after: number) => ReadonlyArray<Uint8Array>;
  readonly canvas: string;
  readonly tabs: ReadonlyMap<number, Watched>;
  /** Did a fault of the story cause this error? */
  readonly isPlanted: (error: Error) => boolean;
};

export function newJudge({ stage, read, canvas, tabs, isPlanted }: Court): Judge {
  const { object, saw } = stage;
  const books = openBooks(stage, read);
  const devices = watchDevices(stage, books);
  const people = watchPeople(stage, books, devices);
  const owners = watchOwners(stage, books, people, canvas);
  const talks = watchTalks(stage, books, devices, people);

  const early = new Set<number>();

  const inPage = <T>(tab: number, work: () => T): T => books.within(people.historyOf(tab), work);

  const inServer = <T>(server: string, work: () => T): T =>
    books.within(owners.historyOf(server), work);

  const shownBy = (tab: number): string =>
    tabs.get(tab)?.page()?.confirmed?.().historyId ?? books.present();

  return {
    ...people,
    ...owners,
    finds: (tab, own, records) => {
      inPage(tab, () => {
        people.finds(tab, own, records);
      });
    },
    closes: (tab) => {
      inPage(tab, () => {
        people.closes(tab);
      });
    },
    takes: (id, key) => {
      inPage(books.edits.get(id)?.tab ?? 0, () => {
        people.takes(id, key);
      });
    },
    keeps: (tab, records) => {
      inPage(tab, () => {
        devices.keeps(tab, records);
      });
    },
    tries: (tab, record, isKept) => {
      inPage(tab, () => {
        devices.tries(tab, record, isKept);
      });
    },
    goesBack: (tab, records) => {
      inPage(tab, () => {
        devices.goesBack(tab, records);
      });
    },
    copies: devices.copies,
    hears: talks.hears,
    left: (mail) => {
      books.readNew();
      inServer(mail.server, () => {
        owners.left(mail);
      });
    },
    sends: (server, batch) => inServer(server, () => owners.sends(server, batch)),
    canOnlyRead: (server, position, digests) => {
      inServer(server, () => {
        owners.canOnlyRead(server, position, digests);
      });
    },
    restores: (history, backTo, goBack) => {
      books.checkAll();
      books.readNew();
      goBack();
      books.restored(history, backTo);
      owners.restored(history, backTo);
      saw("canvas restored");
    },
    opens: (tab) => {
      people.opens(tab);
      talks.opens(tab);
    },
    stored: () => books.entries.length,
    present: books.present,
    asks: (tab, id, task, replaces) => {
      saw("edit asked");
      books.add(tab, id, task, people.listedAs(tab, replaces));

      if (!people.wasLive(tab)) {
        early.add(id);
      }
    },
    asksAgain: (tab, key) => {
      const edit = people.listedAs(tab, key);

      if (edit === undefined) {
        return undefined;
      }

      saw("the same edit sent again");
      books.addAgain(edit);
      people.triesAgain(tab, edit);

      return edit.id;
    },
    doesNotTake: (id, error) => {
      const edit = books.edits.get(id);

      if (edit?.state !== "asking") {
        return;
      }

      edit.state = "not taken";
      saw("edit not taken");

      const isHeldBack =
        edit.task.request?.kind.case === "undoRun" && sayError(error).includes("are saved first");

      const isOver = sayError(error).includes("before the canvas was restored");

      if (isOver && edit.task.countsIn !== people.welcomedIn(edit.tab)) {
        if (edit.before === undefined) {
          edit.state = "gone";
        } else {
          const { state, client, number, wasSent, wasLeft, said, isDenied, refusals } = edit.before;

          Object.assign(edit, {
            ...{ state, client, number, wasSent, wasLeft, said, isDenied },
            refusals: new Set(refusals),
            before: undefined,
          });
        }
      } else if (isHeldBack) {
        saw("undo turned away at the click");
      } else if (!early.has(id) && !isPlanted(error)) {
        object("crashed", `${books.who(edit)}: ${sayError(error)}`);
      }
    },
    holds: () => {},
    letsGo: () => {},
    leavesPage: talks.sends,
    arrives: (mail) => {
      inServer(mail.server, () => {
        owners.arrived(mail);
      });
    },
    reported: (name, problem, from) => {
      saw(from === undefined ? "server reported a problem" : "page reported a problem");
      stage.note(`${name} reports: ${sayError(problem)}`);

      if (!isPlanted(problem) && (from === undefined || !talks.explains(from, problem))) {
        object("crashed", `${name}: ${sayError(problem)}`);
      }
    },
    look: () => {
      books.readNew();

      for (const [tab, watched] of tabs) {
        const history = shownBy(tab);

        books.within(history, () => {
          people.look(tab, watched, history);
        });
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
