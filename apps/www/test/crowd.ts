import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, type Page } from "playwright";
import { parse, pipe, parseJson, string } from "valibot";
import { Delivery, Packet } from "../../../lab/multi/limits.ts";
import { rehearsal } from "../../../lab/multi/server.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture, type Picture } from "./website-drawing.ts";

const smoke = process.argv[2] === "--smoke";

assert.ok(process.argv.length === (smoke ? 3 : 2), "Use --smoke or no arguments");

const visitors = smoke ? 2 : 10;
const seconds = smoke ? 3 : 600;
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["status", "--porcelain"]).length > 0;
await using folder = await siteFolder();
const { html, assets } = await site(join(folder.path, "site"));
const file = join(folder.path, "room.db");
await using room = await rehearsal(file, html, assets);
await using browser = await chromium.launch();
const errors: Array<string> = [];
const outgoing = pipe(string(), parseJson(), Packet);
const incoming = pipe(string(), parseJson(), Delivery);

async function visit(index: number) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
  const presence = { sent: 0, received: new Map<string, number>() };
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname !== "/presence") {
      return;
    }

    socket.on("framesent", ({ payload }) => {
      if (parse(outgoing, payload).sample) {
        presence.sent++;
      }
    });
    socket.on("framereceived", ({ payload }) => {
      const event = parse(incoming, payload);

      if ("sample" in event && event.sample) {
        presence.received.set(event.writer, (presence.received.get(event.writer) ?? 0) + 1);
      }
    });
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const writer = await joinRoom(page, room.url);
  assert.ok(writer);
  await page.getByText("Connected", { exact: true }).waitFor();
  const color = index % 2 === 0 ? "white" : "red";
  await page.locator("#swatch").click();
  await page.locator(`#${color}`).click();

  const matrix = await page.evaluate(() => {
    const view = document.querySelector<SVGSVGElement>("#paper")?.getScreenCTM();

    if (!view) {
      throw new Error("No view");
    }

    return [view.a, view.d, view.e, view.f] as const;
  });

  return { writer, page, matrix, color, presence };
}

const clients = await Promise.all(Array.from({ length: visitors }, (_, i) => visit(i)));

assert.equal(new Set(clients.map((c) => c.writer)).size, visitors);

const start = performance.now();
let peak = process.memoryUsage().rss;
const run = { revision, dirty, chromium: browser.version(), visitors, seconds };
const progress = clients.map(() => ({ completed: 0, missed: 0, maxLagMs: 0 }));

function samples() {
  return clients.map(({ writer, presence }, i) => ({
    writer,
    ...progress[i],
    sent: presence.sent,
    received: Object.fromEntries(presence.received),
  }));
}

async function play(
  { writer, page, matrix, color }: Awaited<ReturnType<typeof visit>>,
  index: number,
) {
  const [sx, sy, tx, ty] = matrix;
  const intent = new Set<string>();
  let missed = 0;
  let latest = 0;

  for (let second = 0; second < seconds; second++) {
    const x = 100 + (second % 30) * 30;
    const y = 170 + Math.floor(second / 30) * 20 + index;
    const due = start + second * 1000;
    intent.add(`${x} ${y}`);

    for (let tick = 0; tick < 10; tick++) {
      const time = due + tick * 100;
      await wait(Math.max(0, time - performance.now()));
      const lag = performance.now() - time;
      latest = Math.max(latest, lag);

      if (lag >= 100) {
        missed++;
      }

      await page.mouse.move(x + tick * 2, y + tick);

      if (tick === 0) {
        await page.mouse.down();
      }
    }

    await page.mouse.up();
    progress[index] = { completed: second + 1, missed, maxLagMs: latest };
    peak = Math.max(peak, process.memoryUsage().rss);

    if (performance.now() > due + 2000) {
      throw new Error(`Fell a second behind at stroke ${second + 1}`);
    }
  }

  return { writer, intent, missed, latest, sx, sy, tx, ty, color };
}

const traces = await Promise.all(clients.map(play)).catch((cause: unknown) => {
  process.stderr.write(
    JSON.stringify({ ...run, samples: samples(), sampledNodeRssBytes: peak }) + "\n",
  );
  throw cause;
});

const finished = performance.now();
const count = seconds * visitors;

async function confirmed(page: Page) {
  await page.waitForFunction(
    (total) =>
      document.querySelectorAll('#paper g[data-mark]:not([data-mark^="local:"]) path[data-ink]')
        .length === total,
    count,
  );
  await page.getByText("Saved", { exact: true }).waitFor();

  return picture(page);
}

function check(marks: Picture) {
  assert.equal(marks.length, count);

  for (const { writer, intent, sx, sy, tx, ty, color } of traces) {
    assert.equal(intent.size, seconds);

    for (const { ink } of marks.filter((m) => m.writer === writer)) {
      const { d, ...style } = ink;
      assert.deepEqual(style, { color, width: 4, x: 0, y: 0 });

      const points = d
        .split(/[MQL ]/u)
        .slice(1)
        .map(Number);

      const x = Math.round(Number(points[0]) * sx + tx);
      const y = Math.round(Number(points[1]) * sy + ty);
      assert.ok(intent.delete(`${x} ${y}`), `Wrong stroke start for ${writer}: ${x} ${y}`);
      const offsets = [0, ...Array.from({ length: 18 }, (_, i) => i / 2), 9];
      assert.equal(points.length, offsets.length * 2);

      for (const [i, t] of offsets.entries()) {
        assert.ok(Math.abs(Number(points[2 * i]) * sx + tx - x - 2 * t) < 0.06, `Wrong x at ${t}`);
        assert.ok(Math.abs(Number(points[2 * i + 1]) * sy + ty - y - t) < 0.06, `Wrong y at ${t}`);
      }
    }

    assert.equal(intent.size, 0, `Missing strokes for ${writer}`);
  }
}

const [first, ...rest] = clients;

assert.ok(first);

const saved = await confirmed(first.page);
const ids = saved.map((mark) => mark.id);

assert.deepEqual(ids, ids.toSorted(), "Wrong stacking order");

check(saved);

for (const client of rest) {
  assert.deepEqual(await confirmed(client.page), saved);
}

const checkedAfterMs = performance.now() - finished;
const delivery = samples();

for (const { page } of clients) {
  await page.close();
}

await room[Symbol.asyncDispose]();

await using next = await rehearsal(file, html, assets, room.port);
const fresh = await browser.newPage();

fresh.on("pageerror", (error) => errors.push(error.message));

await joinRoom(fresh, next.url);

assert.deepEqual(await confirmed(fresh), saved);

assert.deepEqual(errors, []);

const missed = traces.reduce((sum, t) => sum + t.missed, 0);

process.stdout.write(
  JSON.stringify({
    ...run,
    samples: delivery,
    checkedAfterMs,
    count,
    missed,
    maxLagMs: Math.max(...traces.map((t) => t.latest)),
    sampledNodeRssBytes: peak,
  }) + "\n",
);

assert.equal(missed, 0, "Missed pointer slots");

for (const sample of delivery) {
  assert.ok(sample.sent > 0, "No cursor samples sent");
  assert.deepEqual(
    Object.keys(sample.received).sort(),
    clients
      .map((c) => c.writer)
      .filter((writer) => writer !== sample.writer)
      .sort(),
    "Missing peer samples",
  );
}
