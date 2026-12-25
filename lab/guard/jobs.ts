import { CouldNotRun } from "../../tools/exit.ts";

export function chooseShard<Each>(all: Array<Each>, wanted = "1/1"): Array<Each> {
  const [shard = 0, shards = 0] = /^\d+\/\d+$/u.test(wanted) ? wanted.split("/").map(Number) : [];

  if (shard < 1 || shard > shards) {
    throw new CouldNotRun(`--shard needs a part of all, such as 1/3. Got "${wanted}"`);
  }

  return all.filter((_, index) => index % shards === shard - 1);
}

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
