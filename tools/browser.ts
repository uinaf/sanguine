import { chromium } from "playwright";

const browser = await chromium.launch();

console.log(browser.version());

await browser.close();
