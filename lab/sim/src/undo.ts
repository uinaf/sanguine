import { withWriters } from "@sanguine.build/core";
import { type Author, type Change, KeptReason, type Undo } from "@sanguine.build/proto/v1";

import {
  ancestorsOf,
  type Card,
  cardOf,
  type Cards,
  childrenOf,
  type Field,
  objectIn,
  type Placed,
  plain,
  sayCard,
  sayWriter,
  whyNotIn,
} from "./canvas.ts";
import { readOrder, readPoint, sayOrder, sayPoint } from "./texts.ts";

type At = { readonly position: number; readonly index: number };

type Home = { readonly place: Placed; readonly point: Field; readonly at: At };

type Half = Field | "only written";

type Trace = {
  readonly isMade: boolean;
  readonly fields: ReadonlyMap<string, Field | undefined>;
  readonly home?: Home | undefined;
  readonly order?: Half | undefined;
  readonly point?: Half | undefined;
  readonly gone?: {
    readonly card: Card;
    readonly ancestors: ReadonlyArray<readonly [id: string, point: string]>;
    readonly at: At;
  };
};

export type Traces = ReadonlyMap<string, Trace>;

const hasValue = (half: Half | undefined): half is Field =>
  half !== undefined && half !== "only written";

function traceMove(known: Trace, card: Card, isOwn: (field: Field) => boolean, at: At): Trace {
  const { home, order, point, ...rest } = known;

  if (home !== undefined && isOwn(card.place) && isOwn(card.point)) {
    return { ...rest, home: { ...home, at } };
  }

  const place =
    isOwn(card.place) && hasValue(order) ? { ...order, parent: card.place.parent } : card.place;

  const spot = isOwn(card.point) && hasValue(point) ? point : card.point;

  return isOwn(place) && isOwn(spot) ? rest : { ...rest, home: { place, point: spot, at } };
}

/** Notes what one change of a run replaces. `cards` are the ones before it. */
export function trace(
  traces: Traces,
  {
    cards,
    change,
    author,
    at,
  }: {
    readonly cards: Cards;
    readonly change: Change;
    readonly author: string;
    readonly at: At;
  },
): Traces {
  const { kind } = change;
  const id = objectIn(change);
  const card = cards.get(id);
  const known: Trace = traces.get(id) ?? { isMade: false, fields: new Map() };
  const put = (next: Trace): Traces => new Map(traces).set(id, next);
  const isOwn = ({ writer }: Field): boolean => writer === author;

  if (kind.case === "create") {
    return put({ ...known, isMade: true });
  }

  if (card === undefined) {
    return traces;
  }

  switch (kind.case) {
    case "setField": {
      const { name } = kind.value.field;
      const before = card.fields.get(name);

      return (before === undefined && known.isMade) || (before !== undefined && isOwn(before))
        ? put(known)
        : put({ ...known, fields: new Map(known.fields).set(name, before) });
    }

    case "setOrder": {
      const { home, ...rest } = known;

      return isOwn(card.place)
        ? put(known)
        : put({ ...rest, order: card.place, ...(home && { point: "only written" }) });
    }

    case "setPoint": {
      const { home, ...rest } = known;

      return isOwn(card.point)
        ? put(known)
        : put({ ...rest, point: card.point, ...(home && { order: "only written" }) });
    }

    case "move":
      return put(traceMove(known, card, isOwn, at));
    case "delete": {
      const ancestors = ancestorsOf(cards, id).map(
        (above) => [above, cards.get(above)?.point.value ?? "nothing"] as const,
      );

      return put({ ...known, gone: { card, ancestors, at } });
    }

    default:
      return traces;
  }
}

type Reason = "changed" | "held" | "blocked" | "in use";

const sayFieldBack = (id: string, name: string, to: Omit<Field, "position"> | undefined): string =>
  `${name} of ${id} goes back to ${to === undefined ? "nothing" : `${to.value} by ${to.writer}`}`;

const sayPlaceBack = (id: string, { parent, value, writer }: Omit<Placed, "position">): string =>
  `${id} goes back in "${parent}" at ${value} by ${writer}`;

