import type { AnyCanvas, Change, MoveTo, NodeId, StoredValue } from "@sanguine.build/core/define";
import { finite, is, number, pipe, string } from "valibot";

import type { Known } from "./short-ids.ts";
import type { Work } from "./work.ts";

export type Values = Readonly<Record<string, StoredValue>>;

export type Asked =
  | { readonly create: string; readonly as: string; readonly set: Values }
  | { readonly update: string; readonly set: Values }
  | { readonly remove: string };

const placeNames = ["x", "y", "width", "height"] as const;

type Part = (typeof placeNames)[number];

const isPart = (name: string): name is Part => placeNames.some((part) => part === name);
const Pixels = pipe(number(), finite());

/** The call names something that this run does not have. */
export class WrongCall extends Error {
  override readonly name = "WrongCall";
  readonly isGone: boolean;

  constructor(message: string, isGone = false) {
    super(message);
    this.isGone = isGone;
  }
}

export class TooManyNodes extends Error {
  override readonly name = "TooManyNodes";
}

export class StaleObservation extends Error {
  override readonly name = "StaleObservation";
}

function split(set: Values) {
  const place: Partial<Record<Part, number>> = {};
  const fields: Record<string, StoredValue> = {};
  let parent: StoredValue | undefined;

  for (const [name, value] of Object.entries(set)) {
    if (name === "parent") {
      parent = value;
    } else if (!isPart(name)) {
      fields[name] = value;
    } else if (is(Pixels, value)) {
      place[name] = value;
    } else {
      throw new WrongCall(`${name} must be a number of pixels.`);
    }
  }

  return { place, fields, parent };
}

export function typeOf({ nodes, name: canvas }: AnyCanvas, name: string) {
  const type = nodes.find((each) => each.name === name);

  if (type === undefined) {
    throw new WrongCall(
      `"${canvas}" has no type ${JSON.stringify(name)}. It has: ${nodes.map((each) => each.name).join(", ")}.`,
    );
  }

  return type;
}

export function nodeOf({ nodes }: Work, short: string): Known {
  const known = nodes.find(short);

  if (known === undefined) {
    throw new WrongCall(
      `No answer of this run has named a node ${JSON.stringify(short)}. Read first.`,
    );
  }

  return known;
}

function readParent(work: Work, value: StoredValue): NodeId | null {
  if (value === null) {
    return null;
  }

  if (!is(string(), value)) {
    throw new WrongCall('"parent" must be a node ref or null.');
  }

  const [short = ""] = value.split(".", 1);
  const known = nodeOf(work, short);

  if (known.observation?.ref !== value) {
    throw new StaleObservation(known.short);
  }

  return known.id;
}

function readMove(
  place: Partial<Record<Part, number>>,
  parent?: NodeId | null,
): MoveTo | undefined {
  const { x, y, width, height } = place;
  const withParent = parent === undefined ? {} : { parent };

  if (x !== undefined) {
    return { ...place, ...withParent, x };
  }

  if (y !== undefined) {
    return { ...place, ...withParent, y };
  }

  if (width !== undefined) {
    return { ...place, ...withParent, width };
  }

  if (height !== undefined) {
    return { ...place, ...withParent, height };
  }

  return parent === undefined ? undefined : { parent };
}

function write(work: Work, asked: Asked): ReadonlyArray<Change> {
  if ("create" in asked) {
    const { name: type } = typeOf(work.definition, asked.create);
    const { place, fields, parent: givenParent } = split(asked.set);
    const parent = givenParent === undefined ? undefined : readParent(work, givenParent);

    return [
      {
        kind: "create",
        type,
        fields,
        at: {
          x: 0,
          y: 0,
          ...place,
          ...(parent === null || parent === undefined ? null : { parent }),
        },
      },
    ];
  }

  const ref = "update" in asked ? asked.update : asked.remove;
  const [short = ""] = ref.split(".", 1);
  const { id, type, observation } = nodeOf(work, short);

  if (observation?.ref !== ref) {
    throw new StaleObservation(short);
  }

  const node = work.live.get(type, id);

  if (node === undefined) {
    throw new WrongCall(`${short} is gone. Somebody removed it.`, true);
  }

  if ("remove" in asked) {
    if (!observation.place) {
      throw new WrongCall(
        `Read ${short} with "place": true and use its new ref before removing it.`,
      );
    }

    return [{ kind: "remove", type: type.name, node: id }];
  }

  const { place, fields, parent: givenParent } = split(asked.set);
  const parent = givenParent === undefined ? undefined : readParent(work, givenParent);
  const to = readMove(place, parent === node.parent ? undefined : parent);

  if (to !== undefined && !observation.place) {
    throw new WrongCall(
      `Read ${short} with "place": true before you move it, or change its size or its parent.`,
    );
  }

  const seen = { x: node.x, y: node.y };

  const moves: Array<Change> =
    to === undefined ? [] : [{ kind: "move", type: type.name, node: id, seen, to }];

  return Object.keys(fields).length === 0 && moves.length > 0
    ? moves
    : [...moves, { kind: "update", type: type.name, node: id, fields }];
}

export type Written = {
  readonly changes: ReadonlyArray<Change>;
  /** The name of each new node, with the place of its change. */
  readonly news: ReadonlyArray<{ readonly as: string; readonly at: number; readonly type: string }>;
  /** Names of nodes that an earlier call of this run has made. */
  readonly old: ReadonlyArray<string>;
};

export function writeAll(work: Work, all: ReadonlyArray<Asked>): Written {
  const changes: Array<Change> = [];
  const news: Array<Written["news"][number]> = [];
  const old: Array<string> = [];

  for (const asked of all) {
    if ("create" in asked) {
      if (news.some(({ as }) => as === asked.as)) {
        throw new WrongCall(`Two new nodes have the name ${JSON.stringify(asked.as)}.`);
      }

      if (work.made.has(asked.as)) {
        old.push(asked.as);

        continue;
      }

      if (work.unsure.has(asked.as)) {
        throw new WrongCall(
          `Nobody knows if an earlier call made ${JSON.stringify(asked.as)}. Read first. When it is not there, make it under another name.`,
        );
      }

      if (work.nodes.left() - work.unsure.size <= news.length) {
        throw new TooManyNodes();
      }

      news.push({ as: asked.as, at: changes.length, type: asked.create });
    }

    changes.push(...write(work, asked));
  }

  return { changes, news, old };
}
