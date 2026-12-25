import { expect, onTestFinished, test, vi } from "vite-plus/test";

import "../../core/test/whole.ts";
import type { Files, Sized } from "../src/files.ts";
import { keptEachTime } from "../../room/test/kept.ts";
import { type CanvasSpace, type NoSpace, openQuota, type Space } from "../src/quota.ts";

const mebibyte = 1024 * 1024;
const gibibyte = 1024 * mebibyte;

type Fake = {
  files: Files;
  free: number;
  stored: Array<Sized>;
  next: Array<"fails" | "lands and fails" | Promise<void>>;
  measured: () => Promise<void>;
  isGone: boolean;
  listing: () => Promise<void>;
  listed: () => Promise<void>;
};

function newFake(free: number, size: number | "unknown" = 10 * gibibyte): Fake {
  const fake: Fake = {
    ...{ free, stored: [], next: [], measured: async () => {}, isGone: false },
    ...{ listing: async () => {}, listed: async () => {} },
    files: {
      put: async (name, content) => {
        const how = fake.next.shift();

        if (how === "fails") {
          throw new Error("no answer");
        }

        await (how === "lands and fails" ? undefined : how);
        fake.stored.push({ name, size: content.length });
        fake.free -= content.length;

        if (how === "lands and fails") {
          throw new Error("no answer");
        }
      },
      get: async () => "missing",
      list: async function* list(canvas) {
        if (fake.isGone) {
          throw new Error("the disk is gone");
        }

        await fake.listing();

        for (const file of [...fake.stored]) {
          yield file.name.startsWith(`${canvas}/`) ? [file] : [];
        }

        await fake.listed();
      },
      space: async () => {
        const seen = fake.free;

        await fake.measured();

        return size === "unknown" ? size : { free: seen, size };
      },
    },
  };

  return fake;
}

const quotaOf = (files: Files) =>
  openQuota(files, {
    tell: (problem) => {
      throw new Error(problem);
    },
  });

const inWords = (answer: Space | NoSpace): string =>
  answer.tag === "full" ? `the ${answer.what} is full` : answer.tag;

const ask = async (space: CanvasSpace, ...sizes: ReadonlyArray<number>): Promise<string> =>
  inWords(await space.reserve(sizes));

async function reserved(space: CanvasSpace, ...sizes: ReadonlyArray<number>): Promise<Space> {
  const answer = await space.reserve(sizes);

  if (answer.tag !== "reserved") {
    throw new Error(inWords(answer));
  }

  return answer;
}

const store = (canvas: string, size: number): Sized => ({ name: `${canvas}/file`, size });

test("a canvas has 1 GiB for its files", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 10 * mebibyte), store("b", gibibyte));

  const open = await quotaOf(fake.files);
  const space = await open("a");

  expect(await ask(space, 10 * mebibyte + 1)).toBe("the canvas is full");
  expect(await ask(space, 10 * mebibyte)).toBe("reserved");
  expect(await ask(space, 1)).toBe("the canvas is full");
  expect(await ask(await open("b"), 1)).toBe("the canvas is full");
  expect(await ask(await open("c"), gibibyte)).toBe("reserved");
});

test("a file counts as whole blocks of 4 KiB", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 8192), store("a", 1));

  const space = await (await quotaOf(fake.files))("a");

  expect(await ask(space, 1, 0)).toBe("the canvas is full");
  expect(await ask(space, 4097)).toBe("the canvas is full");
  expect(await ask(space, 0)).toBe("reserved");
});

test("two saves cannot share the last bytes of a canvas", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const space = await (await quotaOf(fake.files))("a");
  const both = await Promise.all([ask(space, 30 * mebibyte), ask(space, 30 * mebibyte)]);

  expect(both).toEqual(["reserved", "the canvas is full"]);
});

