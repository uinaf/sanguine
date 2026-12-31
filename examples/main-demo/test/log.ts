import type { Author, Entry, Value } from "@sanguine.build/proto/v1";

import { viewObjects } from "../../../model/src/document.ts";
import { newState, step } from "../../../model/src/model.ts";
import { readEntries } from "../../../packages/core/test/words.ts";

/** The week of each card, by its title. */
export type Weeks = Readonly<Record<string, number>>;

export type Change = { readonly writer: string; readonly week: number };

/** The entries of the log in their order, read without the server. */
export type Log = ReadonlyArray<Uint8Array>;

type Fields = ReadonlyArray<{ readonly name: string; readonly value: Value }>;

function valueOf(fields: Fields, wanted: string): string | number {
  const kind = fields.find(({ name }) => name === wanted)?.value.kind;

  return kind?.case === "text" || kind?.case === "whole" ? kind.value : "";
}

/** What the model makes of the log alone. No code of the core, the server or the page has a part in it. */
export function tasksIn(log: Log) {
  const { state, output } = step(newState, {
    kind: { case: "load", value: { after: 0, entries: [...log] } },
  });

  if (output.case !== "done") {
    throw new Error(`the model does not read the log: ${output.case}`);
  }

  return viewObjects(state.confirmed.document).map(({ fields }) => ({
    title: String(valueOf(fields, "title")),
    week: valueOf(fields, "week"),
    writer: named(fields.find(({ name }) => name === "week")?.writer),
  }));
}

export function weeksIn(log: Log): Weeks {
  return Object.fromEntries(tasksIn(log).map(({ title, week }) => [title, Number(week)]));
}

const named = (author: Author | undefined): string =>
  author?.agent === undefined
    ? (author?.id ?? "nobody")
    : `${author.id} in run ${author.agent.run} for ${author.agent.personId}`;

const writerOf = ({ writers: [author] }: Entry): string => named(author);

/** Such as `1 undo, then nothing`. */
export function undosIn(log: Log): string {
  const kinds = readEntries([...log]).map(({ kind }) => kind.case);
  const after = kinds.slice(kinds.lastIndexOf("undo") + 1);

  return `${kinds.filter((kind) => kind === "undo").length} undo, then ${after.join(", ") || "nothing"}`;
}

const weeksSetBy = ({ kind }: Entry): Array<number> =>
  kind.case === "edit"
    ? kind.value.changes.flatMap(({ kind: change }) =>
        change.case === "fieldSet" && change.value.field.value.kind.case === "whole"
          ? [change.value.field.value.kind.value]
          : [],
      )
    : [];

/** Each change of a week that the log holds, in order. */
export const changesIn = (log: Log): Array<Change> =>
  readEntries([...log]).flatMap((entry) =>
    weeksSetBy(entry).map((week) => ({ writer: writerOf(entry), week })),
  );

/** One entry of the log: what it is, and who wrote it. */
export type Line = {
  readonly kind: string;
  readonly writer: string;
  readonly weeks: ReadonlyArray<number>;
};

export const linesIn = (log: Log): Array<Line> =>
  readEntries([...log]).map((entry) => ({
    kind: entry.kind.case,
    writer: writerOf(entry),
    weeks: weeksSetBy(entry),
  }));
