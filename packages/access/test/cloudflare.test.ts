import { SignJWT } from "jose/jwt/sign";
import { generateKeyPair, exportJWK } from "jose";
import { expect, test, vi } from "vite-plus/test";
import { cloudflareIdentity } from "../lab/cloudflare.ts";

test("only the configured Cloudflare application and person authorize the owner", async () => {
  const issuer = "https://example.cloudflareaccess.com";
  const audience = "drawing";
  const email = "owner@example.org";
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "one" };
  const fetchKeys = vi.fn(() => Promise.resolve(Response.json({ keys: [key] })));
  vi.stubGlobal("fetch", fetchKeys);

  try {
    const owner = cloudflareIdentity({ issuer, audience, email });
    const now = Math.floor(Date.now() / 1000);

    const token = ({
      exp = now + 600,
      ...changes
    }: {
      email?: string;
      sub?: string;
      aud?: Array<string>;
      type?: string;
      iss?: string;
      exp?: number | null;
      iat?: number;
    }) =>
      new SignJWT({
        iss: issuer,
        aud: [audience],
        email,
        sub: "person",
        type: "app",
        iat: now,
        ...(exp === null ? null : { exp }),
        ...changes,
      })
        .setProtectedHeader({ alg: "RS256", kid: "one" })
        .sign(privateKey);

    expect(await owner(null)).toBe(false);
    expect(await owner(await token({}))).toBe(true);

    for (const changes of [
      { email: "other@example.org" },
      { sub: "" },
      { aud: ["another"] },
      { type: "org" },
      { iss: "https://other.cloudflareaccess.com" },
      { exp: now - 1 },
      { exp: null },
      { iat: now + 300 },
      { iat: now - 3601 },
    ]) {
      expect(await owner(await token(changes)), JSON.stringify(changes)).toBe(false);
    }

    expect(fetchKeys).toHaveBeenCalledTimes(1);
    expect(fetchKeys).toHaveBeenCalledWith(`${issuer}/cdn-cgi/access/certs`, expect.anything());
    fetchKeys.mockRejectedValueOnce(new Error("Key service unavailable"));
    const fresh = cloudflareIdentity({ issuer, audience, email });
    expect(await fresh(await token({}))).toBe(false);
    expect(await fresh(await token({}))).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
