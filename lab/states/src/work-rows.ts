import type { Unsaved } from "@sanguine.build/client/inside";
import { RefusalReason } from "@sanguine.build/proto/v1";

import {
  type Button,
  demo,
  isOlder,
  isOpen,
  lab,
  line,
  noWayBack,
  olderButtons,
  type Proof,
  room,
  type Row,
  stop,
  task,
  undo,
} from "./row.ts";
import { finishedRun, openRun, refuses, run as runNumber, type Server, servers } from "./script.ts";
import type { Setup } from "./shape.ts";

const onlyClient: Proof = {
  gap: "Only tests of the client get this answer, with a scripted server of their own.",
};

const onlyCore = (test: string): Proof => ({ gap: `Only the core is tested: "${test}".` });

const onceLive = (change: NonNullable<Setup["change"]>): Setup => ({ change, changesOnce: null });

const lost = "This change is only on this page. It is lost if you close or reload the page.";
const week20 = 'week 20 for "Choose the date"';
const week99 = 'week 99 for "Choose the date"';
const stopTarget = `the stop of "${task}" (run ${runNumber})`;
const undoTarget = `the undo of "${task}" (run ${runNumber})`;

function say(heading: string, what: string, words: string, isLost: boolean): string {
  return `${heading}: ${what}. ${words}${isLost ? ` ${lost}` : ""}`;
}

const notKeptWords =
  "This device could not keep the change. Send it again before you close the page.";

const notKeptSays = say("Not saved", week20, notKeptWords, true);

type Refused = {
  readonly server: Server;
  readonly words: string;
  readonly proof: Proof;
  readonly setup?: Setup;
  readonly heading?: string;
  readonly what?: string;
  readonly lost?: boolean;
  readonly rest?: ReadonlyArray<string>;
  readonly others?: ReadonlyArray<Button>;
};

const withRun = { rest: ["Saved", isOpen, noWayBack], others: [stop, undo] };

const finished = line("2 of 3 cards. Finished 00:00");

const withOlderRun = { rest: ["Saved", isOlder, noWayBack], others: olderButtons };

function refused({ server, words, proof, ...more }: Refused): Row {
  const {
    what = week20,
    setup = onceLive("move"),
    rest = ["Saved"],
    others = [],
    heading = "Not saved",
    lost: isLost = false,
  } = more;

  const says = say(heading, what, words, isLost);

  const whileListed = (lines: ReadonlyArray<string>) => [
    says,
    ...lines.map((line) => (line === "Saved" ? "Changes to review" : line)),
  ];

  return {
    ...{ server, setup, proof, hears: [says], says: whileListed(rest) },
    buttons: [
      { name: `Drop it: ${what}`, then: rest },
      ...others.map(({ name, then }) => ({ name, then: whileListed(then) })),
    ],
  };
}

const again = (row: Row, what: string, ...then: ReadonlyArray<string>): Row => ({
  ...row,
  buttons: [{ name: `Send again: ${what}`, then }, ...(row.buttons ?? [])],
});

type Code = Exclude<Unsaved["code"], "too_many_unsaved">;

type Others =
  | "deleted"
  | "found"
  | "not_kept"
  | "stop"
  | "undo"
  | "undo_too_large"
  | "restored"
  | "restored_stop";

