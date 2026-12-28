import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import type { BrowserContext, Page } from "playwright";
import { instance, parse } from "valibot";
import { expect, test } from "vite-plus/test";
import { readEntries } from "../../packages/core/test/words.ts";
import { startApp } from "../../packages/testing/src/app.ts";
import { launchBrowser } from "../../tools/launch.ts";
import type { Delivery, Strokes } from "../page/strokes.ts";
import { look } from "./board.ts";

declare const strokes: Strokes;

type View = ReturnType<Strokes["read"]>;

const read = (page: Page) => page.evaluate(() => strokes.read());
const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);

const at = (page: Page, position: number) =>
  look(
    () => read(page),
    (view) => view.position === position,
  );

function submission(view: View) {
  const message = decodeClientMessage(Uint8Array.from(view.sent[0] ?? []));

  if (!message.ok || message.value.kind.case !== "edit") {
    throw new Error("No stroke sent");
  }

  return message.value.kind.value;
}

function checkAnswers(view: View, position: number) {
  const edit = submission(view);
  expect(view.answers.length).toBeGreaterThan(0);

  for (const bytes of view.answers) {
    const message = decodeServerMessage(Uint8Array.from(bytes));

    if (!message.ok || message.value.kind.case !== "answer") {
      throw new Error("Invalid receipt");
    }

    expect(message.value.kind.value).toMatchObject({
      clientId: edit.clientId,
      editNumber: edit.number,
      outcome: { case: "saved", value: { position } },
    });
  }
}

function journal(folder: string, views: Array<View>) {
  using db = new DatabaseSync(join(folder, ".sanguine/canvas.db"), { readOnly: true });

  const rows = db
    .prepare(`SELECT canvas, log, position, entry, made_at, random, digest,
      (SELECT history FROM canvas WHERE id = 'drawing') AS history
    FROM entry FULL JOIN edit USING (canvas, log, position) ORDER BY position`)
    .all();

  expect(rows).toHaveLength(views.length);

  return views.map((view, i) => {
    const edit = submission(view);
    expect(edit.madeAt).toBe(i);
    expect(edit.madeIn).toBe(view.history);
    const row = rows[i];
    expect(row).toMatchObject({
      canvas: "drawing",
      history: edit.madeIn,
      position: i + 1,
      made_at: edit.madeAt,
      random: edit.random,
      digest: edit.digest,
    });
    const bytes = parse(instance(Uint8Array), row?.["entry"]);
    const [entry] = readEntries([bytes]);
    const create = edit.changes[0]?.kind;

    if (create?.case !== "create") {
      throw new Error("Expected a new stroke");
    }

    expect(entry?.writers).toEqual([{ id: view.person }]);
    expect(entry?.kind).toMatchObject({
      case: "edit",
      value: {
        clientId: edit.clientId,
        number: edit.number,
        digest: edit.digest,
        changes: [{ kind: { case: "created", value: create.value } }],
      },
    });

    const ink = create.value.fields.find(({ name }) => name === "ink")?.value.kind;

    const mark = {
      id: create.value.objectId,
      ink: ink?.case === "text" ? ink.value : undefined,
    };

    expect(mark.ink).toBe(`M20,${20 + i * 20} L120,${30 + i * 20}`);

    return { mark, bytes: Array.from(bytes) };
  });
}

test("each delivery confirms a stroke; losing both leaves it pending until restart", async () => {
  await using app = await startApp(new URL("./stroke-server.ts", import.meta.url));
  const browser = await launchBrowser();
  const errors: Array<string> = [];

  async function open(profile: BrowserContext, person: string) {
    const page = await profile.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const url = new URL(app.url);

    if (person === "Ben") {
      url.port = String(Number(url.port) + 1);
    }

    await page.goto(url.href);
    await look(
      () => page.title(),
      (title) => title === "ready" || errors.length > 0,
    );
    expect(errors).toEqual([]);
    expect(await page.title()).toBe("ready");
    expect((await read(page)).person).toBe(person);

    return page;
  }

  try {
    const ann = await browser.newContext();
    const ben = await browser.newContext();

    const pages = [
      await open(ann, "Ann"),
      await open(ben, "Ben"),
      await open(ann, "Ann"),
      await open(ben, "Ben"),
    ];

    const modes: Array<Delivery> = ["both", "entry", "answer", "neither"];
    const views: Array<View> = [];

    for (const [i, page] of pages.entries()) {
      const mode = modes[i] ?? expect.fail("missing delivery");
      expect((await at(page, i)).position).toBe(i);
      await page.evaluate((value) => strokes.deliver(value), mode);
      await page.mouse.move(20, 20 + i * 20);
      await page.mouse.down();
      await page.mouse.move(120, 30 + i * 20);
      await page.mouse.up();

      const view = await look(
        () => read(page),
        (v) =>
          v.answers.length > 0 &&
          (v.withheld.includes("entry") || v.entries.length > i) &&
          (mode === "neither" || v.receipt !== undefined),
      );

      expect(view.early).toBe(false);
      expect(view.sent).toHaveLength(1);
      expect(view.withheld.toSorted()).toEqual([
        ...(mode === "entry" || mode === "neither" ? ["answer"] : []),
        ...(mode === "answer" || mode === "neither" ? ["entry"] : []),
      ]);

      checkAnswers(view, i + 1);

      if (mode === "neither") {
        expect(view.position).toBe(i);
        expect(view.receipt).toBeUndefined();
        expect(view.save.waiting).toBe(1);
        expect(view.save.state).not.toBe("saved");
      } else {
        expect(view.receipt).toBe("saved");
      }

      views.push(view);
    }

    await app.kill();
    const writer = pages.at(-1) ?? expect.fail("missing writer");

    const offline = await look(
      () => read(writer),
      (view) => view.save.why === "offline",
    );

    expect(offline.save).toMatchObject({ why: "offline", waiting: 1, state: "on_this_device" });
    expect(offline.receipt).toBeUndefined();
    const saved = journal(app.folder, views);
    expect(new Set(views.map((view) => submission(view).clientId)).size).toBe(4);
    await app.start();
    const fresh = await open(await browser.newContext(), "Ann");

    for (const [i, page] of [...pages, fresh].entries()) {
      const view = await at(page, 4);
      expect(view.errors).toEqual([]);
      expect(view.history).toBe(views[0]?.history);
      expect(view.entries).toEqual(saved.map((item) => item.bytes));
      const marks = saved.map((item) => item.mark);
      expect(view.marks.toSorted(byId)).toEqual(marks.toSorted(byId));
      expect(view).toMatchObject({
        early: false,
        position: 4,
        unresolved: 0,
        save: { state: "saved", waiting: 0, hasUnreadable: false },
      });

      if (page !== fresh) {
        checkAnswers(view, i + 1);
        expect(view.receipt).toBe("saved");

        for (const bytes of view.sent) {
          expect(bytes).toEqual(views[i]?.sent[0]);
        }
      }
    }

    await app.kill();
    expect(journal(app.folder, views)).toEqual(saved);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 90_000);