const sayPointBack = (id: string, { value, writer }: Omit<Field, "position">): string =>
  `${id} goes back on ${value} by ${writer}`;

const sayStays = (what: string, why: string, writer: string): string =>
  `${what} stays, ${why}, by ${writer}`;

const sayDeleted = (id: string): string => `${id} stays deleted`;

const sayGoes = (id: string): string => `${id} goes`;

const sayReturned = (id: string, card: Card, isElsewhere: boolean, isClamped: boolean): string =>
  `${sayCard(id, card)} comes back${isElsewhere ? " elsewhere" : ""}${isClamped ? ", at the bound" : ""}`;

const reasons: Readonly<Record<KeptReason, string>> = {
  ...{ [KeptReason.unspecified]: "for no reason", [KeptReason.changed]: "changed" },
  ...{ [KeptReason.deleted]: "deleted", [KeptReason.held]: "held", [KeptReason.inUse]: "in use" },
  ...{ [KeptReason.blocked]: "blocked", [KeptReason.objectFull]: "full" },
};

/** What an entry says about an undo, in the words of `takeBack`. */
export function sayUndone({ objects, returned }: Undo, writers: ReadonlyArray<Author>): string {
  const by = (place: number): string => sayWriter(writers[place - 1]);

  const lines = objects.flatMap((line) => {
    const { objectId: id, back, keptFields, place, point } = line;

    const stays = (what: string, why: KeptReason, writer: number): ReadonlyArray<string> =>
      why === KeptReason.unspecified
        ? []
        : [sayStays(what, reasons[why] ?? "for an unknown reason", by(writer))];

    return [
      ...back.map(({ name, value, writer }) =>
        sayFieldBack(
          ...([id, name] as const),
          writer === 0 ? undefined : { value: plain(value), writer: by(writer) },
        ),
      ),
      ...keptFields.flatMap(({ field, reason, writer }) =>
        stays(`${field} of ${id}`, reason, writer),
      ),
      ...(place === undefined
        ? []
        : [
            sayPlaceBack(id, {
              ...{ parent: place.parentId, value: sayOrder(place.order) },
              writer: by(line.placeWriter),
            }),
          ]),
      ...(point === undefined
        ? []
        : [sayPointBack(id, { value: sayPoint(point), writer: by(line.pointWriter) })]),
      ...stays(`the place of ${id}`, line.placeStays, line.placeWriter),
      ...stays(`the point of ${id}`, line.pointStays, line.pointWriter),
      ...(line.objectStays === KeptReason.deleted
        ? [sayDeleted(id)]
        : stays(id, line.objectStays, line.objectWriter)),
      ...(line.removed ? [sayGoes(id)] : []),
    ];
  });

  const whole = returned.flatMap(({ object, elsewhere, clamped }) =>
    withWriters({ objects: object === undefined ? [] : [object], writers }).map((each) =>
      sayReturned(each.id, cardOf(each), elsewhere, clamped),
    ),
  );

  return [...lines, ...whole].toSorted().join("; ");
}

type Waiting = Home & {
  readonly hasHome: boolean;
  readonly gone?: Trace["gone"];
};

const compareBytes = (one: string, other: string): number =>
  Buffer.compare(Buffer.from(one), Buffer.from(other));

const isNewer = ({ at: one }: Waiting, { at: other }: Waiting): boolean =>
  one.position > other.position || (one.position === other.position && one.index > other.index);

const newestOf = (all: ReadonlyArray<readonly [string, Waiting]>) =>
  all.reduce<readonly [string, Waiting] | undefined>(
    (best, each) => (best === undefined || isNewer(each[1], best[1]) ? each : best),
    undefined,
  );

