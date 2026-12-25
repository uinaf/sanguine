import { type Browser, chromium, firefox, webkit } from "playwright";

import { browserName } from "./browser.ts";

const types = { chromium, firefox, webkit };

export const launchBrowser = (): Promise<Browser> => types[browserName()].launch();
