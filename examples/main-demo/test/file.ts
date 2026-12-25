import { DatabaseSync } from "node:sqlite";

import type { Entry, Value } from "@sanguine.build/proto/v1";
import { array, instance, object, parse } from "valibot";

import { viewObjects } from "../../../model/src/document.ts";
import { newState, step } from "../../../model/src/model.ts";
import { readEntries } from "../../../packages/core/test/words.ts";

/** The week of each card, by its title. */
export type Weeks = Readonly<Record<string, number>>;

export type Change = { readonly writer: string; readonly week: number };

const Rows = array(object({ entry: instance(Uint8Array) }));

function bytesIn(file: string): Array<Uint8Array> {
  const database = new DatabaseSync(file, { readOnly: true });

  try {
    const rows = database.prepare("SELECT entry FROM entry ORDER BY position").all();

    return parse(Rows, rows).map(({ entry }) => entry);
  } finally {
    database.close();
  }
}

type Fields = ReadonlyArray<{ readonly name: string; readonly value: Value }>;

function valueOf(fields: Fields, wanted: string): string | number {
  const kind = fields.find(({ name }) => name === wanted)?.value.kind;

  return kind?.case === "text" || kind?.case === "whole" ? kind.value : "";
}

/** What the model makes of the log alone. No code of the core, the server or the page has a part in it. */
export function weeksIn(file: string): Weeks {
  const { state, output } = step(newState, {
    kind: { case: "load", value: { after: 0, entries: bytesIn(file) } },
  });

  if (output.case !== "done") {
    throw new Error(`the model does not read the log: ${output.case}`);
  }

  return Object.fromEntries(
    viewObjects(state.confirmed.document).map(({ fields }) => [
      valueOf(fields, "title"),
      Number(valueOf(fields, "week")),
    ]),
  );
}

const writerOf = ({ writers: [author] }: Entry): string =>
  author?.agent === undefined
    ? (author?.id ?? "nobody")
    : `${author.id} in run ${author.agent.run} for ${author.agent.personId}`;

/** Such as `1 undo, then nothing`. */
export function undosIn(file: string): string {
  const kinds = readEntries(bytesIn(file)).map(({ kind }) => kind.case);
  const after = kinds.slice(kinds.lastIndexOf("undo") + 1);

  return `${kinds.filter((kind) => kind === "undo").length} undo, then ${after.join(", ") || "nothing"}`;
}

/** Each change of a week that the log holds, in order. */
export const changesIn = (file: string): Array<Change> =>
  readEntries(bytesIn(file)).flatMap((entry) =>
    entry.kind.case === "edit"
      ? entry.kind.value.changes.flatMap(({ kind }) =>
          kind.case === "fieldSet" && kind.value.field.value.kind.case === "whole"
            ? [{ writer: writerOf(entry), week: kind.value.field.value.kind.value }]
            : [],
        )
      : [],
  );
