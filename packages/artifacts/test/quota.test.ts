import { expect, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import type { Files, Sized } from "../src/files.ts";
import { keptEachTime } from "../../room/test/kept.ts";
import { type CanvasSpace, type Full, openQuota, type Space } from "../src/quota.ts";

const mebibyte = 1024 * 1024;
const gibibyte = 1024 * mebibyte;

type Fake = {
  files: Files;
  free: number;
  stored: Array<Sized>;
  next: Array<"fails" | "lands and fails" | Promise<void>>;
  measured: () => Promise<void>;
};

function newFake(free: number, size: number | "unknown" = 10 * gibibyte): Fake {
  const fake: Fake = {
    ...{ free, stored: [], next: [], measured: async () => {} },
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
        for (const file of fake.stored) {
          yield file.name.startsWith(`${canvas}/`) ? [file] : [];
        }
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

const inWords = (answer: Space | Full): string =>
  answer.tag === "full" ? `the ${answer.what} is full` : answer.tag;

const ask = async (space: CanvasSpace, ...sizes: ReadonlyArray<number>): Promise<string> =>
  inWords(await space.reserve(sizes));

async function reserved(space: CanvasSpace, ...sizes: ReadonlyArray<number>): Promise<Space> {
  const answer = await space.reserve(sizes);

  if (answer.tag === "full") {
    throw new Error(inWords(answer));
  }

  return answer;
}

const store = (canvas: string, size: number): Sized => ({ name: `${canvas}/file`, size });

test("a canvas has 1 GiB for its files", async () => {
  const fake = newFake(9 * gibibyte);

  fake.stored.push(store("a", gibibyte - 10 * mebibyte), store("b", gibibyte));

  const open = openQuota(fake.files);
  const space = await open("a");

  expect(await ask(space, 10 * mebibyte + 1)).toBe("the canvas is full");
  expect(await ask(space, 10 * mebibyte)).toBe("reserved");
  expect(await ask(space, 1)).toBe("the canvas is full");
  expect(await ask(await open("b"), 1)).toBe("the canvas is full");
  expect(await ask(await open("c"), gibibyte)).toBe("reserved");
});

test("a small file counts as 4 KiB", async () => {
  const fake = newFake(9 * gibibyte);

  fake.stored.push(store("a", gibibyte - 8192), store("a", 1));

  const space = await openQuota(fake.files)("a");

  expect(await ask(space, 1, 0)).toBe("the canvas is full");
  expect(await ask(space, 0)).toBe("reserved");
});

test("two saves cannot share the last bytes of a canvas", async () => {
  const fake = newFake(9 * gibibyte);

  fake.stored.push(store("a", gibibyte - 40 * mebibyte));

  const space = await openQuota(fake.files)("a");
  const both = await Promise.all([ask(space, 30 * mebibyte), ask(space, 30 * mebibyte)]);

  expect(both).toEqual(["reserved", "the canvas is full"]);
});

test("two canvases cannot share the last bytes of a disk", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = openQuota(fake.files);
  const [a, b] = [await open("a"), await open("b")];
  const both = await Promise.all([ask(a, 30 * mebibyte), ask(b, 30 * mebibyte)]);

  expect(both).toEqual(["reserved", "the disk is full"]);
});

test.for([
  ["1 GiB stays free on a small disk", 10 * gibibyte, gibibyte],
  ["5% stay free on a large disk", 1000 * gibibyte, 50 * gibibyte],
] as const)("%s", async ([, size, kept]) => {
  const space = await openQuota(newFake(kept + mebibyte, size).files)("a");

  expect(await ask(space, mebibyte + 1)).toBe("the disk is full");
  expect(await ask(space, mebibyte)).toBe("reserved");
  expect(await ask(space, 1)).toBe("the disk is full");
});

test("a save without new files needs no space, and an unknown disk refuses nothing", async () => {
  expect(await ask(await openQuota(newFake(0).files)("a"))).toBe("reserved");
  expect(await ask(await openQuota(newFake(0, "unknown").files)("a"), mebibyte)).toBe("reserved");
});

test("a file that lands while another save measures the disk is still counted", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = openQuota(fake.files);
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

  const space = await openQuota(fake.files)("a");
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
  const save = await reserved(await openQuota(fake.files)("a"), 5000);

  await expect(save.put("a/1", new Uint8Array(5001))).rejects.toThrow(
    "5000 bytes are reserved, and this file needs 5001",
  );
  await save.put("a/2", new Uint8Array(5000));
  await expect(save.put("a/3", new Uint8Array(1))).rejects.toThrow("0 bytes are reserved");
  expect(fake.stored.map(({ name }) => name)).toEqual(["a/2"]);
});

test.for([
  ["did not land", "fails", 40],
  ["landed", "lands and fails", 10],
] as const)(
  "bytes of a put without an answer stay reserved until the canvas opens again: it %s",
  async ([, how, left]) => {
    const fake = newFake(gibibyte + 40 * mebibyte);
    const open = openQuota(fake.files);
    const [a, b] = [await open("a"), await open("b")];
    const save = await reserved(a, 30 * mebibyte);

    fake.next.push(how);
    await expect(save.put("a/1", new Uint8Array(30 * mebibyte))).rejects.toThrow("no answer");
    save.release();
    expect(await ask(b, 11 * mebibyte)).toBe("the disk is full");
    a.close();
    expect(await ask(b, 11 * mebibyte)).toBe("the disk is full");
    await open("a");
    expect(await ask(b, left * mebibyte + 1)).toBe("the disk is full");
    expect(await ask(b, left * mebibyte)).toBe("reserved");
  },
);

test("an opening ends when the canvas is closed or opened again", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = openQuota(fake.files);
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

test("a file that landed is not given back when the canvas opens again", async () => {
  const fake = newFake(gibibyte + 40 * mebibyte);
  const open = openQuota(fake.files);
  const save = await reserved(await open("a"), 30 * mebibyte);

  await save.put("a/1", new Uint8Array(30 * mebibyte));

  const again = await open("a");

  expect(await ask(again, 10 * mebibyte + 1)).toBe("the disk is full");
  expect(await ask(again, 10 * mebibyte)).toBe("reserved");
});

test("a canvas that is closed stays in no memory", async () => {
  const open = openQuota(newFake(9 * gibibyte).files);

  const kept = await keptEachTime(async (time) => {
    (await open(`canvas ${time}`)).close();
  });

  expect(kept).toBe(0);
});
