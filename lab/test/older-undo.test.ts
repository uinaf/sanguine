import { join } from "node:path";
import type { Browser, BrowserContext } from "playwright";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { cannotTell } from "../../packages/client/test/harness.ts";
import { launchBrowser } from "../../tools/launch.ts";
import older from "./older-undos.json" with { type: "json" };
import {
  buildUndoPage,
  fillUndoDevice,
  openUndoPage,
  type Plain,
  readDevice,
  type Script,
  type UndoPage,
} from "./undo-pages.ts";

const holding = ["never sent", "sent", "renumbered", "left", "asked", "not saved"] as const;
const settled = ["unknown", "refused"] as const;
const limitMs = 60_000;

let browser: Browser;
let files: Awaited<ReturnType<typeof buildUndoPage>>;

beforeAll(async () => {
  [browser, files] = await Promise.all([
    launchBrowser(),
    buildUndoPage(join(import.meta.dirname, "../..")),
  ]);
}, limitMs);

afterAll(() => browser.close());

async function withDevice(
  name: keyof typeof older,
  play: (context: BrowserContext, opens: (script?: Script) => Promise<UndoPage>) => Promise<void>,
  records: Plain = older[name],
): Promise<void> {
  const context = await browser.newContext();

  try {
    await fillUndoDevice(context, records);
    await play(context, (script) => openUndoPage(context, files, { clientId: "N", ...script }));
  } finally {
    await context.close();
  }
}

const mark = <T extends object>(each: T) => ({ ...each, undoMeans: 1 });

const markedOne = (records: Plain): Plain =>
  Object.fromEntries(
    Object.entries(records).map(([name, record]) => {
      return [
        name,
        "states" in record
          ? record
          : { ...record, edits: record.edits.map(mark), unseen: record.unseen.map(mark) },
      ];
    }),
  );

const bytesIn = (records: Plain): ReadonlyArray<string> =>
  Array.from(JSON.stringify(records).matchAll(/"hex":"([0-9a-f]+)"/gu), ([, hex]) => hex ?? "");

const targets = ({ sent }: UndoPage) =>
  sent().map(({ request }) =>
    request?.kind.case === "undoRun" ? `undo ${request.kind.value.run}` : "change",
  );

test.for(holding)(
  "an undo of an older page that is %s is only asked for, and it holds the next one",
  { timeout: limitMs },
  (name) =>
    withDevice(name, async (_, opens) => {
      const [bytes] = bytesIn(older[name]);
      const page = await opens({ isForgetful: true, answer: cannotTell, refusal: "objectExists" });
      const [item] = await page.list();

      expect(item).toMatchObject({ state: "unknown", old: "unproven" });
      expect(await page.again(item?.key ?? "", "undo 2")).toContain("version");
      await page.adds("text");
      await page.adds("undo 3");
      await expect.poll(page.list).toContainEqual(expect.objectContaining({ state: "refused" }));
      expect(targets(page)).toContain("change");
      expect(targets(page)).not.toContain("undo 3");
      expect(page.asked().length).toBeGreaterThan(0);
      expect(bytesIn(await readDevice(page.page))).toContain(bytes);
      await page.page.close();

      const again = await opens({ isForgetful: true, answer: cannotTell });

      await expect.poll(again.list).toContainEqual(expect.objectContaining({ isHeldBack: true }));
      expect(targets(again)).not.toContain("undo 3");
      expect(bytesIn(await readDevice(again.page))).toContain(bytes);
      await again.drops(item?.key ?? "");
      await expect.poll(() => targets(again)).toContain("undo 3");
      expect([...targets(page), ...targets(again)]).not.toContain("undo 2");
    }),
);

test.for(holding)(
  "an undo with the mark before this one that is %s never goes out after the update",
  { timeout: limitMs },
  (name) =>
    withDevice(
      name,
      async (_, opens) => {
        const [bytes] = bytesIn(older[name]);
        const page = await opens({ isForgetful: true, answer: cannotTell });
        const [item] = await page.list();

        expect(item).toMatchObject({ state: "unknown", old: "unproven" });
        expect(await page.again(item?.key ?? "", "undo 2")).toContain("version");
        await page.adds("undo 3");
        await expect.poll(page.list).toContainEqual(expect.objectContaining({ isHeldBack: true }));
        await page.page.close();

        const again = await opens({ isForgetful: true, answer: cannotTell });

        await expect.poll(again.list).toContainEqual(expect.objectContaining({ isHeldBack: true }));
        expect([...targets(page), ...targets(again)]).toEqual([]);

        const kept = await readDevice(again.page);

        expect(bytesIn(kept)).toContain(bytes);
        expect(JSON.stringify(kept)).toContain('"undoMeans":1');
        expect(JSON.stringify(kept)).toContain('"undoMeans":2');
        await again.drops(item?.key ?? "");
        await expect.poll(() => targets(again)).toEqual(["undo 3"]);
      },
      markedOne(older[name]),
    ),
);

test.for(settled)(
  "an undo of an older page that is %s stays an end, and holds nothing",
  { timeout: limitMs },
  (name) =>
    withDevice(name, async (_, opens) => {
      const page = await opens();

      await page.adds("undo 3");
      await expect.poll(() => targets(page)).toEqual(["undo 3"]);
      expect(await page.list()).toContainEqual(
        expect.objectContaining({ state: name, old: "ended" }),
      );
      expect(bytesIn(await readDevice(page.page))).toContain(bytesIn(older[name])[0]);
    }),
);

test("an undo of today keeps its mark over a close, and goes out again", { timeout: limitMs }, () =>
  withDevice("unknown", async (_, opens) => {
    const page = await opens();

    await page.adds("undo 3");
    await expect.poll(() => targets(page)).toEqual(["undo 3"]);

    const kept = await readDevice(page.page);

    expect(JSON.stringify(kept), "only the small record says that it left").toContain(
      '"states":["sent"]',
    );
    expect(JSON.stringify(kept)).toContain('"undoMeans":2');
    await page.page.close();

    const again = await opens();

    await expect.poll(() => targets(again)[0]).toBe("undo 3");
    expect(again.sent()[0]?.digest).toEqual(page.sent()[0]?.digest);
  }),
);

test(
  "a takeover that the browser does not write leaves the older undo where it was",
  { timeout: limitMs },
  () =>
    withDevice("sent", async (_, opens) => {
      const page = await opens({
        before: () => {
          const { put } = IDBObjectStore.prototype;

          IDBObjectStore.prototype.put = function broken(value, key) {
            const request = put.call(this, value, key);

            if (value.unseen?.length > 0) {
              this.transaction.abort();
            }

            return request;
          };
        },
      });

      await expect.poll(page.list).toMatchObject([{ old: "unproven" }]);
      expect(await readDevice(page.page)).toMatchObject(older.sent);
      expect(targets(page)).toEqual([]);
      expect(await page.list()).toMatchObject([{ old: "unproven" }]);
      await page.page.close();

      const again = await opens();

      await expect.poll(() => again.asked().length).toBeGreaterThan(0);
      expect(targets(again)).toEqual([]);
      expect(again.asked().length).toBeGreaterThan(0);
      expect(bytesIn(await readDevice(again.page))).toEqual(bytesIn(older.sent));
    }),
);