test("two canvases cannot share the last bytes of a disk", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = await quotaOf(fake.files);
  const [a, b] = [await open("a"), await open("b")];
  const both = await Promise.all([ask(a, 30 * mebibyte), ask(b, 30 * mebibyte)]);

  expect(both).toEqual(["reserved", "the disk is full"]);
});

test.for([
  ["1 GiB stays free on a small disk", 10 * gibibyte, gibibyte],
  ["5% stay free on a large disk", 1000 * gibibyte, 50 * gibibyte],
] as const)("%s", async ([, size, kept]) => {
  const space = await (await quotaOf(newFake(kept + mebibyte, size).files))("a");

  expect(await ask(space, mebibyte + 1)).toBe("the disk is full");
  expect(await ask(space, mebibyte)).toBe("reserved");
  expect(await ask(space, 1)).toBe("the disk is full");
});

test.for([
  [8, 1024],
  [9, 1088],
  [20, 1792],
] as const)("with %i servers on a disk, %i MiB stay free", async ([servers, kept]) => {
  const fake = newFake((kept + 1) * mebibyte);
  const space = await (await openQuota(fake.files, { servers, tell: () => {} }))("a");

  expect(await ask(space, mebibyte + 1)).toBe("the disk is full");
  expect(await ask(space, mebibyte)).toBe("reserved");
});

test("a server says once, at the start, that its disk has no space for files", async () => {
  const told: Array<string> = [];
  const tell = (problem: string) => told.push(problem);
  const full = newFake(1088 * mebibyte);

  await openQuota(newFake(1088 * mebibyte + 1).files, { servers: 9, tell });
  await openQuota(newFake(0, "unknown").files, { servers: 9, tell });
  expect(told).toEqual([]);

  const space = await (await openQuota(full.files, { servers: 9, tell }))("a");

  expect(await ask(space, 1)).toBe("the disk is full");
  expect(told).toEqual([
    "no file of an artifact can be saved: the disk has 1088 MiB free, and 1088 MiB must stay free with 9 servers",
  ]);
});

test("a server that does not know the number of servers does not start", async () => {
  for (const servers of [Number.NaN, 0, 1.5]) {
    await expect(openQuota(newFake(0).files, { servers, tell: () => {} })).rejects.toThrow(
      "must be the number of servers",
    );
  }
});

test("a save that does not fit hears what is full, what it needs and what is left", async () => {
  const fake = newFake(gibibyte + 8192);

  fake.stored.push(store("a", gibibyte - 4096), store("b", 2 * gibibyte));

  const open = await quotaOf(fake.files);
  const full = { tag: "full", needs: 12_288 };

  expect(await (await open("a")).reserve([8193])).toEqual({ ...full, what: "canvas", left: 4096 });
  expect(await (await open("b")).reserve([8193])).toEqual({ ...full, what: "canvas", left: 0 });
  expect(await (await open("c")).reserve([8193])).toEqual({ ...full, what: "disk", left: 8192 });
  fake.free = 0;
  expect(await (await open("c")).reserve([8193])).toEqual({ ...full, what: "disk", left: 0 });
});

test("a save without new files needs no space, and an unknown disk refuses nothing", async () => {
  expect(await ask(await (await openQuota(newFake(0).files, { tell: () => {} }))("a"))).toBe(
    "reserved",
  );
  expect(await ask(await (await quotaOf(newFake(0, "unknown").files))("a"), mebibyte)).toBe(
    "reserved",
  );
});

test("a canvas over its limit still takes a save without new files, and no other", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte + 4096));

  const space = await (await quotaOf(fake.files))("a");

  expect(await ask(space)).toBe("reserved");
  expect(await space.reserve([1])).toEqual({ tag: "full", what: "canvas", needs: 4096, left: 0 });
});

test("a file that lands while another save measures the disk is still counted", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = await quotaOf(fake.files);
  const [a, b] = [await open("a"), await open("b")];
  const first = await reserved(a, 30 * mebibyte);

  fake.measured = () => first.put("a/1", new Uint8Array(30 * mebibyte));
  expect(await ask(b, 30 * mebibyte)).toBe("the disk is full");
  fake.measured = async () => {};

  expect(await ask(b, 10 * mebibyte)).toBe("reserved");
});

