/// <reference types="node" />
/// <reference lib="esnext.error" />
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { access, glob, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Route } from "playwright";

import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { launchBrowser } from "../../../tools/launch.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const starter = fileURLToPath(new URL("../../../examples/starter/", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const source = `https://github.com/uinaf/sanguine/blob/${revision}/`;
const examples = new Map<string, string>();
const pages = new Set<string>();
const links = new Set<string>();

const browser = await launchBrowser().catch((error: unknown) => {
  if (Error.isError(error) && error.name === CouldNotRun.name) {
    process.stderr.write(`${error.message}\n`);
    process.exit(exit.couldNotRun);
  }

  throw error;
});

async function serve(route: Route) {
  const path = new URL(route.request().url()).pathname;
  await route.fulfill({ path: join(dist, path, path.endsWith("/") ? "index.html" : "") });
}

function luminance(color: string) {
  const channels = color.match(/\d+/gu)?.map((value) => {
    const c = Number(value) / 255;

    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

  assert.equal(channels?.length, 3, `Expected opaque RGB, got ${color}`);
  const [r = 0, g = 0, b = 0] = channels;

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.route("https://sanguine.build/**", serve);

  for await (const file of glob("docs/**/*.html", { cwd: dist })) {
    const path = `/${file.replace(/index\.html$/u, "")}`;
    pages.add(path);
    await page.goto(`https://sanguine.build${path}`);

    for (const id of await page
      .locator("[id]")
      .evaluateAll((nodes) => nodes.map((node) => node.id))) {
      pages.add(`${path}#${id}`);
    }

    for (const link of await page.locator(".docs a").all()) {
      const href = await link.getAttribute("href");
      assert.ok(href, path);

      const url = new URL(href, page.url());

      if (url.origin === "https://sanguine.build" && url.pathname.startsWith("/docs/")) {
        links.add(url.pathname + url.hash);
      } else if (href.startsWith(source)) {
        const file = join(root, url.pathname.slice(new URL(source).pathname.length));
        await access(file);

        if (url.hash && file.endsWith(".md")) {
          const headings = (await readFile(file, "utf8")).match(/^#+ .+$/gmu) ?? [];
          assert.ok(
            headings.some(
              (line) =>
                line
                  .toLowerCase()
                  .replace(/^#+ /u, "#")
                  .replaceAll(".", "")
                  .replaceAll(" ", "-") === url.hash,
            ),
            href,
          );
        }
      }
    }

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.locator("h1").isVisible(), path);

      if (path === "/docs/core/" && width < 1000) {
        assert.match(await page.locator(".trail").innerText(), /^Guides \/ Define a canvas/u);
      }

      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
        `${path} at ${width}`,
      );
    }

    for (const block of await page.locator("pre").all()) {
      const name = await block.getAttribute("id");
      assert.ok(name && !examples.has(name), `${path}: missing or duplicate example id: ${name}`);
      assert.equal(path, "/docs/", `${path}#${name}: supply a fixture for this example`);
      examples.set(name, await block.innerText());
    }
  }

  await page.close();

  for (const width of [320, 390, 1280]) {
    const guide = await browser.newPage({ viewport: { width, height: 844 } });
    guide.setDefaultTimeout(5000);
    await guide.route("https://sanguine.build/**", serve);
    const origin = "https://sanguine.build";
    const response = await guide.goto(`${origin}/docs/`);
    assert.ok(response);
    const trigger = guide.getByRole("button", { name: "Search docs" });
    await trigger.waitFor();
    const apple = await guide.evaluate(() => /Mac|iPhone|iPad/u.test(navigator.platform));
    assert.equal(await trigger.locator("kbd").textContent(), apple ? "⌘ K" : "Ctrl K");
    assert.equal(await guide.locator('body > header, body > [role="banner"]').count(), 1);
    assert.equal(
      await guide
        .locator('a[href="/docs/"]')
        .filter({ hasText: /^Docs$/u })
        .count(),
      1,
    );
    assert.ok(await guide.getByRole("banner").getByRole("link", { name: "Docs" }).isVisible());
    assert.equal(await guide.locator('a[href="/review/"]').count(), 1);
    assert.ok(await guide.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    const current = guide.locator(".menu [aria-current]");
    assert.equal(await current.getAttribute("href"), "/docs/");

    if (width < 1000) {
      const menu = guide.locator(".menu summary");
      await menu.click();
      assert.ok(await guide.getByRole("link", { name: "Quickstart" }).isVisible());
      await guide.keyboard.press("Escape");
      assert.ok(await menu.evaluate((node) => node.matches(":focus")));
      await guide.locator(".outline summary").click();
    }

    await guide
      .getByRole("navigation", { name: "On this page" })
      .getByText("Start the server")
      .click();
    await guide.waitForURL(`${origin}/docs/#start`);

    if (browser.browserType().name() === "chromium") {
      await guide.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });

      for (const [index, expected] of [
        "git clone https://github.com/uinaf/sanguine\ncd sanguine\npnpm run setup\npnpm starter",
        "cd examples/starter\nnode effect/server.ts",
        'pnpm exec vp run @sanguine.build/blood#build\npnpm exec vp test apps/artists/test/fixture.test.ts -t "OpenCode waits"',
      ].entries()) {
        const button = guide.locator(".terminal button").nth(index);
        await button.click();
        await button.filter({ hasText: "Copied" }).waitFor();
        assert.equal(await guide.evaluate(() => navigator.clipboard.readText()), expected);
        await button.blur();
        assert.equal(await button.textContent(), "Copy");
      }
    }

    await guide.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    const fallback = guide.locator(".terminal button").first();
    await fallback.click();
    assert.equal(await fallback.textContent(), "Copy manually");
    assert.equal(
      await guide.evaluate(() => window.getSelection()?.toString()),
      await guide.locator(".terminal code").first().textContent(),
    );

    const docsLink = guide.locator('.docs a[href="/docs/"]').filter({ hasText: /^Docs$/u });
    await docsLink.focus();
    await guide.keyboard.press("Tab");
    assert.ok(await trigger.evaluate((node) => node.matches(":focus-visible")));
    await guide.keyboard.press("Control+k");
    const input = guide.getByRole("searchbox");
    assert.ok(await input.evaluate((node) => node.matches(":focus")));

    const colors = await input.evaluate((node) => {
      const placeholder = getComputedStyle(node, "::placeholder");

      return {
        foreground: placeholder.color,
        background: getComputedStyle(node).backgroundColor,
        opacity: placeholder.opacity,
      };
    });

    assert.equal(colors.opacity, "1");
    const contrast = (luminance(colors.foreground) + 0.05) / (luminance(colors.background) + 0.05);
    assert.ok(contrast >= 4.5, `Search placeholder contrast ${contrast.toFixed(2)}:1`);
    assert.ok(
      await input.evaluate((node) => {
        const field = node.getBoundingClientRect();
        const dialog = node.closest("dialog")?.getBoundingClientRect();

        return dialog && field.left >= dialog.left && field.right <= dialog.right;
      }),
      `Search field clipped at ${width}px`,
    );
    await guide.keyboard.press("Escape");
    assert.ok(await trigger.evaluate((node) => node.matches(":focus")));
    const docsBox = await docsLink.boundingBox();
    const searchBox = await trigger.boundingBox();
    assert.ok(
      docsBox && searchBox && docsBox.x + docsBox.width <= searchBox.x,
      `Search overlaps Docs at ${width}px`,
    );
    await trigger.click();
    await input.fill("planner's");
    assert.equal(
      await guide.getByRole("dialog").getByRole("link").count(),
      1,
      "Straight apostrophe",
    );
    await input.fill("OpenCode feather");
    assert.equal(
      await guide.getByRole("dialog").getByRole("link").getAttribute("href"),
      "/docs/#artist",
    );
    assert.equal(await guide.locator("#examples a").first().getAttribute("href"), "/example/");
    await input.fill("zzzzz");
    await guide.getByText("No results").waitFor();
    const start = performance.now();
    await input.fill("undo planner");
    const result = guide.getByRole("dialog").getByRole("link");
    await result.waitFor();
    const elapsed = performance.now() - start;
    assert.equal(await result.getAttribute("href"), "/docs/#undo", "undo planner destination");
    await guide.keyboard.press("ArrowDown");
    assert.ok(await result.evaluate((node) => node.matches(":focus")));
    assert.ok(await result.evaluate((node) => node.matches(":focus-visible")));
    await guide.keyboard.press("Enter");
    await guide.waitForURL(`${origin}/docs/#undo`);
    assert.equal(await guide.getByRole("dialog").isVisible(), false);
    await guide
      .locator('.menu [aria-current="location"][href="/docs/#undo"]')
      .waitFor({ state: "attached" });
    assert.equal((await current.textContent())?.trim(), "Undo the planner’s edits");
    assert.equal(await guide.locator("#undo").innerText(), "Undo the planner’s edits");
    assert.ok(
      await guide
        .locator("#undo")
        .evaluate((node) => node.getBoundingClientRect().top < innerHeight),
    );
    process.stdout.write(
      `${width}px: ${(await response.body()).length} HTML bytes, undo planner visible in ${elapsed.toFixed(1)} ms\n`,
    );
    await guide.close();
  }
} finally {
  await browser.close();
}

