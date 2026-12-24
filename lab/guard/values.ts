import { createHash } from "node:crypto";

export type Values = { expected: string; got: string };

const longest = 200;

function show(lines: Array<string>, clean: (line: string) => string): string {
  const whole = lines
    .map(clean)
    .join(" ")
    .replaceAll(/\p{Cc}/gu, (sign) => JSON.stringify(sign).slice(1, -1));

  const text = whole.trim();

  if (text === "") {
    return whole === "" ? "(nothing)" : JSON.stringify(whole);
  }

  return text.length <= longest
    ? text
    : `${text.slice(0, longest).trimEnd()} … sha256:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
}

function indentOf(line = ""): number {
  return line.length - line.trimStart().length;
}

function findPlace(before: Array<string>, indent: number): string {
  const steps: Array<string> = [];
  let depth = indent;
  let index = 0;

  for (const line of before.toReversed()) {
    const mine = indentOf(line);

    if (mine === depth && !/^[\])}]/u.test(line.trim())) {
      index += 1;
    }

    if (mine < depth) {
      const key = /^"(?<key>.*)": /u.exec(line.trim())?.groups?.["key"];

      if (!/[[({]$/u.test(line)) {
        break;
      }

      if (line.endsWith("[")) {
        steps.unshift(`[${index}]`);
      }

      depth = mine;
      index = 0;

      if (key !== undefined) {
        steps.unshift(`.${key}`);
      }
    }
  }

  return steps.join("").replace(/^\./u, "");
}

export function onlyDifferent(expected: string, got: string): Values {
  const [left, right] = [expected.split("\n"), got.split("\n")];
  const shorter = Math.min(left.length, right.length);
  let start = 0;
  let end = 0;

  while (start < shorter && left[start] === right[start]) {
    start += 1;
  }

  while (end < shorter - start && left.at(-1 - end) === right.at(-1 - end)) {
    end += 1;
  }

  const [mine, theirs] = [left, right].map((lines) => lines.slice(start, lines.length - end));

  const cut = (clean: (line: string) => string): Values => ({
    expected: show(mine ?? [], clean),
    got: show(theirs ?? [], clean),
  });

  const place = findPlace(
    left.slice(0, start),
    Math.max(indentOf(left[start]), indentOf(right[start])),
  );

  const trimmed = cut((line) => line.trim());

  const values = trimmed.expected === trimmed.got ? cut((line) => JSON.stringify(line)) : trimmed;

  return place === "" ? values : { ...values, expected: `${place}: ${values.expected}` };
}

export function findVague({ expected: wanted, got }: Values): string | undefined {
  const expected = wanted.replace(/^assertion \d+, /u, "");

  if (expected === got) {
    return "the expected and the wrong value look the same";
  }

  if ([expected, got].every((each) => ["true", "false"].includes(each))) {
    return "true and false do not show what went wrong. Compare a value that names it";
  }

  return [expected, got].some((each) => /\[(?:Array|Object)\]|\{ Object \(|…\(\d+\)/u.test(each))
    ? "the test runner left out a part of the value. Compare a smaller one"
    : undefined;
}