test("what a save did not put goes back, and what it put stays", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const space = await (await quotaOf(fake.files))("a");
  const save = await reserved(space, 10 * mebibyte, 30 * mebibyte);

  await save.put("a/1", new Uint8Array(10 * mebibyte));
  expect(await ask(space, 1)).toBe("the canvas is full");
  save.release();
  save.release();
  expect(await ask(space, 30 * mebibyte + 1)).toBe("the canvas is full");
  expect(await ask(space, 30 * mebibyte)).toBe("reserved");
});

test("a save cannot put more than it reserved", async () => {
  const fake = newFake(9 * gibibyte);
  const save = await reserved(await (await quotaOf(fake.files))("a"), 5000);

  await expect(save.put("a/1", new Uint8Array(8193))).rejects.toThrow(
    "8192 bytes are reserved, and this file needs 12288",
  );
  await save.put("a/2", new Uint8Array(5000));
  await expect(save.put("a/3", new Uint8Array(1))).rejects.toThrow("0 bytes are reserved");
  expect(fake.stored.map(({ name }) => name)).toEqual(["a/2"]);
});

test("one server has at most 64 MiB on their way to the disk", async () => {
  const fake = newFake(9 * gibibyte);
  const open = await quotaOf(fake.files);
  const [a, b] = [await open("a"), await open("b")];
  const first = await reserved(a, 40 * mebibyte, 10 * mebibyte);

  expect(await ask(b, 14 * mebibyte + 1)).toBe("busy");
  await first.put("a/1", new Uint8Array(40 * mebibyte));
  expect(await ask(b, 54 * mebibyte + 1)).toBe("busy");
  first.release();
  expect(await ask(b, 64 * mebibyte)).toBe("reserved");
  expect(await ask(a, 1)).toBe("busy");
});

test("a file that failed does not make the server busy for ever", async () => {
  const fake = newFake(9 * gibibyte);
  const space = await (await quotaOf(fake.files))("a");

  for (let time = 0; time < 3; time += 1) {
    const save = await reserved(space, 40 * mebibyte);

    fake.next.push("fails");
    await expect(save.put("a/1", new Uint8Array(40 * mebibyte))).rejects.toThrow("no answer");
  }

  expect(await ask(space, 64 * mebibyte)).toBe("reserved");
});

test("servers that do not see each other leave at least 1 GiB less 64 MiB for each other one", async () => {
  const fake = newFake(gibibyte + 64 * mebibyte);

  const saves = await Promise.all(
    ["a", "b", "c"].map(async (canvas) => {
      const space = await (await quotaOf(fake.files))(canvas);

      return reserved(space, 32 * mebibyte, 32 * mebibyte);
    }),
  );

  for (const [index, save] of saves.entries()) {
    await save.put(`${index}/1`, new Uint8Array(32 * mebibyte));
    await save.put(`${index}/2`, new Uint8Array(32 * mebibyte));
  }

  expect(fake.free).toBe(gibibyte - 2 * 64 * mebibyte);
});

test.for([
  ["did not land", "fails", 40],
  ["landed", "lands and fails", 10],
] as const)("a disk itself says what a failed file took: it %s", async ([, how, left]) => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = await quotaOf(fake.files);
  const [a, b] = [await open("a"), await open("b")];
  const save = await reserved(a, 30 * mebibyte);

  fake.next.push(how);
  await expect(save.put("a/1", new Uint8Array(30 * mebibyte))).rejects.toThrow("no answer");
  expect(await ask(b, left * mebibyte + 1)).toBe("the disk is full");
  expect(await ask(b, left * mebibyte)).toBe("reserved");
});

