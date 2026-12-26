import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";
import {
  check,
  type GenericSchema,
  type InferInput,
  type InferOutput,
  integer,
  is,
  maxValue,
  minValue,
  number,
  object,
  pipe,
  safeParse,
  startsWith,
  string,
} from "valibot";

import { limits, seconds } from "./limits.ts";

/** The first one signs. All of them are taken when a pass is read, so a team can change its secret. */
export type Secrets = readonly [string, ...ReadonlyArray<string>];

export type NoToken =
  | "too_long"
  | "not_ours"
  | "malformed"
  | "ended"
  | "from_the_future"
  | "lives_too_long";

export class CannotSign extends Error {
  override readonly name = "CannotSign";
}

const alg = "HS256";
const encoder = new TextEncoder();

export const text = (bytes: number) =>
  pipe(
    string(),
    check(
      (value) =>
        value !== "" &&
        value.length <= bytes &&
        value.isWellFormed() &&
        !value.includes("\0") &&
        encoder.encode(value).length <= bytes,
      `not empty, at most ${bytes} bytes, without half of a surrogate pair and without U+0000`,
    ),
  );

export const whole = pipe(number(), integer(), minValue(0), maxValue(Number.MAX_SAFE_INTEGER));

/** In seconds, as every JWT has them. */
export const Times = { iat: whole, exp: whole };

type Times = { readonly iat: number; readonly exp: number };

/** `typ` keeps a token for one purpose from being taken for another. */
export type Kind<Claims extends GenericSchema<Times>> = {
  readonly typ: string;
  readonly claims: Claims;
  readonly longest: number;
};

type Read<Claims> =
  | { readonly tag: "read"; readonly claims: Claims }
  | { readonly tag: "refused"; readonly why: NoToken };

function keyOf(secret: string): Uint8Array {
  const key = encoder.encode(secret);

  if (key.length < limits.secretBytes) {
    throw new Error(
      `A secret for passes has ${key.length} bytes and needs at least ${limits.secretBytes}. "openssl rand -base64 32" makes a good one.`,
    );
  }

  return key;
}

/** Call it at the start of a server. Otherwise a bad secret shows only when the first person comes. */
export function checkSecrets(secrets: ReadonlyArray<string>): void {
  if (secrets.length === 0) {
    throw new Error("A server that reads passes needs at least one secret.");
  }

  secrets.forEach(keyOf);
}

const Failure = object({ code: pipe(string(), startsWith("ERR_J")) });

const whyByCode: ReadonlyMap<string, NoToken> = new Map([
  ["ERR_JWT_EXPIRED", "ended"],
  ["ERR_JWT_CLAIM_VALIDATION_FAILED", "malformed"],
  ["ERR_JWT_INVALID", "malformed"],
]);

const refuse = (why: NoToken) => ({ tag: "refused", why }) as const;

async function readWith<Claims extends GenericSchema<Times>>(
  { typ, claims, longest }: Kind<Claims>,
  key: Uint8Array,
  signed: string,
  now: number,
): Promise<Read<InferOutput<Claims>>> {
  try {
    const { payload } = await jwtVerify(signed, key, {
      ...{ algorithms: [alg], typ, currentDate: new Date(now) },
    });

    const { success, output } = safeParse(claims, payload);

    if (!success) {
      return refuse("malformed");
    }

    if (output.iat * 1000 > now + seconds.ahead * 1000) {
      return refuse("from_the_future");
    }

    return output.exp - output.iat > longest
      ? refuse("lives_too_long")
      : { tag: "read", claims: output };
  } catch (error) {
    if (is(Failure, error)) {
      return refuse(whyByCode.get(error.code) ?? "not_ours");
    }

    throw error;
  }
}

export async function readToken<Claims extends GenericSchema<Times>>(
  kind: Kind<Claims>,
  signed: string,
  secrets: Secrets,
  now: number,
): Promise<Read<InferOutput<Claims>>> {
  const keys = secrets.map(keyOf);

  if (!is(string(), signed)) {
    return refuse("not_ours");
  }

  if (signed.length > limits.textLength) {
    return refuse("too_long");
  }

  for (const key of keys) {
    const read = await readWith(kind, key, signed, now);

    if (read.tag === "read" || read.why !== "not_ours") {
      return read;
    }
  }

  return refuse("not_ours");
}

/** The caller has checked `claims`. */
export async function signToken<Claims extends GenericSchema<Times>>(
  { typ }: Kind<Claims>,
  claims: InferInput<Claims>,
  [first]: Secrets,
): Promise<string> {
  const signed = await new SignJWT({ ...claims })
    .setProtectedHeader({ alg, typ })
    .sign(keyOf(first));

  if (signed.length > limits.textLength) {
    throw new CannotSign(
      `This pass has ${signed.length} characters, and the server takes ${limits.textLength}. Use shorter ids and names.`,
    );
  }

  return signed;
}
