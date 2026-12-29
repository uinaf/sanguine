import { exportJWK, generateKeyPair, SignJWT } from "jose";

export async function identityFor(issuer: string, audience: string, kid = "fixture") {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid };

  return {
    keys: () => Response.json({ keys: [key] }),
    sign: (email: string) =>
      new SignJWT({ email, type: "app" })
        .setProtectedHeader({ alg: "RS256", kid: key.kid })
        .setIssuedAt()
        .setExpirationTime("5m")
        .setSubject("person")
        .setIssuer(issuer)
        .setAudience(audience)
        .sign(privateKey),
  };
}
