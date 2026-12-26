// @ts-nocheck
import { defineAgent } from "@sanguine.build/client/agent";
import { Plan, Task } from "../../../../examples/main-demo/plan.ts";
import { cloudflareServer } from "../../src/server.ts";
const cores = [], real = WebAssembly.instantiate.bind(WebAssembly); let isolate;
WebAssembly.instantiate = async (...a) => { const made = await real(...a); if (made.exports?.memory) cores.push(new WeakRef(made.exports.memory)); return made; };
let isOver = false; const edits = { saved: 0, other: {} };
const agents = Array.from({ length: 20 }, (_, n) => defineAgent(Plan, { name: `Agent ${n}`, task: "Move cards", run: async (canvas, stopped) => {
  const ids = canvas.list(Task).map(({ id }) => id);
  const name = (i) => `agent ${n} of ${isolate} edit ${i}`;
  for (let i = 0; !stopped.aborted && !isOver; i++) {
    const card = canvas.get(Task, ids[(n * 53 + i * 20) % ids.length]);
    try { const { status } = await canvas.edit(Task.update(card, { title: name(i), week: 10 + ((card.week - 9) % 40) })); if (status === "saved") { edits.saved++; console.log(`SAVED ${name(i)}.`); } else edits.other[status] = (edits.other[status] ?? 0) + 1; } catch (e) { edits.other[String(e)] = (edits.other[String(e)] ?? 0) + 1; return; }
    await new Promise((r) => setTimeout(r, 1000));
  } } }));
const app = cloudflareServer({ canvases: [Plan], agents, person: (request) => ({ id: new URL(request.url).searchParams.get("as") ?? "you" }) });
let objects = 0;
export class Canvas {
  constructor(ctx) { isolate ??= crypto.randomUUID().slice(0, 8); objects++; this.ctx = ctx; this.inner = new app.Canvas(ctx); }
  async fetch(request) {
    if (!new URL(request.url).pathname.endsWith("/info")) return this.inner.fetch(request);
    if (new URL(request.url).search === "?stop") isOver = true;
    return Response.json({ isolate, objects, cores: cores.map((c) => c.deref()?.buffer.byteLength ?? 0).filter(Boolean), edits, disk: this.ctx.storage.sql.databaseSize });
  }
}
export default { fetch: (request, env) => new URL(request.url).pathname === "/info" ? env.CANVAS.getByName("street-party").fetch(request) : app.fetch(request, env) };
