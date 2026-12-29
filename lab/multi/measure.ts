import { strict as assert } from "node:assert";
import { number, object, optional, parse, string } from "valibot";

const event = object({
  name: string(),
  ts: number(),
  dur: optional(number()),
  pid: number(),
  tid: number(),
});

type Stamp = { ts: number; pid: number; tid: number };

export function timeline() {
  const marks = new Map<string, Stamp>();
  const paints: Array<Stamp & { dur: number }> = [];

  function collect(events: ReadonlyArray<unknown>) {
    for (const raw of events) {
      const { name, ts, dur, pid, tid } = parse(event, raw);

      if (name.startsWith("ink:")) {
        assert.ok(!marks.has(name), `Repeated ${name}`);
        marks.set(name, { ts, pid, tid });
      } else if (name === "Paint" && dur !== undefined) {
        paints.push({ ts, dur, pid, tid });
      }
    }
  }

  function mark(name: string) {
    const found = marks.get(`ink:${name}`);
    assert.ok(found, `Missing ${name}`);

    return found;
  }

  function report() {
    const move = mark("move");
    const release = mark("release");
    const saved = mark("saved");
    assert.ok(move.ts < release.ts && release.ts <= saved.ts);

    function ink(name: string, start: number, end = Infinity) {
      const change = mark(name);
      assert.ok(change.ts >= start && change.ts < end, `Unexpected ${name} order`);

      const paint = paints.find(
        ({ pid, tid, ts }) => pid === change.pid && tid === change.tid && ts >= change.ts,
      );

      assert.ok(paint && paint.ts + paint.dur < end, `Missing paint after ${name}`);

      return {
        domMs: (change.ts - start) / 1000,
        nextPaintEndMs: (paint.ts + paint.dur - start) / 1000,
      };
    }

    paints.sort((a, b) => a.ts - b.ts);

    return {
      local: ink("local", move.ts, release.ts),
      remoteUnfinished: ink("remote", move.ts, release.ts),
      commitAckMs: (saved.ts - release.ts) / 1000,
      remoteCommitted: ink("committed", release.ts),
    };
  }

  return { collect, report };
}
