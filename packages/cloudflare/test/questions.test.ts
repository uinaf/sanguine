import { expect, test } from "vite-plus/test";

import { openQuestions } from "../src/questions.ts";

const ask = (answer: (text: string) => string | undefined, times: number) =>
  Array.from({ length: times }, () => answer("ping"));

test("a page that asks and does not read gets 64 answers, and one that reads gets each", () => {
  const sent: Array<string> = [];
  const way = { bufferedAmount: 4, send: (message: string) => void sent.push(message) };
  const answer = openQuestions(way);

  expect(new Set(ask(answer, 64))).toEqual(new Set([undefined]));
  expect(answer("ping")).toBe("too many questions without reading");
  expect(sent).toEqual(Array.from({ length: 64 }, () => "pong"));

  way.bufferedAmount = 0;
  expect(new Set(ask(answer, 1000))).toEqual(new Set([undefined]));
  expect(answer("ping ")).toBe("not a question");
});
