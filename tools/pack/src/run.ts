import { execFile } from "node:child_process";

export type Ended = { code: number; output: string; problems: string };

const limitMs = 120_000;

/** Without what pnpm and the test runner tell their children, because a user has none of it. */
const cleanEnvironment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(?:npm_|pnpm_|NODE_|VITEST|SANGUINE_|GUARD_)/iu.test(name),
    ),
  );

export function run(
  file: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env: Record<string, string> = {},
): Promise<Ended> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { cwd, env: { ...cleanEnvironment(), ...env }, timeout: limitMs, maxBuffer: 2 ** 26 },
      (error, output, problems) => {
        resolve({
          code: child.exitCode ?? -1,
          output,
          problems: child.exitCode === null ? `${problems}${error?.message ?? ""}` : problems,
        });
      },
    );
  });
}
