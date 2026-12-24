// node measure/variants.mjs <out> [native]: the real core, with codec calls repeated
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2]); mkdirSync(out, { recursive: true });
const native = process.argv.includes("native");
const only = process.argv.find((a) => a.startsWith("only="))?.slice(5).split(",");
const swap = (file, from, to) => { const p = join(root, "blood/core", file); const s = readFileSync(p, "utf8"); if (s.split(from).length !== 2) throw new Error(`${file}: ${from}`); writeFileSync(p, s.replace(from, () => to)); };
const patch = ({ input = 0, entry = 0, output = 0, load = 0 }) => {
  if (input) {
    swap("core.blood", "    let input = try { schema.v1.CoreInput.decode(data)? } catch {", `    for _ in 0..${input} {\n        let again = try { schema.v1.CoreInput.decode(data)? } catch {\n            schema.wire.ReadRefused { .. } => fail Failed { fault: .Unreadable }\n        }\n        if again.has_unknown() { fail Failed { fault: .Unreadable } }\n    }\n    let input = try { schema.v1.CoreInput.decode(data)? } catch {`);
    swap("decide.blood", "    if edit.has_unknown() {", `    for _ in 0..${input} { if edit.has_unknown() { fail core.document.Refusal { reason: .UnknownKind } } }\n    if edit.has_unknown() {`);
  }
  if (entry) swap("core.blood", "priv fn encoded(entry: schema.v1.Entry) -> Vec<u8> {", `priv fn encoded(entry: schema.v1.Entry) -> Vec<u8> {\n    for _ in 0..${entry} {\n        let again = try { schema.v1.Entry.encode(entry)? } catch {\n            schema.wire.WriteRefused { .. } => []\n        }\n        assert again.len() > 0\n    }`);
  if (output) swap("core.blood", "    try { schema.v1.CoreOutput.encode(schema.v1.CoreOutput { kind: move kind })? } catch {", `    let whole = schema.v1.CoreOutput { kind: move kind }\n    for _ in 0..${output} {\n        let again = try { schema.v1.CoreOutput.encode(whole)? } catch {\n            schema.wire.WriteRefused { .. } => []\n        }\n        assert again.len() > 0\n    }\n    try { schema.v1.CoreOutput.encode(whole)? } catch {`);
  if (load) swap("load.blood", "    let entry = try { schema.v1.Entry.decode(bytes)? } catch {", `    for _ in 0..${load} {\n        let again = try { schema.v1.Entry.decode(bytes)? } catch {\n            schema.wire.ReadRefused { .. } => fail BadEntry {}\n        }\n        fits(!again.has_unknown_kind())?\n    }\n    let entry = try { schema.v1.Entry.decode(bytes)? } catch {`);
};
const chain = join(root, ".cache/toolchain"); const own = join(chain, readdirSync(chain).find((n) => /^blood-/.test(n) && !n.endsWith(".lock")), "blood");
const system = (...args) => execFileSync(own, args, { cwd: join(root, "blood"), env: { ...process.env, CC: process.env.NATIVE_CC ?? "clang" }, stdio: ["ignore", "ignore", "inherit"] });
const all = (n) => ({ input: n, entry: n, output: n, load: n });
const variants = { base: {}, all1: all(1), all2: all(2), input1: { input: 1 }, entry1: { entry: 1 }, output1: { output: 1 } };
const keep = join(out, "core-src"); rmSync(keep, { recursive: true, force: true }); cpSync(join(root, "blood/core"), keep, { recursive: true });
const blood = (...args) => execFileSync(process.execPath, [join(root, "tools/pinned.ts"), "blood", ...args], { cwd: join(root, "blood"), stdio: ["ignore", "ignore", "inherit"] });
try {
  for (const [name, what] of Object.entries(variants)) {
    if (only && !only.includes(name)) continue;
    cpSync(keep, join(root, "blood/core"), { recursive: true, force: true }); patch(what);
    const t = Date.now();
    blood("build", "wasm.open", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", join(out, `${name}.wasm`));
    if (native) system("build", "wasm.open", "--emit", "staticlib", "--symbols", "--emit-header", join(out, `${name}.h`), "-o", join(out, `${name}.a`));
    console.log(name, `${Date.now() - t} ms`);
  }
} finally { cpSync(keep, join(root, "blood/core"), { recursive: true, force: true }); }
