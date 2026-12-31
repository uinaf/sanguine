import { defineConfig, passthroughImageService } from "astro/config";
import { offline } from "./src/offline/build.mjs";

const restricted = process.env.SANGUINE_CANVAS_MODE === "restricted";

export default defineConfig({
  site: "https://sanguine.build",
  ...(restricted && { cacheDir: "./.astro/restricted" }),
  integrations: [offline({ retire: restricted })],
  vite: { define: { __RESTRICTED_CANVAS__: JSON.stringify(restricted) } },
  image: { service: passthroughImageService() },
});
