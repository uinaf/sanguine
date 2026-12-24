// node measure/variants.mjs <out> [native]: the real core, with codec calls repeated
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2]); mkdirSync(out, { recursive: true });
const native = process.argv.includes("native");
const only = process.argv.find((a) => a.startsWith("only="))?.slice(5).split(",");
const swap = (file, from, to) => { const p = join(root, "blood/core", file); const s = readFileSync(p, "utf8"); if (s.split(from).length !== 2) throw new Error(`${file}: ${from}`); writeFileSync(p, s.replace(from, () => to)); };
const patch = ({ input = 0, entry = 0, output = 0, load = 0, floor = 0 }) => {
  if (floor) swap("core.blood", "    let schema.v1.CoreInput { kind, .. } = move input\n", `    let raw = core.bound.prepare(input.kind)\n    assert raw.data.len() < 1_000_000_000\n${floor > 1 ? "    if raw.data.len() > 0 {\n        let same = core.bound.read(raw)\n        assert !(same.kind is .Unknown)\n" + (floor > 2 ? "        assert same == input\n" : "") + "    }\n" : ""}    let schema.v1.CoreInput { kind, .. } = move input\n`);
  if (floor > 1) { swap("core.blood", "priv fn encoded(entry: schema.v1.Entry) -> Vec<u8> {", "priv fn encoded(entry: schema.v1.Entry) -> Vec<u8> {\n    let lean = core.bound.entry(entry)\n    assert lean.len() > 0"); swap("core.blood", "    try { schema.v1.CoreOutput.encode(schema.v1.CoreOutput { kind: move kind })? } catch {", "    let lean = core.bound.output(kind)\n    assert lean.len() < 1_000_000_000\n    try { schema.v1.CoreOutput.encode(schema.v1.CoreOutput { kind: move kind })? } catch {"); }
  if (input) {
    swap("core.blood", "    let input = try { schema.v1.CoreInput.decode(data)? } catch {", `    for _ in 0..${input} {\n        let again = try { schema.v1.CoreInput.decode(data)? } catch {\n            schema.wire.ReadRefused { .. } => fail Failed { fault: .Unreadable }\n        }\n        if again.has_unknown() { fail Failed { fault: .Unreadable } }\n    }\n    let input = try { schema.v1.CoreInput.decode(data)? } catch {`);
    swap("decide.blood", "    if edit.has_unknown() {", `    for _ in 0..${input} { if edit.has_unknown() { fail core.document.Refusal { reason: .UnknownKind } } }\n    if edit.has_unknown() {`);
  }
  if (entry) swap("core.blood", "priv fn encoded(entry: schema.v1.Entry) -> Vec<u8> {", `priv fn encoded(entry: schema.v1.Entry) -> Vec<u8> {\n    for _ in 0..${entry} {\n        let again = try { schema.v1.Entry.encode(entry)? } catch {\n            schema.wire.WriteRefused { .. } => []\n        }\n        assert again.len() > 0\n    }`);
  if (output) { const p = join(root, "blood/core/core.blood"); const t = readFileSync(p, "utf8"); const again = (what) => `for _ in 0..${output} {\n        let again = try { schema.v1.CoreOutput.encode(${what})? } catch {\n            schema.wire.WriteRefused { .. } => []\n        }\n        assert again.len() > 0\n    }`;
    if (t.includes("let output = schema.v1.CoreOutput { kind: move kind }")) swap("core.blood", "    let bytes: Vec<u8> = try { schema.v1.CoreOutput.encode(output)? }", `    ${again("output")}\n    let bytes: Vec<u8> = try { schema.v1.CoreOutput.encode(output)? }`);
    else swap("core.blood", "    try { schema.v1.CoreOutput.encode(schema.v1.CoreOutput { kind: move kind })? } catch {", `    let whole = schema.v1.CoreOutput { kind: move kind }\n    ${again("whole")}\n    try { schema.v1.CoreOutput.encode(whole)? } catch {`); }
  if (load) swap("load.blood", "    let entry = try { schema.v1.Entry.decode(bytes)? } catch {", `    for _ in 0..${load} {\n        let again = try { schema.v1.Entry.decode(bytes)? } catch {\n            schema.wire.ReadRefused { .. } => fail BadEntry {}\n        }\n        fits(!again.has_unknown_kind())?\n    }\n    let entry = try { schema.v1.Entry.decode(bytes)? } catch {`);
};
const chain = join(root, ".cache/toolchain"); const own = join(chain, readdirSync(chain).find((n) => /^blood-/.test(n) && !n.endsWith(".lock")), "blood");
const system = (...args) => execFileSync(own, args, { cwd: join(root, "blood"), env: { ...process.env, CC: process.env.NATIVE_CC ?? "clang" }, stdio: ["ignore", "ignore", "inherit"] });
const all = (n) => ({ input: n, entry: n, output: n, load: n });
const variants = { base: {}, all1: all(1), all2: all(2), floor0: { floor: 1 }, floor1: { floor: 2 }, floorcheck: { floor: 3 } };
const steps = (process.argv.find((a) => a.startsWith("steps="))?.slice(6).split(",")) ?? readdirSync(join(root, "measure/steps")).sort();
import { existsSync } from "node:fs";
const keep = join(out, "kept"); rmSync(keep, { recursive: true, force: true }); for (const d of ["core", "schema"]) cpSync(join(root, "blood", d), join(keep, d), { recursive: true });
const put = (from) => { for (const d of ["core", "schema"]) { rmSync(join(root, "blood", d), { recursive: true, force: true }); cpSync(join(from, d), join(root, "blood", d), { recursive: true }); } };
const blood = (...args) => execFileSync(process.execPath, [join(root, "tools/pinned.ts"), "blood", ...args], { cwd: join(root, "blood"), stdio: ["ignore", "ignore", "inherit"] });
try {
  for (const step of steps) for (const [variant, what] of Object.entries(variants)) {
    if (only && !only.includes(variant)) continue; if (variant.startsWith("floor") !== (step === "7")) continue;
    const name = `${step}.${variant}`; if (existsSync(join(out, `${name}.done`))) continue;
    put(join(root, "measure/steps", step)); patch(what);
    blood("build", "wasm.open", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", join(out, `${name}.wasm`));
    if (native) system("build", "wasm.open", "--emit", "staticlib", "--symbols", "--emit-header", join(out, `${name}.h`), "-o", join(out, `${name}.a`));
    writeFileSync(join(out, `${name}.done`), ""); console.log(name);
  }
} finally { put(keep); }
