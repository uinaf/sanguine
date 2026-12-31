import type { Author, Entry, Value } from "@sanguine.build/proto/v1";
import { type InferOutput, number, object, picklist, pipe, safeParse, string } from "valibot";

import { viewObjects } from "../../../model/src/document.ts";
import { newState, step } from "../../../model/src/model.ts";
import { readEntries } from "../../../packages/core/test/words.ts";
import type { Log } from "../../main-demo/test/log.ts";

export type { Log };

const Ink = object({
  d: string(),
  x: pipe(number()),
  y: pipe(number()),
  width: pipe(number()),
  color: picklist(["white", "red"]),
});

type Ink = InferOutput<typeof Ink>;

type Fields = ReadonlyArray<{
  readonly name: string;
  readonly value: Value;
  readonly writer: Author;
}>;

function valueOf(fields: Fields, wanted: string): string | number {
  const kind = fields.find(({ name }) => name === wanted)?.value.kind;

  return kind?.case === "text" || kind?.case === "whole" ? kind.value : "";
}

const pixels = (value: string | number): number => Number(value) / 64;

const named = (author: Author | undefined): string =>
  author?.agent === undefined
    ? (author?.id ?? "nobody")
    : `${author.id} in run ${author.agent.run} for ${author.agent.personId}`;

function objectsIn(log: Log) {
  const { state, output } = step(newState, {
    kind: { case: "load", value: { after: 0, entries: [...log] } },
  });

  if (output.case !== "done") {
    throw new Error(`the model does not read the log: ${output.case}`);
  }

  return viewObjects(state.confirmed.document);
}

export type CardInLog = {
  readonly id: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly writer: string;
};

export type StrokeInLog = {
  readonly id: string;
  readonly ink: Ink;
  readonly writer: string;
};

export function cardsIn(log: Log): Array<CardInLog> {
  return objectsIn(log).flatMap(({ id, type, point, fields }) => {
    if (type !== "card") {
      return [];
    }

    const title = fields.find(({ name }) => name === "title");

    return [
      {
        id,
        title: String(valueOf(fields, "title")),
        x: point.x / 64,
        y: point.y / 64,
        width: pixels(valueOf(fields, "width")),
        height: pixels(valueOf(fields, "height")),
        writer: named(title?.writer),
      },
    ];
  });
}

export function strokesIn(log: Log): Array<StrokeInLog> {
  return objectsIn(log).flatMap(({ id, type, fields }) => {
    if (type !== "stroke") {
      return [];
    }

    const inkField = fields.find(({ name }) => name === "ink");
    const text = safeParse(string(), valueOf(fields, "ink"));

    if (!text.success) {
      return [];
    }

    const ink = safeParse(Ink, JSON.parse(text.output));

    if (!ink.success) {
      return [];
    }

    return [
      {
        id,
        ink: ink.output,
        writer: named(inkField?.writer),
      },
    ];
  });
}

/** One entry of the log: what it is, and who wrote it. */
export type Line = { readonly kind: string; readonly writer: string };

export function linesIn(log: Log): Array<Line> {
  return readEntries([...log]).map((entry: Entry) => ({
    kind: entry.kind.case,
    writer: named(entry.writers[0]),
  }));
}

export function kindsIn(log: Log): Array<string> {
  return linesIn(log).map(({ kind }) => kind);
}
