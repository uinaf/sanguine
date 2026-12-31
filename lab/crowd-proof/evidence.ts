import {
  array,
  boolean,
  type InferOutput,
  literal,
  minValue,
  nonEmpty,
  nullable,
  number,
  optional,
  picklist,
  pipe,
  regex,
  safeInteger,
  strictObject,
  string,
  unknown,
  variant,
} from "valibot";

const count = pipe(number(), safeInteger(), minValue(0));
const positive = pipe(count, minValue(1));
const name = pipe(string(), nonEmpty());
const bytes = pipe(string(), regex(/^(?:[0-9a-f]{2})+$/u));

export const Slot = strictObject({
  id: name,
  caller: name,
  personId: optional(name),
  group: picklist(["person", "timed", "agent"]),
  path: picklist(["wire", "inside"]),
  dueUs: count,
  invokedUs: optional(count),
  intent: name,
  retryOf: optional(name),
});

export type Slot = InferOutput<typeof Slot>;

const observed = { seq: positive, atUs: count };
const frame = { ...observed, connection: name, bytes };

export const Observation = variant("kind", [
  strictObject({ kind: literal("send"), ...frame, caller: name }),
  strictObject({ kind: literal("answer"), ...frame }),
  strictObject({ kind: literal("receipt"), ...frame, answer: positive }),
  strictObject({ kind: literal("return"), ...frame, answer: positive }),
  strictObject({
    kind: literal("sdk"),
    ...observed,
    slot: name,
    outcome: picklist(["saved", "refused", "local", "undecided", "pending"]),
  }),
  strictObject({ kind: literal("disconnect"), ...observed, connection: name, planned: boolean() }),
  strictObject({ kind: literal("apply"), ...observed, observer: name, position: positive, bytes }),
]);

export type Observation = InferOutput<typeof Observation>;

export const Entry = strictObject({ position: positive, bytes });

export const Indexed = strictObject({
  position: positive,
  madeAt: count,
  random: pipe(string(), regex(/^[0-9a-f]{32}$/u)),
  digest: pipe(string(), regex(/^[0-9a-f]{64}$/u)),
});

const header = {
  history: name,
  observers: optional(array(strictObject({ observer: name, after: count }))),
  seed: array(
    strictObject({
      objectId: name,
      x: pipe(number(), safeInteger()),
      y: pipe(number(), safeInteger()),
      writer: name,
    }),
  ),
  scheduled: positive,
  sealed: nullable(count),
  after: count,
  head: nullable(count),
};

export const Capture = strictObject({
  ...header,
  schedule: array(unknown()),
  events: array(unknown()),
  entries: array(unknown()),
  index: array(unknown()),
});

export type Evidence = Omit<
  InferOutput<typeof Capture>,
  "schedule" | "events" | "entries" | "index"
> & {
  schedule: Array<Slot>;
  events: Array<Observation>;
  entries: Array<InferOutput<typeof Entry>>;
  index: Array<InferOutput<typeof Indexed>>;
};
