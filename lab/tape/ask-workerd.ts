/** ask-workerd.ts <port> <tape…> */
import { readFileSync } from "node:fs"; const [port, ...files] = process.argv.slice(2); let failed = false;
for (const file of files) { const tape = readFileSync(file); const t = performance.now(); const r: any = await (await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: tape })).json(); const s = (performance.now() - t) / 1000; failed ||= r.wrong !== null; console.log(JSON.stringify({ host: "workerd", file, ...r, seconds: Number(s.toFixed(2)), editsPerSecond: Math.round(r.edits / s) })); }
process.exit(failed ? 1 : 0);