assert.ok(pages.has("/docs/"), "Missing /docs/");

for (const link of links) {
  assert.ok(pages.has(link), `Broken docs link: ${link}`);
}

for (const name of [
  ...(await readdir(join(root, "packages"))),
  "proto",
  "proto-effect",
  "limits",
]) {
  assert.ok(pages.has(`/docs/${name}/`), `Missing /docs/${name}/`);
}

assert.deepEqual([...examples.keys()].sort(), ["card", "effect", "promise"]);

for (const sdk of ["promise", "effect"]) {
  const cwd = await mkdtemp(join(starter, sdk === "effect" ? "effect" : ".", ".docs-"));

  try {
    await writeFile(join(cwd, `${sdk}.ts`), String(examples.get(sdk)));
    await writeFile(
      join(cwd, "card.ts"),
      `
import { strict as assert } from "node:assert";
import { writeChanges } from "@sanguine.build/core/define";
import { Plan, Task } from "./${sdk}.ts";
${examples.get("card")}
const result = writeChanges(Plan, [card], () => "first");
assert.ok(result.tag !== "invalid");
assert.equal(result.changes[0]?.kind.case, "create");
assert.equal(writeChanges(Plan, [Task.create({ title: "Late", week: 53 })], () => "late").tag, "invalid");
`,
    );
    await writeFile(
      join(cwd, "tsconfig.json"),
      JSON.stringify({ extends: join(starter, "tsconfig.json"), include: ["*.ts"] }),
    );
    execFileSync(join(root, "node_modules/.bin/tsc"), ["--project", "."], {
      cwd,
      stdio: "inherit",
    });
    execFileSync(process.execPath, ["card.ts"], { cwd, stdio: "inherit" });
    process.stdout.write(`/docs/#${sdk} and /docs/#card passed\n`);
  } catch (cause) {
    throw new Error(`Check /docs/#${sdk} and /docs/#card`, { cause });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
