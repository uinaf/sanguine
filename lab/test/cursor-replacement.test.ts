import { PresenceDelivery } from "@sanguine.build/client/drawing";
import { parse } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openDoor } from "../../apps/www/worker/door.ts";
import { presence as limits } from "../../apps/www/worker/limits.ts";
import { openPresence } from "../../apps/www/worker/presence.ts";

const hereTimer = 1;

function room() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const door = openDoor();
  const join = openPresence();

  function visit(writer: string, expires = Infinity, id = crypto.randomUUID()) {
    const own: Parameters<typeof door.show>[1] = { id };
    const forget = door.show(writer, own) ?? expect.fail(`no cursor for ${writer}`);
    const messages: Array<string> = [];
    let blocked = false;

    const stream = join(
      writer,
      (text) => {
        if (!blocked) {
          messages.push(text);
        }

        return !blocked;
      },
      expires,
    );

    const first = parse(PresenceDelivery, JSON.parse(messages.shift() ?? "{}"));

    if (!("joined" in first)) {
      expect.fail("a cursor must get its name first");
    }

    const connection = first.joined;

    function leave(): void {
      forget();
      stream.leave();
    }

    own.close = leave;

    return {
      ...{ connection, leave, id },
      send(elapsed: number, x: number | null) {
        const sample = x === null ? null : { at: [x, 1], stroke: null, color: "red", trail: [] };

        return stream.receive(JSON.stringify({ connection, elapsed, sample }));
      },
      heard: () => messages.map((text) => parse(PresenceDelivery, JSON.parse(text))),
      block: (value: boolean) => {
        blocked = value;
      },
    };
  }

  return { viewer: visit("ben"), visit };
}

type Person = ReturnType<typeof room>["viewer"];

const told = (viewer: Pick<Person, "heard">) =>
  viewer.heard().flatMap((one) =>
    "tab" in one
      ? [
          {
            ...{ tab: one.tab, writer: one.writer, sequence: one.sequence },
            x: one.sample?.at[0] ?? null,
          },
        ]
      : [],
  );

const toldOf = (viewer: Person, { connection }: Person, from = 0) =>
  told(viewer)
    .slice(from)
    .filter(({ tab }) => tab === connection);

const samplesOf = (viewer: Person, one: Person) => toldOf(viewer, one).map(({ x }) => x);

function crowd(lastsMs = Infinity) {
  const { viewer, visit } = room();

  const old = Array.from({ length: 15 }, (_, at) => visit(`old${at}`, Date.now() + lastsMs));

  vi.advanceTimersByTime(100);

  for (const [at, one] of old.entries()) {
    one.send(50, at);
  }

  vi.advanceTimersByTime(25);
  expect(told(viewer).map(({ x }) => x)).toEqual(old.map((_, at) => at));
  viewer.block(true);

  return { old, viewer, visit };
}

test("everybody else is replaced while a viewer is blocked: 15 clears and 15 new cursors arrive", () => {
  const { old, viewer, visit } = crowd();

  const fresh = old.map((one, at) => {
    one.leave();

    const next = visit(`new${at}`);

    next.send(0, 100 + at);

    return next;
  });

  expect(vi.getTimerCount(), "one timer for each of 16 places").toBe(16 + hereTimer);
  viewer.block(false);
  vi.advanceTimersByTime(limits.everyMs + 1);
  expect(told(viewer)).toHaveLength(45);

  for (const [at, one] of old.entries()) {
    expect(toldOf(viewer, one, 15)).toEqual([
      { tab: one.connection, writer: `old${at}`, sequence: 2, x: null },
    ]);
  }

  for (const [at, one] of fresh.entries()) {
    expect(toldOf(viewer, one, 15)).toEqual([
      { tab: one.connection, writer: `new${at}`, sequence: 1, x: 100 + at },
    ]);
    one.send(limits.everyMs + 1, 200 + at);
  }

  expect(told(viewer), `${limits.everyMs} ms between two deliveries of one tab`).toHaveLength(45);
  vi.advanceTimersByTime(limits.everyMs);
  expect(told(viewer)).toHaveLength(60);
  expect(fresh.map((one) => samplesOf(viewer, one))).toEqual(
    fresh.map((_, at) => [100 + at, 200 + at]),
  );
  expect(vi.getTimerCount()).toBe(hereTimer);
});

