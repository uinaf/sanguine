import { existsSync } from "node:fs";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { secret } from "../../access/test/by-hand.ts";
import { openTeamHost } from "../src/team.ts";
import { newFolder, open, start } from "./harness.ts";

const ears = { report: () => {}, note: () => {} };
const short = "s".repeat(31);
const isGated = "Until durable removal is qualified for network use (#48)";

function watchExit() {
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("the process ended");
  });

  onTestFinished(() => {
    exit.mockRestore();
  });

  return exit;
}

test.each([
  // @ts-expect-error nobody could come in
  ["no access", (file: string) => openTeamHost({ file, ...ears }), 'needs the option "access"'],
  [
    "no list of secrets",
    // @ts-expect-error a secret alone is no list
    (file: string) => openTeamHost({ file, ...ears, access: { secrets: secret } }),
    'needs "secrets" as a list of strings',
  ],
  [
    "an empty list",
    // @ts-expect-error a server needs a secret
    (file: string) => openTeamHost({ file, ...ears, access: { secrets: [] } }),
    "needs at least one secret",
  ],
  [
    "a variable that is not set",
    // @ts-expect-error it may be missing
    (file: string) => openTeamHost({ file, ...ears, access: { secrets: [undefined] } }),
    'needs "secrets" as a list of strings',
  ],
  [
    "a list inside the list",
    // @ts-expect-error a list is no secret
    (file: string) => openTeamHost({ file, ...ears, access: { secrets: [[secret]] } }),
    'needs "secrets" as a list of strings',
  ],
  [
    "a short secret behind a good one",
    (file: string) => openTeamHost({ file, ...ears, access: { secrets: [secret, short] } }),
    "has 31 bytes and needs at least 32",
  ],
])("with %s it throws one sentence, before the storage opens", async (_, begin, sentence) => {
  const file = join(newFolder(), "canvas.db");
  const exit = watchExit();

  await expect(begin(file)).rejects.toMatchObject({
    ...{ name: "Refusal", message: expect.stringContaining(sentence) },
  });
  expect(existsSync(file)).toBe(false);
  expect(exit).not.toHaveBeenCalled();
});

test("while network use awaits qualification it throws, and leaves the storage to the next server", async () => {
  const file = join(newFolder(), "canvas.db");
  const exit = watchExit();

  await expect(openTeamHost({ file, ...ears, access: { secrets: [secret] } })).rejects.toThrow(
    isGated,
  );
  expect(exit).not.toHaveBeenCalled();
  expect((await open({ file })).problems).toEqual([]);
});

test.each([
  ["a short secret", short, "has 31 bytes and needs at least 32"],
  ["a good secret, while network use awaits qualification", secret, isGated],
])("a program that says it and ends with 1: %s", async (_, given, sentence) => {
  const folder = newFolder();
  const running = start("team-host.ts", folder, [join(folder, "canvas.db"), given]);

  expect(await running.ended).toMatchObject({ code: 1 });
  expect(running.texts.problems).toContain(sentence);
  expect(running.texts.problems).not.toContain(given);
});
