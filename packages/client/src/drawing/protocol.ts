import {
  array,
  boolean,
  type InferOutput,
  integer,
  maxLength,
  maxValue,
  minValue,
  nullable,
  number,
  object,
  optional,
  picklist,
  pipe,
  string,
  tuple,
  union,
  uuid,
} from "valibot";

import { presence } from "./limits.ts";

const id = pipe(string(), uuid());
const writer = pipe(string(), maxLength(presence.maxWriter));

const coordinate = pipe(
  number(),
  minValue(-presence.maxCoordinate),
  maxValue(presence.maxCoordinate),
);

const point = tuple([coordinate, coordinate]);

/**
 * `null`: the pointer left, or its stroke was cancelled or refused. `paused`: it holds still on purpose,
 * such as an agent that somebody has paused.
 */
export const Sample = nullable(
  object({
    at: point,
    stroke: nullable(id),
    color: picklist(["white", "red"]),
    trail: pipe(array(point), maxLength(presence.maxPoints)),
    paused: optional(boolean()),
  }),
);

export type Sample = InferOutput<typeof Sample>;

const elapsed = pipe(number(), minValue(0));

/** What a page sends. `connection` is the id from `joined`, and `elapsed` counts from then on. */
export const PresencePacket = object({ connection: id, elapsed, sample: Sample });

/**
 * What a page gets: first `joined`, then the samples of others, and `here` whenever somebody comes or
 * goes: each writer with an open page once, this one too. A relay may leave `here` out. `connection` and
 * `elapsed` are those of the page that gets it. `sequence` grows with each sample of one `tab`.
 */
export const PresenceDelivery = union([
  object({ joined: id }),
  object({ here: array(writer) }),
  object({
    ...PresencePacket.entries,
    tab: id,
    writer,
    sequence: pipe(number(), integer(), minValue(1)),
  }),
]);