test("a clock that steps back as people leave keeps no place from the next people", () => {
  const { old, viewer, visit } = crowd();

  vi.setSystemTime(Date.now() - 200);

  for (const one of old) {
    one.leave();
  }

  vi.advanceTimersByTime(200);

  const fresh = old.map((_, at) => visit(`new${at}`));

  for (const [at, one] of fresh.entries()) {
    expect(one.send(0, 100 + at)).toBe(true);
  }

  viewer.block(false);
  vi.advanceTimersByTime(50);
  expect(fresh.map((one) => samplesOf(viewer, one))).toEqual(fresh.map((_, at) => [100 + at]));
  expect(old.map((one) => samplesOf(viewer, one))).toEqual(old.map((_, at) => [at, null]));
  expect(vi.getTimerCount()).toBe(hereTimer);
});

test("a cursor can take a place as soon as a clock that stepped back is right again", () => {
  const { old, viewer, visit } = crowd();

  for (const one of old) {
    one.leave();
  }

  vi.setSystemTime(Date.now() - 5000);
  vi.advanceTimersByTime(30);
  vi.setSystemTime(Date.now() + 5000);

  const fresh = old.map((_, at) => visit(`new${at}`));

  for (const [at, one] of fresh.entries()) {
    expect(one.send(0, 100 + at)).toBe(true);
  }

  viewer.block(false);
  vi.advanceTimersByTime(26);
  expect(old.map((one) => samplesOf(viewer, one))).toEqual(old.map((_, at) => [at, null]));
  expect(fresh.map((one) => samplesOf(viewer, one))).toEqual(fresh.map((_, at) => [100 + at]));
  expect(vi.getTimerCount()).toBe(hereTimer);
});

test("a cursor that waits for a clear shows its newest move, and nothing after it clears or leaves", () => {
  const { old, viewer, visit } = crowd();

  for (const one of old) {
    one.leave();
  }

  visit("first").send(0, 1);

  const [moves, clears, leaves, returns] = [
    visit("moves"),
    visit("clears"),
    visit("leaves"),
    visit("returns"),
  ];

  for (const one of [moves, clears, leaves, returns]) {
    one.send(0, 1);
  }

  vi.advanceTimersByTime(50);
  moves.send(50, 2);
  clears.send(50, null);
  leaves.leave();
  returns.send(50, null);
  vi.advanceTimersByTime(50);
  moves.send(100, 3);
  returns.send(100, 4);
  viewer.block(false);
  vi.advanceTimersByTime(50);

  for (const one of old) {
    expect(toldOf(viewer, one, 15)).toMatchObject([{ sequence: 2, x: null }]);
  }

  expect(toldOf(viewer, moves)).toMatchObject([{ writer: "moves", sequence: 3, x: 3 }]);
  expect(toldOf(viewer, clears)).toEqual([]);
  expect(toldOf(viewer, leaves)).toEqual([]);
  expect(toldOf(viewer, returns)).toMatchObject([{ writer: "returns", sequence: 3, x: 4 }]);
  expect(vi.getTimerCount()).toBe(hereTimer);
});

test("a waiting cursor keeps its one place when another place becomes free", () => {
  const { old, viewer, visit } = crowd();
  const [one, two, three] = old;

  one?.leave();
  visit("first").send(0, 1);
  vi.advanceTimersByTime(1000);
  two?.leave();

  const leaves = visit("leaves");

  leaves.send(0, 1);
  three?.leave();

  const waits = visit("waits");

  waits.send(0, 1);
  leaves.leave();
  vi.advanceTimersByTime(2100);
  waits.send(2100, 2);
  viewer.block(false);
  vi.advanceTimersByTime(50);

  const got = told(viewer)
    .slice(15)
    .map(({ writer, sequence, x }) => [writer, sequence, x]);

  expect(got).toHaveLength(3);
  expect(got).toEqual(
    expect.arrayContaining([
      ["old1", 2, null],
      ["old2", 2, null],
      ["waits", 2, 2],
    ]),
  );
  expect(vi.getTimerCount()).toBe(hereTimer);
});

