import operator from "./operator.ts";
import visitors from "./visitors.ts";

export { Canvas, Checker } from "./visitors.ts";

export default {
  fetch(
    request: Request,
    env: Parameters<typeof operator.fetch>[1] & Parameters<typeof visitors.fetch>[1],
  ) {
    const url = new URL(request.url);

    if (url.hostname !== "localhost") {
      return new Response(null, { status: 403 });
    }

    if (
      url.pathname !== "/operator" &&
      !url.pathname.startsWith("/operator/") &&
      !url.pathname.startsWith("/test/")
    ) {
      return visitors.fetch(request, env);
    }

    const forwarded = new Request(env.OWNER_ORIGIN + url.pathname, request);

    if (request.headers.get("Origin") === url.origin) {
      forwarded.headers.set("Origin", env.OWNER_ORIGIN);
    }

    return operator.fetch(forwarded, env);
  },
};
