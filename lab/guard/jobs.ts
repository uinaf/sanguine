import { CouldNotRun } from "../../tools/exit.ts";
import type { Reading } from "./break.ts";

export function chooseJobs(wanted: string | undefined, processors: number, root: boolean): number {
  const jobs = Number(wanted ?? (root ? 1 : Math.ceil(processors / 2)));

  if (!Number.isInteger(jobs) || jobs < 1) {
    throw new CouldNotRun(`--jobs needs a whole number from 1. Got "${wanted}"`);
  }

  if (root && jobs > 1) {
    throw new CouldNotRun(
      "root can write to files that all copies share. Run several jobs as a normal user, or one job",
    );
  }

  return jobs;
}

/** readFolder gives every runner the same order. Keep every control and every error. */
export function choosePart(readings: Array<Reading>, wanted: string): Array<Reading> {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(wanted);
  const part = Number(match?.[1]);
  const total = Number(match?.[2]);

  if (!Number.isSafeInteger(total) || part > total) {
    throw new CouldNotRun(`--part needs a number and a total, like 1/3. Got "${wanted}"`);
  }

  const selected: Array<Reading> = [];
  let count = 0;

  for (const each of readings) {
    if (each.tag === "unreadable" || each.planted.expect !== undefined) {
      selected.push(each);
      continue;
    }

    if (count % total === part - 1) {
      selected.push(each);
    }

    count += 1;
  }

  if (total > count) {
    throw new CouldNotRun(`--part asks for ${total} parts of ${count} breaks`);
  }

  return selected;
}
