import type { Picture } from "@sanguine.build/client";
import type { RefusalReason } from "@sanguine.build/proto/v1";
import type { Rooms } from "@sanguine.build/room";

import type { Said } from "./books.ts";
import {
  acts,
  claimTroubles,
  cuts,
  effects,
  moments,
  pageMoments,
  questionTroubles,
  listTroubles,
  snapshotMoments,
  snapshotTroubles,
  runActs,
  strikesAt,
  tampers,
  troubles,
} from "./story.ts";
import { damages } from "./snapshots.ts";

type Case = "often" | "rare" | { readonly never: string };

type Cases<Name extends string> = Readonly<Record<Name, Case>>;

const allOf = (names: ReadonlyArray<string>, each: Case): Cases<string> =>
  Object.fromEntries(names.map((name) => [name, each]));

const allOften = (names: ReadonlyArray<string>): Cases<string> => allOf(names, "often");

const connections: Cases<Picture["connection"]> = {
  offline: "often",
  hello: "often",
  live: "often",
};

const nobodyCanTell = {
  never: "it needs a deleted start of the log. The tests of the page and of the room have one",
} as const;

const edits: Cases<Said["state"] | "not taken" | "not kept"> = {
  ...{ keeping: "often", kept: "often", sent: "often", saved: "often", refused: "often" },
  ...{ unknown: nobodyCanTell, left: "often", "not taken": "often", "not kept": "often" },
};

const choices: Cases<string> = {
  ...allOften(
    ["refused", "left", "not taken"].flatMap((state) => [
      `person sent again: ${state}`,
      `person dropped: ${state}`,
    ]),
  ),
  ...allOf(["person sent again: unknown", "person dropped: unknown"], nobodyCanTell),
  "the same edit sent again": "often",
  "retry waits for the original edit lookup": "rare",
  "a changed retry lost its connection before its turn": "rare",
  ...allOften([
    "person saw: saved",
    "person sent again after someone else changed the card",
    "person dropped after someone else changed the card",
  ]),
};

const rooms: Cases<ReturnType<Rooms["state"]> | "down"> = {
  ...{ closed: "often", serving: "often", waiting: "often", unsure: "often", down: "often" },
  "stepped down": { never: "it needs a second server that lives" },
};

const refusals: Cases<Exclude<keyof typeof RefusalReason, "unspecified">> = {
  ...{ noChanges: "often", objectDeleted: "often", objectExists: "often", objectMissing: "often" },
  ...{ fieldTwice: "often", trapped: "often", tooLarge: "often" },
  numberReused: "often",
  unavailable: { never: "the server sends the same batch again" },
  canvasFull: { never: "a story has five cards. The tests of the core fill a canvas" },
  objectTooLarge: { never: "a story has small cards. The tests of the core have large ones" },
  editTooLarge: { never: "a story has small edits. The tests of the core have large ones" },
  changed: "often",
  held: "often",
  runEnded: "often",
  runMissing: { never: "a page asks only for a run that it shows. The tests of the core do" },
  fieldsOnly: { never: "the core undoes everything" },
  ...{
    runFull: { never: "a story has few edits. The tests of the core fill a run" },
    runTooOld: { never: "a story has few runs. The tests of the core have 1,000" },
  },
  otherContent: {
    never: "no page gives the id of an edit to another one. The tests of the room do",
  },
  placeAboveHead: {
    never: "no page names a position that it has not read. The tests of the room do",
  },
  ...{
    notAllowed: { never: "the simulator uses trusted connections without passes" },
    startNeedsNewPass: { never: "the core does not track pass positions yet (#47)" },
  },
  ...{ parentDeleted: "often", parentMissing: "often", wouldLoop: "often" },
  ...{ moved: "often", hasChildren: "often" },
  tooDeep: { never: "a story has few objects. The tests of the core fill 64 levels" },
  unknownKind: { never: "the page and the server have the same version" },
};

const answers: Cases<string> = {
  ...allOften(["answer: stored", "answer: unknown", "answer: throws"]),
  ...allOften(["answer: failed unavailable", "answer: failed too_large"]),
  ...allOften(["answer late: stored", "answer late: conflict"]),
  ...allOften(["answer lost: stored", "answer lost: unknown"]),
  ...allOften(["batch of a dead server: stored", "batch of a dead server: fenced"]),
  ...allOften(["journal said stored", "journal said conflict", "journal said fenced"]),
  ...{ "answer late: fenced": "rare", "answer lost: fenced": "rare" },
  "answer: fenced": "often",
  "answer: conflict": { never: "it needs a second server that lives" },
  ...allOften(["question: held", "claim: claimed", "claim: held", "extend: held", "extend: busy"]),
};

