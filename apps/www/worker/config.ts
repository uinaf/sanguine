import { checkSecrets } from "@sanguine.build/access/inside";
import type { Bindings as RoomBindings, ObjectNamespace } from "@sanguine.build/cloudflare";
import {
  check,
  type InferOutput,
  minLength,
  nonEmpty,
  object,
  optional,
  pipe,
  rawCheck,
  regex,
  safeParse,
  string,
  transform,
  trim,
} from "valibot";

import type { Fetcher } from "./platform.ts";

const Config = object({
  ORIGIN: pipe(
    string(),
    check((value) => {
      const url = URL.parse(value);

      return url?.protocol === "https:" && url.origin === value;
    }),
  ),
  ACCESS_ISSUER: pipe(string(), regex(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/u)),
  ACCESS_AUDIENCE: pipe(string(), nonEmpty()),
  PASS_SECRET: pipe(
    string(),
    rawCheck(({ dataset, addIssue }) => {
      try {
        checkSecrets([dataset.typed ? dataset.value : ""]);
      } catch {
        addIssue();
      }
    }),
  ),
  OWNER: optional(
    pipe(
      string(),
      trim(),
      transform((email) => email.toLowerCase()),
      nonEmpty(),
    ),
  ),
  ARTIST_KEY: optional(pipe(string(), trim(), nonEmpty())),
  TESTERS: pipe(
    string(),
    transform((list) =>
      list
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email !== ""),
    ),
    minLength(1),
    transform((emails) => new Set(emails)),
  ),
});

export type Config = InferOutput<typeof Config>;

export type Env = RoomBindings & {
  readonly ENTRANCE: ObjectNamespace;
  readonly ASSETS: Fetcher;
} & Readonly<Partial<Record<keyof Config, string>>>;

/** Nothing when one setting is missing or wrong. Then the Worker serves nobody. */
export function readConfig(env: Env): Config | undefined {
  const { success, output, issues } = safeParse(Config, env);

  if (!success) {
    const names = issues.map(({ path }) => String(path?.[0].key));

    // oxlint-disable-next-line no-console -- The operator reads the logs. They never have a value.
    console.error(`This host is closed. Wrong or missing: ${names.join(", ")}`);
  }

  return success ? output : undefined;
}
