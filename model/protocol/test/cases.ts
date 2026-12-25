import { expect, test } from "vite-plus/test";

import { differenceOf } from "../case.ts";
import type { Case, SavedStories } from "../case.ts";

/** Runs every case that is short enough for each pull request, and plays every saved story. */
export const testCases = (
  cases: ReadonlyArray<Case>,
  stories: SavedStories,
  guards: ReadonlyArray<string>,
  neverMissed: ReadonlyArray<string> = [],
): void => {
  const named = cases.map((each) => [each.name, each] as const);

  test.for(named.filter(([, { isWide }]) => !isWide))("%s", ([, each]) => {
    expect(differenceOf(each, each.run())).toBeNull();
  });

  const saved = named.flatMap(([name, each]) =>
    each.expected.tag === "breaks" ? [[name, each, each.expected] as const] : [],
  );

  test.for(saved)("the saved story needs the missing guard: %s", ([, each, { promise, story }]) => {
    const played = each.replay(story);

    expect(played).toMatchObject({ tag: "breaks", after: story.length });
    expect(played.tag === "breaks" && played.promises).toContain(promise);

    expect(each.replayWatchingAll(story).tag).toBe("breaks");
    expect(each.replayWithGuards(story).tag).not.toBe("breaks");
  });

  test("each case and each saved story has one name, and each guard has a story without it", () => {
    expect(new Set(cases.map(({ name }) => name)).size).toBe(cases.length);
    expect(Object.keys(stories)).toEqual(saved.map(([name]) => name));

    const missed = new Set(saved.flatMap(([, { without }]) => without));

    expect(guards.filter((guard) => !missed.has(guard))).toEqual(neverMissed);
    expect(new Set(cases.flatMap(({ without }) => without)).size).toBe(guards.length);
  });
};
