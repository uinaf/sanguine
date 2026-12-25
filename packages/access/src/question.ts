import { type InferOutput, literal, object, parse } from "valibot";

import { limits, seconds, waits } from "./limits.ts";
import {
  CannotSign,
  type NoToken,
  readToken,
  type Secrets,
  signToken,
  text,
  Times,
  whole,
} from "./token.ts";

const Claims = object({ canvas: text(limits.placeBytes), ask: literal("position"), ...Times });

const kind = { typ: "sanguine-app+jwt", claims: Claims, longest: seconds.question };

/** What a new pass needs from the server of the canvas. */
export const Place = object({ history: text(limits.placeBytes), position: whole });

export type Place = InferOutput<typeof Place>;

export const pathOf = (canvas: string): string =>
  `sanguine/canvas/${encodeURIComponent(canvas)}/position`;

/** Whether the backend of the team asks for the position of this canvas. `why` is for the operator. */
export async function readQuestion(
  signed: string,
  at: { readonly secrets: Secrets; readonly canvas: string; readonly now?: number },
): Promise<
  { readonly tag: "question" } | { readonly tag: "refused"; readonly why: NoToken | "other_canvas" }
> {
  const read = await readToken(kind, signed, at.secrets, at.now ?? Date.now());

  if (read.tag === "refused") {
    return read;
  }

  return read.claims.canvas === at.canvas
    ? { tag: "question" }
    : { tag: "refused", why: "other_canvas" };
}

/** A redirect is an error, because it could carry the question to somebody else. */
export async function askPosition(at: {
  readonly url: string;
  readonly secrets: Secrets;
  readonly canvas: string;
  readonly now?: number;
}): Promise<Place> {
  const iat = Math.floor((at.now ?? Date.now()) / 1000);

  const signed = await signToken(
    kind,
    { canvas: at.canvas, ask: "position", iat, exp: iat + seconds.question },
    at.secrets,
  );

  const address = new URL(pathOf(at.canvas), at.url.endsWith("/") ? at.url : `${at.url}/`);

  try {
    const response = await fetch(address, {
      ...{ method: "POST", redirect: "error" },
      headers: { authorization: `Bearer ${signed}` },
      signal: AbortSignal.timeout(waits.answerMs),
    });

    if (!response.ok) {
      throw new Error(`it answered ${response.status}`);
    }

    return parse(Place, await response.json());
  } catch (cause) {
    throw new CannotSign(
      `The server of the canvas "${at.canvas}" did not say where the canvas stands, so there is no pass.`,
      { cause },
    );
  }
}
