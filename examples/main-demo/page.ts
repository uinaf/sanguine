import { createServer } from "vite";

export const page = () =>
  createServer({
    ...{ root: import.meta.dirname, appType: "mpa" },
    server: { middlewareMode: true, hmr: false, ws: false },
  });
