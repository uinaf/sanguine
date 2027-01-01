import { Buffer } from "node:buffer";

import {
  array,
  type InferOutput,
  literal,
  nonEmpty,
  number,
  object,
  optional,
  parse,
  parseJson,
  pipe,
  regex,
  safeParse,
  string,
  union,
} from "valibot";

import type { Config } from "./config.ts";
import { accessKeys, assertion as limits } from "./limits.ts";

/** `id` is the opaque subject of Cloudflare Access. `until` is in milliseconds. */
export type Tester = { readonly id: string; readonly until: number };

export type Verdict =
  | { readonly tag: "tester"; readonly tester: Tester; readonly isOwner: boolean }
  | { readonly tag: "ended"; readonly id: string }
  | { readonly tag: "refused" }
  | { readonly tag: "unavailable" };

const Header = pipe(
  string(),
  parseJson(),
  object({ alg: literal("RS256"), kid: pipe(string(), nonEmpty()) }),
);

const Claims = pipe(
  string(),
  parseJson(),
  object({
    iss: string(),
    aud: union([string(), array(string())]),
    type: literal("app"),
    sub: pipe(string(), regex(/^[\w.:|@-]{1,128}$/u)),
    email: string(),
    iat: number(),
    exp: number(),
    nbf: optional(number()),
  }),
);

const Keys = object({
  keys: array(object({ kid: string(), kty: literal("RSA"), n: string(), e: string() })),
});

type Loaded = { readonly at: number; readonly keys: ReadonlyMap<string, CryptoKey> };

const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const known = new Map<string, Loaded>();

const textOf = (part: string) => Buffer.from(part, "base64url").toString("utf8");
const bytesOf = (part: string) => new Uint8Array(Buffer.from(part, "base64url"));

async function load(issuer: string): Promise<Loaded> {
  const at = Date.now();

  const answer = await fetch(`${issuer}/cdn-cgi/access/certs`, {
    redirect: "manual",
    signal: AbortSignal.timeout(accessKeys.answerMs),
  });

  if (answer.status !== 200) {
    throw new Error(`Cloudflare Access gave no keys: ${answer.status}`);
  }

  const { keys } = parse(Keys, await answer.json());

  const imported = await Promise.all(
    keys.map(async ({ kid, kty, n, e }) => {
      const key = await crypto.subtle.importKey("jwk", { kty, n, e }, algorithm, false, ["verify"]);

      return [kid, key] as const;
    }),
  );

  const loaded = { at, keys: new Map(imported) };

  known.set(issuer, loaded);

  return loaded;
}

async function keyFor(issuer: string, kid: string): Promise<CryptoKey | undefined> {
  const kept = known.get(issuer);
  const age = kept === undefined ? Infinity : Date.now() - kept.at;
  const key = kept?.keys.get(kid);

  if (age < (key === undefined ? accessKeys.againMs : accessKeys.keptMs)) {
    return key;
  }

  return (await load(issuer)).keys.get(kid);
}

function read([header = "", claims = "", signature = ""]: ReadonlyArray<string>) {
  return {
    header: safeParse(Header, textOf(header)),
    claims: safeParse(Claims, textOf(claims)),
    signature: bytesOf(signature),
  };
}

function isFor(claims: InferOutput<typeof Claims>, config: Config): boolean {
  const { iss, aud, email, iat, nbf = iat } = claims;
  const now = Date.now() / 1000;

  return (
    iss === config.ACCESS_ISSUER &&
    [aud].flat().includes(config.ACCESS_AUDIENCE) &&
    config.TESTERS.has(email.toLowerCase()) &&
    Math.max(iat, nbf) <= now + limits.aheadSeconds
  );
}

/**
 * Checks the assertion that Cloudflare Access adds to each request. Without this check, a second address
 * of the Worker or one wrong Access policy would let anybody in. Only with `tellsEnd` it says that a
 * good assertion has ended. Otherwise that is a refusal like any other, and loads no keys.
 */
export async function verify(
  signed: string | null,
  config: Config,
  tellsEnd: boolean,
): Promise<Verdict> {
  const parts = signed !== null && signed.length <= limits.length ? signed.split(".") : [];
  const token = parts.length === 3 ? read(parts) : undefined;

  if (token?.header.success !== true || !token.claims.success) {
    return { tag: "refused" };
  }

  const claims = token.claims.output;

  const hasEnded = () => claims.exp * 1000 <= Date.now();

  if (!isFor(claims, config) || (hasEnded() && !tellsEnd)) {
    return { tag: "refused" };
  }

  let key: CryptoKey | undefined;

  try {
    key = await keyFor(config.ACCESS_ISSUER, token.header.output.kid);
  } catch (error) {
    // oxlint-disable-next-line no-console -- The operator has to know why nobody gets in.
    console.error("The keys of Cloudflare Access did not load:", error);

    return { tag: "unavailable" };
  }

  const text = new TextEncoder().encode(parts.slice(0, 2).join("."));

  const isSigned =
    key !== undefined && (await crypto.subtle.verify(algorithm, key, token.signature, text));

  if (!isSigned) {
    return { tag: "refused" };
  }

  if (hasEnded()) {
    return tellsEnd ? { tag: "ended", id: claims.sub } : { tag: "refused" };
  }

  const until = Math.min(claims.exp * 1000, Date.now() + limits.longestSeconds * 1000);

  const isOwner = claims.email.toLowerCase() === config.OWNER;

  return { tag: "tester", tester: { id: claims.sub, until }, isOwner };
}
