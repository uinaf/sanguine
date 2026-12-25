import { execFile } from "node:child_process";
import node from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { hexOf } from "../src/files.ts";
import { openFolder } from "../src/folder.ts";
import { type Event, eventOf, lostByPowerCut, watchedDisk } from "./disk.ts";
import { allIn, bytes, nameIn, testFiles, whatItHas } from "./suite.ts";

const newRoot = async (): Promise<string> =>
  node.realpath(await node.mkdtemp(join(tmpdir(), "sanguine-files-")));

async function rootOfTest(): Promise<string> {
  const root = await newRoot();

  onTestFinished(() => node.rm(root, { recursive: true, force: true }));

  return root;
}

testFiles(async () => {
  const root = await newRoot();

  return {
    open: () => openFolder(root),
    close: () => node.rm(root, { recursive: true, force: true }),
  };
});

function record(events: Array<Event>) {
  return watchedDisk((step, path) => {
    events.push(...eventOf(step, path));
  });
}

test("a file and all folders above it are flushed before put resolves", async () => {
  const root = await rootOfTest();
  const events: Array<Event> = [];
  const files = await openFolder(root, record(events));

  for (const artifact of ["1", "1", "2"]) {
    const name = await nameIn("a", artifact);

    await files.put(name, bytes(1, 2));
    expect(lostByPowerCut(events, join(root, name))).toEqual([]);
  }
});

test("a folder that another process made and did not flush is flushed", async () => {
  const root = await rootOfTest();
  const name = await nameIn("a");
  const events: Array<Event> = [];
  const files = await openFolder(root, record(events));
  const artifact = join(root, dirname(name));

  await node.mkdir(artifact, { recursive: true });
  events.push({ what: "make", path: dirname(artifact) }, { what: "make", path: artifact });
  await files.put(name, bytes(1, 2));
  expect(lostByPowerCut(events, join(root, name))).toEqual([]);
});

test("a save does not trust a folder that another save has not flushed yet", async () => {
  const root = await rootOfTest();
  const events: Array<Event> = [];
  const [one, other] = [await nameIn("a"), await nameIn("a")];
  const folder = dirname(join(root, one));
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();
  let waits = 0;

  const disk = watchedDisk(async (step, path) => {
    if (step === "before the flush of a folder" && path === dirname(folder) && waits === 0) {
      waits += 1;
      await held;
    }

    events.push(...eventOf(step, path));
  });

  const files = await openFolder(root, disk);
  const first = files.put(one, bytes(1));

  await expect.poll(() => waits).toBe(1);
  await files.put(other, bytes(2));

  const lost = lostByPowerCut(events, join(root, other));

  goOn();
  await first;
  expect(lost).toEqual([]);
  expect(lostByPowerCut(events, join(root, one))).toEqual([]);
});

test("a place whose folders cannot be flushed does not open", async () => {
  const root = await rootOfTest();
  const asked: Array<string> = [];

  const openWith = (broken: string): Promise<string> =>
    openFolder(
      root,
      watchedDisk((step, path) => {
        asked.push(path);

        if (step === "before the flush of a folder" && path === broken) {
          throw new Error("the disk is gone");
        }
      }),
    ).then(() => "it opened", String);

  for (let folder = root; folder !== dirname(folder); folder = dirname(folder)) {
    expect(await openWith(folder)).toBe("Error: the disk is gone");
  }

  expect(await openWith("/")).toBe("Error: the disk is gone");
  expect(await openWith("nowhere")).toBe("it opened");
  expect(asked).toContain("/");
  await expect(openFolder(join(root, "not there"))).rejects.toThrow("ENOENT");
});

test("a file that could not be flushed is an error", async () => {
  const root = await rootOfTest();
  let broken = "";

  const files = await openFolder(
    root,
    watchedDisk((step) => {
      if (step === broken) {
        throw new Error(`the disk is full ${step}`);
      }
    }),
  );

  for (const step of [
    "before the folder",
    "before the file",
    "in the middle of the write",
    "before the flush of a file",
    "before the flush of a folder",
  ]) {
    broken = step;
    await expect(files.put(await nameIn(step), bytes(1, 2)), step).rejects.toThrow(
      `the disk is full ${step}`,
    );
  }

  broken = "";

  const name = await nameIn("before the flush of a folder");

  await files.put(name, bytes(1));
  expect(await whatItHas(files, name)).toBe("1");
});

test("files that are not ours are not in a list", async () => {
  const root = await rootOfTest();
  const files = await openFolder(root);
  const name = await nameIn("a");

  await files.put(name, bytes(1));
  await node.writeFile(join(root, dirname(name), ".DS_Store"), "x");
  await node.writeFile(join(root, dirname(dirname(name)), "notes"), "x");
  expect(await allIn(files, "a")).toEqual({ [name]: 1 });
});

test("the space is that of the disk", async () => {
  const space = await (await openFolder(await rootOfTest())).space();

  if (space === "unknown") {
    throw new Error("a disk knows its space");
  }

  const { bavail, blocks, bsize } = await node.statfs(tmpdir());

  expect(space.size).toBe(blocks * bsize);
  expect(Math.abs(space.free - bavail * bsize)).toBeLessThan(space.size / 10);
});

const runUntil = (
  root: string,
  step: number,
  names: ReadonlyArray<string>,
): Promise<Array<string>> =>
  new Promise((resolve) => {
    const script = join(import.meta.dirname, "dying.ts");

    execFile(process.execPath, [script, root, `${step}`, ...names], (_, output) => {
      resolve(output.trim().split("\n"));
    });
  });

test("a process that is killed at any step loses no file that was put", async () => {
  const root = await rootOfTest();
  const steps: Array<string> = [];
  const wrong: Array<string> = [];

  for (let step = 1; steps.at(-1) !== "ended"; step += 1) {
    const canvas = `canvas ${step}`;
    const names = [await nameIn(canvas, "1"), await nameIn(canvas, "1"), await nameIn(canvas, "2")];
    const lines = await runUntil(root, step, names);
    const put = lines.flatMap((line) => (line.startsWith("put ") ? [line.slice(4)] : []));
    const files = await openFolder(root);
    const listed = await allIn(files, canvas);

    steps.push(lines.at(-1) ?? "nothing");

    for (const name of put) {
      const content = await files.get(name);

      if (
        content === "missing" ||
        content.length !== 100_000 ||
        content.some((each) => each !== 7)
      ) {
        wrong.push(`${lines.at(-1)}: a file is lost or changed`);
      }

      if (listed[name] !== 100_000) {
        wrong.push(`${lines.at(-1)}: a file is not in the list`);
      }
    }

    const later = await nameIn(canvas, "1");

    await files.put(later, bytes(1));

    if ((await whatItHas(files, later)) !== "1") {
      wrong.push(`${lines.at(-1)}: nothing can be put after it`);
    }
  }

  expect(wrong).toEqual([]);
  expect(new Set(steps)).toEqual(
    new Set([
      ...["died before the folder", "died after the folder"],
      ...["died before the flush of a folder", "died after the flush of a folder"],
      ...["died before the file", "died after the file"],
      ...["died before the write", "died in the middle of the write", "died after the write"],
      ...["died before the flush of a file", "died after the flush of a file", "ended"],
    ]),
  );
});

test("only the digest of an id reaches the disk", async () => {
  expect(await hexOf("../ann's canvas")).toBe(
    "8dc3cbb65fbbe36e5398ac4668443a17a98b0502bd8aa9708dc8571e67d31aa0",
  );
});