function endKey(cards: Cards, parent: string): string {
  const highest = childrenOf(cards, parent)
    .map((id) => readOrder(cards.get(id)?.place.value ?? ""))
    .toSorted((one, other) => Buffer.compare(one, other))
    .at(-1);

  if (highest === undefined) {
    return sayOrder(Uint8Array.of(128, 0, 0, 0));
  }

  const first = Buffer.alloc(4);

  first.set(highest.subarray(0, 4));

  let next = first.readUInt32BE();

  if (next < 0xff_ff_ff_ff) {
    next += 1;
    next += next % 256 === 0 ? 1 : 0;
  }

  first.writeUInt32BE(next);

  return sayOrder(first);
}

const bound = 140_737_488_355_327;

const cut = (value: number): number => Math.max(-bound, Math.min(bound, value));

const isMissing = (value: string | undefined): value is undefined => value === undefined;

/**
 * Undoes a run by SPEC.md, section 5a, without the product. No card is near a limit, so nothing here
 * has the reason `full`.
 */
export function takeBack(
  canvas: { readonly cards: Cards; readonly deleted: ReadonlySet<string>; readonly head: number },
  { author: run, traces }: { readonly author: string; readonly traces: Traces },
  asker: string,
  held: ReadonlySet<string> = new Set(),
): { cards: Cards; deleted: ReadonlySet<string>; did: ReadonlyArray<string> } {
  const position = canvas.head + 1;
  const before = canvas.cards;
  const cards = new Map(canvas.cards);
  const deleted = new Set(canvas.deleted);
  const waiting = new Map<string, Waiting>();
  const returned = new Map<string, { isElsewhere: boolean; isClamped: boolean }>();
  const did = new Map<string, Array<string>>();
  const isOwn = ({ writer }: Field): boolean => writer === run;
  const isMade = (id: string): boolean => traces.get(id)?.isMade === true;
  const say = (id: string, what: string) => did.set(id, [...(did.get(id) ?? []), what]);
  const parentOf = (id: string): string => before.get(id)?.place.parent ?? "";

  const isUnder = (id: string): boolean => {
    for (let at = id; at !== ""; at = parentOf(at)) {
      if (held.has(at)) {
        return true;
      }
    }

    return false;
  };

  const isCovered = (id: string): boolean => {
    if (isUnder(id)) {
      return true;
    }

    const inside = (parent: string): boolean =>
      [...before].some(
        ([child, card]) => card.place.parent === parent && (held.has(child) || inside(child)),
      );

    return inside(id);
  };

  const closed = new Set<string>();

  const close = (id: string) => {
    if (id !== "" && !closed.has(id) && before.has(id) && isUnder(id)) {
      closed.add(id);
    }
  };

  const stays = (id: string, what: string, why: Reason, writer: string) => {
    if (!isMade(id)) {
      say(id, sayStays(what, why, writer));
    }
  };

  const placeStays = (id: string, why: Reason, writer = run) =>
    stays(id, `the place of ${id}`, why, writer);

  const pointStays = (id: string, why: Reason, writer = run) =>
    stays(id, `the point of ${id}`, why, writer);

  function putFields(id: string, card: Card, { fields: earlier, gone }: Trace): Card {
    const fields = new Map(card.fields);
    let isTaken = false;

    for (const [name, before] of earlier) {
      const now = fields.get(name);

      if (now !== undefined && !isOwn(now)) {
        stays(id, `${name} of ${id}`, "changed", now.writer);
      } else if (now !== undefined && gone === undefined && isCovered(id)) {
        stays(id, `${name} of ${id}`, "held", now.writer);
      } else if (now !== undefined) {
        if (before === undefined) {
          fields.delete(name);
          isTaken = true;
        } else {
          fields.set(name, { ...before, position });
        }

        if (gone === undefined) {
          say(id, sayFieldBack(id, name, before));
        }
      }
    }

    return { ...card, fields, ...(isTaken && { goneAt: position }) };
  }

  function goHome(id: string, { place, point, gone, hasHome }: Waiting): void {
    const card = gone?.card ?? cards.get(id);

    waiting.delete(id);

    if (card === undefined) {
      return;
    }

    cards.set(id, {
      ...card,
      ...{ place: { ...place, position }, point: { ...point, position } },
    });

    if (gone === undefined) {
      say(id, sayPlaceBack(id, place));
      say(id, sayPointBack(id, point));
    } else {
      deleted.delete(id);
      returned.set(id, { isElsewhere: false, isClamped: false });
    }

    if (hasHome) {
      if (isOwn(place)) {
        placeStays(id, "blocked");
      }

      if (isOwn(point)) {
        pointStays(id, "blocked");
      }
    }
  }

  function putHalves(id: string, card: Card, { home, order, point, gone }: Trace): Card {
    let next = card;

    if (home !== undefined || order !== undefined) {
      if (!isOwn(card.place)) {
        placeStays(id, "changed", card.place.writer);
      } else if (gone === undefined && order !== "only written" && isCovered(id)) {
        placeStays(id, "held");
      } else if (hasValue(order)) {
        next = { ...next, place: { ...order, parent: card.place.parent, position } };

        if (gone === undefined) {
          say(id, sayPlaceBack(id, next.place));
        }
      } else {
        placeStays(id, "blocked");
      }
    }

    if (home !== undefined || point !== undefined) {
      if (!isOwn(card.point)) {
        pointStays(id, "changed", card.point.writer);
      } else if (gone === undefined && point !== "only written" && isCovered(id)) {
        pointStays(id, "held");
      } else if (hasValue(point)) {
        next = { ...next, point: { ...point, position } };

        if (gone === undefined) {
          say(id, sayPointBack(id, next.point));
        }
      } else {
        pointStays(id, "blocked");
      }
    }

    return next;
  }

  const asleep = new Map<string, Waiting>();

  for (const [id, each] of traces) {
    const { home, gone } = each;
    const now = cards.get(id) ?? gone?.card;

    if (now === undefined) {
      say(id, sayDeleted(id));
      continue;
    }

    const card = putFields(id, now, each);

    if (home !== undefined && isOwn(card.place) && isOwn(card.point)) {
      if (gone === undefined) {
        cards.set(id, card);

        if (isCovered(id)) {
          placeStays(id, "held");
          pointStays(id, "held");
        } else {
          waiting.set(id, { ...home, hasHome: true });
        }
      } else {
        waiting.set(id, { ...home, at: gone.at, hasHome: true, gone: { ...gone, card } });
      }

      continue;
    }

    const next = putHalves(id, card, each);

    if (gone === undefined) {
      cards.set(id, next);
      continue;
    }

    const { place, point } = next;

    const wait: Waiting = {
      place,
      point,
      at: gone.at,
      hasHome: false,
      gone: { ...gone, card: next },
    };

    const isAllOwn = [place, point, ...next.fields.values()].every(isOwn);

    (each.isMade && isAllOwn ? asleep : waiting).set(id, wait);
  }

  for (const [, each] of traces) {
    if (each.home !== undefined) {
      close(each.home.place.parent);
    }

    for (const [above] of each.gone?.ancestors ?? []) {
      close(above);
    }
  }

  const isWanted = (id: string): boolean =>
    [...waiting.values()].some(({ place }) => place.parent === id);

  for (let woken = true; woken;) {
    woken = false;

    for (const [id, wait] of asleep) {
      if (isWanted(id)) {
        waiting.set(id, wait);
        asleep.delete(id);
        woken = true;
      }
    }
  }

  const isFree = (id: string): boolean => {
    const card = cards.get(id);
    const { place, point } = waiting.get(id) ?? card ?? {};

    return (
      isMade(id) &&
      card !== undefined &&
      !isCovered(id) &&
      [place, point, ...card.fields.values()].every((each) => each !== undefined && isOwn(each)) &&
      childrenOf(cards, id).length === 0
    );
  };

  function removeFree(mayBeWanted: boolean): boolean {
    const id = [...traces.keys()].find((each) => isFree(each) && (mayBeWanted || !isWanted(each)));

    if (id === undefined) {
      return false;
    }

    cards.delete(id);
    waiting.delete(id);
    returned.delete(id);
    deleted.add(id);
    did.delete(id);

    if (canvas.cards.has(id)) {
      say(id, sayGoes(id));
    }

    return true;
  }

  function moveHome(): boolean {
    const next = newestOf(
      [...waiting].filter(
        ([id, { place }]) =>
          !closed.has(place.parent) && whyNotIn(cards, new Set(), id, place.parent) === undefined,
      ),
    );

    if (next === undefined) {
      return false;
    }

    goHome(...next);

    return true;
  }

  function bringBack(): boolean {
    const gone = [...waiting].filter(([, each]) => each.gone !== undefined);

    const first = gone
      .filter(([, { place }]) => !gone.some(([id]) => id === place.parent))
      .toSorted(
        ([one, { gone: a }], [other, { gone: b }]) =>
          Buffer.compare(
            readOrder(a?.card.place.value ?? ""),
            readOrder(b?.card.place.value ?? ""),
          ) || compareBytes(one, other),
      )[0];

    const [id, wait] = first ?? newestOf(gone) ?? [];

    if (isMissing(id) || wait?.gone === undefined) {
      return false;
    }

    const { card, ancestors } = wait.gone;

    const found = ancestors.findIndex(
      ([above]) => !closed.has(above) && whyNotIn(cards, new Set(), id, above) === undefined,
    );

    const passed = found === -1 ? ancestors : ancestors.slice(0, found);
    const parent = ancestors[found]?.[0] ?? "";

    if (passed.length === 0) {
      goHome(id, { ...wait, place: card.place, point: card.point });

      return true;
    }

    const point = passed
      .map(([, above]) => readPoint(above))
      .reduce((sum, { x, y }) => ({ x: sum.x + x, y: sum.y + y }), readPoint(card.point.value));

    const inside = { x: cut(point.x), y: cut(point.y) };
    const by = { writer: asker, position };

    cards.set(id, {
      ...card,
      place: { ...by, parent, value: endKey(cards, parent) },
      point: { ...by, value: sayPoint(inside) },
    });
    waiting.delete(id);
    deleted.delete(id);
    did.set(
      id,
      (did.get(id) ?? []).filter((line) => !/^the (?:place|point) of /u.test(line)),
    );
    returned.set(id, {
      isElsewhere: true,
      isClamped: inside.x !== point.x || inside.y !== point.y,
    });

    return true;
  }

  for (let isGoing = true; isGoing;) {
    isGoing = removeFree(false) || moveHome() || bringBack() || removeFree(true);
  }

  for (const [id, wait] of waiting) {
    const why = closed.has(wait.place.parent) ? "held" : "blocked";

    placeStays(id, why);
    pointStays(id, why);
  }

  for (const [id, { isElsewhere, isClamped }] of returned) {
    const card = cards.get(id);

    if (card !== undefined) {
      const fields = [...card.fields].map(([name, each]) => [name, { ...each, position }] as const);

      const whole: Card = {
        ...{ ...card, fields: new Map(fields), goneAt: position },
        ...{ place: { ...card.place, position }, point: { ...card.point, position } },
      };

      cards.set(id, whole);
      say(id, sayReturned(id, whole, isElsewhere, isClamped));
    }
  }

  for (const id of [...traces.keys()].filter((each) => isMade(each))) {
    const card = cards.get(id);

    if (card !== undefined) {
      const before = returned.has(id) ? undefined : canvas.cards.get(id);

      const inOrder = ({ place, point, fields }: Card): ReadonlyArray<Field> => [
        ...[place, point],
        ...[...fields]
          .toSorted(([one], [other]) => compareBytes(one, other))
          .map(([, each]) => each),
      ];

      const newest = (before === undefined ? [] : inOrder(before))
        .filter((each) => !isOwn(each))
        .toSorted((one, other) => other.position - one.position)[0];

      const other = newest ?? inOrder(card).find((each) => !isOwn(each));
      const isHeld = !returned.has(id) && isCovered(id);

      if (isHeld) {
        did.delete(id);
        say(id, sayStays(id, "held", run));
      } else {
        say(id, sayStays(id, "in use", other?.writer ?? run));
      }
    }
  }

  return { cards, deleted, did: [...did.values()].flat().toSorted() };
}