test.for([
  ["did not land", "fails", 40],
  ["landed", "lands and fails", 10],
] as const)("a full canvas counts again after a failed file: it %s", async ([, how, left]) => {
  const fake = newFake(0, "unknown");
  let lists = 0;

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const space = await (await quotaOf(fake.files))("a");
  const save = await reserved(space, 30 * mebibyte);

  fake.listing = async () => {
    lists += 1;
  };

  fake.next.push(how);
  await expect(save.put("a/1", new Uint8Array(30 * mebibyte))).rejects.toThrow("no answer");
  save.release();
  expect(await ask(space, 1)).toBe("reserved");
  expect(lists).toBe(0);
  expect(await ask(space, left * mebibyte)).toBe("the canvas is full");
  expect(await ask(space, left * mebibyte - 4096)).toBe("reserved");
  expect(await ask(space, 1)).toBe("the canvas is full");
  expect(lists).toBe(1);
});

test("a canvas that counts again counts what is saved meanwhile once", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 60 * mebibyte));

  const space = await (await quotaOf(fake.files))("a");
  const failing = await reserved(space, 20 * mebibyte);
  const landing = await reserved(space, 10 * mebibyte, 5 * mebibyte);

  fake.next.push("fails");
  await expect(failing.put("a/1", new Uint8Array(20 * mebibyte))).rejects.toThrow("no answer");

  fake.listing = async () => {
    await landing.put("a/2", new Uint8Array(10 * mebibyte));
    landing.release();
    expect(await ask(space, 4 * mebibyte)).toBe("reserved");
  };

  const answers = await Promise.all([ask(space, 46 * mebibyte), ask(space, 46 * mebibyte)]);

  fake.listing = async () => {};

  expect(answers.toSorted()).toEqual(["reserved", "the canvas is full"]);
  expect(await ask(space, 1)).toBe("the canvas is full");
});

test("a full canvas counts again after each failure, also when a count failed", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const space = await (await quotaOf(fake.files))("a");

  const failOnce = async (): Promise<void> => {
    const save = await reserved(space, 40 * mebibyte);

    fake.next.push("fails");
    await expect(save.put("a/1", new Uint8Array(40 * mebibyte))).rejects.toThrow("no answer");
  };

  await failOnce();
  fake.isGone = true;
  await expect(space.reserve([1])).rejects.toThrow("the disk is gone");
  fake.isGone = false;
  await failOnce();
  await failOnce();
  expect(await ask(space, 40 * mebibyte)).toBe("reserved");
});

test("a canvas has one count at a time, also when another file fails during it", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const space = await (await quotaOf(fake.files))("a");
  const saves = [await reserved(space, 20 * mebibyte), await reserved(space, 20 * mebibyte)];
  let lists = 0;
  let during: Promise<string> | undefined;

  const fail = async (): Promise<void> => {
    fake.next.push("fails");

    await expect(saves.pop()?.put("a/1", new Uint8Array(20 * mebibyte))).rejects.toThrow(
      "no answer",
    );
  };

  await fail();

  fake.listing = async () => {
    lists += 1;

    if (lists === 1) {
      await fail();
      during = ask(space, 40 * mebibyte);
    }
  };

  expect(await ask(space, 40 * mebibyte)).toBe("the canvas is full");
  expect(await during).toBe("the canvas is full");
  expect(lists).toBe(1);
  expect(await ask(space, 40 * mebibyte)).toBe("reserved");
  expect(lists).toBe(2);
});

test("an opening that is over counts nothing, also after a failed file", async () => {
  const fake = newFake(0, "unknown");
  const open = await quotaOf(fake.files);
  const first = await open("a");
  const save = await reserved(await open("a"), 1);
  let lists = 0;

  fake.next.push("fails");
  await expect(save.put("a/1", new Uint8Array(1))).rejects.toThrow("no answer");

  fake.listing = async () => {
    lists += 1;
  };

  await expect(first.reserve([gibibyte])).rejects.toThrow("this opening of the canvas is over");
  expect(lists).toBe(0);
});

