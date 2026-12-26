import { expect, test } from "vite-plus/test";

import { fixed } from "../src/fixed.ts";
import type { Story } from "../src/story.ts";
import { runStory } from "../src/world.ts";
import { module } from "./run.ts";

type Seen = { readonly at: number; readonly what: string };

async function watch(name: string, tab: number): Promise<ReadonlyArray<Seen>> {
  const story: Story | undefined = fixed.find((each) => each.name === name)?.story;

  if (story === undefined) {
    throw new Error(`there is no story "${name}"`);
  }

  const seen: Array<Seen> = [];

  const { troubles } = await runStory(story, {
    module,
    onLook: ({ at, tabs }) => {
      const picture = tabs.get(tab)?.page()?.picture();
      const waits = picture?.list.filter(({ state }) => state === "waiting").length ?? 0;
      const why = picture?.connection === "live" && waits > 0 ? (picture.whyLate ?? "") : "";
      const what = `${picture?.connection ?? "closed"}, ${waits} not saved ${why}`.trim();

      if (seen.at(-1)?.what !== what) {
        seen.push({ at, what });
      }
    },
  });

  expect(troubles).toEqual([]);

  return seen;
}

const after = (seen: ReadonlyArray<Seen>, from: number, to = Infinity): Array<string> =>
  seen.flatMap(({ at, what }) => (at > from && at < to ? [what] : []));

test("no page loses its connection to a server that stood still for 10 seconds", async () => {
  const name = "a server that stood still goes on when nobody took its canvas";

  for (const tab of [1, 2]) {
    const seen = await watch(name, tab);

    expect(after(seen, 2000).filter((what) => !what.startsWith("live"))).toEqual([]);
    expect(seen.at(-1)?.what).toBe("live, 0 not saved");
  }
});

test("a page keeps its edit through an outage, says why, and does not come and go", async () => {
  const name = "a page keeps its edit while its only server cannot reach the journal";
  const seen = await watch(name, 2);
  const during = seen.filter(({ at }) => at > 3000 && at < 60_000);
  const left = during.find(({ what }) => !what.startsWith("live"));

  expect(after(seen, 2999, left?.at)).toEqual([
    "live, 1 not saved",
    "live, 1 not saved server_quiet",
  ]);
  expect(left?.at, "30 seconds after the room went quiet (O7)").toBeGreaterThan(35_000);
  expect(left?.at).toBeLessThan(42_000);
  expect(after(during, left?.at ?? 0).filter((what) => what.startsWith("live"))).toEqual([]);
  expect(during.every(({ what }) => what.includes("1 not saved"))).toBe(true);
  expect(
    during.filter(({ what }) => what.startsWith("offline")).length,
    "it tries again every 10 seconds or so",
  ).toBeLessThan(5);
  expect(seen.at(-1)?.what).toBe("live, 0 not saved");
});

test("while two servers want one canvas, the page at its owner stays connected, and the other one gets in later", async () => {
  const name = "two servers with one page each settle on one owner";
  const [ann, bo] = await Promise.all([watch(name, 1), watch(name, 2)]);
  const began = ann.find(({ what }) => what.startsWith("live"))?.at ?? Infinity;

  expect(began).toBeLessThan(2000);
  expect(after(ann, began, 12_000).filter((what) => !what.startsWith("live"))).toEqual([]);
  expect(after(bo, 200, 12_000).filter((what) => what.startsWith("live"))).toEqual([]);
  expect([ann.at(-1)?.what, bo.at(-1)?.what]).toEqual(["live, 0 not saved", "live, 0 not saved"]);
});
