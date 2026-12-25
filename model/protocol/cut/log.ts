import type { State } from "./state.ts";

export type Found =
  | { readonly tag: "the head" }
  | { readonly tag: "hot log" }
  | { readonly tag: "copy"; readonly name: number; readonly to: number }
  | { readonly tag: "starts later" }
  | { readonly tag: "a hole" };

/** Where the entry after this position is, at one moment. */
export const findAfter = ({ journal, story }: State, position: number): Found => {
  const next = position + 1;

  if (next > journal.head) {
    return { tag: "the head" };
  }

  if (next >= journal.hotFrom) {
    return { tag: "hot log" };
  }

  const range = journal.ranges.find(
    ({ isPublished, from, to }) => isPublished && from <= next && next <= to,
  );

  if (range?.copy === "whole") {
    return { tag: "copy", name: range.name, to: range.to };
  }

  return next <= story.deletedTo ? { tag: "starts later" } : { tag: "a hole" };
};

export const hasEveryEntryAfter = (state: State, position: number): boolean => {
  const found = findAfter(state, position);

  return found.tag === "copy"
    ? hasEveryEntryAfter(state, found.to)
    : found.tag === "the head" || found.tag === "hot log";
};
