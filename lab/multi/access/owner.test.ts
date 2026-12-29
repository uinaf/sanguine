import { expect, test, vi, onTestFinished } from "vite-plus/test";
import { ownerService } from "./owner.ts";
import { identityFor } from "../../../packages/access/test/identity.ts";

test("the owner service forwards only approved same-origin commands without browser credentials", async () => {
  const origin = "https://example.org";
  const issuer = "https://example.cloudflareaccess.com";
  const audience = "application";
  const email = "owner@example.org";
  const identity = await identityFor(issuer, audience);
  const other = await identityFor(issuer, audience);
  vi.stubGlobal("fetch", async () => identity.keys());
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const requests: Array<Request> = [];

  const serve = ownerService(
    {
      origin,
      issuer,
      audience,
      email,
    },
    {
      getByName: () => ({
        async fetch(request) {
          requests.push(request);

          return new Response(null, { status: 204 });
        },
      }),
    },
  );

  let assertion = await other.sign(email);

  const decide = (path: string, site = "same-origin", method = "POST") =>
    serve(
      new Request(`${origin}/${path}`, {
        method,
        headers: {
          Origin: origin,
          "Sec-Fetch-Site": site,
          "Cf-Access-Jwt-Assertion": assertion,
          "X-Decision": "id",
          "X-Interrupt": "once",
          Cookie: "private",
        },
      }),
    );

  expect((await decide("operator/pause")).status).toBe(403);
  assertion = await identity.sign("another@example.org");
  expect((await decide("operator/pause")).status).toBe(403);

  const open = (site = origin) =>
    serve(
      new Request(`${site}/operator`, {
        headers: { "Cf-Access-Jwt-Assertion": assertion },
      }),
    );

  expect((await open()).status).toBe(403);
  assertion = await identity.sign(email);
  expect((await open("https://other.example.org")).status).toBe(403);
  const page = await open();
  expect(page.status).toBe(200);
  expect(page.headers.get("Cache-Control")).toBe("no-store");
  expect(page.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  const html = await page.text();
  expect(html).toContain('action="/operator/reports"');
  expect(html).toContain('action="/operator/audit"');
  expect(html).not.toContain(email);
  expect(html).not.toContain(assertion);
  expect(html).not.toContain("/operator/pause");
  expect((await decide("operator/pause", "cross-site")).status).toBe(403);
  expect((await decide("operator/pause", "same-origin", "GET")).status).toBe(403);
  expect((await decide("operator/remove")).status).toBe(403);
  expect((await decide("test/pause")).status).toBe(403);
  expect(requests).toHaveLength(0);
  expect((await decide("operator/pause")).status).toBe(204);
  const [request] = requests;
  expect(request?.url).toBe("https://profiles.invalid/pause");
  expect([...(request?.headers ?? [])]).toEqual([["x-decision", "id"]]);
});
