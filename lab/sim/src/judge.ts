import { decodeServerMessage } from "@sanguine.build/proto/v1";

import { digestOf, type Edit, openBooks } from "./books.ts";
import { type Task, taskOf } from "./canvas.ts";
import { type Devices, lineOf, watchDevices } from "./devices.ts";
import { sayError } from "./errors.ts";
import { type Hands, watchHands } from "./hands.ts";
import type { Caller, Mail } from "./network.ts";
import { type Owners, watchOwners } from "./owners.ts";
import { type People, watchPeople, type Watched } from "./people.ts";
import type { Stage } from "./stage.ts";
import { nameOf, senderOf } from "./story.ts";
import { type Talks, watchTalks } from "./talks.ts";

/** One for each canvas. Knows what was asked for, stored, sent and shown, from its own copies. */
export type Judge = Omit<
  People,
  ("look" | "mustBeLive" | "finish" | "editAt" | "listedAs") | ("recordsOf" | "isWelcome")
> &
  Pick<Devices, "keeps" | "tries" | "goesBack"> &
  Pick<People, "editAt"> &
  Pick<Talks, "hears"> &
  Omit<Owners, "arrived" | "losesHolds"> &
  Pick<Hands, "holds" | "letsGo" | "losesHolds" | "mustHold" | "openedGroup" | "settledRefusal"> & {
    /** `replaces` is the key of the item that the person sends again. */
    readonly asks: (tab: number, id: number, task: Task, replaces?: string) => void;
    /** The person sends an item again as it is. Gives the edit, which stays the same one. */
    readonly asksAgain: (tab: number, key: string) => number | undefined;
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
    /** The stored log has ended access for this person. */
    readonly isRemoved: (personId: string) => boolean;
    /** The operator heard that a removal was stored, at this position and time. */
    readonly removalStored: (
      request: {
        readonly personId: string;
        readonly endsRuns: boolean;
        readonly by: string;
        readonly requestId: Uint8Array;
      },
      position: number,
      at: number,
    ) => void;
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

const leftIn = (edit: Edit | undefined) => lineOf(edit).find((each) => each.said?.state === "left");

const isCanvasContent = (kind: string): boolean =>
  !["answer", "found", "refusedHeld", "later", "pong", "reconnect"].includes(kind);

export function newJudge({ stage, read, canvas, tabs, isPlanted }: Court): Judge {
  const { object, saw } = stage;
  const held: { hands?: Hands } = {};
  const books = openBooks(stage, read, (bytes) => held.hands?.heldFor(bytes));
  const devices = watchDevices(stage, books);
  const people = watchPeople(stage, books, devices);
  const hands = watchHands(stage, books, people);
  held.hands = hands;
  const early = new Set<number>();

  const confirmedRemovals: Array<{
    readonly personId: string;
    readonly position: number;
    readonly at: number;
    readonly requestId: Uint8Array;
  }> = [];

  const isFinalSavedAnswer = (mail: Mail, position: number): boolean => {
    const sender = senderOf(stage.story, mail.tab);
    const personId = sender.agent?.personId ?? sender.id;

    return books.removals().some((one) => one.personId === personId && position < one.position);
  };

  const owners = watchOwners(stage, books, people, hands, canvas, isFinalSavedAnswer);
  const talks = watchTalks(stage, books, devices, people);

  const isRemovedTab = (tab: number): boolean => {
    const sender = senderOf(stage.story, tab);

    return books.isRemoved(sender.agent?.personId ?? sender.id);
  };

  function lostLookup({ tab, replaces, content }: Edit, error: Error): boolean {
    const original = leftIn(replaces);

    if (
      original === undefined ||
      content === original.content ||
      sayError(error) !==
        "the page does not take it, because the closed-tab edit has not been confirmed absent"
    ) {
      return false;
    }

    const picture = tabs.get(tab)?.page()?.picture();
    const retry = picture?.list.find(({ key }) => key === original.name);

    return (
      picture?.isWelcome === false &&
      picture.connection !== "live" &&
      devices.of(tab).held.has(original) &&
      retry?.state === "refused" &&
      retry.reason === "not kept" &&
      retry.isChecking === true &&
      digestOf(taskOf(retry.work)) === content
    );
  }

  function retry(tab: number, key: string | undefined) {
    const edit = people.listedAs(tab, key);
    const original = leftIn(edit);

    if (original && original.name === key && !talks.mayRetry(tab, key)) {
      stage.fail("retry before lookup", `${books.who(original)} was retried before an absence`, {
        tab,
        about: `edit ${original.id}`,
      });
    }

    return edit;
  }

  return {
    ...people,
    ...owners,
    ...{ keeps: devices.keeps, tries: devices.tries, goesBack: devices.goesBack },
    ...{ holds: hands.holds, letsGo: hands.letsGo, mustHold: hands.mustHold },
    coreStops: (server, digests) => {
      owners.coreStops(server, digests);
      hands.coreStops(server, digests);
    },
    openedGroup: hands.openedGroup,
    settledRefusal: hands.settledRefusal,
    losesHolds: (tab, who) => {
      owners.losesHolds(tab);
      hands.losesHolds(tab, who);
    },
    closes: (tab) => {
      people.closes(tab);
      hands.closes(tab);
    },
    claims: (server, claim) => {
      owners.claims(server, claim);
      hands.claims(server, claim.fence);
    },
    left: (mail) => {
      const decoded = decodeServerMessage(mail.bytes);

      if (decoded.ok && isCanvasContent(decoded.value.kind.case)) {
        const sender = senderOf(stage.story, mail.tab);
        const personId = sender.agent?.personId ?? sender.id;

        const removed = confirmedRemovals.find(
          (one) => one.personId === personId && one.at <= stage.now(),
        );

        if (removed !== undefined) {
          stage.fail(
            "content after removal",
            `${mail.server} says ${decoded.value.kind.case} to ${nameOf(mail.tab)} after ${personId} was removed at entry ${removed.position}`,
            { tab: mail.tab },
          );
        }
      }

      hands.left(mail);
      owners.left(mail);
    },
    hears: (mail) => {
      hands.hears(mail);
      talks.hears(mail);
    },
    opens: (tab) => {
      people.opens(tab);
      talks.opens(tab);
    },
    stored: () => books.entries.length,
    asks: (tab, id, task, replaces) => {
      saw("edit asked");
      books.add(tab, id, task, retry(tab, replaces));

      if (!people.wasLive(tab)) {
        early.add(id);
      }
    },
    asksAgain: (tab, key) => {
      const edit = retry(tab, key);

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

      if (isHeldBack) {
        saw("undo turned away at the click");
      } else if (lostLookup(edit, error)) {
        saw("a changed retry lost its connection before its turn");
      } else if (!early.has(id) && !isPlanted(error)) {
        object("crashed", `${books.who(edit)}: ${sayError(error)}`);
      }
    },
    leavesPage: (mail) => {
      hands.leavesPage(mail);
      talks.sends(mail);
    },
    arrives: (mail) => {
      hands.arrives(mail);
      owners.arrived(mail);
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
        people.look(tab, watched);
      }

      hands.look();
    },
    mustBeLive: (tab) => {
      if (isRemovedTab(tab)) {
        return;
      }

      const watched = tabs.get(tab);

      if (watched !== undefined) {
        people.mustBeLive(tab, watched);
      }
    },
    isQuiet: () =>
      [...books.edits.values()].every(
        ({ state, tab }) => isRemovedTab(tab) || (state !== "asking" && state !== "waiting"),
      ) &&
      [...tabs].every(([tab, { page }]) => {
        if (isRemovedTab(tab)) {
          return true;
        }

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
        people.finish(tab, watched, isRemovedTab(tab));
      }
    },
    isRemoved: books.isRemoved,
    removalStored: (request, position, at) => {
      books.readNew();

      const removal = books.removalAt(position);

      if (
        removal === undefined ||
        removal.personId !== request.personId ||
        removal.endsRuns !== request.endsRuns ||
        removal.by !== request.by ||
        removal.requestId.join() !== request.requestId.join()
      ) {
        stage.fail(
          "removal entry is wrong",
          `entry ${position} does not hold the removal of ${request.personId} that the operator asked for`,
        );

        return;
      }

      confirmedRemovals.push({
        personId: request.personId,
        position,
        at,
        requestId: new Uint8Array(request.requestId),
      });
    },
  };
}
