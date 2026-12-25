import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";

export type Finished = {
  ok: boolean;
  code: number | null;
  tooSlow: boolean;
  output: string;
};

const running = new Set<number>();

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {}
}

export function stopEverything(): void {
  for (const pid of running) {
    killGroup(pid);
  }
}

type Place = {
  cwd: string;
  limitMs: number;
  spentMs?: number;
  env?: NodeJS.ProcessEnv;
};

/** Runs a command in a process group of its own, and leaves nothing of it running. */
export async function run(
  command: string,
  args: Array<string>,
  { cwd, limitMs, spentMs = 0, env = process.env }: Place,
): Promise<Finished> {
  const child = spawn(command, args, {
    cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, NO_COLOR: "1", FORCE_COLOR: undefined },
  });

  const { pid } = child;

  if (pid === undefined) {
    const failed: Array<unknown> = await once(child, "error");

    return { ok: false, code: null, tooSlow: false, output: String(failed[0]) };
  }

  let tooSlow = false;

  const timer = setTimeout(
    () => {
      tooSlow = true;
      killGroup(pid);
    },
    Math.max(1, limitMs - spentMs),
  );

  running.add(pid);

  const [out, problems] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);

  clearTimeout(timer);
  killGroup(pid);
  running.delete(pid);

  const said = `${out}${problems}`.trim();
  const shared = spentMs === 0 ? "" : " together with what ran before it";
  const why = `it ran longer than its limit of ${limitMs / 1000} s${shared} and was stopped`;

  return {
    ok: child.exitCode === 0 && !tooSlow,
    code: child.exitCode,
    tooSlow,
    output: tooSlow ? [why, said].join("\n").trim() : said,
  };
}