test("access that ends drops a waiting move and keeps the clear before it", () => {
  const { old, viewer, visit } = crowd(200);

  vi.advanceTimersByTime(75);

  for (const one of old) {
    expect(one.send(200, 9)).toBe(false);
    one.leave();
  }

  visit("first").send(0, 1);

  const [short, long] = [visit("short", Date.now() + 50), visit("long")];

  short.send(0, 2);
  long.send(0, 3);
  vi.advanceTimersByTime(60);
  viewer.block(false);
  vi.advanceTimersByTime(50);

  for (const one of old) {
    expect(toldOf(viewer, one, 15)).toMatchObject([{ sequence: 2, x: null }]);
  }

  expect(toldOf(viewer, short)).toEqual([]);
  expect(toldOf(viewer, long)).toMatchObject([{ writer: "long", sequence: 1, x: 3 }]);
  expect(vi.getTimerCount()).toBe(hereTimer);
});

test("a room that is replaced five times is right for a blocked viewer and for an open one", () => {
  const { old, viewer, visit } = crowd();

  old.at(-1)?.leave();

  const open = visit("open");
  const rounds: Array<Array<Person>> = [];
  let people = old.slice(0, -1);

  for (let round = 1; round <= 5; round += 1) {
    people = people.map((one, at) => {
      one.leave();

      const next = visit(`round${round}-${at}`);

      next.send(0, round);

      return next;
    });
    rounds.push(people);
    vi.advanceTimersByTime(50);
    expect(vi.getTimerCount(), "only the blocked viewer waits, in 16 places").toBe(16 + hereTimer);
  }

  viewer.block(false);
  vi.advanceTimersByTime(50);

  for (const one of old) {
    expect(toldOf(viewer, one, 15)).toMatchObject([{ sequence: 2, x: null }]);
  }

  for (const [at, each] of rounds.entries()) {
    const isLast = at === 4;

    for (const one of each) {
      expect(samplesOf(open, one)).toEqual(isLast ? [5] : [at + 1, null]);
      expect(samplesOf(viewer, one).filter((x) => x !== null)).toEqual(isLast ? [5] : []);
    }
  }

  expect(vi.getTimerCount()).toBe(hereTimer);
});

test.each([1, 2, 3])(
  "story %i: after each stall a viewer sees who is there and nobody else",
  (seed) => {
    const { viewer, visit } = room();
    let state = seed * 7919;

    const draw = (end: number): number => {
      state = (state * 48_271) % 2_147_483_647;

      return state % end;
    };

    const come = () => ({ ...visit(crypto.randomUUID()), since: Date.now() });
    const people = Array.from({ length: 15 }, come);
    const made = new Map<string, number | null>();
    let stalls = 0;
    let left = 0;

    for (let turn = 1; turn <= 400; turn += 1) {
      for (const [at, one] of people.entries()) {
        const what = draw(20);
        const x = turn * 100 + at;

        if (what < 2) {
          one.leave();
          made.set(one.connection, null);

          const next = come();

          people[at] = next;
          next.send(0, x);
          made.set(next.connection, x);
        } else if (what < 12) {
          const sample = what < 4 ? null : x;

          one.send(Date.now() - one.since, sample);
          made.set(one.connection, sample);
        }
      }

      vi.advanceTimersByTime(50);
      expect(vi.getTimerCount()).toBeLessThanOrEqual(16 + hereTimer);
      left -= 1;

      if (left <= 0) {
        viewer.block(false);
        vi.advanceTimersByTime(50);

        const shown = new Map(told(viewer).map(({ tab, x }) => [tab, x]));

        expect([...made.keys()].map((tab) => shown.get(tab) ?? null)).toEqual([...made.values()]);
        stalls += 1;
        left = 1 + draw(40);
        viewer.block(true);
      }
    }

    expect(stalls, "or this shows nothing").toBeGreaterThan(9);
  },
);

test("a new connection of a waiting tab replaces only its own move", () => {
  const { old, viewer, visit } = crowd();

  for (const one of old) {
    one.leave();
  }

  visit("first").send(0, 1);

  const before = visit("ann");
  const other = visit("ann");

  before.send(0, 2);
  other.send(0, 3);
  vi.advanceTimersByTime(50);

  const after = visit("ann", Infinity, before.id);

  expect(before.send(50, 4)).toBe(false);
  after.send(0, 5);
  viewer.block(false);
  vi.advanceTimersByTime(50);
  expect(samplesOf(viewer, before)).toEqual([]);
  expect(samplesOf(viewer, other)).toEqual([3]);
  expect(samplesOf(viewer, after)).toEqual([5]);
  expect(told(viewer).filter(({ x }) => x === null)).toHaveLength(15);
  expect(vi.getTimerCount()).toBe(hereTimer);
});
