import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { historyOf, openCopies, openOn } from "@sanguine.build/client/inside";
import { openCore } from "@sanguine.build/core";
import type { Sender } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";
import { openHost } from "../../packages/server/src/host.ts";
import { openPasses } from "../../packages/server/src/passes.ts";
import { openInnerTab } from "../../packages/server/src/tab.ts";
import { Drawing, Stroke } from "../page/stroke.ts";
import { bytesOf, entry, fieldSet } from "../../packages/core/test/words.ts";
import { inverse, undoGesture, unwound } from "../multi/gesture.ts";

function historyCheck(others: Array<Uint8Array>, gap = false, restored = "red") {
  const move = bytesOf(entry("A2/x", "Ann", [fieldSet("one", "ink", "left", "red", "Ann")]));

  const back = bytesOf(
    entry("U1/y", "Undo 2/Ann", [fieldSet("one", "ink", restored, "left", "Ann")]),
  );

  const entries = [move, ...others, back].map((row, i) => ({ position: i + 2, entry: row }));
  const head = entries.length + 1;

  if (gap) {
    entries.splice(1, 1);
  }

  return {
    bytes: move.length + back.length + others.reduce((n, item) => n + item.length, 0),
    check: () =>
      unwound(
        { read: async () => ({ tag: "entries", head, entries }) },
        { id: "one", position: 1, writer: "Ann", history: "drawing" },
        head,
      ),
  };
}

const other = (size: number) =>
  bytesOf(entry("B1/z", "Ben", [fieldSet("two", "ink", "x".repeat(size), "", "Ben")]));

test("an inverse must restore the exact ink replaced by the move", async () => {
  await expect(historyCheck([], false, "white").check()).resolves.toBe(false);
  await expect(historyCheck([], false, "red").check()).resolves.toBe(true);
});

test("undo checks at most 512 intervening entries and refuses a gap", async () => {
  const row = other(1);
  await expect(historyCheck(Array.from({ length: 510 }, () => row)).check()).resolves.toBe(true);
  await expect(historyCheck(Array.from({ length: 511 }, () => row)).check()).resolves.toBe("limit");
  await expect(historyCheck([row], true).check()).rejects.toThrow("Unreadable undo history");
});

test("undo accepts exactly four MiB of intervening entries", async () => {
  const limit = 4 * 1024 * 1024;
  const row = other(32_000);
  const rows = Array.from({ length: 130 }, () => row);
  const fill = limit - historyCheck(rows).bytes - (row.length - 32_000);
  const exact = historyCheck([...rows, other(fill)]);
  expect(exact.bytes).toBe(limit);
  await expect(exact.check()).resolves.toBe(true);
  await expect(historyCheck([...rows, other(fill + 1)]).check()).resolves.toBe("limit");
});

async function drawing() {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  const dir = stack.use(await mkdtempDisposable(join(tmpdir(), "gesture-")));
  const { passes, passFor } = openPasses(Date.now);

  const host = stack.use(
    await openHost({
      file: join(dir.path, "drawing.db"),
      passes,
      note: () => {},
      report: (error) => {
        throw error;
      },
    }),
  );

  const canvas = Drawing.name;

  const visit = async (sender: Sender) => {
    const tab = openInnerTab({
      clock: host.clock,
      openCore: () => openCore(host.module),
      join: (peer) => host.rooms.join(canvas, { ...peer, getPass: passFor(canvas, sender) }),
      report: (error) => {
        throw error;
      },
    });

    const page = stack.use(await openOn(Drawing, canvas, { ...tab, copies: openCopies(Drawing) }));
    await page.loaded;

    return page;
  };

  const ann = await visit({ id: "Ann" });
  expect(await ann.edit(Stroke.create({ ink: "red" }))).toMatchObject({ status: "saved" });
  const ben = await visit({ id: "Ben" });
  const undo = await visit({ id: "Undo", agent: { personId: "Ann" } });
  const history = historyOf(ann).now;

  const read = (position: number, writer = "Ann") =>
    inverse(host.history, writer, history, position);

  const stroke = () => ben.list(Stroke)[0] ?? expect.fail("Missing stroke");

  return { ann, ben, undo, read, stroke, visit };
}

test("only the author can undo a creation, and only once", async () => {
  const { read, undo, stroke } = await drawing();
  expect(await read(1, "Ben")).toBeUndefined();
  const gesture = (await read(1)) ?? expect.fail();
  expect(await undoGesture(undo, gesture)).toBe("saved");
  await expect.poll(() => stroke().ink).toBe("");
  expect(await undoGesture(undo, gesture)).toBe("changed");
  expect(await read(3, "Undo")).toBeUndefined();
});

