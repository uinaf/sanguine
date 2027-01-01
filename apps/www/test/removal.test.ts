import { parse, string } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openProfiles } from "../worker/profiles.ts";
import { openStorage } from "./memory-storage.ts";

const until = Date.now() + 3_600_000;

const [ann, ben] = [
  { id: "ann", until },
  { id: "ben", until },
] as const;

const open = () => openProfiles(openStorage().storage);

async function comeIn(profiles: ReturnType<typeof open>, tester: typeof ann | typeof ben) {
  const cookie = parse(string(), await profiles.visit(null, tester)).split(";")[0] ?? "";
  const { writer } = profiles.find(cookie, tester) ?? expect.fail("no profile");

  return { cookie, writer };
}

test("until the drawing has stored a removal, the person is out and every try is the same", async () => {
  const profiles = open();
  const stays = await comeIn(profiles, ann);
  const first = await comeIn(profiles, ben);
  const second = await comeIn(profiles, ben);
  const endings = await profiles.remove(first.writer, ann.id);

  expect(endings?.map(({ writer }) => writer).toSorted()).toEqual(
    [first.writer, second.writer].toSorted(),
  );

  for (const { cookie, writer } of [first, second]) {
    expect(profiles.find(cookie, ben)).toBeUndefined();
    expect(profiles.mayEnter(writer), "with a pass from before").toBe(false);
  }

  expect(await profiles.visit(null, ben), "a new browser").toBe(410);
  expect(await profiles.remove(second.writer, ann.id)).toEqual(endings);

  await profiles.stored(first.writer);
  expect(await profiles.restore(first.writer), "one browser is still open").toBe(false);
  expect(profiles.mayEnter(first.writer)).toBe(false);
  expect(await profiles.remove(first.writer, ann.id)).toEqual(
    endings?.filter(({ writer }) => writer === second.writer),
  );

  expect(profiles.people(ann.id).map(({ state, isOwner }) => ({ state, isOwner }))).toEqual(
    expect.arrayContaining([
      { state: "welcome", isOwner: true },
      { state: "ending", isOwner: false },
    ]),
  );

  await profiles.stored(second.writer);
  expect(await profiles.restore(first.writer)).toBe(true);
  expect(profiles.find(second.cookie, ben)?.writer).toBe(second.writer);
  expect(profiles.mayEnter(stays.writer)).toBe(true);
});

test("the owner cannot remove themselves or somebody who never came", async () => {
  const profiles = open();
  const { writer } = await comeIn(profiles, ann);

  expect(await profiles.remove(writer, ann.id)).toBeUndefined();
  expect(await profiles.remove("Visitor-00000000", ann.id)).toBeUndefined();
  expect(profiles.mayEnter(writer)).toBe(true);
});

test("a person is out although their last profile ended before the owner said yes", async () => {
  const profiles = open();
  const { writer } = await comeIn(profiles, ben);

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 24 * 3_600_000 });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  expect(await profiles.remove(writer, ann.id)).toHaveLength(1);
  expect(await profiles.visit(null, ben), "a new browser").toBe(410);
});
