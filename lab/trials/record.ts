import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { is, number, object, parse, picklist, string } from "valibot";

import { type Scenario, tasks } from "./tasks.ts";

export type RecordEvent = (event: object) => void;

export const skipped = ["MCP and tool descriptions", "live model"];

export function begin(
  folder: string,
  revision: string,
  scenario: Scenario,
  driver = "script/http",
) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${scenario}-${randomUUID()}.jsonl`);
  const start = performance.now();
  const events: Array<object> = [];

  const header = {
    driver,
    fixture: scenario === "organize" ? 1 : 3,
    revision,
    scenario,
    ...tasks[scenario],
    skipped: driver === "script/http" ? skipped : ["MCP and tool descriptions", "token counts"],
    tokens: null,
  };

  writeFileSync(file, `${JSON.stringify(header)}\n`, { flag: "wx", mode: 0o600 });

  const record: RecordEvent = (event) => {
    events.push(event);
    const entry = { ...event, elapsedMs: Math.round(performance.now() - start) };
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
  };

  return { file, record, events };
}

const Header = object({
  revision: string(),
  scenario: string(),
  description: string(),
  driver: string(),
  fixture: number(),
});

const End = object({ verdict: picklist(["passed", "failed", "incomplete"]), elapsedMs: number() });

export function summarize(file: string) {
  const lines = readFileSync(file, "utf8").split("\n");
  const partial = lines.pop();
  const first = lines.shift();
  const header = first ? parse(Header, JSON.parse(first)) : null;
  let calls = 0;
  const missing = new Set<string>();
  let last: unknown;

  for (const line of lines) {
    last = JSON.parse(line);

    if (is(object({ tool: string() }), last)) {
      calls++;
    }

    if (is(object({ skipped: string() }), last)) {
      missing.add(last.skipped);
    }
  }

  const complete = !partial && header && is(End, last) ? last : null;

  return {
    ...header,
    calls,
    missing: [...missing].join(", "),
    verdict: complete?.verdict ?? "incomplete",
    elapsedMs: complete?.elapsedMs ?? null,
  };
}
