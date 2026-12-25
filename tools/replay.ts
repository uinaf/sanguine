const inWorkspace = (pattern: string) => ({ pattern, base: "workspace" as const });

/** Lets a task replay its last result until a file that it read, or one of these, changes. */
export const replay = {
  env: ["EFFECT", "SANGUINE_*", "SCHEMA_FUZZ_*"],
  untrackedEnv: ["GITHUB_ACTIONS"],
  input: [
    { auto: true },
    ...[".node-version", "lab/bench/syncs.c", "!.sanguine/**", "!blood/.blood/**"].map(inWorkspace),
  ],
  output: [],
};