test("an older count that ends first takes no names from the newer one", async () => {
  const fake = newFake(0, "unknown");
  const holds = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const;
  let lists = 0;

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const open = await quotaOf(fake.files);
  const save = await reserved(await open("a"), 30 * mebibyte);

  fake.listing = async () => {
    lists += 1;
    await holds[lists === 1 ? 0 : 1].promise;
  };

  const older = open("a");
  const newer = open("a");

  holds[0].resolve();
  await expect(older).rejects.toThrow("this opening of the canvas is over");
  await save.put("a/1", new Uint8Array(30 * mebibyte));
  holds[1].resolve();
  expect(await ask(await newer, 10 * mebibyte)).toBe("reserved");
});

test("no name of a file stays in memory, also after a count that failed", async () => {
  const added = vi.spyOn(Set.prototype, "add");

  onTestFinished(() => {
    added.mockRestore();
  });

  const fake = newFake(0, "unknown");
  const space = await (await quotaOf(fake.files))("a");

  const putOne = async (name: string): Promise<void> => {
    const save = await reserved(space, 1);

    await save.put(name, new Uint8Array(1));
  };

  await putOne("a/1");
  fake.next.push("fails");
  await expect(putOne("a/2")).rejects.toThrow("no answer");
  fake.isGone = true;
  await expect(space.reserve([gibibyte])).rejects.toThrow("the disk is gone");
  fake.isGone = false;
  await putOne("a/3");

  const { contexts, calls } = added.mock;
  const withNames = contexts.filter((_, index) => String(calls[index]?.[0]).startsWith("a/"));

  expect(withNames).toHaveLength(3);
  expect(withNames).toEqual([new Set(), new Set(), new Set()]);
});

test("an opening ends when the canvas is closed or opened again", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = await quotaOf(fake.files);
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();
  const first = await open("a");
  const save = await reserved(first, 30 * mebibyte);

  fake.next.push(held);

  const late = save.put("a/1", new Uint8Array(30 * mebibyte));
  const second = await open("a");

  await expect(first.reserve([1])).rejects.toThrow("this opening of the canvas is over");
  goOn();
  await late;
  expect(await ask(second, 10 * mebibyte + 1)).toBe("the disk is full");
  expect(await ask(second, 10 * mebibyte)).toBe("reserved");
  second.close();
  await expect(second.reserve([1])).rejects.toThrow("this opening of the canvas is over");
});

test("a canvas counts what an earlier opening still puts, and gives back what it does not", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const open = await quotaOf(fake.files);
  const save = await reserved(await open("a"), 20 * mebibyte, 10 * mebibyte);
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();

  fake.next.push(held);

  const late = save.put("a/1", new Uint8Array(20 * mebibyte));
  const again = await open("a");

  expect(await ask(again, 10 * mebibyte + 1)).toBe("the canvas is full");
  save.release();
  expect(await ask(again, 20 * mebibyte + 1)).toBe("the canvas is full");
  goOn();
  await late;
  expect(await ask(again, 20 * mebibyte)).toBe("reserved");
});

test("a canvas whose files cannot be listed does not open, and can open later", async () => {
  const fake = newFake(0, "unknown");
  const open = await quotaOf(fake.files);
  const first = await open("a");

  fake.isGone = true;
  await expect(open("a")).rejects.toThrow("the disk is gone");
  await expect(first.reserve([1])).rejects.toThrow("this opening of the canvas is over");
  fake.isGone = false;
  expect(await ask(await open("a"), gibibyte)).toBe("reserved");
});

test("a file that landed is not given back when the canvas opens again", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = await quotaOf(fake.files);
  const save = await reserved(await open("a"), 30 * mebibyte);

  await save.put("a/1", new Uint8Array(30 * mebibyte));

  const again = await open("a");

  expect(await ask(again, 10 * mebibyte + 1)).toBe("the disk is full");
  expect(await ask(again, 10 * mebibyte)).toBe("reserved");
});

