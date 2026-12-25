import { createServer, type Plugin } from "vite";

/** The page stays as it is while the server is away. Without a reload, the client of Vite has no work. */
export const withoutReload: Plugin = {
  name: "without-reload",
  transformIndexHtml: (html) =>
    html.replace('<script type="module" src="/@vite/client"></script>', ""),
};

export const page = () =>
  createServer({
    ...{ root: import.meta.dirname, appType: "mpa", plugins: [withoutReload] },
    server: { middlewareMode: true, hmr: false, ws: false },
  });
