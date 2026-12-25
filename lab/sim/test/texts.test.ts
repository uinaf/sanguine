import { expect, test } from "vite-plus/test";

import { idIn, sayText, textOf } from "../src/texts.ts";

test("the texts of a story have characters of one to four bytes, also long ones", () => {
  const texts = Array.from({ length: 24 }, (_, index) => textOf(index + 1));
  const long = texts.filter((text) => text.length >= 258);

  expect(texts.map((text) => idIn(text))).toEqual(texts.map((_, index) => index + 1));
  expect(long.length).toBe(8);

  for (const one of [
    /[a-z]/u,
    /[\u0400-\u04ff]/u,
    /[\u0600-\u06ff]/u,
    /[\u4e00-\u9fff]/u,
    /\p{Emoji_Presentation}/u,
  ]) {
    expect(
      long.some((text) => one.test(text)),
      String(one),
    ).toBe(true);
  }
});

test("the judge says a right text by its edit, and where a wrong one goes wrong", () => {
  const long = textOf(6);

  expect(sayText(long)).toBe("edit 6");
  expect(sayText("edit 1")).toBe("edit 1");
  expect(sayText("of a card")).toBe("of a card");
  expect(sayText(long.slice(0, -1))).toBe(
    `edit 6 with a wrong text: ${long.length - 1} of ${long.length} characters, and the first ${long.length - 1} are right`,
  );
  expect(sayText(`${long.slice(0, 300)}\0${long.slice(301)}`)).toContain("the first 300 are right");
  expect(sayText("edit 6")).toContain("with a wrong text");
  expect(sayText("edit 1 and more")).toContain("with a wrong text");
});