export const unsaved: Record<Code | Others, Row> = {
  canvas_full: again(
    refused({
      server: refuses(RefusalReason.canvasFull),
      words: "The canvas is full. Remove something from it. Then send this one again.",
      proof: onlyClient,
    }),
    week20,
    "Saving",
  ),
  missing: refused({
    server: servers.empty,
    setup: { closedTab: "missing" },
    what: "week 20 for card card-1",
    rest: ["Saved", "No cards yet."],
    others: [{ name: "Add 40 cards", then: ["Saving"] }],
    words: "Something that this changes is not on the canvas any more. Drop this change.",
    proof: room("refusals.test.ts", "leaves only after the journal has said that the claim holds"),
  }),
  found: again(
    refused({
      server: servers.cards,
      setup: { closedTab: "missing" },
      words:
        "The missing node is on the canvas now. Send it again, or drop it. It can undo newer work.",
      proof: room(
        "retry-order.test.ts",
        "two explicit retries save the missing task and its change",
      ),
    }),
    week20,
    "Saving",
  ),
  deleted: refused({
    server: refuses(RefusalReason.objectDeleted),
    words: "Something that this changes is not on the canvas any more. Drop this change.",
    proof: onlyClient,
  }),
  too_large: refused({
    server: refuses(RefusalReason.objectTooLarge),
    words: "A node would become too large. Save less in this node. Then drop this change.",
    proof: onlyClient,
  }),
  invalid: refused({
    ...{ server: servers.cards, setup: onceLive("wrong"), what: week99, lost: true },
    words: "week of task must be 52 or less. Correct it, and save it as a new change.",
    proof: {
      test: "packages/effect/test/both.test.ts > refuses a value that does not fit, and sends nothing",
    },
  }),
  changed: refused({
    server: refuses(RefusalReason.changed),
    words:
      "Somebody else has changed this since the agent read it. Read it again, and make a new change.",
    proof: { gap: "Only an agent gets this answer. No room gives it to a page." },
  }),
  held: refused({
    server: refuses(RefusalReason.held),
    words:
      "Somebody is moving or changing this right now. Wait until they let go, or go on with something else. Then read it again, and make a new change.",
    proof: { gap: "Only an agent gets this answer. No room gives it to a page." },
  }),
  not_allowed: again(
    refused({
      server: refuses(RefusalReason.notAllowed),
      words: "You do not have permission for this change. Ask for permission before trying again.",
      proof: { gap: "The room tests refusal after renewal. This page scripts the retry." },
    }),
    week20,
    "Saving",
  ),
  crashed: refused({
    server: refuses(RefusalReason.trapped),
    rest: ["Some changes wait for a minute"],
    words: "The server stopped on this change. Drop it, and tell the people who run the server.",
    proof: lab("browser.test.ts", "a page whose edit stopped the server says"),
  }),
  unavailable: again(
    refused({
      server: refuses(RefusalReason.unavailable),
      words: "The server cannot save anything now. Send it again later.",
      proof: { gap: "No server gives this answer any more." },
    }),
    week20,
    "Saving",
  ),
  other: refused({
    server: refuses(RefusalReason.unknownKind),
    words:
      "The server does not know this kind of change. Load the page again. Then make a new change.",
    proof: onlyClient,
  }),
  unknown: again(
    refused({
      server: servers.forgets,
      heading: "May be saved",
      words:
        "Nobody can tell any more if this was saved. Look at the canvas first. If you send it again, it may happen twice.",
      proof: onlyCore("a refusal that depended on an entry that was dropped and forgotten"),
    }),
    week20,
    "Saving",
  ),
  never_sent: again(
    refused({
      ...{ server: servers.cards, setup: { closedTab: "change" } },
      words:
        "This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work.",
      proof: demo("device.test.ts", "what a closed page could not send stays in sight"),
    }),
    week20,
    "Saving",
  ),
  not_kept: again(
    refused({
      ...{ server: servers.cards, setup: { device: "tiny", ...onceLive("move") } },
      words: notKeptWords,
      lost: true,
      rest: ["This browser has no room left for your changes"],
      proof: lab("leave.test.ts", "in Chromium, a really full disk refuses one edit"),
    }),
    week20,
    notKeptSays,
    "This browser has no room left for your changes",
  ),
  stop: refused({
    ...{ server: refuses(RefusalReason.runMissing, openRun), setup: onceLive("stop") },
    ...{
      what: stopTarget,
      words:
        "This page does not know that run. Wait until the canvas has loaded, and choose one of its runs.",
      ...withRun,
    },
    proof: onlyClient,
  }),
  undo: refused({
    ...{ server: refuses(RefusalReason.runTooOld, finishedRun), setup: onceLive("undo") },
    ...{
      what: undoTarget,
      words:
        "This run is too old. The server does not have what an undo needs any more. Put it back by hand.",
      rest: ["Saved", finished, noWayBack],
      others: [{ ...undo, then: ["Saving", finished, "Undoing"] }],
    },
    proof: onlyCore("a snapshot keeps an open run and the last 1,000 closings, including an undo"),
  }),
  undo_too_large: refused({
    ...{ server: refuses(RefusalReason.tooLarge, openRun), setup: onceLive("undo") },
    ...{
      what: undoTarget,
      words: "This run changed too much to be put back in one step. Put it back by hand.",
      ...withRun,
    },
    proof: onlyClient,
  }),
  restored: again(
    refused({
      ...withOlderRun,
      ...{ server: servers.restored, setup: { change: "move", changesOnce: "offline" } },
      words:
        "The canvas was set back to an older version. This is not in it. Send it again, or drop it. It can undo newer work.",
      proof: onlyClient,
    }),
    week20,
    "Saving",
    isOlder,
    noWayBack,
  ),
  restored_stop: refused({
    ...{ server: servers.restored, setup: { change: "stop", changesOnce: "offline" } },
    ...{
      what: stopTarget,
      words:
        "The canvas was set back to an older version. This is not in it. Look at the runs that the canvas has now.",
      ...withOlderRun,
    },
    proof: onlyClient,
  }),
};

export const closedTabs: Record<"checking" | "undo" | "stop" | "others", Row> = {
  checking: refused({
    server: servers.checking,
    setup: { closedTab: "change" },
    words: "Checking whether this edit was saved. Wait for the server to check the original edit.",
    proof: onlyClient,
  }),
  undo: again(
    refused({
      ...withRun,
      ...{ server: servers.run, setup: { closedTab: "undo" } },
      ...{
        what: undoTarget,
        words: "This was never sent, because its page was closed. Send it now, or drop it.",
      },
      proof: onlyClient,
    }),
    undoTarget,
    "Saving",
    isOpen,
    "Undoing",
  ),
  stop: {
    server: servers.run,
    setup: { closedTab: "stop" },
    says: ["Saving", isOpen, "Stopping"],
    hears: ["Stopping"],
    proof: onlyClient,
  },
  others: {
    ...{ server: servers.cards, setup: { closedTab: "others" }, says: ["Saved"], hears: [] },
    proof: lab("leave.test.ts", "who signs in after somebody else neither sees nor sends"),
  },
};
