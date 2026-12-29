import operator from "./operator.ts";

export { Canvas, Checker } from "./operator.ts";

export default {
  fetch(request: Request, env: Parameters<typeof operator.fetch>[1]) {
    const url = new URL(request.url);

    if (url.hostname !== "localhost") {
      return new Response(null, { status: 403 });
    }

    return operator.fetch(new Request(env.OWNER_ORIGIN + url.pathname, request), env);
  },
};
