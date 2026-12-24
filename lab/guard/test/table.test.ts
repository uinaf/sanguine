import { globSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { object, optional, parse, record, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { readFolder } from "../break.ts";

const root = join(import.meta.dirname, "../../..");
const Package = object({ name: string(), scripts: optional(record(string(), string()), {}) });

async function findTask(name: string, task: string): Promise<Array<string>> {
  for (const path of globSync(["*/package.json", "{lab,tools,packages}/*/package.json"], {
    cwd: root,
  })) {
    const found = parse(Package, JSON.parse(await readFile(join(root, path), "utf8")));
    const tasks = join(root, dirname(path), "vite.config.ts");

    if (found.name === name) {
      return task in found.scripts || (await readFile(tasks, "utf8")).includes(`${task}: {`)
        ? [`${dirname(path)}/`]
        : [];
    }
  }

  return [];
}

async function findPlace(command: string): Promise<Array<string>> {
  const [, start = "", name = "", task = ""] =
    /^(?:pnpm exec vp test|node) (\S+)|^pnpm exec vp run (\S+)#(\S+)$/u.exec(command) ?? [];

  if (command === "pnpm guard") {
    return ["lab/guard/"];
  }

  return start === ""
    ? findTask(name, task)
    : globSync(`${start}*`, { cwd: root }).length > 0
      ? [start]
      : [];
}

async function readTable(): Promise<Array<{ row: string; commands: Array<string> }>> {
  const text = await readFile(join(root, "AGENTS.md"), "utf8");
  const [, section = ""] = text.split("### Which check proves which change\n");
  const [table = ""] = section.split("\n#");

  return table
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => {
      const cells = line.split("|").map((cell) => cell.trim());

      return {
        row: cells[1] ?? "",
        commands: /^Not built: #\d+$/u.test(cells[3] ?? "")
          ? []
          : [...(cells[3] ?? "").matchAll(/`([^`]+)`/gu)].map(([, command = ""]) => command),
      };
    });
}

test("AGENTS.md names a command that exists for the check of every deliberate break", async () => {
  const places: Array<string> = [];
  const wrong: Array<string> = [];

  for (const { row, commands } of await readTable()) {
    for (const command of commands) {
      const found = await findPlace(command);

      places.push(...found);
      wrong.push(...(found.length === 0 ? [`${row}: ${command}`] : []));
    }
  }

  const checks = (await readFolder(join(import.meta.dirname, "../breaks"))).flatMap((each) =>
    each.tag === "read" ? [each.planted.check.file] : [],
  );

  const missing = checks.filter((file) => !places.some((place) => file.startsWith(place)));

  expect(wrong, "commands that do not exist").toEqual([]);
  expect([...new Set(missing)], "checks without a row").toEqual([]);
});