test("a canvas that closed and opened again counts a file that is still on its way", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const open = await quotaOf(fake.files);
  const first = await open("a");
  const save = await reserved(first, 30 * mebibyte);
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();

  fake.next.push(held);

  const late = save.put("a/1", new Uint8Array(30 * mebibyte));

  first.close();

  const second = await open("a");

  first.close();
  expect(await ask(second, 10 * mebibyte + 1)).toBe("the canvas is full");
  expect(await ask(second, 10 * mebibyte)).toBe("reserved");
  goOn();
  await late;
});

test("the end of an old save does not make a canvas forget its new opening", async () => {
  const fake = newFake(0, "unknown");
  const open = await quotaOf(fake.files);
  const first = await open("a");
  const save = await reserved(first, 1);

  await save.put("a/1", new Uint8Array(1));
  first.close();

  const second = await open("a");

  save.release();
  await open("a");
  await expect(second.reserve([1])).rejects.toThrow("this opening of the canvas is over");
});

test("a file that lands while a canvas opens counts once", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const open = await quotaOf(fake.files);
  const save = await reserved(await open("a"), 30 * mebibyte);
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();

  fake.next.push(held);

  const late = save.put("a/1", new Uint8Array(30 * mebibyte));

  fake.listing = async () => {
    fake.listing = async () => {};

    goOn();
    await late;
  };

  const again = await open("a");

  expect(await ask(again, 10 * mebibyte + 1)).toBe("the canvas is full");
  expect(await ask(again, 10 * mebibyte)).toBe("reserved");
});

test("a file whose put starts and ends while a canvas opens counts once", async () => {
  const fake = newFake(0, "unknown");

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const open = await quotaOf(fake.files);
  const save = await reserved(await open("a"), 30 * mebibyte);

  fake.listing = async () => {
    fake.listing = async () => {};

    await save.put("a/1", new Uint8Array(30 * mebibyte));
  };

  const again = await open("a");

  expect(await ask(again, 10 * mebibyte + 1)).toBe("the canvas is full");
  expect(await ask(again, 10 * mebibyte)).toBe("reserved");
});

test("an opening that ends late takes nothing from the newer one", async () => {
  const fake = newFake(0, "unknown");
  const { promise: held, resolve: goOn } = Promise.withResolvers<void>();

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const open = await quotaOf(fake.files);

  fake.listed = async () => {
    fake.listed = async () => {};

    await held;
  };

  const older = open("a");
  const newer = await open("a");
  const save = await reserved(newer, 40 * mebibyte);

  await save.put("a/1", new Uint8Array(40 * mebibyte));
  goOn();
  await expect(older).rejects.toThrow("this opening of the canvas is over");
  expect(await ask(newer, 1)).toBe("the canvas is full");
});

test("a canvas that is closed stays in no memory", async () => {
  const fake = newFake(9 * gibibyte);
  const open = await quotaOf(fake.files);

  const kept = await keptEachTime(async (time) => {
    const space = await open(`canvas ${time}`);
    const save = await space.reserve([1, 1]);

    space.close();

    if (save.tag === "reserved") {
      await save.put("elsewhere/1", new Uint8Array(1));
      save.release();
    }

    fake.stored.length = 0;
    fake.isGone = true;
    await open(`another canvas ${time}`).catch(() => undefined);
    fake.isGone = false;
  });

  expect(kept).toBe(0);
});

test("a canvas that closes before its last file lands stays in no memory", async () => {
  const fake = newFake(9 * gibibyte);
  const open = await quotaOf(fake.files);

  const kept = await keptEachTime(async (time) => {
    const space = await open(`canvas ${time}`);
    const save = await space.reserve([1]);

    space.close();

    if (save.tag === "reserved") {
      await save.put("elsewhere/1", new Uint8Array(1));
    }

    fake.stored.length = 0;
  });

  expect(kept).toBe(0);
});
