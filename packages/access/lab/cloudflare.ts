import { createRemoteJWKSet } from "jose/jwks/remote";
import { jwtVerify } from "jose/jwt/verify";
import { JWTExpired, JWTClaimValidationFailed, JOSEError, JWKSTimeout } from "jose/errors";
import { limits, seconds } from "../src/limits.ts";
import { pipe, string, nonEmpty, safeParse, is, instance } from "valibot";

type Identity = { issuer: string; audience: string; email: string };

function refusal(error: JOSEError) {
  if (error.code === JOSEError.code || error.code === JWKSTimeout.code) {
    return "verification unavailable";
  }

  if (is(instance(JWTExpired), error)) {
    return "expired";
  }

  if (is(instance(JWTClaimValidationFailed), error)) {
    switch (error.claim) {
      case "iss":
        return "wrong issuer";
      case "aud":
        return "wrong audience";
      case "iat":
      case "nbf":
        return "invalid time";
      default:
        return "invalid claims";
    }
  }

  return "invalid assertion or signing key";
}

export function cloudflareIdentity(
  { issuer, audience, email }: Identity,
  refused?: (reason: string) => void,
) {
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/u.test(issuer) || !audience || !email) {
    throw new Error("Missing Cloudflare Access configuration");
  }

  const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));

  return async (assertion: string | null) => {
    if (!assertion || assertion.length > limits.textLength) {
      refused?.(assertion ? "oversized assertion" : "missing assertion");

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

      const accepted =
        payload["type"] === "app" &&
        safeParse(pipe(string(), nonEmpty()), payload.sub).success &&
        payload["email"] === email;

      if (!accepted) {
        refused?.("wrong identity");
      }

      return accepted;
    } catch (error) {
      refused?.(is(instance(JOSEError), error) ? refusal(error) : "verification unavailable");

      return false;
    }
  };
}
