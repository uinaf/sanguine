import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import {
  array,
  type InferOutput,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
} from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";

const run = promisify(execFile);
const patienceMs = 60_000;
const mostBytes = 256 * 1024 * 1024;

const Person = object({
  name: string(),
  connection: picklist(["offline", "hello", "live", "closed"]),
  cards: array(object({ id: string(), fields: array(string()) })),
  /** Its own edits without an end. */
  open: array(string()),
});

const Frame = object({
  at: number(),
  /** What the story did to get here. */
  happened: array(string()),
  people: array(Person),
  stored: number(),
});

export const Film = object({
  token: string(),
  frames: array(Frame),
  digest: string(),
  verdict: object({
    title: string(),
    promise: optional(string()),
    expected: optional(string()),
    seen: optional(string()),
  }),
});

export type Film = InferOutput<typeof Film>;

export type Frame = InferOutput<typeof Frame>;

/** In its own process, so a story that never ends cannot stop the panel. */
export async function shoot(token: string): Promise<Film> {
  try {
    const { stdout } = await run(
      process.execPath,
      [join(import.meta.dirname, "camera.ts"), token],
      { timeout: patienceMs, maxBuffer: mostBytes },
    );

    return parse(Film, JSON.parse(stdout));
  } catch (cause) {
    const said = cause instanceof Error && "stderr" in cause ? String(cause.stderr).trim() : "";

    throw new CouldNotRun(said === "" ? "the story did not play to its end" : said, { cause });
  }
}
