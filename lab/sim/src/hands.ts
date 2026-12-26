import {
  decodeClientMessage,
  decodeServerMessage,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { type Books, type Edit, hex } from "./books.ts";
import { type Canvas, empty, type Met, metBy } from "./canvas.ts";
import type { Mail } from "./network.ts";
import type { People } from "./people.ts";
import type { Stage } from "./stage.ts";
import { nameOf, senderOf } from "./story.ts";

const pathOf = (canvas: Canvas, id: string): ReadonlyArray<string> => {
  const parent = canvas.cards.get(id)?.place.parent ?? "";

  return parent === "" ? [id] : [id, ...pathOf(canvas, parent)];
};

function meets(
  canvas: Canvas,
  { ids, parents }: Met,
  held: ReadonlyArray<string>,
): string | undefined {
  return held.find(
    (card) =>
      parents.some((parent) => pathOf(canvas, parent).includes(card)) ||
      ids.some(
        (id) =>
          canvas.cards.has(id) &&
          (pathOf(canvas, id).includes(card) || pathOf(canvas, card).includes(id)),
      ),
  );
}

const holdMs = 4000;

/** "held" has a message of its own, and it is an answer like any other. */
export const plainAnswer = (kind: ServerMessageKind): ServerMessageKind =>
  kind.case === "refusedHeld"
    ? {
        case: "answer",
        value: {
          clientId: kind.value.clientId,
          editNumber: kind.value.editNumber,
          outcome: { case: "refused", value: { reason: RefusalReason.held } },
        },
      }
    : kind;

type Hand = {
  readonly tab: number;
  readonly id: number;
  readonly cards: ReadonlyArray<string>;
  readonly isGranted: () => boolean;
  lost: { readonly by: "page" } | { readonly by: "server"; readonly fence: number } | undefined;
  before: ReadonlyArray<Edit> | undefined;
};

type Question = { readonly cards: ReadonlyArray<string>; asked: number; until: number };

type Grab = {
  readonly server: string;
  readonly line: string;
  readonly client: string;
  readonly tab: number;
  readonly number: number;
  readonly cards: ReadonlyArray<string>;
  from: number;
  isGranted: boolean;
  until: number;
  isOver: boolean;
  isCutOff: boolean;
  isInTime: boolean;
  after: ReadonlySet<number>;
  endedAt: number | undefined;
};

export type Refused = {
  readonly server: string;
  readonly since: number;
  /** How many entries the log had when it came. */
  readonly entries: number;
  readonly edit: Edit;
};

export type Hands = {
  readonly holds: (
    tab: number,
    id: number,
    cards: ReadonlyArray<string>,
    isGranted: () => boolean,
  ) => void;
  readonly letsGo: (tab: number, id: number) => void;
  readonly losesHolds: (tab: number, who: "tab" | "server") => void;
  readonly closes: (tab: number) => void;
  readonly claims: (server: string, fence: number) => void;
  readonly leavesPage: (mail: Omit<Mail, "server">) => void;
  readonly hears: (mail: Mail) => void;
  readonly arrives: (mail: Mail) => void;
  readonly left: (mail: Mail) => void;
  /** A server sends a new batch, and one of its edits can meet a hold. */
  readonly sends: (server: string) => void;
  /** Why nobody can have held one of these cards since the edit came, or undefined. */
  readonly lieAboutHold: (refused: Refused) => string | undefined;
  readonly look: () => void;
  /** Everything is well, and this page has asked for a while. */
  readonly mustHold: (tab: number, isGranted: boolean) => void;
};

export function watchHands(
  { fail, saw, now, story }: Stage,
  { entries, canvases, editsOf, placeOf }: Books,
  people: Pick<People, "editAt">,
): Hands {
  const hands = new Set<Hand>();
  const questions = new Map<number, Map<number, Question>>();
  const clientOf = new Map<string, string>();
  const ended = new Set<string>();
  const lineOf = new Map<number, string>();
  const undecided = new Map<string, Set<number>>();
  const cameAt = new Map<string, number>();
  const cameIn = new Map<string, number>();
  let grabs: Array<Grab> = [];
  const serverOf = new Map<string, string>();
  const fences = new Map<string, number>();
  let newest = 0;
  let seen = 0;

  const isDecided = (edit: Edit): boolean =>
    placeOf(edit) !== undefined ||
    edit.refusals.size > 0 ||
    !["asking", "waiting"].includes(edit.state);

  const openOf = (server: string, client: string): Set<number> =>
    undecided.get(`${server} ${client}`) ?? new Set();

  const untilOf = ({ tab, cards }: Hand): number =>
    Math.max(
      0,
      ...[...(questions.get(tab)?.values() ?? [])].flatMap((question) =>
        cards.every((card) => question.cards.includes(card)) ? [question.until] : [],
      ),
    );

  const waits = ({ tab, cards }: Hand): boolean =>
    grabs.some(
      (grab) =>
        grab.line === lineOf.get(tab) &&
        fences.get(grab.server) === newest &&
        grab.isOver &&
        grab.isInTime &&
        grab.endedAt === undefined &&
        cards.every((card) => grab.cards.includes(card)),
    );

  function counts(hand: Hand): boolean {
    if (hand.lost?.by === "page" || (hand.lost?.by === "server" && hand.lost.fence === newest)) {
      return false;
    }

    if (hand.before === undefined) {
      return hand.isGranted();
    }

    return hand.before.some((edit) => !isDecided(edit)) && (untilOf(hand) > now() || waits(hand));
  }

  function settle(): void {
    for (const grab of grabs) {
      if ((grab.isOver || grab.isCutOff) && grab.endedAt === undefined) {
        const open = openOf(grab.server, grab.client);

        const waits = [...grab.after].some((number) => {
          const edit = people.editAt(grab.tab, grab.client, number);

          return open.has(number) && (edit === undefined || placeOf(edit) === undefined);
        });

        if (!waits) {
          grab.endedAt = now();
        }
      }
    }
  }

  const endOf = ({ isOver, isCutOff, isGranted, endedAt, until }: Grab): number => {
    if (isOver) {
      return endedAt ?? Infinity;
    }

    if (isCutOff) {
      return Math.max(until, endedAt ?? Infinity);
    }

    return isGranted ? until : Infinity;
  };

  function release(isIts: (grab: Grab) => boolean): void {
    for (const grab of grabs) {
      if (!grab.isOver && isIts(grab)) {
        const wasOver = endOf(grab) < now();

        grab.isOver = true;
        grab.isInTime = grab.isGranted && !wasOver;
        grab.after = new Set(openOf(grab.server, grab.client));
        grab.endedAt = undefined;
        settle();

        if (wasOver && grab.endedAt !== undefined) {
          grab.endedAt = grab.until;
        }
      }
    }

    settle();
  }

  const couldHold = (since: number, before: number, met: Met): ReadonlyArray<Grab> => {
    settle();

    return grabs.filter(
      (grab) =>
        endOf(grab) >= since &&
        canvases.slice(before).some((canvas) => meets(canvas, met, grab.cards) !== undefined),
    );
  };

  return {
    holds: (tab, id, cards, isGranted) => {
      hands.add({ ...{ tab, id, cards, isGranted }, lost: undefined, before: undefined });
    },
    letsGo: (tab, id) => {
      for (const hand of hands) {
        if (hand.tab === tab && hand.id === id) {
          if (counts(hand)) {
            hand.before = editsOf(tab).filter((edit) => !isDecided(edit));
          } else {
            hands.delete(hand);
          }
        }
      }
    },
    losesHolds: (tab, who) => {
      const line = lineOf.get(tab);

      if (who === "tab") {
        questions.delete(tab);
      }

      for (const hand of hands) {
        if (hand.tab === tab) {
          hand.lost ??=
            who === "tab"
              ? { by: "page" }
              : { by: "server", fence: fences.get(serverOf.get(line ?? "") ?? "") ?? 0 };
        }
      }

      if (line !== undefined) {
        ended.add(line);

        for (const grab of grabs) {
          if (grab.line === line && !grab.isOver && !grab.isCutOff) {
            if (grab.isGranted && grab.until > now()) {
              saw("a connection ended with a hold");
            }

            grab.isCutOff = true;
            grab.after = new Set(openOf(grab.server, grab.client));
          }
        }

        settle();
      }
    },
    closes: (tab) => {
      questions.delete(tab);

      for (const hand of hands) {
        if (hand.tab === tab) {
          hands.delete(hand);
        }
      }
    },
    claims: (server, fence) => {
      newest = Math.max(newest, fence);
      fences.set(server, fence);

      grabs = grabs.filter((grab) => grab.server !== server);

      for (const key of undecided.keys()) {
        if (key.startsWith(`${server} `)) {
          undecided.delete(key);
        }
      }
    },
    leavesPage: ({ tab, client, bytes }) => {
      const message = decodeClientMessage(bytes);

      if (client !== 1 || !message.ok || message.value.kind.case !== "hold") {
        return;
      }

      const { grab: number, objectIds, over } = message.value.kind.value;
      const mine = questions.get(tab) ?? new Map<number, Question>();
      const known = mine.get(number);

      questions.set(tab, mine);

      if (!over) {
        mine.set(number, {
          ...{ cards: known?.cards ?? [...objectIds], asked: now() },
          until: known?.until ?? 0,
        });
      }
    },
    hears: ({ tab, client, bytes }) => {
      const message = decodeServerMessage(bytes);

      if (client !== 1 || !message.ok || message.value.kind.case !== "holdGranted") {
        return;
      }

      const { grab: number, lifeMs } = message.value.kind.value;
      const question = questions.get(tab)?.get(number);

      if (question === undefined) {
        return;
      }

      question.until = Math.max(question.until, question.asked + lifeMs);

      for (const hand of hands) {
        if (hand.tab === tab && hand.before === undefined) {
          hand.lost = undefined;
        }
      }
    },
    arrives: ({ tab, client, line, server, bytes }) => {
      const message = decodeClientMessage(bytes);

      if (client !== 1 || !message.ok) {
        return;
      }

      const { kind } = message.value;

      lineOf.set(tab, line);
      serverOf.set(line, server);

      if (kind.case === "edit") {
        const { clientId, number, digest } = kind.value;
        const key = `${server} ${clientId}`;

        undecided.set(key, openOf(server, clientId).add(number));
        cameAt.set(hex(digest), cameAt.get(hex(digest)) ?? now());
        cameIn.set(hex(digest), cameIn.get(hex(digest)) ?? entries.length);
      } else if (kind.case === "hold") {
        const { grab: number, objectIds, over } = kind.value;
        const known = grabs.find((grab) => grab.line === line && grab.number === number);

        if (over) {
          release((grab) => grab === known);
        } else if (known === undefined) {
          grabs.push({
            ...{ server, line, client: clientOf.get(line) ?? "", tab, number },
            ...{ cards: [...objectIds], from: now(), until: 0 },
            ...{
              isGranted: false,
              isOver: false,
              isInTime: false,
              isCutOff: ended.has(line),
              after: new Set(),
              endedAt: undefined,
            },
          });
        } else if (known.until > now()) {
          known.until = now() + holdMs;
        } else {
          known.isGranted = false;
          known.from = now();
        }
      }
    },
    left: ({ tab, client, line, server, bytes }) => {
      const message = decodeServerMessage(bytes);

      if (client !== 1 || !message.ok) {
        return;
      }

      const { kind } = message.value;

      if (kind.case === "welcome") {
        clientOf.set(line, kind.value.clientId);
      } else if (kind.case === "answer" || kind.case === "refusedHeld") {
        const { clientId, editNumber } = kind.value;

        openOf(server, clientId).delete(editNumber);
        settle();

        const named = kind.case === "refusedHeld" ? kind.value.held : [];

        const wrong = named.find(
          ({ objectId, holder, leftMs }) =>
            leftMs > holdMs ||
            !grabs.some(
              (grab) =>
                grab.server === server &&
                grab.cards.includes(objectId) &&
                senderOf(story, grab.tab).id === holder.id,
            ),
        );

        if (named.length > 0) {
          saw("refused with the names of who holds");
        }

        if (wrong !== undefined) {
          fail(
            "refused for no hold",
            `${nameOf(tab)} is told that ${wrong.holder.id} holds ${wrong.objectId} for ${wrong.leftMs} ms`,
            { tab, about: `number ${editNumber}` },
          );
        }
      } else if (kind.case === "holdGranted") {
        const { grab: number, lifeMs } = kind.value;
        const grab = grabs.find((each) => each.line === line && each.number === number);

        saw("hold granted");

        const isAgent = senderOf(story, tab).agent !== undefined;

        if (grab === undefined || grab.isOver || isAgent || lifeMs > holdMs) {
          fail(
            "granted what nobody asked for",
            `${server} grants grab ${number} of ${nameOf(tab)} for ${lifeMs} ms, and ${grab === undefined ? "nobody asked for it" : grab.isOver ? "it is over" : isAgent ? "an agent gets none" : "no hold is that long"}`,
            { tab, about: `grab ${number}` },
          );
        }

        if (grab !== undefined && !grab.isOver) {
          grab.isGranted = true;
          grab.until = now() + holdMs;
        }
      }
    },
    sends: (server) => {
      const late = grabs.find(
        (grab) =>
          grab.server === server &&
          !grab.isGranted &&
          !grab.isOver &&
          !grab.isCutOff &&
          senderOf(story, grab.tab).agent === undefined &&
          grab.from < now(),
      );

      if (late !== undefined) {
        fail(
          "a hold waited too long",
          `${server} begins with a new change of an agent or an undo, and ${nameOf(late.tab)} has waited for ${late.cards.join(" and ")} since ${late.from} ms`,
          { tab: late.tab, about: `grab ${late.number}` },
        );
      }
    },
    lieAboutHold: ({ server, since, entries: before, edit }) => {
      const could = couldHold(since, before, metBy(edit.task.changes)).filter(
        (grab) => grab.server === server,
      );

      if (could.length === 0) {
        return "nobody has held anything that it touches since it came";
      }

      if (could.every(({ isOver }) => isOver)) {
        saw("refused for a hold that waited for an edit");
      }

      return undefined;
    },
    look: () => {
      settle();

      for (const { entry } of entries.slice(seen)) {
        seen += 1;

        const isUndo = entry.heldBack !== undefined;

        if (!entry.isByAgent && !isUndo) {
          continue;
        }

        for (const hand of hands) {
          const card = meets(canvases[seen - 1] ?? empty, entry.met, hand.cards);

          if (card !== undefined && counts(hand)) {
            fail(
              "changed a card in a hand",
              `entry ${seen} by ${entry.author} ${isUndo ? "undoes work on" : "changes"} ${card}, and ${nameOf(hand.tab)} ${hand.before === undefined ? "holds it" : "has just let it go, with an edit on its way"}`,
              { tab: hand.tab, about: card },
            );
          }
        }

        if (entry.heldBack !== undefined && entry.heldBack.size > 0) {
          const since = cameAt.get(hex(entry.digest)) ?? 0;

          saw("undo left a held card");

          for (const card of entry.heldBack) {
            const before = cameIn.get(hex(entry.digest)) ?? 0;

            if (couldHold(since, before, { ids: [card], parents: [] }).length === 0) {
              fail(
                "refused for no hold",
                `entry ${seen} leaves ${card} as held, and nobody has held it since the undo came`,
                { about: card },
              );
            }
          }
        }
      }

      for (const hand of hands) {
        if (hand.before === undefined) {
          saw(counts(hand) ? "looked at a held card" : "looked at a hand without a hold");
        } else if (!counts(hand)) {
          hands.delete(hand);
        }
      }
    },
    mustHold: (tab, isGranted) => {
      if (isGranted) {
        saw("got a hold after the bad day");
      } else {
        fail(
          "a hold waited too long",
          `everything is well, and ${nameOf(tab)} still waits for a card`,
          { tab, about: "after the bad day" },
        );
      }
    },
  };
}
