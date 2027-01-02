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

/**
 * The Access account of the owner, when Cloudflare Access has signed this for them. Everybody can reach
 * the Worker, so only this check keeps others off the pages of the owner. It throws when the keys of
 * Access do not load.
 */
export async function ownerIn(signed: string | null, config: Config): Promise<string | undefined> {
  const { ACCESS_ISSUER: issuer, ACCESS_AUDIENCE: audience, OWNER: owner } = config;
  const parts = signed !== null && signed.length <= limits.length ? signed.split(".") : [];

  if (issuer === undefined || audience === undefined || owner === undefined || parts.length !== 3) {
    return undefined;
  }

  const { header, claims, signature } = read(parts);

  if (!header.success || !claims.success) {
    return undefined;
  }

  const { iss, aud, email, sub, exp, iat, nbf = iat } = claims.output;
  const now = Date.now() / 1000;

  if (
    iss !== issuer ||
    ![aud].flat().includes(audience) ||
    email.toLowerCase() !== owner ||
    exp <= now ||
    Math.max(iat, nbf) > now + limits.aheadSeconds
  ) {
    return undefined;
  }

  const key = await keyFor(issuer, header.output.kid);
  const text = new TextEncoder().encode(parts.slice(0, 2).join("."));

  return key !== undefined && (await crypto.subtle.verify(algorithm, key, signature, text))
    ? sub
    : undefined;
}
