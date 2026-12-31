import { is, literal, minLength, number, pipe, strictObject, strictTuple, string } from "valibot";

import { requireThat } from "./judge.ts";
import type { RecordEvent } from "./record.ts";

type Tool = "start" | "read" | "edit" | "suggest" | "finish";

type Expected =
  | "not_allowed"
  | "held"
  | "changed"
  | "run_ended"
  | "stopped_by_person"
  | "withhold"
  | "withhold refusal"
  | "stale_observation";

export class Unknown extends Error {
  override name = Unknown.name;
}

export function caller(
  url: string,
  record: RecordEvent,
  signal: AbortSignal,
  canvas = "street-party",
) {
  return async (tool: Tool, input: object, expected?: Expected) => {
    record({ tool, input });

    const response = await fetch(
      `${url}/sanguine/canvas/${encodeURIComponent(canvas)}/tools/${tool}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        redirect: "error",
        signal,
      },
    );

    if (expected === "withhold" || expected === "withhold refusal") {
      if (expected === "withhold refusal") {
        const withheld = await response.text();
        record({ withheld });
        requireThat(
          withheld.startsWith("Not saved: changed.") && rows(withheld)[0]?.week === 20,
          "expected the new week in the withheld conflict",
        );
      } else {
        await response.body?.cancel();
      }

      record({ outcome: "withheld by script", status: response.status });
      requireThat(
        response.status === (expected === "withhold" ? 200 : 409),
        "unexpected withheld status",
      );

      return "";
    }

    const { status } = response;

    if (![200, 400, 409].includes(status)) {
      await response.body?.cancel();
      record({ status, outcome: "unavailable" });
      throw new Error("tools unavailable");
    }

    const text = await response.text();

    const outcome = text.startsWith("Not known")
      ? "unknown"
      : status === 200
        ? "done"
        : status === 409
          ? "refused"
          : "invalid";

    record({ status, outcome, text });

    if (outcome === "unknown") {
      throw new Unknown();
    }

    const code = text.split("\n")[0];

    requireThat(
      expected === undefined ? status === 200 : status === 409 && code?.includes(`: ${expected}.`),
      `unexpected ${tool} answer`,
    );

    return text;
  };
}

export type Call = ReturnType<typeof caller>;

export function runName(text: string) {
  const name = /^Your run is ([\w-]+)\./u.exec(text)?.[1];
  requireThat(name, "missing run name");

  return name;
}

export function stopName(text: string) {
  const name = /"after_stop": "([\w-]+)"/u.exec(text)?.[1];
  requireThat(name, "missing Stop reminder");

  return name;
}

const name = pipe(string(), minLength(1));

const row = strictTuple([
  name,
  literal("task"),
  strictObject({ title: string(), week: number(), owner: string(), note: string() }),
  name,
]);

function marked(text: string) {
  const data = /^<canvas-data (\w+)>\n(.*?)\n<\/canvas-data \1>$/msu.exec(text);
  requireThat(data?.[2], "missing marked rows");

  return data[2].split("\n");
}

export function conflictRows(text: string, record: RecordEvent) {
  const lines = marked(text);

  if (lines.length === 1 && lines[0] && is(name, JSON.parse(lines[0]))) {
    record({ skipped: "changed supplies no observation" });

    return [];
  }

  return rows(text);
}

export function rows(text: string) {
  return marked(text).map((line) => {
    const value: unknown = JSON.parse(line);
    requireThat(is(row, value), "expected a complete task row");
    const [id, , fields, ref] = value;
    requireThat(id !== ref, "missing observation reference");

    return { id, ...fields, ref };
  });
}

const placedRow = strictTuple([
  name,
  literal("card"),
  strictObject({
    title: string(),
    x: number(),
    y: number(),
    width: number(),
    height: number(),
  }),
  name,
]);

export function placedRows(text: string) {
  return marked(text).map((line) => {
    const value: unknown = JSON.parse(line);
    requireThat(is(placedRow, value), "expected a complete placed card row");
    const [id, , fields, ref] = value;
    requireThat(id !== ref, "missing observation reference");

    return { id, ...fields, ref };
  });
}
