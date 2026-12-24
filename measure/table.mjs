import { readFileSync } from "node:fs"; const dir = process.argv[2]; const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
for (const how of ["wasm", "native"]) { const rows = readFileSync(`${dir}/${how}.tsv`, "utf8").trim().split("\n").map((l) => l.split("\t"));
  if (how === "native") { const h = {}; for (const r of rows) { h[r[1]] ??= r[6]; if (h[r[1]] !== r[6]) throw new Error("other outputs " + r); } }
  console.log(`\n${how}: us per edit | codec share by first, by second repetition | input entry output (sum) | rounds min..max`);
  for (const w of [...new Set(rows.map((r) => r[1]))]) { const by = (v) => new Map(rows.filter((r) => r[1] === w && r[2] === v).map((r) => [r[3], Number(r[4]) + Number(r[5])])); const base = by("base"); const T = med(base.values());
    const share = (v, from = "base") => { const a = by(v), b = by(from); return [...a].map(([r, x]) => (x - b.get(r)) / base.get(r)); }; const p = (x) => (100 * x).toFixed(0).padStart(3) + "%"; const one = share("all1"), two = share("all2", "all1"); const parts = ["input1", "entry1", "output1"].map((v) => med(share(v)));
    console.log(w.padEnd(16), (T / 12.8).toFixed(2).padStart(6), "|", p(med(one)), p(med(two)), "|", parts.map(p).join(" "), `(${p(parts.reduce((a, b) => a + b))})`, "|", p(Math.min(...one)), "..", p(Math.max(...one))); } }
console.log(readFileSync(`${dir}/host.txt`, "utf8"));
