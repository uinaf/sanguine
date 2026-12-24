import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { is, object, parse, string } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { Film } from "./schemas.ts";

const run = promisify(execFile);
const patienceMs = 60_000;
const mostBytes = 256 * 1024 * 1024;

const Said = object({ stderr: string() });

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
    const said = is(Said, cause) ? cause.stderr.trim() : "";

    throw new CouldNotRun(said === "" ? "the story did not play to its end" : said, { cause });
  }
}
