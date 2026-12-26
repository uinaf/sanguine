import { setTimeout as sleep } from "node:timers/promises";

import type { Value } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { ask, freePort, sees } from "../../server/test/harness.ts";
import { provenMs } from "../src/budget.ts";
import { comeToCanvas, openPage, startCloudflare } from "./harness.ts";

const longerThanARoundMs = 500;

const textOf = ({ kind }: Value): string => (kind.case === "text" ? kind.value : "");

async function openQuiet() {
  const port = await freePort();

  await startCloudflare(port, "quiet.ts");

  const disk = async (path = "") => (await ask({ port, path: `/disk${path}` })).text;
  const [ann, bob] = [await openPage(port), await openPage(port)];

  const drag = (place: string) => {
    const value = { kind: { case: "text", value: place } } as const;

    ann.say({
      case: "drag",
      value: { objectId: "card", fields: [{ name: "x", value }], nextEdit: 1 },
    });
  };

  const seen = () =>
    bob.heard.flatMap((kind) =>
      kind.case === "drag" ? kind.value.drag.fields.map(({ value }) => textOf(value)) : [],
    );

  drag("before");
  await sees(() => seen().includes("before"), true);
  await disk("/waits");
  await expect
    .poll(
      () => {
        drag("before");

        return disk();
      },
      { timeout: 2 * provenMs, interval: 100 },
    )
    .toBe("asked");

  const shown = seen().length;

  drag("quiet");

  return { port, disk, ann, bob, seen, since: () => seen().slice(shown) };
}

test("an object that waits for its proof shows nothing, and then everything", async () => {
  const { port, disk, bob, since } = await openQuiet();
  const late = openPage(port);

  expect(await Promise.race([late.then(() => "came in"), sleep(longerThanARoundMs, "waits")])).toBe(
    "waits",
  );
  expect(since()).toEqual([]);

  bob.say({ case: "ping", value: {} });
  await sees(() => bob.cases().includes("pong"), true);

  await disk("/works");
  await sees(() => since().at(-1), "quiet");
  expect((await late).cases()).toContain("welcome");
});

test("an object that cannot prove itself shows nothing more, and lets nobody in", async () => {
  const { port, disk, ann, bob, since } = await openQuiet();

  await sleep(longerThanARoundMs);
  await disk("/refuses");
  await sees(
    () => [ann, bob].map(({ socket }) => socket.readyState),
    [ann, bob].map(({ socket }) => socket.CLOSED),
  );
  expect(since()).toEqual([]);

  const late = await comeToCanvas(port);

  await sees(() => late.socket.readyState, late.socket.CLOSED);
  expect(late.cases()).not.toContain("welcome");
});
