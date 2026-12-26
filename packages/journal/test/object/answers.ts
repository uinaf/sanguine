import {
  array,
  boolean,
  exactOptional,
  instance,
  literal,
  number,
  object,
  optional,
  picklist,
  string,
  undefined_,
  variant,
} from "valibot";

import { Answers, Claimed, Place } from "../second-process.ts";

const Blob = instance(Uint8Array);

const Failed = object({
  tag: literal("failed"),
  reason: picklist(["unavailable", "too_large", "full"]),
});

const Unknown = object({ tag: literal("unknown"), reason: exactOptional(literal("full")) });

const elsewhere = [
  object({ tag: literal("restored"), history: string(), earlier: array(string()) }),
  object({ tag: literal("other_fence"), fence: number() }),
] as const;

const Done = variant("tag", [
  object({ tag: picklist(["done", "not_now"]) }),
  object({ tag: literal("fenced"), fence: number() }),
  Failed,
  Unknown,
]);

const Allowed = variant("tag", [object({ tag: picklist(["done", "not_now"]) }), Failed, Unknown]);

const Snapshot = object({
  ...{ name: string(), position: number(), parts: number() },
  state: picklist(["stored", "checked", "wrong"]),
});

/** What each call may answer, in the types of the journal. */
export const answers = {
  commit: Answers.item,
  read: variant("tag", [
    object({
      ...{ tag: literal("entries"), head: number() },
      entries: array(object({ position: number(), entry: Blob })),
    }),
    object({ tag: literal("starts_at"), position: number() }),
    ...elsewhere,
  ]),
  find: variant("tag", [
    object({
      ...{ tag: literal("found"), head: number(), start: number() },
      edits: array(optional(Place)),
    }),
    ...elsewhere,
  ]),
  renew: picklist(["held", "lost"]),
  claim: variant("tag", [
    object({ tag: literal("claimed"), ...Claimed.entries }),
    object({ tag: literal("held"), address: string(), attempt: string(), leftMs: number() }),
  ]),
  extend: array(picklist(["held", "lost", "busy"])),
  nothing: undefined_(),
  done: Done,
  allowed: Allowed,
  deleted: variant("tag", [
    object({ tag: picklist(["deleted", "nothing_left"]) }),
    Failed,
    Unknown,
  ]),
  list: variant("tag", [
    object({
      ...{ tag: literal("snapshots"), head: number(), start: number() },
      snapshots: array(Snapshot),
    }),
    ...elsewhere,
  ]),
  part: variant("tag", [
    object({ tag: literal("part"), bytes: Blob }),
    object({ tag: picklist(["damaged", "gone"]) }),
    ...elsewhere,
  ]),
  known: boolean(),
};
