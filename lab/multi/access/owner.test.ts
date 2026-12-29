import { expect, test, vi } from "vite-plus/test";
import { ownerService } from "./owner.ts";

const verify = vi.hoisted(() => vi.fn());

vi.mock("../../../packages/access/src/cloudflare.ts", () => ({ cloudflareIdentity: () => verify }));

test("the owner service forwards only approved same-origin commands without browser credentials", async () => {
  const origin = "https://example.org";
  const requests: Array<Request> = [];

  const serve = ownerService(
    {
      origin,
      issuer: "https://example.cloudflareaccess.com",
      audience: "application",
      email: "owner@example.org",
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

  const decide = (path: string, site = "same-origin", method = "POST") =>
    serve(
      new Request(`${origin}/${path}`, {
        method,
        headers: {
          Origin: origin,
          "Sec-Fetch-Site": site,
          "Cf-Access-Jwt-Assertion": "fixture",
          "X-Decision": "id",
          "X-Interrupt": "once",
          Cookie: "private",
        },
      }),
    );

  verify.mockReturnValue(false);
  expect((await decide("operator/pause")).status).toBe(403);
  expect(verify).toHaveBeenCalledWith("fixture");
  verify.mockReturnValue(true);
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
