import { openCore } from "../../packages/core/src/core.ts";
import { hasTapeHead } from "./tape.ts";

export type Wrong = {
  readonly seed: number;
  readonly core: number;
  readonly step: number;
  readonly why: string;
};

export type Played = {
  readonly stories: number;
  readonly sentEdits: number;
  readonly steps: number;
  readonly wrong: Wrong | null;
};

export async function play(module: WebAssembly.Module, tape: Uint8Array): Promise<Played> {
  let at = 4;
  let stories = 0;
  let sentEdits = 0;
  let steps = 0;
  let seed = 0;
  let cores = 0;
  let step = 0;
  let pieces: Array<Uint8Array> = [];
  let core: Awaited<ReturnType<typeof openCore>> | undefined;

  const end = (wrong: Wrong | null): Played => ({ stories, sentEdits, steps, wrong });
  const bad = (why: string): Played => end({ seed, core: cores, step, why });

  const read = (offset: number): number | undefined => {
    if (offset < 0 || offset + 4 > tape.length) {
      return undefined;
    }

    const [a, b, c, d] = [tape[offset], tape[offset + 1], tape[offset + 2], tape[offset + 3]];

    if (a === undefined || b === undefined || c === undefined || d === undefined) {
      return undefined;
    }

    return (a + b * 256 + c * 65_536 + d * 16_777_216) >>> 0;
  };

  if (!hasTapeHead(tape)) {
    return bad("this is no tape");
  }

  while (at < tape.length) {
    const kind = tape[at];
    at += 1;

    if (kind === 1) {
      const nextSeed = read(at);
      const nextSentEdits = read(at + 4);

      if (nextSeed === undefined || nextSentEdits === undefined) {
        return bad("the tape is cut short");
      }

      at += 8;
      seed = nextSeed;
      sentEdits += nextSentEdits;
      stories += 1;
      pieces = [];
      cores = 0;
      step = 0;
      core = undefined;
    } else if (kind === 4) {
      const length = read(at);

      if (length === undefined) {
        return bad("the tape is cut short");
      }

      at += 4;

      if (at + length > tape.length) {
        return bad("the tape is cut short");
      }

      pieces.push(tape.subarray(at, at + length));
      at += length;
    } else if (kind === 2 || kind === 5) {
      try {
        core = await openCore(module);
      } catch (error) {
        return bad(
          `the core could not open: ${Error.isError(error) ? error.message : String(error)}`,
        );
      }

      cores += 1;
      step = 0;
    } else if (kind === 3) {
      const inputIndex = read(at);
      const outputIndex = read(at + 4);

      if (inputIndex === undefined || outputIndex === undefined) {
        return bad("the tape is cut short");
      }

      at += 8;

      if (core === undefined) {
        return bad("a step comes before a core");
      }

      const input = pieces[inputIndex];
      const wanted = pieces[outputIndex];

      if (input === undefined || wanted === undefined) {
        return bad("a step names a piece that is not there");
      }

      step += 1;
      steps += 1;

      let got: Uint8Array;

      try {
        got = core.step(input);
      } catch (error) {
        return bad(`the core stopped: ${Error.isError(error) ? error.message : String(error)}`);
      }

      if (got.length !== wanted.length) {
        return bad(`${got.length} bytes in place of ${wanted.length}`);
      }

      for (let index = 0; index < got.length; index += 1) {
        if (got[index] !== wanted[index]) {
          return bad(`byte ${index} is ${got[index] ?? 0} and not ${wanted[index] ?? 0}`);
        }
      }
    } else {
      return bad(`no record begins with ${kind ?? "nothing"}`);
    }
  }

  if (stories === 0) {
    return bad("there is no story");
  }

  return end(null);
}
