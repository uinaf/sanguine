/** Plays a tape in any JavaScript host, with the host of the core that ships. */
import { openCore } from "../../packages/core/src/core.ts";
export type Result = { stories: number; edits: number; steps: number; wrong: null | { seed: number; core: number; step: number; why: string } };
export async function play(module: WebAssembly.Module, tape: Uint8Array): Promise<Result> {
  const view = new DataView(tape.buffer, tape.byteOffset, tape.byteLength); let at = 4; let [stories, edits, steps, seed, cores, step] = [0, 0, 0, 0, 0, 0]; let pieces: Array<Uint8Array> = []; let core: Awaited<ReturnType<typeof openCore>> | undefined;
  const end = (wrong: Result["wrong"]): Result => ({ stories, edits, steps, wrong }); const bad = (why: string) => end({ seed, core: cores, step, why });
  if (String.fromCharCode(...tape.subarray(0, 4)) !== "SGT1") return bad("this is no tape");
  const bytes = () => { const length = view.getUint32(at, true); const part = tape.subarray(at + 4, at + 4 + length); at += 4 + length; if (part.length !== length) throw new RangeError("the tape is cut short"); return part; };
  while (at < tape.length) {
    const kind = tape[at]!; at += 1;
    if (kind === 1) { seed = view.getUint32(at, true); edits += view.getUint32(at + 4, true); at += 8; stories += 1; pieces = []; cores = 0; core = undefined; }
    else if (kind === 4) pieces.push(bytes());
    else if (kind === 2) { core = await openCore(module); cores += 1; step = 0; }
    else if (kind === 3 && core) {
      const input = pieces[view.getUint32(at, true)]!; const wanted = pieces[view.getUint32(at + 4, true)]!; at += 8; step += 1; steps += 1; let got: Uint8Array;
      try { got = core.step(input); } catch (error) { return bad(`the core stopped: ${String(error)}`); }
      if (got.length !== wanted.length) return bad(`${got.length} bytes in place of ${wanted.length}`);
      for (let i = 0; i < got.length; i += 1) if (got[i] !== wanted[i]) return bad(`byte ${i} is ${got[i]} and not ${wanted[i]}`);
    } else return bad(`no record begins with ${kind}`);
  }
  return stories === 0 ? bad("there is no story") : end(null);
}
