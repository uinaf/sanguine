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
  undo,
} from "./row.ts";
import { finishedRun, openRun, refuses, type Server, servers } from "./script.ts";
import type { Setup } from "./shape.ts";

const onlyClient: Proof = {
  gap: "Only tests of the client get this answer, with a scripted server of their own.",
};

const onlyCore = (test: string): Proof => ({ gap: `Only the core is tested: "${test}".` });

const onceLive = (change: NonNullable<Setup["change"]>): Setup => ({ change, changesOnce: null });

type Refused = {
  readonly server: Server;
  readonly words: string;
  readonly proof: Proof;
  readonly setup?: Setup;
  readonly what?: string;
  readonly rest?: ReadonlyArray<string>;
  readonly others?: ReadonlyArray<Button>;
};

const withRun = { rest: ["Saved", isOpen, noWayBack], others: [stop, undo] };

const finished = line("2 of 3 cards. Finished 00:00");

const withOlderRun = { rest: ["Saved", isOlder, noWayBack], others: olderButtons };

function refused({ server, words, proof, ...more }: Refused): Row {
  const { what = "week 20", setup = onceLive("move"), rest = ["Saved"], others = [] } = more;
  const says = `Not saved: ${what}. ${words}`;

  return {
    ...{ server, setup, proof, hears: [says], says: [says, ...rest] },
    buttons: [
      { name: "Drop it", then: rest },
      ...others.map(({ name, then }) => ({ name, then: [says, ...then] })),
    ],
  };
}

const again = (row: Row, ...then: ReadonlyArray<string>): Row => ({
  ...row,
  buttons: [{ name: "Send again", then }, ...(row.buttons ?? [])],
});

type Code = Exclude<Unsaved["code"], "too_many_unsaved">;

type Others = "not_kept" | "stop" | "undo" | "undo_too_large" | "restored" | "restored_stop";

export const unsaved: Record<Code | Others, Row> = {
  canvas_full: again(
    refused({
      server: refuses(RefusalReason.canvasFull),
      words: "The canvas is full. Remove something from it. Then send this one again.",
      proof: onlyClient,
    }),
    "Saving",
  ),
  missing: refused({
    server: refuses(RefusalReason.objectMissing),
    words: "Something that this changes is not on the canvas any more. Drop this change.",
    proof: room("refusals.test.ts", "leaves only after the journal has said that the claim holds"),
  }),
  too_large: refused({
    server: refuses(RefusalReason.objectTooLarge),
    words: "A node would become too large. Save less in this node. Then drop this change.",
    proof: onlyClient,
  }),
  invalid: refused({
    ...{ server: servers.cards, setup: onceLive("wrong"), what: "week 99" },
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
      words:
        "You may only look at this canvas. Ask somebody who runs it for more. Then send this one again.",
      proof: { gap: "No room refuses for a pass yet." },
    }),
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
    "Saving",
  ),
  other: again(
    refused({
      server: refuses(RefusalReason.unknownKind),
      words: "The server did not take this change. Load the page again. Then send it again.",
      proof: onlyClient,
    }),
    "Saving",
  ),
  unknown: again(
    refused({
      server: servers.forgets,
      words:
        "Nobody can tell any more if this was saved. Look at the canvas first. If you send it again, it may happen twice.",
      proof: onlyCore("a refusal that depended on an entry that was dropped and forgotten"),
    }),
    "Saving",
  ),
  never_sent: again(
    refused({
      ...{ server: servers.cards, setup: { closedTab: "change" } },
      words:
        "This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work.",
      proof: demo("demo.test.ts", "what a closed page could not send stays in sight"),
    }),
    "Saving",
  ),
  not_kept: again(
    refused({
      ...{ server: servers.cards, setup: { device: "tiny", ...onceLive("move") } },
      words: "This device could not keep the change. Send it again before you close the page.",
      rest: ["This browser has no room left for your changes"],
      proof: lab("leave.test.ts", "in Chromium, a really full disk refuses one edit"),
    }),
    ...[
      "Not saved: week 20. This device could not keep the change. Send it again before you close the page.",
      "This browser has no room left for your changes",
    ],
  ),
  stop: refused({
    ...{ server: refuses(RefusalReason.runMissing, openRun), setup: onceLive("stop") },
    ...{
      what: "the stop of an agent",
      words:
        "This page does not know that run. Wait until the canvas has loaded, and choose one of its runs.",
      ...withRun,
    },
    proof: onlyClient,
  }),
  undo: refused({
    ...{ server: refuses(RefusalReason.runTooOld, finishedRun), setup: onceLive("undo") },
    ...{
      what: "the undo of an agent's work",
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
      what: "the undo of an agent's work",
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
    "Saving",
    isOlder,
    noWayBack,
  ),
  restored_stop: refused({
    ...{ server: servers.restored, setup: { change: "stop", changesOnce: "offline" } },
    ...{
      what: "the stop of an agent",
      words:
        "The canvas was set back to an older version. This is not in it. Look at the runs that the canvas has now.",
      ...withOlderRun,
    },
    proof: onlyClient,
  }),
};

export const closedTabs: Record<"undo" | "stop" | "others", Row> = {
  undo: again(
    refused({
      ...withRun,
      ...{ server: servers.run, setup: { closedTab: "undo" } },
      ...{
        what: "the undo of an agent's work",
        words: "This was never sent, because its page was closed. Send it now, or drop it.",
      },
      proof: onlyClient,
    }),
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
