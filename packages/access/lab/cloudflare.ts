import { createRemoteJWKSet } from "jose/jwks/remote";
import { jwtVerify } from "jose/jwt/verify";
import { limits, seconds } from "../src/limits.ts";
import { pipe, string, nonEmpty, safeParse } from "valibot";

type Identity = { issuer: string; audience: string; email: string };

export function cloudflareIdentity({ issuer, audience, email }: Identity) {
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/u.test(issuer) || !audience || !email) {
    throw new Error("Missing Cloudflare Access configuration");
  }

  const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));

  return async (assertion: string | null) => {
    if (!assertion || assertion.length > limits.textLength) {
      return false;
    }

    try {
      const { payload } = await jwtVerify(assertion, keys, {
        issuer,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "sub", "email"],
        maxTokenAge: seconds.longest,
      });

      return (
        payload["type"] === "app" &&
        safeParse(pipe(string(), nonEmpty()), payload.sub).success &&
        payload["email"] === email
      );
    } catch {
      return false;
    }
  };
}
