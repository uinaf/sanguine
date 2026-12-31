import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { preview } from "astro";
import type { Page, Response } from "playwright";
import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { launchBrowser } from "../../../tools/launch.ts";

const { values } = parseArgs({
  options: { url: { type: "string" }, revision: { type: "string" } },
});

assert.equal(
  values.url === undefined,
  values.revision === undefined,
  "Supply --url and --revision together",
);

if (values.url !== undefined) {
  const address = new URL(values.url);
  assert.equal(address.protocol, "https:");
  assert.equal(address.href, `${address.origin}/`);
}

const root = fileURLToPath(new URL("../", import.meta.url));

const revision =
  values.revision ??
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

assert.match(revision, /^[0-9a-f]{40}$/u);

async function checkPage(page: Page, response: Response | null, expected: string) {
  assert.equal(response?.status(), 200);
  assert.equal(response?.request().redirectedFrom(), null);
  assert.equal(page.url(), expected);
  assert.equal(await page.locator('meta[name="revision"]').getAttribute("content"), revision);
}

const folder = fileURLToPath(new URL("../../../.sanguine/evidence/review/", import.meta.url));

await mkdir(folder, { recursive: true });

const evidence = await mkdtemp(`${folder}run-`);

const browser = await launchBrowser().catch((error: unknown) => {
  if (Error.isError(error) && error.name === CouldNotRun.name) {
    process.stderr.write(`${error.message}\n`);
    process.exit(exit.couldNotRun);
  }

  throw error;
});

try {
  const server =
    values.url === undefined
      ? await preview({ root, server: { host: "127.0.0.1", port: 0 } })
      : undefined;

  try {
    const { origin } = new URL(values.url ?? `http://127.0.0.1:${server?.port}/`);
    const review = `${origin}/review/`;

    for (const width of [390, 1280]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });

      const prefix = `${evidence}/${width}`;
      page.setDefaultTimeout(8000);
      const errors: Array<string> = [];
      page.on("pageerror", (error) => errors.push(error.message));

      try {
        await page.route("**/*", async (route) => {
          const request = route.request();

          if (request.method() !== "GET" || new URL(request.url()).origin !== origin) {
            errors.push(`Unexpected ${request.method()} to ${request.url()}`);
            await route.abort();

            return;
          }

          await route.continue();
        });
        const docs = `${origin}/docs/`;
        await checkPage(page, await page.goto(docs), docs);
        const link = page.locator('a[href="/review/"]');

        const arriving = page.waitForResponse((response) =>
          response.request().isNavigationRequest(),
        );

        await link.click();
        await checkPage(page, await arriving, review);
        assert.equal(
          await page.getByText("Run the shared example locally").getAttribute("href"),
          `https://github.com/uinaf/sanguine/blob/${revision}/examples/review/README.md`,
        );
        const reply = page.getByLabel("Reply as You");
        await reply.waitFor();
        const requests = await page.requests();
        const start = requests.findIndex((request) => request.url() === page.url());
        assert.ok(start >= 0);
        const sizes = await Promise.all(requests.slice(start).map((request) => request.sizes()));
        const bytes = sizes.reduce((sum, size) => sum + size.responseBodySize, 0);
        assert.ok(bytes > 0);
        process.stdout.write(`${JSON.stringify({ origin, revision, width, bytes, prefix })}\n`);
        await page.getByText("Investigating → Resolved").waitFor();
        await page.screenshot({ path: `${prefix}-open.png`, fullPage: true });
        await reply.fill("Mobile looks good <now>.");
        await reply.press("Enter");
        await page.getByText("Mobile looks good <now>.").waitFor();
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        await button("Approve").press("Enter");
        await page.getByText(/You approved revision 1/u).waitFor();
        assert.equal(await page.locator(".incident strong").innerText(), "Investigating");
        await page.screenshot({ path: `${prefix}-approved.png`, fullPage: true });
        await button("Show the next on-call edit").click();
        await page.getByText("Errors recurring").waitFor();
        assert.match(await page.getByRole("status").innerText(), /Approval outdated/u);
        assert.equal(await button("Approve").count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: `${prefix}-outdated.png`, fullPage: true });
        await checkPage(page, await page.reload(), review);
        await button("Request changes").click();
        await page.getByText(/You requested changes/u).waitFor();
        assert.equal(await page.getByText("Mobile looks good <now>.").count(), 0);
        assert.deepEqual(errors, []);
      } catch (error) {
        await page.screenshot({ path: `${prefix}-failure.png`, fullPage: true });
        throw new Error(`Review failed: ${prefix}, ${errors.join(", ")}`, { cause: error });
      } finally {
        await page.close();
      }
    }
  } finally {
    await server?.stop();
  }
} finally {
  await browser.close();
}
