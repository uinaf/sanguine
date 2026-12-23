import type { EditState, Picture } from "@sanguine.build/client";
import type { RefusalReason } from "@sanguine.build/proto/v1";
import type { Rooms } from "@sanguine.build/room";

import { acts, cuts, moments, pageMoments, strikesAt, tampers, troubles } from "./story.ts";

/** `rare` cases must occur in a long run. A case that never occurs needs a reason. */
type Case = "often" | "rare" | { readonly never: string };

type Cases<Name extends string> = Readonly<Record<Name, Case>>;

const allOften = (names: ReadonlyArray<string>): Cases<string> =>
  Object.fromEntries(names.map((name) => [name, "often"]));

const connections: Cases<Picture["connection"]> = { offline: "often", hello: "often", live: "often" };

const edits: Cases<EditState | "not taken"> = {
  ...{ open: "often", sent: "often", saved: "often", refused: "often", "not taken": "often" },
  unknown: { never: "nothing restores a canvas or forgets a client yet (E10 to E12)" },
  "not sent": { never: "nothing restores a canvas or forgets a client yet (E10 to E12)" },
};

const rooms: Cases<ReturnType<Rooms["state"]> | "down"> = {
  ...{ closed: "often", serving: "often", waiting: "often", unsure: "often", down: "often" },
  "stepped down": { never: "it needs a second server that lives (#38)" },
};

const refusals: Cases<Exclude<keyof typeof RefusalReason, "unspecified">> = {
  ...{ noChanges: "often", objectDeleted: "often", objectExists: "often", objectMissing: "often" },
  ...{ fieldTwice: "often", trapped: "often", unavailable: "often", tooLarge: "often" },
  numberReused: { never: "no tab has the client id of another one" },
  canvasFull: { never: "a story has five cards. The tests of the core fill a canvas" },
  objectTooLarge: { never: "a story has small cards. The tests of the core have large ones" },
  editTooLarge: { never: "a story has small edits. The tests of the core have large ones" },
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
  "answer: fenced": { never: "it needs a second server that lives (#38)" },
  "answer: conflict": { never: "it needs a second server that lives (#38)" },
};

const others: Cases<string> = allOften([
  ...["batch sent again", "connection refused", "stranger", "slow reader", "answer saved"],
  ...["server vanished", "server refused after its death", "server says reconnect"],
  ...["page crashed", "page closed", "page starts over", "page left with a dead connection"],
  ...["device full", "device slow", "core of a page stopped"],
  ...["core stopped by a group", "core stopped by an edit", "core stopped by chance"],
]);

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
  ...allOften(troubles.map((how) => `journal: ${how}`)),
  ...allOften(pageMoments.flatMap((when) => strikesAt[when].map((how) => `page: ${how} ${when}`))),
  ...answers,
  ...others,
};

/** From here on, a run is long. */
export const longRun = 20_000;

/** What a run of one server did not do and must do, or did and cannot do. */
export function findGaps(counts: ReadonlyMap<string, number>, stories: number): Array<string> {
  return Object.entries(oneServer).flatMap(([name, each]) => {
    const count = counts.get(name) ?? 0;

    if (each === "often" || (each === "rare" && stories >= longRun)) {
      return count === 0 ? [`never occurred: ${name}`] : [];
    }

    return each !== "rare" && count > 0
      ? [`occurred ${count} times: ${name}. The list says that it cannot, because ${each.never}`]
      : [];
  });
}
