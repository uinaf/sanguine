/** node.ts <core.wasm> <tape…> */
import { readFileSync } from "node:fs"; import { play } from "./player.ts";
const [wasm = "", ...files] = process.argv.slice(2); const module = await WebAssembly.compile(readFileSync(wasm)); let failed = false;
for (const file of files) { const tape = readFileSync(file); const t = performance.now(); const r = await play(module, tape); const s = (performance.now() - t) / 1000; failed ||= r.wrong !== null; console.log(JSON.stringify({ host: "node", file, ...r, seconds: Number(s.toFixed(2)), editsPerSecond: Math.round(r.edits / s) })); }
process.exit(failed ? 1 : 0);
