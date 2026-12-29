import { cloudflareIdentity } from "../../../packages/access/src/cloudflare.ts";
import type { ObjectNamespace } from "../../../packages/cloudflare/src/platform.ts";
import { Drawing } from "../../page/stroke.ts";

const commands = new Set(["reports", "audit", "remove-ink", "pause", "resume", "resolve"]);

export function ownerService(
  config: { origin: string; issuer: string; audience: string; email: string },
  rooms: ObjectNamespace,
) {
  const verify = cloudflareIdentity(config);
  const { origin } = config;

  if (new URL(origin).origin !== origin || !origin.startsWith("https://")) {
    throw new Error("Missing operator origin");
  }

  return async (request: Request) => {
    const url = new URL(request.url);
    const command = url.pathname.slice("/operator/".length);

    if (
      url.origin !== origin ||
      url.pathname !== `/operator/${command}` ||
      !commands.has(command) ||
      request.method !== "POST" ||
      request.headers.get("Origin") !== origin ||
      request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
      !(await verify(request.headers.get("Cf-Access-Jwt-Assertion")))
    ) {
      return new Response(null, { status: 403 });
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
