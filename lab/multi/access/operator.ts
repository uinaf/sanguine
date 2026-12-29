import { ownerService } from "./owner.ts";
import type { ObjectNamespace } from "../../../packages/cloudflare/src/platform.ts";

export { Canvas } from "./moderated.ts";

export { Checker } from "./worker.ts";

type Environment = {
  CANVAS: ObjectNamespace;
  OWNER_ORIGIN: string;
  ACCESS_ISSUER: string;
  ACCESS_AUDIENCE: string;
  OWNER_EMAIL: string;
  OWNER_ACTIONS?: string;
};

const services = new WeakMap<Environment, ReturnType<typeof ownerService>>();

export default {
  async fetch(request: Request, env: Environment) {
    const path = new URL(request.url).pathname;

    if (
      env.OWNER_ACTIONS !== "enabled" &&
      path !== "/operator/reports" &&
      path !== "/operator/audit"
    ) {
      return new Response(null, { status: 403 });
    }

    let serve = services.get(env);

    if (!serve) {
      serve = ownerService(
        {
          origin: env.OWNER_ORIGIN,
          issuer: env.ACCESS_ISSUER,
          audience: env.ACCESS_AUDIENCE,
          email: env.OWNER_EMAIL,
        },
        env.CANVAS,
      );
      services.set(env, serve);
    }

    return serve(request);
  },
};
