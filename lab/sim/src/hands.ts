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
      parents.some((parent) => canvas.cards.has(parent) && pathOf(canvas, parent).includes(card)) ||
      ids.some(
        (id) =>
          canvas.cards.has(id) &&
          (pathOf(canvas, id).includes(card) || pathOf(canvas, card).includes(id)),
      ),
  );
}

const holdMs = 4000;
const marginMs = 250;
const claimMs = 5000;

const waitsAfterCutMs = 10_000;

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
  group: number;
  isDue: boolean;
  grantedAt: number;
  wasBehind: boolean;
  until: number;
  isOver: boolean;
  cutAt: number | undefined;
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

type Numbered = { readonly clientId: string; readonly number: number };

type Opening = { readonly ids: ReadonlyArray<string>; readonly before: number };

export type Hands = {
  readonly settledRefusal: (server: string, edit: Numbered) => void;
  readonly openedGroup: (
    server: string,
    edits: ReadonlyArray<Numbered>,
    ids: ReadonlyArray<string>,
  ) => void;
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
  /** A server sends a new batch. `canMeet` when one of its edits can meet a hold. */
  readonly sends: (server: string, canMeet: boolean) => void;
  /** The server heard how its batch ended. `tookMs` is the time since it sent it. */
  readonly settled: (server: string, isStored: boolean, tookMs: number) => void;
  /** An entry as this server sends it. */
  readonly tries: (
    server: string,
    edit: Numbered & { readonly digest: Uint8Array },
    bytes: Uint8Array,
  ) => void;
  /** The ids that the room held when the core decided this stored entry. */
  readonly heldFor: (bytes: Uint8Array) => ReadonlySet<string> | undefined;
  /** A core stopped on these edits. A single one blocks its client for a minute (R3). */
  readonly coreStops: (server: string, digests: ReadonlyArray<Uint8Array>) => void;
  /** Why nobody can have held one of these cards since the edit came, or undefined. */
  readonly lieAboutHold: (refused: Refused) => string | undefined;
  /** Whether somebody held a card in its way for all the time since the edit came. */
  readonly isSurelyHeld: (refused: Refused) => boolean;
  readonly look: () => void;
  /** Everything is well, and this page has asked for a while. */
  readonly mustHold: (tab: number, isGranted: boolean) => void;
};

