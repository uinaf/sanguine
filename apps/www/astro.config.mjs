import { defineConfig, passthroughImageService } from "astro/config";

export default defineConfig({
  site: "https://sanguine.build",
  image: { service: passthroughImageService() },
});
