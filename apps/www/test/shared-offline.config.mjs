import { defineConfig } from "astro/config";
import config from "../astro.config.mjs";
import { offline } from "../src/offline/build.mjs";

export default defineConfig({ ...config, integrations: [offline({ shared: true })] });
