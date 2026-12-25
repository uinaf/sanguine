import type { Unsaved } from "@sanguine.build/client/inside";
import { RefusalReason } from "@sanguine.build/proto/v1";

import { demo, lab, type Proof, room, type Row } from "./row.ts";
import { openRun, refuses, type Server, servers } from "./script.ts";
import type { Setup } from "./shape.ts";

const onlyClient: Proof = {
  gap: "Only tests of the client get this answer, with a scripted server of their own.",
};

const onlyCore = (test: string): Proof => ({ gap: `Only the core is tested: "${test}".` });

const onceLive = (change: NonNullable<Setup["change"]>): Setup => ({ change, changesOnce: null });

type Refused = { server: Server; words: string; proof: Proof; setup?: Setup; what?: string };

const dropped = { name: "Drop it", losesFocus: "yes" } as const;

function refused({
  server,
  words,
  proof,
  what = "week 20",
  setup = onceLive("move"),
}: Refused): Row {
  const says = `Not saved: ${what}. ${words}`;

  return {
    ...{ server, setup, proof, hears: [says] },
    says: [says, "Saved"],
    buttons: [{ ...dropped, then: ["Saved"] }],
  };
}

const again = (row: Row, ...then: ReadonlyArray<string>): Row => ({
  ...row,
  buttons: [{ name: "Send again", then, losesFocus: "yes" }, ...(row.buttons ?? [])],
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
    words: "TODO",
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
  crashed: refused({
    server: refuses(RefusalReason.trapped),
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
        "Nobody knows if this was saved. Look at the canvas first. It may already be saved, and then sending it again saves it twice.",
      proof: onlyCore("a refusal that depended on an entry that was dropped and forgotten"),
    }),
    "TODO",
  ),
  never_sent: again(
    refused({
      ...{ server: servers.cards, setup: { device: "change" } },
      words:
        "This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work.",
      proof: demo("demo.test.ts", "what a closed page could not send stays in sight"),
    }),
    "Saving",
  ),
  not_kept: again(
    refused({
      ...{ server: servers.cards, setup: { device: "tiny", ...onceLive("move") } },
      words:
        "This device could not keep the change. Make room on this device, and send it again before you close the page.",
      proof: lab("leave.test.ts", "in Chromium, a really full disk refuses one edit"),
    }),
    "TODO",
  ),
  stop: refused({
    ...{ server: refuses(RefusalReason.runMissing, openRun), setup: onceLive("stop") },
    ...{ what: "the stop of an agent", words: "TODO" },
    proof: onlyClient,
  }),
  undo: refused({
    ...{ server: refuses(RefusalReason.fieldsOnly, openRun), setup: onceLive("undo") },
    ...{ what: "the undo of an agent's work", words: "TODO" },
    proof: onlyCore("nobody undoes a run that made an object"),
  }),
  undo_too_large: refused({
    ...{ server: refuses(RefusalReason.objectTooLarge, openRun), setup: onceLive("undo") },
    ...{ what: "the undo of an agent's work", words: "TODO" },
    proof: onlyCore("an undo that makes an object too large is refused"),
  }),
  restored: refused({
    ...{ server: servers.restored, setup: { change: "move", changesOnce: "offline" } },
    words: "TODO",
    proof: onlyClient,
  }),
  restored_stop: refused({
    ...{ server: servers.restored, setup: { change: "stop", changesOnce: "offline" } },
    ...{ what: "the stop of an agent", words: "TODO" },
    proof: onlyClient,
  }),
};

export const closedTabs: Record<"undo" | "stop" | "others", Row> = {
  undo: refused({
    ...{ server: servers.run, setup: { device: "undo" } },
    ...{ what: "the undo of an agent's work", words: "TODO" },
    proof: onlyClient,
  }),
  stop: { server: servers.run, setup: { device: "stop" }, says: ["TODO"], proof: onlyClient },
  others: {
    ...{ server: servers.cards, setup: { device: "others" }, says: ["Saved"], hears: [] },
    proof: lab("leave.test.ts", "who signs in after somebody else neither sees nor sends"),
  },
};
