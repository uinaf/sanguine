import { expect, test } from "vite-plus/test";

import { verifyReports } from "../src/verify.ts";

const expected = [
  { from: 1, stories: 375 },
  { from: 376, stories: 375 },
  { from: 751, stories: 375 },
  { from: 1126, stories: 375 },
];

const report = (from: number, change: { stories?: number; found?: number } = {}) => ({
  code: 0,
  played: { from, stories: change.stories ?? 375, found: change.found ?? 0, counts: {} },
});

const good = expected.map(({ from }) => report(from));

test("good verify reports have no problems", () => {
  expect(verifyReports(expected, good)).toEqual([]);
});

test("a missing report is rejected", () => {
  expect(verifyReports(expected, good.slice(0, 3))).toEqual(["part 3 has no report"]);
});

test("a report with no file is rejected", () => {
  const parts = good.map((part, index) => (index === 1 ? { code: 0, played: undefined } : part));

  expect(verifyReports(expected, parts)).toEqual(["part 1 has no report"]);
});

test("a report with the wrong count is rejected", () => {
  const parts = good.map((part, index) => (index === 2 ? report(751, { stories: 374 }) : part));

  expect(verifyReports(expected, parts)).toEqual(["part 2 played 374 stories, expected 375"]);
});

test("a report with the wrong start is rejected", () => {
  const parts = good.map((part, index) => (index === 1 ? report(377) : part));

  expect(verifyReports(expected, parts)).toEqual(["part 1 started at seed 377, expected 376"]);
});

test("a report with trouble is rejected", () => {
  const parts = good.map((part, index) => (index === 0 ? report(1, { found: 1 }) : part));

  expect(verifyReports(expected, parts)).toEqual(["part 0 had trouble: 1"]);
});

test("a report from a failed part is rejected", () => {
  const parts = good.map((part, index) => (index === 3 ? { ...part, code: 20 } : part));

  expect(verifyReports(expected, parts)).toEqual(["part 3 ended with 20"]);
});

test("an extra report is rejected", () => {
  expect(verifyReports(expected.slice(0, 3), good)).toEqual(["unexpected report 3"]);
});
