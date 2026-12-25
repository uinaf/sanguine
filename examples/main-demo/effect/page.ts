import { join } from "node:path";

import { createServer } from "vite";

import { withoutReload } from "../page.ts";

const root = join(import.meta.dirname, "..");

export const page = () =>
  createServer({
    ...{ root, appType: "mpa", cacheDir: join(root, "node_modules/.vite-effect") },
    plugins: [withoutReload],
    resolve: { alias: { "../plan.ts": join(import.meta.dirname, "plan.ts") } },
    server: { middlewareMode: true, hmr: false, ws: false },
  });
