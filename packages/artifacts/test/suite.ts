import { expect, onTestFinished, test } from "vite-plus/test";

import type { Bytes } from "../src/digest.ts";
import { type Files, hexOf } from "../src/files.ts";

export type Store = {
  /** Opens the same files again, as a new process does. */
  open: () => Promise<Files>;
  close: () => Promise<void>;
};

let made = 0;

/** A name that no other call gives. */
export async function nameIn(canvas: string, artifact = "artifact"): Promise<string> {
  const name = (made += 1).toString(16).padStart(32, "0");

  return `${await hexOf(canvas)}/${await hexOf(artifact)}/${name}`;
}

export const bytes = (...content: Array<number>): Bytes => new Uint8Array(content);

export async function whatItHas(files: Files, name: string): Promise<string> {
  const content = await files.get(name);

  return content === "missing" ? content : [...content].join();
}

export async function allIn(files: Files, canvas: string): Promise<Record<string, number>> {
  const all: Array<[string, number]> = [];

  for await (const page of files.list(await hexOf(canvas))) {
    all.push(...page.map(({ name, size }): [string, number] => [name, size]));
  }

  const found = Object.fromEntries(all);

  return Object.keys(found).length === all.length ? found : { "a name twice": all.length };
}

/** What every place for files must do. */
export function testFiles(newStore: () => Promise<Store>): void {
  async function newFiles(): Promise<Files> {
    const store = await newStore();

    onTestFinished(() => store.close());

    return store.open();
  }

  test("a file has the bytes that were put, also when it is empty or large", async () => {
    const files = await newFiles();
    const [small, empty, large] = [await nameIn("a"), await nameIn("a"), await nameIn("b")];
    const content = new Uint8Array(3_000_000).map((_, index) => index % 251);

    await files.put(small, bytes(0, 255, 10, 13));
    await files.put(empty, bytes());
    await files.put(large, content);

    expect(await whatItHas(files, small)).toBe("0,255,10,13");
    expect(await whatItHas(files, empty)).toBe("");
    expect(Buffer.from(content).equals(Buffer.from(await files.get(large)))).toBe(true);
  });

  test("a name is used once, and the first file stays as it is", async () => {
    const files = await newFiles();
    const name = await nameIn("a");

    await files.put(name, bytes(1, 2, 3));

    const second = await files.put(name, bytes(4)).then(
      () => "it was put",
      () => "it failed",
    );

    expect(await whatItHas(files, name)).toBe("1,2,3");
    expect(second).toBe("it failed");
  });

  test("when two put the same name at once, one of them fails and the other one stays", async () => {
    const files = await newFiles();
    const name = await nameIn("a");
    const puts = [files.put(name, bytes(1)), files.put(name, bytes(2))];
    const ends = await Promise.allSettled(puts);
    const kept = ends.flatMap(({ status }, index) => (status === "fulfilled" ? [index + 1] : []));

    expect(kept).toHaveLength(1);
    expect(await whatItHas(files, name)).toBe(kept.join());
  });

  test("a file that nobody put is missing", async () => {
    const files = await newFiles();

    await files.put(await nameIn("a"), bytes(1));
    expect(await whatItHas(files, await nameIn("a"))).toBe("missing");
    expect(await whatItHas(files, await nameIn("another canvas"))).toBe("missing");
  });

  test("a list has every file of its canvas with its size, and no other", async () => {
    const files = await newFiles();
    const names = [await nameIn("a", "1"), await nameIn("a", "1"), await nameIn("a", "2")];

    expect(await allIn(files, "a")).toEqual({});

    for (const [index, name] of names.entries()) {
      await files.put(name, new Uint8Array(index * 10));
    }

    await files.put(await nameIn("b"), bytes(1));
    expect(await allIn(files, "a")).toEqual(
      Object.fromEntries(names.map((name, index) => [name, index * 10])),
    );
  });

  test("a list has more files than one page", async () => {
    const files = await newFiles();
    const names = await Promise.all(Array.from({ length: 1001 }, () => nameIn("a")));

    for (let start = 0; start < names.length; start += 50) {
      await Promise.all(names.slice(start, start + 50).map((name) => files.put(name, bytes(1))));
    }

    expect(await allIn(files, "a")).toEqual(Object.fromEntries(names.map((name) => [name, 1])));
  });

  test("another process finds the files, and does not use a name again", async () => {
    const store = await newStore();

    onTestFinished(() => store.close());

    const [ours, name] = [await store.open(), await nameIn("a")];

    await ours.put(name, bytes(1));

    const theirs = await store.open();

    expect(await whatItHas(theirs, name)).toBe("1");
    await expect(theirs.put(name, bytes(2))).rejects.toThrow();
    expect(await allIn(theirs, "a")).toEqual({ [name]: 1 });
  });

  test.for([
    ["an id", "canvas/artifact/file"],
    ["the folder above", `${"a".repeat(64)}/../${"b".repeat(32)}`],
    ["a path in front", `../${"a".repeat(64)}/${"b".repeat(64)}/${"c".repeat(32)}`],
    ["a path behind", `${"a".repeat(64)}/${"b".repeat(64)}/${"c".repeat(32)}/d`],
    ["capital letters", `${"A".repeat(64)}/${"b".repeat(64)}/${"c".repeat(32)}`],
    ["a short file", `${"a".repeat(64)}/${"b".repeat(64)}/${"c".repeat(31)}`],
    ["a short canvas", `${"a".repeat(63)}/${"b".repeat(64)}/${"c".repeat(32)}`],
    ["a line break", `${"a".repeat(64)}/${"b".repeat(64)}/${"c".repeat(32)}\n`],
  ])("%s is not the name of a stored file", async ([, name = ""]) => {
    const files = await newFiles();

    const hear = async (answer: Promise<unknown>): Promise<string> =>
      (await answer.then(() => "it was taken", String)).replace(name, "NAME");

    const refusal = 'Error: "NAME" is not the name of a stored file';

    expect(await hear(files.put(name, bytes(1)))).toBe(refusal);
    expect(await hear(files.get(name))).toBe(refusal);
  });
}
