import { cpSync, globSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openClient, type Socket, type Tab } from "@sanguine.build/client";
import type { OpenDrawing } from "@sanguine.build/client/drawing";
import {
  type Answer,
  type Change,
  decodeClientMessage,
  decodeServerMessage,
  type Edit,
  type Entry,
  type StoredChange,
} from "@sanguine.build/proto/v1";
import { instance, nullable, number, object, parse, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { keyboardPath, mousePath } from "../../../apps/www/test/website-trace.ts";
import { closedTabsOf } from "../../client/test/harness.ts";
import { drawingOn } from "../../client/src/drawing/open.ts";
import { type Point, stroke } from "../../client/src/editor/ink.ts";
import { readEntries } from "../../core/test/words.ts";
import { comeIn, freePort, newFolder, sees } from "../../server/test/harness.ts";
import { startProcess } from "../../testing/src/process.ts";
import { newTab } from "../../testing/src/tab.ts";
import { openCloudflare } from "./harness.ts";

const people = ["Ann", "Ben"] as const;

type Person = (typeof people)[number];

type Host = {
  readonly page: (person: Person) => string;
  readonly kill: () => Promise<void>;
  readonly start: () => Promise<void>;
  readonly files: string;
};

async function onNode(port: number): Promise<Host> {
  const cwd = newFolder();

  const launch = () =>
    startProcess(join(import.meta.dirname, "hosts-node.ts"), {
      ...{ cwd, args: [String(port)], env: { NODE_NO_WARNINGS: "1" } },
    });

  let server = launch();

  const kill = async () => {
    server.kill("SIGKILL");
    await server.ended;
  };

  onTestFinished(kill);
  await server.ready;

  return {
    page: (person) => `http://localhost:${port + people.indexOf(person)}`,
    kill,
    start: async () => {
      server = launch();
      await server.ready;
    },
    files: join(cwd, ".sanguine"),
  };
}

async function onObject(port: number): Promise<Host> {
  const { folder, kill, start, stop } = await openCloudflare(port, "hosts-worker.ts");

  onTestFinished(stop);

  return {
    page: (person) => `http://${person === "Ann" ? "localhost" : "127.0.0.1"}:${port}`,
    kill,
    start,
    files: join(folder, "disk/canvas"),
  };
}

const Row = object({
  ...{ history: string(), position: number(), entry: instance(Uint8Array) },
  ...{ random: nullable(instance(Uint8Array)), digest: nullable(instance(Uint8Array)) },
});

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

function readLog(files: string) {
  const copy = newFolder();

  cpSync(files, copy, { recursive: true });

  const [file, ...others] = globSync("*.{db,sqlite}", { cwd: copy }).filter((name) => {
    using database = new DatabaseSync(join(copy, name));

    return database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'entry'").get();
  });

  if (file === undefined || others.length > 0) {
    throw new Error(`expected one journal, not ${[file, ...others].join()}`);
  }

  using database = new DatabaseSync(join(copy, file));

  return database
    .prepare(
      `SELECT history, position, entry, random, digest
        FROM entry FULL JOIN edit USING (canvas, log, position) JOIN canvas ON canvas.id = canvas
        ORDER BY position`,
    )
    .all()
    .map((row) => {
      const { entry, random, digest, ...place } = parse(Row, row);

      return {
        ...place,
        entry: hex(entry),
        random: random && hex(random),
        digest: digest && hex(digest),
      };
    });
}

type Log = ReturnType<typeof readLog>;

const entriesIn = (log: Log): Array<Entry> =>
  readEntries(log.map(({ entry }) => Buffer.from(entry, "hex")));

const textOf = (field: { value: { kind: { case: string; value?: unknown } } } | undefined) =>
  field?.value.kind.case === "text" ? String(field.value.kind.value) : undefined;

type Stored = { id: string; ink: string; writer: string; order: Uint8Array };

function play(log: Log) {
  const strokes = new Map<string, Stored>();
  const pages: Array<string> = [];

  const told = entriesIn(log).map(({ kind, writers }, index) => {
    if (kind.case !== "edit") {
      return [index + 1, kind.case];
    }

    const { clientId, number: count, changes } = kind.value;
    const writer = writers[0]?.id ?? "nobody";

    if (!pages.includes(clientId)) {
      pages.push(clientId);
    }

    const tell = ({ kind: change }: StoredChange) => {
      if (change.case === "created") {
        const { objectId: id, fields, place } = change.value;
        const ink = textOf(fields.find(({ name }) => name === "ink")) ?? "";

        strokes.set(id, { id, ink, writer, order: place.order });

        return ["draws", ink, hex(place.order)];
      }

      if (change.case === "fieldSet") {
        const { objectId: id, field, replaced, replacedWriter } = change.value;
        const before = strokes.get(id);
        const ink = textOf(field) ?? "";

        if (before !== undefined) {
          strokes.set(id, { ...before, ink, writer });
        }

        return ["changes", textOf({ value: replaced }), writers[replacedWriter - 1]?.id, "to", ink];
      }

      return [change.case];
    };

    return [index + 1, writer, `page ${pages.indexOf(clientId)}`, count, ...changes.map(tell)];
  });

  return { told, strokes: [...strokes.values()] };
}

const byPlace = (one: Stored, other: Stored) =>
  Buffer.compare(one.order, other.order) ||
  Buffer.compare(Buffer.from(one.id), Buffer.from(other.id));

const marksIn = (log: Log) =>
  play(log)
    .strokes.toSorted(byPlace)
    .map(({ id, ink, writer }) => ({ id, ink, writer }));

async function openPage(host: Host, person: Person) {
  const tab = newTab(() => host.page(person), "drawing");
  const sent: Array<{ bytes: string; edit: Edit }> = [];
  const answers: Array<Answer> = [];
  const received: Array<string> = [];
  const problems: Array<string> = [];
  let isAway = false;
  let isDeaf = false;
  let welcomes = 0;
  let socket: Socket | undefined;

  const connect: Tab["connect"] = (listener) => {
    if (isAway) {
      queueMicrotask(listener.closed);

      return { send: () => {}, ask: () => {}, close: () => {} };
    }

    const inner = tab.connect({
      ...listener,
      received: (bytes) => {
        if (isDeaf) {
          return;
        }

        const message = decodeServerMessage(bytes);
        const kind = message.ok ? message.value.kind : expect.fail("unreadable");

        if (kind.case === "welcome") {
          welcomes += 1;
        } else if (kind.case === "answer") {
          answers.push(kind.value);
        } else if (kind.case === "entries") {
          received.push(...kind.value.entries.map(hex));
        } else if (kind.case === "part" || kind.case === "compressed") {
          problems.push(`this test cannot follow ${kind.case}`);
        }

        listener.received(bytes);
      },
    });

    socket = {
      ...inner,
      send: (bytes) => {
        const message = decodeClientMessage(bytes);

        if (message.ok && message.value.kind.case === "edit") {
          sent.push({ bytes: hex(bytes), edit: message.value.kind.value });
        }

        inner.send(bytes);
      },
    };

    return socket;
  };

  const drawing: OpenDrawing = await drawingOn(
    {
      ...{ ...tab, connect, closedTabs: closedTabsOf({ records: new Map(), locks: new Set() }) },
      report: ({ message }) => problems.push(message),
    },
    { onChange: () => {} },
  );

  onTestFinished(drawing.close);
  await drawing.loaded;

  return {
    ...{ drawing, sent, answers, received, problems, welcomes: () => welcomes },
    cut: () => {
      isAway = true;
      socket?.close();
    },
    mend: () => {
      isAway = false;
    },
    deafen: () => {
      isDeaf = true;
    },
    hear: () => {
      isDeaf = false;
    },
  };
}

type Page = Awaited<ReturnType<typeof openPage>>;

const isOnDevice = ({ drawing }: Page) =>
  sees(
    () => [drawing.state().why, drawing.state().waiting, drawing.state().keeping],
    [...(["offline", 1, 0] as const)],
  );

function later(saving: Promise<void>): Promise<void> {
  saving.catch(() => {});

  return saving;
}

const isSettled = (page: Page, strokes: number) =>
  sees(() => [page.drawing.state().isSaved, page.drawing.marks().length], [true, strokes]);

const mouse = [
  [-100, -200],
  [-75, -175],
  [-50, -200],
  [-25, -175],
  [0, -150],
] as const;

const keyboard = [
  [0, -200],
  [40, -200],
  [80, -200],
  [80, -160],
] as const;

function inkOf(
  points: ReadonlyArray<readonly [number, number]>,
  color: "white" | "red",
  y: number,
): string {
  const [start, ...rest] = points.map(([x, at]): Point => ({ x, y: at }));
  const draw = stroke("pen", start ?? expect.fail("no points"));
  const d = rest.reduce((_, point) => draw(point), "");

  return JSON.stringify({ d, x: 0, y, color, width: 4 });
}

const one = inkOf(mouse, "white", 0);
const two = inkOf(keyboard, "red", 0);
const three = inkOf(mouse, "red", 40);
const four = inkOf(keyboard, "white", 40);
const five = inkOf(mouse, "white", 80);
const six = inkOf(keyboard, "red", 80);
const [low, high, top] = [100, 140, 180].map((y) => inkOf(mouse, "red", y));

const seeds = [
  ["𐀀", [0x90], high],
  ["\ue000", [0x90], top],
  ["zz", [0x70], low],
] as const;

const size = { kind: { case: "whole", value: 64 } } as const;

const seedChanges = seeds.map(([objectId, order, ink = ""]): Change => ({
  seenUpTo: 0,
  kind: {
    case: "create",
    value: {
      ...{ objectId, type: "stroke", point: { x: 0, y: 0 } },
      place: { parentId: "", order: Uint8Array.from(order) },
      fields: [
        { name: "height", value: size },
        { name: "ink", value: { kind: { case: "text", value: ink } } },
        { name: "width", value: size },
      ],
    },
  },
}));

const expected = [
  [1, "Ann", "page 0", 1, ["draws", one, "80000001"]],
  [2, "Ben", "page 1", 1, ["draws", two, "80000002"]],
  [3, "Ben", "page 2", 1, ["draws", high, "90"], ["draws", top, "90"], ["draws", low, "70"]],
  [4, "Ben", "page 1", 2, ["draws", three, "90000001"]],
  [5, "Ann", "page 0", 2, ["draws", four, "90000001"]],
  [6, "Ann", "page 0", 3, ["draws", five, "90000002"]],
  [7, "Ben", "page 1", 3, ["draws", six, "90000003"]],
  [8, "Ben", "page 1", 4, ["changes", one, "Ann", "to", ""]],
];

test("the pen reproduces the mouse and keyboard paths from the website test", () => {
  expect([one, two]).toEqual([
    JSON.stringify({ d: mousePath, x: 0, y: 0, color: "white", width: 4 }),
    JSON.stringify({ d: keyboardPath, x: 0, y: 0, color: "red", width: 4 }),
  ]);
});

test.each([
  ["a SQLite room on Node", onNode],
  ["a SQLite Durable Object", onObject],
] as const)(
  "%s stores the same strokes with their authors, in order and once, over a lost connection and two kills",
  async (_, startHost) => {
    const port = await freePort();
    const host = await startHost(port);
    const eve = `eve.localhost:${port}`;
    const path = "/sanguine/canvas/drawing";

    expect(await comeIn({ port, path, host: eve, origin: `http://${eve}` })).toBe(
      "refused with 403",
    );

    const ann = await openPage(host, "Ann");
    const ben = await openPage(host, "Ben");

    expect([ann, ben].map(({ drawing }) => drawing.state().you)).toEqual(["Ann", "Ben"]);
    await ann.drawing.save(null, one);
    await isSettled(ben, 1);
    await ben.drawing.save(null, two);

    const seeder = await openClient(
      newTab(() => host.page("Ben"), "drawing"),
      () => {},
    );

    await sees(() => seeder.picture().connection, "live");
    await seeder.add({ kind: "changes", changes: seedChanges });
    await sees(() => seeder.picture().list.map(({ state }) => state), ["saved"]);
    await seeder.close();
    await Promise.all([ann, ben].map((page) => isSettled(page, 5)));

    ann.cut();
    await sees(() => ann.drawing.state().why, "offline");
    await ben.drawing.save(null, three);

    const savingFour = later(ann.drawing.save(null, four));

    await isOnDevice(ann);
    expect(ann.drawing.marks()).toHaveLength(6);
    ann.mend();
    await savingFour;
    await Promise.all([ann, ben].map((page) => isSettled(page, 7)));
    expect(ann.welcomes()).toBe(2);

    ann.deafen();

    let answered = false;

    const savingFive = later(
      ann.drawing.save(null, five).then(() => {
        answered = true;
      }),
    );

    await isSettled(ben, 8);
    expect(answered, "only the other person saw the stroke").toBe(false);
    expect(ann.drawing.state()).toMatchObject({ isSaved: false, waiting: 1 });
    await host.kill();
    await Promise.all([ann, ben].map((page) => sees(() => page.drawing.state().why, "offline")));

    const before = readLog(host.files);

    expect(play(before).told).toEqual(expected.slice(0, 6));
    const sentFive = ann.sent.find(({ edit }) => hex(edit.random) === before[5]?.random);
    const { clientId, number: editNumber } = sentFive?.edit ?? expect.fail("missing fifth stroke");
    const answer = () => ann.answers.find((each) => each.editNumber === editNumber);
    expect(answer()).toBeUndefined();
    ann.hear();

    const savingSix = later(ben.drawing.save(null, six));

    await isOnDevice(ben);
    await host.start();
    await Promise.all([savingFive, savingSix]);
    expect(answered).toBe(true);
    await sees(answer, {
      clientId,
      editNumber,
      outcome: { case: "saved", value: { position: 6 } },
    });

    const drawn = ben.drawing.marks().find(({ ink }) => ink === one) ?? expect.fail("no stroke");

    await ben.drawing.save(drawn.id, "");
    await Promise.all([ann, ben].map((page) => isSettled(page, 9)));
    await sees(() => ann.drawing.marks().find(({ id }) => id === drawn.id)?.ink, "");

    await host.kill();

    const after = readLog(host.files);

    expect(play(after).told).toEqual(expected);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(new Set(after.map(({ history }) => history)).size).toBe(1);
    await host.start();

    const fresh = await openPage(host, "Ann");

    await isSettled(fresh, 9);
    await Promise.all([ann, ben].map((page) => isSettled(page, 9)));
    expect(fresh.received).toEqual(after.map(({ entry }) => entry));
    await host.kill();
    expect(readLog(host.files)).toEqual(after);

    for (const { drawing, problems } of [ann, ben, fresh]) {
      expect(drawing.marks().find(({ id }) => id === drawn.id)?.writer, "who erased it").toBe(
        "Ben",
      );
      expect(drawing.marks()).toEqual(marksIn(after));
      expect(problems).toEqual([]);
    }

    const kept = new Map(after.map(({ random, digest }) => [random, digest]));
    const sent = [...ann.sent, ...ben.sent];

    expect(new Map(sent.map(({ edit }) => [hex(edit.random), hex(edit.digest)]))).toEqual(
      new Map([...kept].filter((_row, index) => index !== 2)),
    );

    const again = ann.sent.filter(({ edit }) => hex(edit.random) === after[5]?.random);

    expect(again.length).toBeGreaterThan(1);
    expect(new Set(again.map(({ edit }) => `${edit.clientId} ${edit.number}`)).size).toBe(1);
    expect(new Set(again.map(({ bytes }) => bytes)).size, "the resent edit").toBe(1);
  },
  30_000,
);
