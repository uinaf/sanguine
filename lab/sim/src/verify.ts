import { exitCodes } from "./verdict.ts";

export type Report = {
  readonly stories: number;
  readonly from: number;
  readonly found: number;
  readonly counts: Readonly<Record<string, number>>;
};

export type Expected = {
  readonly from: number;
  readonly stories: number;
};

export type Part = {
  readonly code: number;
  readonly played: Report | undefined;
};

export function verifyReports(
  expected: ReadonlyArray<Expected>,
  parts: ReadonlyArray<Part>,
): Array<string> {
  const problems: Array<string> = [];
  const count = Math.max(expected.length, parts.length);

  for (let index = 0; index < count; index += 1) {
    const wanted = expected[index];
    const part = parts[index];

    if (wanted === undefined) {
      problems.push(`unexpected report ${index}`);
      continue;
    }

    if (part === undefined) {
      problems.push(`part ${index} has no report`);
      continue;
    }

    if (part.code !== exitCodes.kept) {
      problems.push(`part ${index} ended with ${part.code}`);
    }

    if (part.played === undefined) {
      problems.push(`part ${index} has no report`);
      continue;
    }

    if (part.played.stories !== wanted.stories) {
      problems.push(
        `part ${index} played ${part.played.stories} stories, expected ${wanted.stories}`,
      );
    }

    if (part.played.from !== wanted.from) {
      problems.push(`part ${index} started at seed ${part.played.from}, expected ${wanted.from}`);
    }

    if (part.played.found !== 0) {
      problems.push(`part ${index} had trouble: ${part.played.found}`);
    }
  }

  return problems;
}
