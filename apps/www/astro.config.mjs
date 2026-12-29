import { defineConfig, passthroughImageService } from "astro/config";
import { offline } from "./src/offline/build.mjs";

export default defineConfig({
  site: "https://sanguine.build",
  integrations: [offline()],
  image: { service: passthroughImageService() },
});
