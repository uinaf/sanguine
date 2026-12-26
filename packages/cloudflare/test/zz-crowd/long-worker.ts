// @ts-nocheck
import { openObjectJournal } from "@sanguine.build/journal/object";
import { Plan } from "../../../../examples/main-demo/plan.ts";
import { cloudflareServer } from "../../src/server.ts";
const cores = [], real = WebAssembly.instantiate.bind(WebAssembly);
WebAssembly.instantiate = async (...a) => { const made = await real(...a); if (made.exports?.memory) cores.push(new WeakRef(made.exports.memory)); return made; };
const app = cloudflareServer({ canvases: [Plan], person: (request) => ({ id: new URL(request.url).searchParams.get("as") ?? "you" }) });
export class Canvas {
  constructor(ctx) { this.ctx = ctx; }
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url), canvas = Plan.name;
    if (pathname === "/info") return Response.json({ cores: cores.map((c) => c.deref()?.buffer.byteLength ?? 0).filter(Boolean) });
    if (pathname === "/size") return new Response(String(this.ctx.storage.sql.databaseSize));
    if (pathname === "/claim") { this.journal = openObjectJournal(this.ctx.storage, () => crypto.randomUUID()); this.claim = await this.journal.claim(canvas, "", crypto.randomUUID()); return Response.json(this.claim); }
    if (pathname === "/fill") { const all = new Uint8Array(await request.arrayBuffer()), v = new DataView(all.buffer), entries = []; for (let o = 0; o < all.length;) { const n = v.getUint32(o); entries.push(all.slice(o + 4, o + 4 + n)); o += 4 + n; }
      const head = Number(searchParams.get("head")); for (let i = 0; i < entries.length; i += 256) { const answer = await this.journal.commit({ canvas, log: "", history: this.claim.history, fence: this.claim.fence, batchId: crypto.randomUUID(), expectedHead: head + i, entries: entries.slice(i, i + 256) }); if (answer.tag !== "stored") return new Response(JSON.stringify(answer), { status: 500 }); } return new Response("ok"); }
    this.inner ??= new app.Canvas(this.ctx); return this.inner.fetch(request);
  }
}
export default { fetch: (request, env) => { const { pathname } = new URL(request.url); return pathname === "/none" ? new Response("ok") : /^\/(info|size|claim|fill)$/.test(pathname) ? env.CANVAS.getByName(Plan.name).fetch(request) : app.fetch(request, env); } };
