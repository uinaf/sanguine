import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { object, parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { readFolder } from "../break.ts";

const root = join(import.meta.dirname, "../../..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

const folders = new Map(
  globSync(["*/package.json", "{lab,tools,packages}/*/package.json"], { cwd: root }).map((path) => [
    parse(object({ name: string() }), JSON.parse(read(path))).name,
    dirname(path),
  ]),
);

function placeOf(command: string): string | undefined {
  const [, path, name = ""] =
    /^(?:pnpm exec vp test|node) (\S+)|^pnpm exec vp run (\S+)#verify$/u.exec(command) ?? [];

  return command === "pnpm guard" ? "lab/guard" : (path ?? folders.get(name));
}

function readCommands(): Array<string> {
  const [, section = ""] = read("AGENTS.md").split("### Which check proves which change\n");
  const [table = ""] = section.split("\n#");

  return table
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .flatMap((line) => [...(line.split("|")[3] ?? "").matchAll(/`([^`]+)`/gu)])
    .map(([, command = ""]) => command);
}

test("AGENTS.md has a command for the check of every deliberate break", async () => {
  const commands = readCommands();
  const places = commands.map((command) => placeOf(command));
  const readings = await readFolder(join(import.meta.dirname, "../breaks"));

  const checks = new Set(
    readings.flatMap((each) => (each.tag === "read" ? [each.planted.check.file] : [])),
  );

  expect(
    commands.filter((_, at) => !existsSync(join(root, places[at] ?? "no such place"))),
    "commands for a file, a folder or a package that does not exist",
  ).toEqual([]);

  expect(
    [...checks].filter(
      (file) => !places.some((place) => file === place || file.startsWith(`${place}/`)),
    ),
    "checks without a row",
  ).toEqual([]);
});
