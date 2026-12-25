import type { JWTPayload } from "jose";
import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";
import {
  array,
  check,
  type InferOutput,
  integer,
  is,
  maxValue,
  minValue,
  number,
  object,
  optional,
  picklist,
  pipe,
  safeParse,
  type SafeParseResult,
  startsWith,
  strictObject,
  string,
  transform,
} from "valibot";

import { limits, seconds } from "./limits.ts";
import { inBoth, type Permission, permissions } from "./may.ts";

/** The first one signs. All of them are taken when a pass is read, so a team can change its secret. */
export type Secrets = readonly [string, ...ReadonlyArray<string>];

export type Someone = { readonly id: string; readonly name: string };

export type Pass = {
  readonly canvas: string;
  readonly history: string;
  readonly person: Someone;
  /** Who acts for this person. Without it, the person acts. */
  readonly agent?: Someone;
  readonly can: ReadonlySet<Permission>;
  readonly position: number;
  readonly endsAt: number;
};

export type NoPass =
  | "too_long"
  | "not_ours"
  | "malformed"
  | "ended"
  | "from_the_future"
  | "lives_too_long"
  | "other_canvas"
  | "other_history";

type NoClaims = Exclude<NoPass, "other_canvas" | "other_history">;

type Read<Why> =
  | { readonly tag: "pass"; readonly pass: Pass }
  | { readonly tag: "refused"; readonly why: Why };

export class CannotSign extends Error {
  override readonly name = "CannotSign";
}

const [alg, typ] = ["HS256", "sanguine-pass+jwt"];
const encoder = new TextEncoder();

const text = (bytes: number) =>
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

const whole = pipe(number(), integer(), minValue(0), maxValue(Number.MAX_SAFE_INTEGER));
const Who = { sub: text(limits.idBytes), name: text(limits.nameBytes) };

const Can = pipe(
  array(picklist(permissions, `one of ${permissions.join(", ")}`)),
  check((can) => can.includes("view"), 'with "view", because nothing works without it'),
);

const Claims = object({
  canvas: text(limits.placeBytes),
  history: text(limits.placeBytes),
  ...Who,
  act: optional(strictObject(Who)),
  scope: pipe(
    string(),
    transform((scope) => scope.split(" ")),
    Can,
  ),
  position: whole,
  iat: whole,
  exp: whole,
});

type Claims = InferOutput<typeof Claims>;

function keyOf(secret: string): Uint8Array {
  const key = encoder.encode(secret);

  if (key.length < limits.secretBytes) {
    throw new Error(
      `A secret for passes has ${key.length} bytes and needs at least ${limits.secretBytes}. "openssl rand -base64 32" makes a good one.`,
    );
  }

  return key;
}

function passOf({ canvas, history, sub, name, act, scope, position, exp }: Claims): Pass {
  return {
    ...{ canvas, history, position, can: new Set(scope), endsAt: exp * 1000 },
    person: { id: sub, name },
    ...(act === undefined ? null : { agent: { id: act.sub, name: act.name } }),
  };
}

const Failure = object({ code: pipe(string(), startsWith("ERR_J")) });

const whyByCode: ReadonlyMap<string, NoClaims> = new Map([
  ["ERR_JWT_EXPIRED", "ended"],
  ["ERR_JWT_CLAIM_VALIDATION_FAILED", "malformed"],
  ["ERR_JWT_INVALID", "malformed"],
]);

const refuse = <Why>(why: Why) => ({ tag: "refused", why }) as const;

function checkClaims(payload: JWTPayload, now: number): Read<NoClaims> {
  const { success, output } = safeParse(Claims, payload);

  if (!success) {
    return refuse("malformed");
  }

  if (output.iat * 1000 > now + seconds.ahead * 1000) {
    return refuse("from_the_future");
  }

  return output.exp - output.iat > seconds.longest
    ? refuse("lives_too_long")
    : { tag: "pass", pass: passOf(output) };
}

async function readWith(key: Uint8Array, signed: string, now: number): Promise<Read<NoClaims>> {
  try {
    const { payload } = await jwtVerify(signed, key, {
      ...{ algorithms: [alg], typ, currentDate: new Date(now) },
    });

    return checkClaims(payload, now);
  } catch (error) {
    if (is(Failure, error)) {
      return refuse(whyByCode.get(error.code) ?? "not_ours");
    }

    throw error;
  }
}

async function readAnywhere(
  signed: string,
  secrets: Secrets,
  now: number,
): Promise<Read<NoClaims>> {
  const keys = secrets.map(keyOf);

  if (!is(string(), signed)) {
    return refuse("not_ours");
  }

  if (signed.length > limits.textLength) {
    return refuse("too_long");
  }

  for (const key of keys) {
    const read = await readWith(key, signed, now);

    if (read.tag === "pass" || read.why !== "not_ours") {
      return read;
    }
  }

  return refuse("not_ours");
}

