import { play } from "./player.ts";
const module = WebAssembly.compileStreaming(fetch("/core.wasm"));
self.onmessage = async ({ data }: MessageEvent<string>) => { try { const m = await module; const tape = new Uint8Array(await (await fetch(data)).arrayBuffer()); const t = performance.now(); const r = await play(m, tape); self.postMessage({ ...r, seconds: (performance.now() - t) / 1000 }); } catch (error) { self.postMessage({ stories: 0, edits: 0, steps: 0, seconds: 0, wrong: { seed: 0, core: 0, step: 0, why: String(error) } }); } };