const others: Cases<string> = {
  ...{ "refused for a hold that waited for an edit": "rare", "undo left a held card": "rare" },
  ...{ "undo left a card held only by the allowance": "rare" },
  "undo has to wait: no connection": "rare",
  "a dismissed note is still on the device": "often",
  ...allOf(
    listTroubles.map((how) => `journal: ${how}`),
    "rare",
  ),
  ...allOften([
    ...[
      "batch sent again",
      ...["journal out of reach", "server says later"],
      "edit of a large group tried alone",
      "connection refused",
      "stranger",
      "slow reader",
      "page says that it gets no core",
      ...["answer saved", "answer forgotten"],
    ],
    ...[
      "two rooms open in one server",
      "room ended beside another",
      "server closed with two rooms",
    ],
    "author stored from two devices",
    ...runActs.map((how) => `asked to ${how} a run`),
    ...["agent crashed after its start", "no run to change"],
    ...["answer undone", "done by somebody else", "a second click on a run"],
    "undo has to wait: saving first",
    "refused again on one connection",
    ...[
      "hold granted",
      "let go of a granted hold",
      "let go without a grant",
      "looked at a held card",
    ],
    ...["a connection ended with a hold", "page died with a card in the hand"],
    ...["clock of a page too slow", "message stalled up", "message stalled down"],
    ...["refused with the names of who holds", "got a hold after the bad day"],
    "refused before an edit that waited for a look",
    "refused before an edit that waited for holds",
    "stored after an undo, because an older server had refused it",
    ...["message of a silent server", "page left with a silent server"],
    ...["a canvas was given back", "a server stood still"],
    "a canvas that nobody used left the memory",
    "a planned stop with a save on its way",
    ...["page sent away, no answer to knows", "page sent away, no answer to remember"],
    ...[
      "server died after it closed",
      "tab closed for good",
      "tab closed for good with open edits",
    ],
    ...["device went back", "device went back to older numbers"],
    ...["closed tab taken over", "core of a closed tab stopped", "closed tab starts over"],
    ...["server vanished", "server refused after its death", "server says reconnect"],
    ...["page crashed", "page closed", "page starts over", "page left with a dead connection"],
    ...["first message double up", "first message double down"],
    ...["device full", "device stays full", "device slow", "core of a page stopped"],
    ...["core stopped by a group", "core stopped by an edit", "core stopped by chance"],
    "removal stored",
  ]),
  ...allOf(["removal not yet", "removal out here only"], "rare"),
};

const snapshots: Cases<string> = {
  ...allOften([
    ...["a canvas opens from a snapshot", "older entries come from the journal"],
    "a room reads what it no longer keeps",
    "a canvas can only be read",
    "canvas not opened, the journal gave no answer",
    ...["snapshot begun: done", "snapshot part written: done", "snapshot published: done"],
    ...["snapshot checked: done", "snapshot removed, replaced: done"],
    ...["snapshot removed, damaged: done", "old part deleted: deleted"],
    ...["core stopped at a snapshot", "damaged snapshot reported"],
    ...["one snapshot damaged", "all snapshots damaged"],
    ...damages.map((how) => `snapshot damaged: ${how}`),
    ...snapshotMoments.map((when) => `killed ${when}`),
    ...snapshotMoments.map((when) => `stopped ${when}`),
  ]),
  "snapshot found wrong: done": { never: "the core gives what its log gives" },
};

const writes = pageMoments.filter((when) => when !== "at a new core");

const pairs = [
  ...pageMoments.flatMap((when) => strikesAt[when].map((how) => `${how} ${when}`)),
  ...writes.flatMap((when) => effects.map((effect) => `${when} that ${effect}`)),
];

const triples = writes.flatMap((when) =>
  strikesAt[when].flatMap((how) => effects.map((effect) => `${how} ${when} that ${effect}`)),
);

const onPages = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
  names.flatMap((name) => [`page: ${name}`, `live again after: ${name}`]);

const named = (group: string, cases: Cases<string>): Cases<string> =>
  Object.fromEntries(Object.entries(cases).map(([name, each]) => [`${group} ${name}`, each]));

const oneServer: Cases<string> = {
  ...named("connection", connections),
  ...named("edit", edits),
  ...named("room", rooms),
  ...named("refused", refusals),
  ...allOften(acts.map((act) => `asked to ${act}`)),
  ...allOften(cuts.map((how) => `cut ${how}`)),
  ...allOften(tampers.flatMap((how) => [`message ${how} up`, `message ${how} down`])),
  ...allOften(moments.map((when) => `killed ${when}`)),
  ...allOften(
    [...troubles, ...questionTroubles, ...snapshotTroubles, ...claimTroubles].map(
      (how) => `journal: ${how}`,
    ),
  ),
  ...allOften(moments.map((when) => `stopped ${when}`)),
  ...allOf(onPages(pairs), "often"),
  ...allOf(onPages(triples), "rare"),
  ...answers,
  ...choices,
  ...snapshots,
  ...others,
};

/** From here on, a run is long. */
export const longRun = 20_000;

const needed = (each: Case, stories: number) =>
  each === "often" || (each === "rare" && stories >= longRun);

export function requiredCases(stories: number) {
  return Object.entries(oneServer).flatMap(([name, each]) => (needed(each, stories) ? [name] : []));
}

/** What a run of one server did not do and must do, or did and cannot do. */
export function findGaps(
  counts: ReadonlyMap<string, number>,
  stories: number,
  partial = false,
): Array<string> {
  return Object.entries(oneServer).flatMap(([name, each]) => {
    const count = counts.get(name) ?? 0;

    if (needed(each, stories)) {
      return !partial && count === 0 ? [`never occurred: ${name}`] : [];
    }

    return each !== "often" && each !== "rare" && count > 0
      ? [`occurred ${count} times: ${name}. The list says that it cannot, because ${each.never}`]
      : [];
  });
}
