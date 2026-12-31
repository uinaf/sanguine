import { type Browser, chromium, firefox, webkit } from "playwright";

import { browserName, checkBrowser } from "./browser.ts";
import { thisCheckout } from "./checkout.ts";
import { CouldNotRun } from "./exit.ts";

const types = { chromium, firefox, webkit };

export const startBrowser = (name = browserName()): Promise<Browser> => types[name].launch();

/** For tests. When the browser does not start, the error says what the doctor says. */
export async function launchBrowser(name = browserName()): Promise<Browser> {
  try {
    return await startBrowser(name);
  } catch (cause) {
    const finding = await checkBrowser(thisCheckout().root, name);

    if (finding.tag === "right") {
      throw cause;
    }

    throw new CouldNotRun(`${finding.name}: ${finding.problem}. ${finding.fix}`, { cause });
  }
}
