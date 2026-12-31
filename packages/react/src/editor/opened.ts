import type { CanvasOptions } from "@sanguine.build/client/browser";
import type { AnyCanvas } from "@sanguine.build/core/define";

import type { Opened } from "../hooks.ts";
import { newShare, type Use } from "../share.ts";

const share = newShare<Opened>();
const numbers = new WeakMap<AnyCanvas, number>();
let newest = 0;

function numberOf(canvas: AnyCanvas): number {
  const known = numbers.get(canvas);

  if (known !== undefined) {
    return known;
  }

  newest += 1;
  numbers.set(canvas, newest);

  return newest;
}

type Pass = NonNullable<CanvasOptions["getPass"]>;

const passNumbers = new WeakMap<Pass, number>();
let newestPass = 0;

function numberOfPass(getPass: Pass | undefined): number {
  if (getPass === undefined) {
    return 0;
  }

  const known = passNumbers.get(getPass);

  if (known !== undefined) {
    return known;
  }

  newestPass += 1;
  passNumbers.set(getPass, newestPass);

  return newestPass;
}

export type SharedCanvas = {
  readonly key: string;
  readonly use: () => Use<Opened>;
};

export function sharedCanvas<C extends AnyCanvas>(
  canvas: C,
  options: {
    readonly id: string;
    readonly url: string;
    readonly coreUrl?: string | URL | undefined;
    readonly getPass?: CanvasOptions["getPass"] | undefined;
  },
  open: () => Promise<Opened>,
): SharedCanvas {
  const { id, url, coreUrl, getPass } = options;
  const group = JSON.stringify([numberOf(canvas), id, url, String(coreUrl ?? "")]);
  const key = JSON.stringify([group, numberOfPass(getPass)]);

  return { key, use: () => share({ id, key, group }, open) };
}
