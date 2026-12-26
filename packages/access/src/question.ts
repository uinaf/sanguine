import { type InferOutput, is, literal, object, parseJson, pipe, safeParse, string } from "valibot";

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

const Answer = pipe(string(), parseJson(), Place);

/** No pass and no question can name another canvas. */
export const canBePlace = (canvas: string): boolean => is(text(limits.placeBytes), canvas);

export const pathOf = (canvas: string): string =>
  `sanguine/canvas/${encodeURIComponent(canvas)}/position`;

function addressOf(url: string, canvas: string): URL {
  if (!canBePlace(canvas) || canvas === "." || canvas === "..") {
    throw new CannotSign(`No address can have the canvas ${JSON.stringify(canvas)}.`);
  }

  const address = URL.parse(url);

  if (address === null || address.username !== "" || address.password !== "") {
    throw new CannotSign('"url" must be an address without a user and a password.');
  }

  address.search = "";
  address.hash = "";
  address.pathname = `${address.pathname.replace(/\/$/u, "")}/${pathOf(canvas)}`;

  return address;
}

async function readPlace({ body }: Response): Promise<Place> {
  const decoder = new TextDecoder();
  let bytes = 0;
  let said = "";

  for await (const piece of body ?? []) {
    bytes += piece.length;

    if (bytes > limits.answerBytes) {
      throw new Error(`its answer has more than ${limits.answerBytes} bytes`);
    }

    said += decoder.decode(piece, { stream: true });
  }

  const { success, output } = safeParse(Answer, said);

  if (!success) {
    throw new Error("its answer has no history and position");
  }

  return output;
}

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

  const address = addressOf(at.url, at.canvas);

  const signed = await signToken(
    kind,
    { canvas: at.canvas, ask: "position", iat, exp: iat + seconds.question },
    at.secrets,
  );

  try {
    const response = await fetch(address, {
      ...{ method: "POST", redirect: "error" },
      headers: { authorization: `Bearer ${signed}` },
      signal: AbortSignal.timeout(waits.answerMs),
    });

    if (!response.ok) {
      throw new Error(`it answered ${response.status}`);
    }

    return await readPlace(response);
  } catch (cause) {
    throw new CannotSign(
      `The server of the canvas "${at.canvas}" did not say where the canvas stands, so there is no pass.`,
      { cause },
    );
  }
}
