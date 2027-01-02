import { parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { openProfiles } from "../worker/profiles.ts";
import { openStorage } from "./memory-storage.ts";

function open() {
  const profiles = openProfiles(openStorage().storage);

  async function comeIn() {
    const cookie = parse(string(), await profiles.visit(null)).split(";")[0] ?? "";
    const { writer } = profiles.find(cookie) ?? expect.fail("no profile");

    return { cookie, writer };
  }

  return { profiles, comeIn };
}

test("until the drawing has stored a removal, the person is out and every try is the same", async () => {
  const { profiles, comeIn } = open();
  const [stays, goes] = [await comeIn(), await comeIn()];
  const requestId = await profiles.remove(goes.writer);

  expect(requestId).toHaveLength(16);

  const isOut = async () => {
    expect(profiles.find(goes.cookie)).toBeUndefined();
    expect(profiles.mayEnter(goes.writer), "with a pass from before").toBe(false);
    expect(await profiles.visit(goes.cookie)).toBe(410);
  };

  await isOut();
  expect(await profiles.remove(goes.writer)).toEqual(requestId);
  expect(await profiles.restore(goes.writer), "the drawing does not know it yet").toBe(false);
  await profiles.stored(goes.writer);
  await isOut();
  expect(profiles.people().map(({ writer, state }) => [writer, state])).toEqual([
    [goes.writer, "removed"],
    [stays.writer, "welcome"],
  ]);

  expect(profiles.find(stays.cookie)?.writer, "somebody else").toBe(stays.writer);
  expect(await profiles.restore(goes.writer)).toBe(true);
  expect(profiles.find(goes.cookie)?.writer).toBe(goes.writer);
  expect(await profiles.remove(goes.writer), "a new removal").not.toEqual(requestId);
});

test("nobody can remove somebody who never came", async () => {
  expect(await open().profiles.remove("Visitor-00000000")).toBeUndefined();
});