export function watchHands(
  { fail, saw, now, story }: Stage,
  { edits, entries, canvases, editsOf, placeOf }: Books,
  people: Pick<People, "editAt">,
): Hands {
  const hands = new Set<Hand>();
  const questions = new Map<number, Map<number, Question>>();
  const clientOf = new Map<string, string>();
  const ended = new Set<string>();
  const lineOf = new Map<number, string>();
  const undecided = new Map<string, Set<number>>();
  const cameAt = new Map<string, number>();
  const cameAs = new Map<string, { at: number; before: number; met: Met }>();
  const opened = new Map<string, Opening>();
  const settledRefusals = new Set<string>();

  const triedBy = new Map<
    string,
    Array<{ server: string; bytes: Uint8Array; opening: Opening | undefined }>
  >();

  const heldByBytes = new Map<string, ReadonlyArray<string>>();
  const blockedUntil = new Map<string, number>();
  const skipped = new Set<Edit>();

  const groups = new Map<string, { number: number; at: number; isOpen: boolean }>();
  const marks = new Map<string, ReadonlyArray<string>>();
  const cameIn = new Map<string, number>();
  let grabs: Array<Grab> = [];
  const serverOf = new Map<string, string>();
  const fences = new Map<string, number>();
  let newest = 0;
  let seen = 0;

  const isStored = (edit: Edit): boolean => (placeOf(edit) ?? Infinity) <= seen;

  const isDecided = (edit: Edit): boolean =>
    isStored(edit) || edit.refusals.size > 0 || !["asking", "waiting"].includes(edit.state);

  const isBehind = (line: string): boolean => (marks.get(line)?.length ?? 0) > 0;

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

    return (
      hand.before.some((edit) => !isDecided(edit) && !skipped.has(edit)) &&
      (untilOf(hand) > now() || waits(hand))
    );
  }

  function settle(): void {
    for (const grab of grabs) {
      if ((grab.isOver || grab.cutAt !== undefined) && grab.endedAt === undefined) {
        const open = openOf(grab.server, grab.client);

        const waits = [...grab.after].some((number) => {
          const edit = people.editAt(grab.tab, grab.client, number);

          return open.has(number) && (edit === undefined || !isStored(edit));
        });

        if (!waits) {
          grab.endedAt = now();
        }
      }
    }
  }

  const endOf = ({ isOver, cutAt, isGranted, endedAt, until, line }: Grab): number => {
    if (isOver) {
      return endedAt ?? Infinity;
    }

    if (cutAt !== undefined) {
      return isGranted ? Math.max(until, endedAt ?? Infinity) : until;
    }

    return isGranted || !isBehind(line) ? until : Infinity;
  };

  function release(isIts: (grab: Grab) => boolean): void {
    for (const grab of grabs) {
      if (!grab.isOver && isIts(grab)) {
        const wasOver = endOf(grab) < now();

        grab.isOver = true;
        grab.wasBehind = !grab.isGranted && isBehind(grab.line);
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

  const couldHold = (
    server: string,
    since: number,
    before: number,
    met: Met,
  ): ReadonlyArray<Grab> => {
    settle();

    return grabs.filter(
      (grab) =>
        grab.server === server &&
        endOf(grab) >= since &&
        canvases.slice(before).some((canvas) => meets(canvas, met, grab.cards) !== undefined),
    );
  };

  return {
    settledRefusal: (server, { clientId, number }) => {
      settledRefusals.add(`${fences.get(server)} ${server} ${clientId} ${number}`);
    },
    openedGroup: (server, edits, ids) => {
      const opening = { ids, before: entries.length };

      for (const { clientId, number } of edits) {
        const key = `${fences.get(server)} ${server} ${clientId} ${number}`;

        if (!settledRefusals.has(key)) {
          opened.set(key, opening);
        }
      }
    },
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
          if (grab.line === line && !grab.isOver && grab.cutAt === undefined) {
            if (grab.isGranted && grab.until > now()) {
              saw("a connection ended with a hold");
            }

            grab.cutAt = now();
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
      groups.delete(server);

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
    hears: ({ tab, client, line, bytes }) => {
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

      if (ended.has(line)) {
        return;
      }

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
        const edit = people.editAt(tab, clientId, number);
        const until = blockedUntil.get(key);

        if (edit !== undefined && until !== undefined && until > now()) {
          skipped.add(edit);
        }

        undecided.set(key, openOf(server, clientId).add(number));
        const at = `${server} ${hex(digest)}`;

        cameAt.set(at, cameAt.get(at) ?? now());
        cameIn.set(at, cameIn.get(at) ?? entries.length);
        const name = `${fences.get(server)} ${key} ${number}`;

        if (!cameAs.has(name)) {
          cameAs.set(name, { at: now(), before: entries.length, met: metBy(kind.value.changes) });
        }
      } else if (kind.case === "mark") {
        const waiting = marks.get(line) ?? [];

        marks.set(line, waiting.slice(waiting.indexOf(hex(kind.value.bytes)) + 1));
      } else if (kind.case === "hold") {
        const { grab: number, objectIds, over } = kind.value;
        const group = groups.get(server)?.number ?? 0;
        const known = grabs.find((grab) => grab.line === line && grab.number === number);

        if (over) {
          release((grab) => grab === known);
        } else if (known === undefined) {
          grabs.push({
            ...{ server, line, client: clientOf.get(line) ?? "", tab, number },
            ...{ cards: [...objectIds], from: now(), until: 0 },
            ...{
              isGranted: false,
              group,
              isDue: false,
              grantedAt: 0,
              wasBehind: false,
              isOver: false,
              isInTime: false,
              cutAt: ended.has(line) ? now() : undefined,
              after: new Set(),
              endedAt: undefined,
            },
          });
        } else if (known.until > now()) {
          known.until = now() + holdMs;
        } else {
          known.isGranted = false;
          known.group = group;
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

        const key = `${fences.get(server)} ${server} ${clientId} ${editNumber}`;
        const arrival = cameAs.get(key);
        const opening = opened.get(key);

        const named = kind.case === "refusedHeld" ? kind.value.held : [];

        const wrong = named.find(
          ({ objectId, holder, leftMs }) =>
            leftMs > holdMs ||
            (opening !== undefined && !opening.ids.includes(objectId)) ||
            arrival === undefined ||
            !canvases
              .slice(opening?.before ?? arrival.before)
              .some((canvas) => meets(canvas, arrival.met, [objectId]) !== undefined) ||
            !grabs.some(
              (grab) =>
                grab.server === server &&
                endOf(grab) >= arrival.at &&
                grab.cards.includes(objectId) &&
                senderOf(story, grab.tab).id === holder.id,
            ),
        );

        openOf(server, clientId).delete(editNumber);
        settle();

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
      } else if (kind.case === "mark") {
        marks.set(line, [...(marks.get(line) ?? []), hex(kind.value.bytes)]);
      } else if (kind.case === "holdGranted") {
        const { grab: number, lifeMs } = kind.value;
        const grab = grabs.find((each) => each.line === line && each.number === number);

        saw("hold granted");

        const isAgent = senderOf(story, tab).agent !== undefined;

        const group = groups.get(server);

        const why =
          grab === undefined
            ? "nobody asked for it"
            : grab.isOver && !grab.wasBehind
              ? "it is over"
              : isAgent
                ? "an agent gets none"
                : lifeMs > holdMs - marginMs
                  ? "no page may count that long (H6)"
                  : !grab.isGranted && group?.isOpen === true && grab.group === group.number
                    ? "a change of an agent or an undo was open since before it asked (H2)"
                    : undefined;

        if (why !== undefined) {
          fail(
            "granted what nobody asked for",
            `${server} grants grab ${number} of ${nameOf(tab)} for ${lifeMs} ms, and ${why}`,
            { tab, about: `grab ${number}` },
          );
        }

        if (grab !== undefined && !grab.isOver) {
          grab.grantedAt = grab.isGranted ? grab.grantedAt : now();
          grab.isGranted = true;
          grab.isDue = false;
          grab.until = now() + holdMs;
        }
      }
    },
    sends: (server, canMeet) => {
      const number = (groups.get(server)?.number ?? 0) + 1;

      groups.set(server, { number, at: now(), isOpen: canMeet });

      const late = grabs.find(
        (grab) =>
          canMeet &&
          grab.server === server &&
          grab.isDue &&
          !grab.isGranted &&
          !grab.isOver &&
          grab.cutAt === undefined &&
          !isBehind(grab.line) &&
          senderOf(story, grab.tab).agent === undefined,
      );

      if (late !== undefined) {
        fail(
          "a hold waited too long",
          `${server} begins with a new change of an agent or an undo, and ${nameOf(late.tab)} has waited for ${late.cards.join(" and ")} since ${late.from} ms`,
          { tab: late.tab, about: `grab ${late.number}` },
        );
      }
    },
    settled: (server, isStored, tookMs) => {
      const group = groups.get(server);

      if (group === undefined) {
        return;
      }

      group.isOpen = false;

      for (const grab of grabs) {
        if (grab.server === server && isStored) {
          grab.isDue ||= !grab.isGranted && grab.from < now() && tookMs < claimMs - holdMs;

          if (grab.cutAt !== undefined && group.at - grab.cutAt > waitsAfterCutMs) {
            grab.endedAt ??= now();
          }
        }
      }
    },
    tries: (server, { clientId, number, digest }, bytes) => {
      const opening = opened.get(`${fences.get(server)} ${server} ${clientId} ${number}`);
      triedBy.set(hex(digest), [...(triedBy.get(hex(digest)) ?? []), { server, bytes, opening }]);

      if (opening !== undefined) {
        heldByBytes.set(Buffer.from(bytes).toString("hex"), opening.ids);
      }
    },
    heldFor: (bytes) => {
      const ids = heldByBytes.get(Buffer.from(bytes).toString("hex"));

      return ids === undefined ? undefined : new Set(ids);
    },
    coreStops: (server, digests) => {
      const [only, ...others] = digests;

      if (only === undefined || others.length > 0) {
        return;
      }

      const digest = hex(only);

      for (const edit of edits.values()) {
        if (edit.digest === digest) {
          blockedUntil.set(`${server} ${edit.client}`, now() + 60_000);
        }
      }
    },
    isSurelyHeld: ({ server, since, entries: before, edit }) => {
      const opening = opened.get(`${fences.get(server)} ${server} ${edit.client} ${edit.number}`);

      if (
        opening &&
        canvases
          .slice(opening.before)
          .every((canvas) => meets(canvas, metBy(edit.task.changes), opening.ids) !== undefined)
      ) {
        return true;
      }

      return grabs.some(
        (grab) =>
          grab.server === server &&
          grab.isGranted &&
          !grab.isOver &&
          grab.cutAt === undefined &&
          grab.grantedAt < since &&
          grab.until > now() &&
          canvases
            .slice(before)
            .every((canvas) => meets(canvas, metBy(edit.task.changes), grab.cards) !== undefined),
      );
    },
    lieAboutHold: ({ server, since, entries: before, edit }) => {
      const opening = opened.get(`${fences.get(server)} ${server} ${edit.client} ${edit.number}`);

      if (
        opening &&
        !canvases
          .slice(opening.before)
          .some((canvas) => meets(canvas, metBy(edit.task.changes), opening.ids) !== undefined)
      ) {
        return "nothing it touched was held when the group opened";
      }

      const could = couldHold(server, since, before, metBy(edit.task.changes));

      if (could.length === 0) {
        return "nobody has held anything that it touches since it came";
      }

      if (could.every(({ isOver }) => isOver)) {
        saw("refused for a hold that waited for an edit");
      }

      return undefined;
    },
    look: () => {
      for (; seen < entries.length; seen += 1) {
        const saved = entries[seen];

        if (saved === undefined) {
          continue;
        }

        const { entry, bytes } = saved;
        const canvas = canvases[seen] ?? empty;

        const isUndo = entry.heldBack !== undefined;

        if (!entry.isByAgent && !isUndo) {
          continue;
        }

        const attempts = (triedBy.get(hex(entry.digest)) ?? []).filter(
          (each) => hex(each.bytes) === hex(bytes),
        );

        if (
          attempts.length > 0 &&
          attempts.every(
            ({ opening }) => opening && meets(canvas, entry.met, opening.ids) !== undefined,
          )
        ) {
          fail(
            "changed a card in a hand",
            `entry ${seen + 1} changes a card held when the group opened`,
          );
        }

        for (const hand of hands) {
          const card = meets(canvas, entry.met, hand.cards);

          if (card !== undefined && counts(hand)) {
            fail(
              "changed a card in a hand",
              `entry ${seen + 1} by ${entry.author} ${isUndo ? "undoes work on" : "changes"} ${card}, and ${nameOf(hand.tab)} ${hand.before === undefined ? "holds it" : "has just let it go, with an edit on its way"}`,
              { tab: hand.tab, about: card },
            );
          }
        }

        if (entry.heldBack !== undefined && entry.heldBack.size > 0) {
          saw("undo left a held card");

          for (const card of entry.heldBack) {
            const home =
              entry.entryKind.case === "undo"
                ? canvas.pasts.get(entry.entryKind.value.run)?.traces.get(card)?.home?.place.parent
                : undefined;

            const met = { ids: [card], parents: home === undefined || home === "" ? [] : [home] };

            const isRight = attempts.some(({ server, opening }) => {
              const at = `${server} ${hex(entry.digest)}`;

              if (opening && meets(canvas, met, opening.ids) === undefined) {
                return false;
              }

              return couldHold(server, cameAt.get(at) ?? 0, cameIn.get(at) ?? 0, met).length > 0;
            });

            if (!isRight) {
              fail(
                "refused for no hold",
                `entry ${seen + 1} leaves ${card} as held, and nobody has held it at its server since the undo came`,
                { about: card },
              );
            } else if (
              ![...hands].some((hand) => {
                return counts(hand) && meets(canvas, met, hand.cards);
              })
            ) {
              saw("undo left a card held only by the allowance");
            }
          }
        }
      }

      settle();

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
