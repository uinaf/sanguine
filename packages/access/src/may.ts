import { type InferOutput, is, object, string } from "valibot";

import type { Pass } from "./pass.ts";

export const permissions = [
  "view",
  "comment",
  "suggest",
  "edit",
  "approve",
  "export",
  "admin",
] as const;

export type Permission = (typeof permissions)[number];

const needs = {
  join: ["view"],
  read: ["view"],
  see_drags: ["view"],
  read_files: ["view"],
  read_history: ["view"],
  ask_own_edits: ["view"],
  comment: ["comment"],
  suggest: ["suggest", "edit"],
  edit: ["edit"],
  drag: ["edit"],
  hold: ["edit"],
  save_artifact: ["edit"],
  name_version: ["edit"],
  start_run: ["comment", "suggest", "edit", "approve", "export", "admin"],
  undo_run: ["edit"],
  approve: ["approve"],
  decline: ["approve"],
  export: ["export"],
  unpublish: ["export", "admin"],
  delete_version: ["admin"],
  manage_people: ["admin"],
  change_settings: ["admin"],
} as const satisfies Record<string, ReadonlyArray<Permission>>;

const toStopOthers: ReadonlyArray<Permission> = ["edit", "admin"];

const Stop = object({ stopRunOf: string() });

/** A stop names the person for whom the run works, because everybody may stop their own runs. */
export type Operation = keyof typeof needs | InferOutput<typeof Stop>;

/** `position`: the one of the last entry that ended passes like this one, or 0. */
export type Moment = { readonly now: number; readonly position: number };

const hasOneOf = ({ can }: Pass, wanted: ReadonlyArray<Permission>): boolean =>
  wanted.some((each) => can.has(each));

function isAllowed(pass: Pass, operation: Operation): boolean {
  if (operation === "hold" && pass.agent !== undefined) {
    return false;
  }

  return is(Stop, operation)
    ? operation.stopRunOf === pass.person.id || hasOneOf(pass, toStopOthers)
    : hasOneOf(pass, needs[operation]);
}

/**
 * Ask it for every operation, and not only when somebody connects (S6). `pass_needed` is no refusal:
 * the work stays open, and the same person can go on with a new pass.
 */
export function may(
  pass: Pass,
  operation: Operation,
  { now, position }: Moment,
): "yes" | "not_allowed" | "pass_needed" {
  const isKnown = Number.isFinite(now) && Number.isFinite(position);

  if (!isKnown || now >= pass.endsAt || pass.position < position) {
    return "pass_needed";
  }

  return isAllowed(pass, operation) ? "yes" : "not_allowed";
}

const withSuggest = (can: ReadonlySet<Permission>): ReadonlySet<Permission> =>
  can.has("edit") ? new Set([...can, "suggest"]) : can;

/** What an agent gets: only what its person may do too. Whoever may edit may also suggest. */
export const inBoth = (
  agent: ReadonlySet<Permission>,
  person: ReadonlySet<Permission>,
): ReadonlyArray<Permission> => [...withSuggest(agent).intersection(withSuggest(person))];