test("an identical write from the author's other tab during undo still wins", async () => {
  const { read, undo, stroke, visit } = await drawing();
  const other = await visit({ id: "Ann" });
  const gesture = (await read(1)) ?? expect.fail();

  const result = await undoGesture(undo, gesture, async () => {
    expect(await other.edit(Stroke.update(stroke(), { ink: "red" }))).toMatchObject({
      status: "saved",
    });
  });

  expect(result).toBe("changed");
  expect(stroke().ink).toBe("red");
});

test.each(["hidden", "denied"] as const)(
  "a late %s decision stops undo before restoring ink",
  async (reason) => {
    const { ann, read, undo, stroke } = await drawing();
    expect(await ann.edit(Stroke.update(stroke(), { ink: "" }))).toMatchObject({ status: "saved" });
    await expect.poll(() => undo.list(Stroke)[0]?.ink).toBe("");
    const gesture = (await read(2)) ?? expect.fail();
    expect(await undoGesture(undo, gesture, async () => reason)).toBe(reason);
    expect(undo.list(Stroke)[0]?.ink).toBe("");
    expect(undo.runs()[0]?.state).toMatchObject({ case: "ended", reason: "stopped" });
  },
);

test.each(["", "moved"])("undo restores the prior ink after changing it to %j", async (ink) => {
  const { ann, read, undo, stroke } = await drawing();
  expect(await ann.edit(Stroke.update(stroke(), { ink }))).toMatchObject({ status: "saved" });
  await expect.poll(() => undo.list(Stroke)[0]?.ink).toBe(ink);
  expect(await undoGesture(undo, (await read(2)) ?? expect.fail())).toBe("saved");
  await expect.poll(() => stroke().ink).toBe("red");
});

test("undo can step back through two moves and the original creation only once", async () => {
  const { ann, read, undo, stroke } = await drawing();

  for (const ink of ["left", "right"]) {
    expect(await ann.edit(Stroke.update(stroke(), { ink }))).toMatchObject({ status: "saved" });
    await expect.poll(() => undo.list(Stroke)[0]?.ink).toBe(ink);
  }

  const first = (await read(1)) ?? expect.fail();
  const second = (await read(2)) ?? expect.fail();
  expect(await undoGesture(undo, first)).toBe("changed");
  expect(await undoGesture(undo, (await read(3)) ?? expect.fail())).toBe("saved");
  await expect.poll(() => stroke().ink).toBe("left");
  expect(await undoGesture(undo, second)).toBe("saved");
  await expect.poll(() => stroke().ink).toBe("red");
  expect(await undoGesture(undo, second)).toBe("changed");
  expect(await undoGesture(undo, first)).toBe("saved");
  await expect.poll(() => stroke().ink).toBe("");
  expect(await undoGesture(undo, first)).toBe("changed");
});

test.each(["Ann", "Ben"])(
  "%s can still write between the second undo's read and save",
  async (id) => {
    const { ann, visit, undo, stroke, read } = await drawing();
    const other = await visit({ id });
    expect(await ann.edit(Stroke.update(stroke(), { ink: "left" }))).toMatchObject({
      status: "saved",
    });
    await expect.poll(() => undo.list(Stroke)[0]?.ink).toBe("left");
    expect(await undoGesture(undo, (await read(2)) ?? expect.fail())).toBe("saved");
    await expect.poll(() => other.list(Stroke)[0]?.ink).toBe("red");

    const result = await undoGesture(undo, (await read(1)) ?? expect.fail(), async () => {
      expect(await other.edit(Stroke.update(stroke(), { ink: "red" }))).toMatchObject({
        status: "saved",
      });
    });

    expect(result).toBe("changed");
    expect(stroke().ink).toBe("red");
  },
);

test("undoing a move cannot cross a peer's identical rewrite", async () => {
  const { ann, ben, read, undo, stroke } = await drawing();
  expect(await ben.edit(Stroke.update(stroke(), { ink: "red" }))).toMatchObject({
    status: "saved",
  });
  expect(await ann.edit(Stroke.update(stroke(), { ink: "left" }))).toMatchObject({
    status: "saved",
  });
  await expect.poll(() => undo.list(Stroke)[0]?.ink).toBe("left");
  expect(await undoGesture(undo, (await read(3)) ?? expect.fail())).toBe("saved");
  expect(await undoGesture(undo, (await read(1)) ?? expect.fail())).toBe("changed");
  await expect.poll(() => stroke().ink).toBe("red");
});

test.each(["before", "during", "after"])("an identical rewrite %s undo survives", async (order) => {
  const { ben, read, undo, stroke } = await drawing();
  const gesture = (await read(1)) ?? expect.fail();

  const rewrite = async () => {
    expect(await ben.edit(Stroke.update(stroke(), { ink: "red" }))).toMatchObject({
      status: "saved",
    });
  };

  if (order === "before") {
    await rewrite();
  }

  const status = await undoGesture(undo, gesture, order === "during" ? rewrite : undefined);

  if (order === "after") {
    await rewrite();
  }

  expect(status).toBe(order === "after" ? "saved" : "changed");
  expect(stroke().ink).toBe("red");
});
