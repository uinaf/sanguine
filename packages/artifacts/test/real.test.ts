import { execFile } from "node:child_process";
import node from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, onTestFinished, test } from "vite-plus/test";

import { settings } from "../../journal/test/sqlite-file.ts";
import { takes } from "../../testing/src/takes.ts";
import { openReal, type Real } from "./real.ts";
import { revisionIn, saveOf, saveTwice } from "./save.ts";

async function newRoot(): Promise<string> {
  const root = await node.realpath(await node.mkdtemp(join(tmpdir(), "sanguine-saves-")));

  await node.mkdir(join(root, "files"));
  onTestFinished(() => node.rm(root, { recursive: true, force: true }));

  return root;
}

async function open(...[root, options]: Parameters<typeof openReal>): Promise<Real> {
  const real = await openReal(root, options);

  onTestFinished(real.close);

  return real;
}

const page = { "index.html": "one" };
const history = "history";

test("the next owner finds the saves of the last one", async () => {
  const root = await newRoot();
  const revisions = await saveTwice((await open(root)).saves.save);
  const next = await open(root);

  expect(await saveTwice(next.saves.save)).toEqual(revisions);
  expect(await next.room.head("page")).toBe(2);
  expect(await next.room.head("another page")).toBe(0);
});

test("a server that lost its canvas saves, refuses and finds nothing more", async () => {
  const root = await newRoot();
  const old = await open(root);
  const next = await open(root);

  expect(await old.saves.save(await saveOf(page, { history }))).toEqual({ tag: "open" });
  expect(old.room.ended.aborted).toBe(true);
  expect(await next.room.head("page")).toBe(0);
});

test("a server that lost its canvas reads nothing from a log, and its room ends", async () => {
  const root = await newRoot();

  for (const call of ["find", "head", "read"] as const) {
    const old = await open(root);

    await open(root);

    const asked = {
      find: () => old.room.find("page", new Uint8Array(16)),
      head: () => old.room.head("page"),
      read: () => old.room.read("page", 1),
    }[call]();

    await expect(asked, call).rejects.toThrow("other_fence");
    expect(old.room.ended.aborted, call).toBe(true);
  }
});

test("a canvas that is taken while a save sends its entry has no entry of the old server", async () => {
  const root = await newRoot();

  const old = await open(root, {
    around: (journal) => ({
      ...journal,
      commit: async (batch) => {
        await takes(journal, "canvas");

        return journal.commit(batch);
      },
    }),
  });

  expect(await old.saves.save(await saveOf(page, { history }))).toEqual({ tag: "open" });
  expect(await (await open(root)).room.head("page")).toBe(0);
});

test("a server that does not know of a restore yet saves nothing", async () => {
  const root = await newRoot();
  const old = await open(root);
  const database = new DatabaseSync(join(root, "canvas.db"));

  database.exec(settings);
  database.prepare("UPDATE canvas SET history = ?").run("restored");
  database.close();
  expect(await old.saves.save(await saveOf(page, { history }))).toEqual({ tag: "open" });

  const next = await open(root);

  expect(await next.saves.save(await saveOf(page, { history }))).toEqual({ tag: "unknown" });
  expect(await next.saves.save(await saveOf(page, { history: "restored" }))).toMatchObject({
    tag: "saved",
  });
});

test("an answer that is lost does not store a save twice", async () => {
  const root = await newRoot();
  let tries = 0;

  const real = await open(root, {
    around: (journal) => ({
      ...journal,
      commit: async (batch) => {
        const answer = await journal.commit(batch);

        tries += 1;

        return tries === 1 ? { tag: "unknown" } : answer;
      },
    }),
  });

  revisionIn(await real.saves.save(await saveOf(page, { history })));
  expect(tries).toBe(2);
  expect(await real.room.head("page")).toBe(1);
});

const runUntil = (root: string, step: number): Promise<Array<string>> =>
  new Promise((resolve, reject) => {
    const script = join(import.meta.dirname, "saving.ts");

    execFile(process.execPath, [script, root, `${step}`], (_, output, problem) => {
      const lines = output.trim().split("\n");

      if (/^(?:died|ended)/u.test(lines.at(-1) ?? "")) {
        resolve(lines);
      } else {
        reject(new Error(`the process ended by itself: ${problem}`));
      }
    });
  });

test("a save that is killed at any step is stored once by the next owner", async () => {
  const deaths: Array<string> = [];

  for (let step = 1; deaths.at(-1) !== "ended"; step += 1) {
    const root = await newRoot();
    const lines = await runUntil(root, step);
    const heard = lines.flatMap((line) => (line.startsWith("saved ") ? [line.slice(6)] : []));
    const { saves, room, close } = await openReal(root);
    const revisions = await saveTwice(saves.save);

    const again = await saves.save(
      await saveOf({ "index.html": "one", "a.css": "red" }, { history }),
    );

    deaths.push(lines.at(-1) ?? "nothing");
    expect(revisions.slice(0, heard.length), lines.at(-1)).toEqual(heard);
    expect(again).toEqual({ tag: "saved", revision: revisions[0], damaged: [] });
    expect(await room.head("page")).toBe(2);
    close();
  }

  expect(new Set(deaths)).toEqual(
    new Set([
      ...["died before the folder", "died after the folder"],
      ...["died before the flush of a folder", "died after the flush of a folder"],
      ...["died before the file", "died after the file"],
      ...["died before the write", "died in the middle of the write", "died after the write"],
      ...["died before the flush of a file", "died after the flush of a file"],
      ...["died before the entry", "died after the entry", "ended"],
    ]),
  );
});