/**
 * Checks everything that does not change while a connection is open. `may` checks the rest, again for
 * every operation. `why` is for the operator. A stranger only hears that a new pass is needed.
 */
export async function readPass(
  signed: string,
  at: {
    readonly secrets: Secrets;
    readonly canvas: string;
    readonly history: string;
    readonly now?: number;
  },
): Promise<Read<NoPass>> {
  const read = await readAnywhere(signed, at.secrets, at.now ?? Date.now());

  if (read.tag === "refused") {
    return read;
  }

  if (read.pass.canvas !== at.canvas) {
    return refuse("other_canvas");
  }

  return read.pass.history === at.history ? read : refuse("other_history");
}

function endOf(iat: number, lasts: number): number {
  if (!Number.isInteger(lasts) || lasts < 1 || lasts > seconds.longest) {
    throw new CannotSign(`A pass lasts from 1 to ${seconds.longest} whole seconds, not ${lasts}.`);
  }

  return iat + lasts;
}

type Checked = SafeParseResult<typeof Can> | SafeParseResult<typeof Claims>;

function throwIfWrong({ success, issues }: Checked): void {
  if (!success) {
    const [{ path, message }] = issues;
    const where = path?.map(({ key }) => String(key)).join(".") ?? "can";

    throw new CannotSign(`This pass cannot be signed. "${where}" must be ${message}.`);
  }
}

async function sign(
  secrets: Secrets,
  { can, ...claims }: Omit<Claims, "scope"> & { can: ReadonlyArray<Permission> },
): Promise<string> {
  const [first] = secrets;
  const key = keyOf(first);
  const payload = { ...claims, scope: permissions.filter((each) => can.includes(each)).join(" ") };

  throwIfWrong(safeParse(Can, can));
  throwIfWrong(safeParse(Claims, payload));

  const signed = await new SignJWT(payload).setProtectedHeader({ alg, typ }).sign(key);

  if (signed.length > limits.textLength) {
    throw new CannotSign(
      `This pass has ${signed.length} characters, and the server takes ${limits.textLength}. Use shorter ids and names.`,
    );
  }

  return signed;
}

export type PassOptions = {
  readonly secrets: Secrets;
  readonly canvas: string;
  /** The server of the canvas knows both. Ask it again for each pass. */
  readonly history: string;
  /** The position of the canvas right now. What ends passes ends those with a lower one. */
  readonly position: number;
  readonly person: Someone;
  readonly can: ReadonlyArray<Permission>;
  /** 600 when it is missing, and 3600 at most. */
  readonly lastsSeconds?: number;
  readonly now?: number;
};

/** Only for the backend of the team, which has checked who this is. */
export async function signPass(options: PassOptions): Promise<string> {
  const { secrets, canvas, history, position, person, can, now = Date.now() } = options;
  const iat = Math.floor(now / 1000);

  return sign(secrets, {
    ...{ canvas, history, position, can, sub: person.id, name: person.name },
    ...{ iat, exp: endOf(iat, options.lastsSeconds ?? seconds.usual) },
  });
}

export type AgentPassOptions = {
  readonly secrets: Secrets;
  /** A pass of the person for whom the agent works. It must not have ended. */
  readonly from: string;
  readonly agent: Someone;
  /** Everything that the person may do, when it is missing. */
  readonly can?: ReadonlyArray<Permission>;
  readonly lastsSeconds?: number;
  readonly now?: number;
};

/**
 * An agent never gets more than its person (S7): nothing that the person may not do, and no longer
 * than `from` lasts. It copies the position of `from`, so whatever ends that pass ends this one too.
 */
export async function signAgentPass(options: AgentPassOptions): Promise<string> {
  const { secrets, from, agent, can = permissions, now = Date.now() } = options;
  const read = await readAnywhere(from, secrets, now);

  throwIfWrong(safeParse(Can, can));

  if (read.tag === "refused") {
    throw new CannotSign(`The pass of the person is refused: ${read.why}.`);
  }

  const { canvas, history, position, person, agent: other, endsAt, can: theirs } = read.pass;

  if (other !== undefined) {
    throw new CannotSign(
      `An agent works for a person, and this is the pass of the agent "${other.name}".`,
    );
  }

  const iat = Math.floor(now / 1000);
  const exp = Math.min(endOf(iat, options.lastsSeconds ?? seconds.usual), endsAt / 1000);

  return sign(secrets, {
    ...{ canvas, history, position, sub: person.id, name: person.name, iat, exp },
    act: { sub: agent.id, name: agent.name },
    can: inBoth(new Set(can), theirs),
  });
}
