import { cloudflareIdentity } from "../../../packages/access/lab/cloudflare.ts";
import type { ObjectNamespace } from "../../../packages/cloudflare/src/platform.ts";
import { Drawing } from "../../page/stroke.ts";

const commands = new Set(["reports", "audit", "remove-ink", "pause", "resume", "resolve"]);

export function ownerService(
  config: { origin: string; issuer: string; audience: string; email: string },
  rooms: ObjectNamespace,
) {
  const verify = cloudflareIdentity(config, (reason) =>
    console.warn("Operator sign-in refused:", reason),
  );

  const { origin } = config;

  if (new URL(origin).origin !== origin || !origin.startsWith("https://")) {
    throw new Error("Missing operator origin");
  }

  return async (request: Request) => {
    const url = new URL(request.url);
    const command = url.pathname.slice("/operator/".length);
    const landing = request.method === "GET" && ["/operator", "/operator/"].includes(url.pathname);

    const returning =
      request.method === "GET" && ["/operator/reports", "/operator/audit"].includes(url.pathname);

    if (
      url.origin !== origin ||
      (!landing &&
        !returning &&
        (url.pathname !== `/operator/${command}` ||
          !commands.has(command) ||
          request.method !== "POST" ||
          request.headers.get("Origin") !== origin ||
          request.headers.get("Sec-Fetch-Site") !== "same-origin")) ||
      !(await verify(request.headers.get("Cf-Access-Jwt-Assertion")))
    ) {
      return new Response(null, { status: 403 });
    }

    if (returning) {
      return new Response(null, {
        status: 303,
        headers: { Location: "/operator", "Cache-Control": "no-store" },
      });
    }

    if (landing) {
      return new Response(
        `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sanguine operator</title><h1>Sanguine operator</h1>
<form method="post" action="/operator/reports"><button>Open reports</button></form>
<form method="post" action="/operator/audit"><button>View audit log</button></form></html>`,
        {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "same-origin",
            "Content-Security-Policy":
              "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
          },
        },
      );
    }

    const headers = new Headers();

    for (const name of ["X-Decision", "X-Report", "X-Canvas-Stroke"]) {
      const value = request.headers.get(name);

      if (value) {
        headers.set(name, value);
      }
    }

    return rooms
      .getByName(Drawing.name)
      .fetch(new Request(`https://profiles.invalid/${command}`, { method: "POST", headers }));
  };
}
