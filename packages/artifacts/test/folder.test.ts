import { execFile } from "node:child_process";
import node from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { hexOf } from "../src/files.ts";
import { type Disk, openFolder as open } from "../src/folder.ts";
import { type Event, eventOf, lostByPowerCut, watchedDisk } from "./disk.ts";
import { allIn, bytes, nameIn, testFiles, whatItHas } from "./suite.ts";

const failTest = (problem: string): never => {
  throw new Error(problem);
};

const openFolder = (path: string, disk: Disk = node) => open(path, { tell: failTest, disk });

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
    open(root, {
      tell: () => {},
      disk: watchedDisk((step, path) => {
        asked.push(path);

        if (step === "before the flush of a folder" && path === broken) {
          throw new Error("the disk is gone");
        }
      }),
    }).then(() => "it opened", String);

  for (let folder = root; folder !== dirname(folder); folder = dirname(folder)) {
    expect(await openWith(folder)).toBe("Error: the disk is gone");
  }

  expect(await openWith("/")).toBe("Error: the disk is gone");
  expect(await openWith("nowhere")).toBe("it opened");
  expect(asked).toContain("/");
  await expect(openFolder(join(root, "not there"))).rejects.toThrow("ENOENT");
});

const failWith = (code: string): never => {
  throw Object.assign(new Error(`the disk said ${code}`), { code });
};

test.for([
  ["EACCES", "EINVAL"],
  ["EPERM", "ENOTSUP"],
] as const)(
  "a folder above that knows only %s is skipped, and the host hears it once",
  async ([noOpen, noFlush]) => {
    const root = await rootOfTest();
    const told: Array<string> = [];
    const [above, higher] = [dirname(root), dirname(dirname(root))];

    const disk: Disk = {
      ...node,
      open: async (path, flags) => {
        if (path === above) {
          failWith(noOpen);
        }

        const handle = await node.open(path, flags);

        return {
          writeFile: (content) => handle.writeFile(content),
          close: () => handle.close(),
          sync: async () => (path === higher ? failWith(noFlush) : handle.sync()),
        };
      },
    };

    const files = await open(root, { tell: (problem) => told.push(problem), disk });
    const name = await nameIn("a");

    await files.put(name, bytes(1));
    expect(await whatItHas(files, name)).toBe("1");
    expect(told).toEqual([
      `this server cannot flush ${above} and ${higher}. If a folder in there is new, a power cut can take it with all files of artifacts`,
    ]);
  },
);

test.for(["EACCES", "EINVAL"])("the place itself must be flushed: %s", async (code) => {
  const root = await rootOfTest();

  const disk: Disk = {
    ...node,
    open: async (path, flags) => (path === root ? failWith(code) : node.open(path, flags)),
  };

  await expect(openFolder(root, disk)).rejects.toThrow(code);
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

test("a place behind a link is flushed where it really is", async () => {
  const [root, other] = [await rootOfTest(), await rootOfTest()];
  const events: Array<Event> = [];
  const name = await nameIn("a");

  await node.symlink(root, join(other, "link"));
  await (await openFolder(join(other, "link"), record(events))).put(name, bytes(1, 2));
  expect(lostByPowerCut(events, join(root, name))).toEqual([]);
});

test("files that are not ours are not in a list", async () => {
  const root = await rootOfTest();
  const files = await openFolder(root);
  const name = await nameIn("a");
  const [canvas, artifact] = [join(root, dirname(dirname(name))), join(root, dirname(name))];

  await files.put(name, bytes(1));

  for (const file of [".DS_Store", "0", "g".repeat(32), "A".repeat(32), "0".repeat(64)]) {
    await node.writeFile(join(artifact, file), "x");
  }

  for (const folder of ["notes", "0", "g".repeat(64)]) {
    await node.mkdir(join(canvas, folder));
    await node.writeFile(join(canvas, folder, "0".repeat(32)), "x");
  }

  await node.writeFile(join(canvas, "0".repeat(64)), "x");
  await node.mkdir(join(artifact, "d".repeat(32)));
  await node.symlink(join(artifact, ".DS_Store"), join(artifact, "e".repeat(32)));

  expect(await allIn(files, "a")).toEqual({ [name]: 1 });
});

test("a folder that cannot be read is an error, and never looks empty", async () => {
  const files = await openFolder(await rootOfTest(), {
    ...node,
    readdir: async () => {
      throw Object.assign(new Error("the disk is broken"), { code: "EIO" });
    },
  });

  await expect(allIn(files, "a")).rejects.toThrow("the disk is broken");
});

test("only the folder of a canvas can be listed", async () => {
  const files = await openFolder(await rootOfTest());

  await expect(files.list("..")[Symbol.asyncIterator]().next()).rejects.toThrow(
    '".." is not the folder of a canvas',
  );
  await expect(files.list("a".repeat(63))[Symbol.asyncIterator]().next()).rejects.toThrow(
    "is not the folder of a canvas",
  );
});

function countingDisk() {
  const counts = { flushes: 0, open: 0, isFull: false };

  const disk: Disk = {
    mkdir: async () => {},
    open: async (_, flags) => {
      counts.open += 1;

      return {
        writeFile: async () => {
          if (counts.isFull) {
            throw new Error("the disk is full");
          }
        },
        sync: async () => {
          counts.flushes += flags === "r" ? 1 : 0;
        },
        close: async () => {
          counts.open -= 1;
        },
      };
    },
    readdir: async () => [],
    readFile: async () => bytes(),
    realpath: async (path) => path,
    stat: async () => ({ size: 0 }),
    statfs: async () => ({ bavail: 2, blocks: 10, bsize: 4096 }),
  };

  return { counts, disk };
}

test("the space is what a normal user can still write", async () => {
  expect(await (await openFolder("/files", countingDisk().disk)).space()).toEqual({
    ...{ free: 8192, size: 40_960 },
  });
});

test("every file is closed, also after an error", async () => {
  const { counts, disk } = countingDisk();
  const files = await openFolder("/files", disk);

  await files.put(await nameIn("a"), bytes(1));
  counts.isFull = true;
  await expect(files.put(await nameIn("a"), bytes(1))).rejects.toThrow("the disk is full");
  expect(counts.open).toBe(0);
});

const folder = (artifact: number): string => artifact.toString(16).padStart(64, "0");

test("a known folder is flushed once, and only the last 10,000 are known", async () => {
  const { counts, disk } = countingDisk();
  const files = await openFolder("/files", disk);
  const file = "0".repeat(32);

  const flushesFor = async (artifact: number): Promise<number> => {
    const before = counts.flushes;

    await files.put(`${folder(0)}/${folder(artifact)}/${file}`, bytes(1));

    return counts.flushes - before;
  };

  expect([await flushesFor(1), await flushesFor(1), await flushesFor(2)]).toEqual([3, 1, 2]);

  for (let artifact = 3; artifact < 10_000; artifact += 1) {
    await flushesFor(artifact);
  }

  expect(await flushesFor(1)).toBe(1);
  await flushesFor(10_000);
  expect(await flushesFor(1)).toBe(3);
});

const runUntil = (
  root: string,
  step: number,
  names: ReadonlyArray<string>,
): Promise<Array<string>> =>
  new Promise((resolve, reject) => {
    const script = join(import.meta.dirname, "dying.ts");

    execFile(process.execPath, [script, root, `${step}`, ...names], (_, output, problem) => {
      const lines = output.trim().split("\n");

      if (/^(?:died|ended)/u.test(lines.at(-1) ?? "")) {
        resolve(lines);
      } else {
        reject(new Error(`the process ended by itself: ${problem}`));
      }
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
