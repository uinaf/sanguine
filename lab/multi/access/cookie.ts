import { createHash, randomBytes } from "node:crypto";
import { profileSeconds } from "../limits.ts";

const digest = (key: string) => createHash("sha256").update(key).digest();

export function profileCookie(port: number) {
  const prefix = `sang665_${port}=`;

  const headerFor = (key: string, seconds: number) =>
    `${prefix}${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;

  return {
    issue(seconds = profileSeconds) {
      const key = randomBytes(32).toString("hex");

      return {
        hash: digest(key),
        cookie: headerFor(key, seconds),
      };
    },
    read(header: string | null | undefined) {
      const matches = (header ?? "")
        .split(";")
        .map((item) => item.trim())
        .filter((item) => item.startsWith(prefix));

      if (!matches.length) {
        return { status: "absent" } as const;
      }

      const key = matches.length === 1 ? matches[0]?.slice(prefix.length) : undefined;

      return key && /^[a-f0-9]{64}$/u.test(key)
        ? ({
            status: "present",
            hash: digest(key),
            renew: () => headerFor(key, profileSeconds),
          } as const)
        : ({ status: "invalid" } as const);
    },
  };
}
