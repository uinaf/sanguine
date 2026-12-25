import { type Browser, chromium, firefox, webkit } from "playwright";

import { browserName, checkBrowser } from "./browser.ts";
import { thisCheckout } from "./checkout.ts";
import { CouldNotRun } from "./exit.ts";

const types = { chromium, firefox, webkit };

export const startBrowser = (): Promise<Browser> => types[browserName()].launch();

/** For tests. When the browser does not start, the error says what the doctor says. */
export async function launchBrowser(): Promise<Browser> {
  try {
    return await startBrowser();
  } catch (cause) {
    const finding = await checkBrowser(thisCheckout().root);

    if (finding.tag === "right") {
      throw cause;
    }

    throw new CouldNotRun(`${finding.name}: ${finding.problem}. ${finding.fix}`, { cause });
  }
}
