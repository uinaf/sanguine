export const tapeMagic = [0x53, 0x47, 0x54, 0x32] as const;

export type TapeCoreRole = "comparison" | "probe";

export type TapePiece = { readonly offset: number; readonly length: number };

export type TapeStep = {
  readonly story: number;
  readonly seed: number;
  readonly core: number;
  readonly role: TapeCoreRole;
  readonly step: number;
  readonly input: TapePiece;
  readonly output: TapePiece;
};

export type TapeStory = {
  readonly seed: number;
  readonly sentEdits: number;
};

export type TapeInfo = {
  readonly stories: ReadonlyArray<TapeStory>;
  readonly steps: ReadonlyArray<TapeStep>;
};

export type TapeRead =
  | { readonly ok: true; readonly info: TapeInfo }
  | { readonly ok: false; readonly why: string };

const u32 = (tape: Uint8Array, at: number): number | undefined => {
  if (at < 0 || at + 4 > tape.length) {
    return undefined;
  }

  const [a, b, c, d] = [tape[at], tape[at + 1], tape[at + 2], tape[at + 3]];

  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return undefined;
  }

  return (a + b * 256 + c * 65_536 + d * 16_777_216) >>> 0;
};

export const hasTapeHead = (tape: Uint8Array): boolean =>
  tape.length >= 4 &&
  tape[0] === tapeMagic[0] &&
  tape[1] === tapeMagic[1] &&
  tape[2] === tapeMagic[2] &&
  tape[3] === tapeMagic[3];

export function inspectTape(tape: Uint8Array): TapeRead {
  if (!hasTapeHead(tape)) {
    return { ok: false, why: "this is no tape" };
  }

  const stories: Array<TapeStory> = [];
  const steps: Array<TapeStep> = [];
  let pieces: Array<TapePiece> = [];
  let at = 4;
  let story = -1;
  let seed = 0;
  let core = 0;
  let step = 0;
  let role: TapeCoreRole | undefined;

  while (at < tape.length) {
    const kind = tape[at];
    at += 1;

    if (kind === 1) {
      const nextSeed = u32(tape, at);
      const sentEdits = u32(tape, at + 4);

      if (nextSeed === undefined || sentEdits === undefined) {
        return { ok: false, why: "the tape is cut short in a story" };
      }

      seed = nextSeed;
      story += 1;
      stories.push({ seed, sentEdits });
      pieces = [];
      core = 0;
      step = 0;
      role = undefined;
      at += 8;
    } else if (kind === 2 || kind === 5) {
      if (story < 0) {
        return { ok: false, why: "a core comes before a story" };
      }

      core += 1;
      step = 0;
      role = kind === 2 ? "comparison" : "probe";
    } else if (kind === 3) {
      if (role === undefined) {
        return { ok: false, why: "a step comes before a core" };
      }

      const inputIndex = u32(tape, at);
      const outputIndex = u32(tape, at + 4);

      if (inputIndex === undefined || outputIndex === undefined) {
        return { ok: false, why: "the tape is cut short in a step" };
      }

      const input = pieces[inputIndex];
      const output = pieces[outputIndex];

      if (input === undefined || output === undefined) {
        return { ok: false, why: "a step names a piece that is not there" };
      }

      step += 1;
      steps.push({ story, seed, core, role, step, input, output });
      at += 8;
    } else if (kind === 4) {
      const length = u32(tape, at);

      if (length === undefined) {
        return { ok: false, why: "the tape is cut short in a piece" };
      }

      const from = at + 4;

      if (from + length > tape.length) {
        return { ok: false, why: "the tape is cut short in a piece" };
      }

      pieces.push({ offset: from, length });
      at = from + length;
    } else {
      return { ok: false, why: `no record begins with ${kind ?? "nothing"}` };
    }
  }

  if (stories.length === 0) {
    return { ok: false, why: "there is no story" };
  }

  return { ok: true, info: { stories, steps } };
}
