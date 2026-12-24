import { CouldNotRun } from "../../tools/exit.ts";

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
