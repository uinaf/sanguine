import { parse, string } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openProfiles } from "../worker/profiles.ts";
import { openStorage } from "./memory-storage.ts";

const open = () => {
  const { db, storage } = openStorage();
  const profiles = openProfiles(storage);

  async function comeIn(account?: string) {
    const cookie = parse(string(), await profiles.visit(null)).split(";")[0] ?? "";
    const { writer } = profiles.find(cookie) ?? expect.fail("no profile");

    if (account !== undefined) {
      db.prepare("UPDATE profile SET tester = ? WHERE writer = ?").run(account, writer);
    }

    return { cookie, writer };
  }

  return { profiles, comeIn };
};

const owner = "the account of the owner";

test("until the drawing has stored a removal, the person is out and every try is the same", async () => {
  const { profiles, comeIn } = open();
  const stays = await comeIn(owner);
  const first = await comeIn("with a sign-in from before");
  const second = await comeIn("with a sign-in from before");
  const endings = await profiles.remove(first.writer, owner);

  expect(endings?.map(({ writer }) => writer).toSorted()).toEqual(
    [first.writer, second.writer].toSorted(),
  );

  for (const { cookie, writer } of [first, second]) {
    expect(profiles.find(cookie)).toBeUndefined();
    expect(profiles.mayEnter(writer), "with a pass from before").toBe(false);
    expect(await profiles.visit(cookie)).toBe(410);
  }

  expect(await profiles.remove(second.writer, owner)).toEqual(endings);

  await profiles.stored(first.writer);
  expect(await profiles.restore(first.writer), "one browser is still open").toBe(false);
  expect(profiles.mayEnter(first.writer)).toBe(false);
  expect(await profiles.remove(first.writer, owner)).toEqual(
    endings?.filter(({ writer }) => writer === second.writer),
  );

  expect(profiles.people(owner).map(({ state, isOwner }) => ({ state, isOwner }))).toEqual(
    expect.arrayContaining([
      { state: "welcome", isOwner: true },
      { state: "ending", isOwner: false },
    ]),
  );

  await profiles.stored(second.writer);
  expect(await profiles.restore(first.writer)).toBe(true);
  expect(profiles.find(second.cookie)?.writer).toBe(second.writer);
  expect(profiles.mayEnter(stays.writer)).toBe(true);
});

test("a removal is for one browser and no other", async () => {
  const { profiles, comeIn } = open();
  const [one, other] = [await comeIn(), await comeIn()];

  expect(await profiles.remove(one.writer, owner)).toMatchObject([{ writer: one.writer }]);
  expect(await profiles.visit(one.cookie)).toBe(410);
  expect(profiles.find(other.cookie)?.writer).toBe(other.writer);
});

test("the owner cannot remove themselves or somebody who never came", async () => {
  const { profiles, comeIn } = open();
  const { writer } = await comeIn(owner);

  expect(await profiles.remove(writer, owner)).toBeUndefined();
  expect(await profiles.remove("Visitor-00000000", owner)).toBeUndefined();
  expect(profiles.mayEnter(writer)).toBe(true);
});

test("a person is out although their profile ended before the owner said yes", async () => {
  const { profiles, comeIn } = open();
  const { writer } = await comeIn();

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 24 * 3_600_000 });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  expect(await profiles.remove(writer, owner)).toHaveLength(1);
  expect(profiles.mayEnter(writer), "with a pass from before").toBe(false);
});
