import { expect, test, vi } from "vite-plus/test";
import { entries, refused, sentOn, welcome } from "../../packages/client/test/harness.ts";
import {
  bytesOf,
  created,
  deleted,
  entry,
  fieldSet,
  object,
  withEdit,
} from "../../packages/core/test/words.ts";
import { publicEntry } from "../multi/access/public-entry.ts";
import { openDrawing } from "../multi/client-harness.ts";

const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';

test.each(["move", "delete"])("a peer can %s a stroke under a pending move", async (action) => {
  const { drawing, server, reads, problems } = await openDrawing();
  const id = "f".repeat(32);
  server.tell(
    entries(
      0,
      bytesOf(entry("B1/x", "bob", [created(id, { height: 64, ink, width: 64 }, "stroke")])),
    ),
  );
  await vi.waitFor(() => expect(drawing.notice().position).toBe(1));
  const own = ink.replace("red", "white");
  const saving = drawing.save(id, own);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(drawing.marks()).toEqual([{ id, writer: "ann", ink: own }]);
  reads.length = 0;
  const peer = ink.replace("10 10", "11 11");

  const change =
    action === "move"
      ? fieldSet(id, "ink", peer, ink, "bob")
      : deleted(
          object(
            id,
            { height: [64, "bob"], ink: [ink, "bob"], width: [64, "bob"] },
            "stroke",
            "bob",
          ),
        );

  server.tell(entries(1, bytesOf(entry("B2/x", "bob", [change]))));
  await vi.waitFor(() => expect(drawing.notice().position).toBe(2));
  expect([...drawing.confirmedMine()]).toEqual([]);
  expect(drawing.marks()).toEqual(action === "move" ? [{ id, writer: "ann", ink: own }] : []);
  server.tell(refused(1, action === "delete" ? "objectMissing" : "canvasFull"));
  await saving;
  expect(drawing.marks()).toEqual(action === "move" ? [{ id, writer: "bob", ink: peer }] : []);
  expect(reads).toEqual([]);
  expect(problems).toEqual([]);
});

test("a refused preview never restores removed ink from the confirmed drawing", async () => {
  const id = "f".repeat(32);
  const removed = new Set([id]);
  const { drawing, server, problems } = await openDrawing(removed);
  const saving = drawing.save(null, ink.replace("red", "white"));
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));

  const peer = bytesOf(
    entry("B1/x", "bob", [
      created(id, { height: 64, ink, width: 64 }, "stroke"),
      created("peer", { height: 64, ink, width: 64 }, "stroke"),
    ]),
  );

  server.tell(entries(0, publicEntry(peer, removed)));
  await vi.waitFor(() => expect(drawing.notice().position).toBe(1));
  expect(drawing.marks().map((mark) => mark.id)).not.toContain(id);
  server.tell(refused(1, "canvasFull"));
  await saving;
  expect(drawing.marks()).toEqual([{ id: "peer", writer: "bob", ink }]);
  expect(problems).toEqual([]);
});

test("a move saved before removal stays hidden when its answer arrives after reconnect", async () => {
  const removed = new Set<string>();
  const { drawing, server, clock, line, problems } = await openDrawing(removed);
  const id = "f".repeat(32);

  const original = bytesOf(
    entry("B1/x", "bob", [created(id, { height: 64, ink, width: 64 }, "stroke")]),
  );

  server.tell(entries(0, original));
  await vi.waitFor(() => expect(drawing.notice().position).toBe(1));
  const own = ink.replace("red", "white");
  const saving = drawing.save(id, own);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  const edit = sentOn(server)[0] ?? expect.fail();
  const move = entry("A1/x", "ann", [fieldSet(id, "ink", own, ink, "bob")]);
  const stored = bytesOf(withEdit(move, { digest: edit.digest }));
  expect(drawing.marks()).toEqual([{ id, writer: "ann", ink: own }]);
  server.cut();
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Offline"));
  removed.add(id);
  clock.pass(10_000);
  const again = await line(2);
  expect(drawing.marks()).toEqual([]);
  const visible: Array<string> = [];

  const off = drawing.subscribe(() => {
    visible.push(...drawing.marks().map((mark) => mark.id));
  });

  again.tell(welcome(2));
  again.tell(entries(0, publicEntry(original, removed)));
  again.tell(entries(1, publicEntry(stored, removed)));
  await saving;
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Saved"));
  off();
  expect(visible).toEqual([]);
  expect(drawing.marks()).toEqual([]);
  expect([...drawing.confirmedMine()]).toEqual([]);
  expect(problems).toEqual([]);
});
