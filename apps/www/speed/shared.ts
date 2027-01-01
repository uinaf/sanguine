export type Point = { readonly x: number; readonly y: number };

export type Recorded = Point & { readonly t: number };

export type SpeedState = {
  downs: Array<Recorded>;
  ups: Array<number>;
  moves: Array<Recorded>;
  ink: Array<Recorded>;
  frames: Array<{ readonly ink: number; readonly t: number }>;
  cursors: Array<Recorded & { readonly tab: string }>;
  trails: Array<{ readonly t: number; readonly tab: string; readonly points: number }>;
  marks: Array<{ readonly t: number; readonly id: string }>;
};

export type Row = {
  readonly name: string;
  readonly values: ReadonlyArray<number>;
  readonly higherIsBetter?: boolean;
};

export type Cleanup = {
  readonly ok: boolean;
  readonly failed: ReadonlyArray<string>;
  readonly why?: string;
};

declare global {
  interface Window {
    __speed?: SpeedState;
  }
}

export const strokeCount = 5;

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
