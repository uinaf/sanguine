import { SignJWT } from "jose/jwt/sign";
import { generateKeyPair, exportJWK } from "jose";
import { expect, test, vi } from "vite-plus/test";
import { cloudflareIdentity } from "../lab/cloudflare.ts";
import { identityFor } from "./identity.ts";

test("the owner can return after Access replaces its signing key", async () => {
  const issuer = "https://example.cloudflareaccess.com";
  const audience = "drawing";
  const email = "owner@example.org";
  const first = await identityFor(issuer, audience, "first");
  const second = await identityFor(issuer, audience, "second");
  let published = first;
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("fetch", async () => published.keys());

  try {
    vi.setSystemTime(now);
    const owner = cloudflareIdentity({ issuer, audience, email });
    const before = await first.sign(email);
    expect(await owner(before)).toBe(true);
    const next = await second.sign(email);
    expect(await owner(next)).toBe(false);
    published = second;
    vi.setSystemTime(now + 60_000);
    expect(await owner(next)).toBe(true);
    expect(await owner(before)).toBe(false);
    vi.setSystemTime(now + 301_000);
    expect(await owner(next)).toBe(false);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test("only the configured Cloudflare application and person authorize the owner", async () => {
  const issuer = "https://example.cloudflareaccess.com";
  const audience = "drawing";
  const email = "owner@example.org";
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "one" };
  const fetchKeys = vi.fn(() => Promise.resolve(Response.json({ keys: [key] })));
  vi.stubGlobal("fetch", fetchKeys);

  try {
    const refused = vi.fn();
    const owner = cloudflareIdentity({ issuer, audience, email }, refused);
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
    expect(refused.mock.calls).toEqual([["missing assertion"]]);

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

    expect(refused.mock.calls.slice(1)).toEqual([
      ["wrong identity"],
      ["wrong identity"],
      ["wrong audience"],
      ["wrong identity"],
      ["wrong issuer"],
      ["expired"],
      ["invalid claims"],
      ["invalid time"],
      ["expired"],
    ]);
    expect(fetchKeys).toHaveBeenCalledTimes(1);
    expect(fetchKeys).toHaveBeenCalledWith(`${issuer}/cdn-cgi/access/certs`, expect.anything());
    fetchKeys.mockRejectedValueOnce(new Error("Key service unavailable"));
    fetchKeys.mockRejectedValueOnce(new DOMException("Key service timed out", "TimeoutError"));
    fetchKeys.mockResolvedValueOnce(new Response(null, { status: 503 }));
    fetchKeys.mockResolvedValueOnce(new Response("not JSON"));
    refused.mockClear();
    const fresh = cloudflareIdentity({ issuer, audience, email }, refused);

    for (let attempt = 0; attempt < 4; attempt++) {
      expect(await fresh(await token({}))).toBe(false);
      expect(refused.mock.calls[attempt]).toEqual(["verification unavailable"]);
    }

    expect(await fresh(await token({}))).toBe(true);
    expect(refused).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
  }
});
