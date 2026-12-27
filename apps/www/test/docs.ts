/// <reference types="node" />
/// <reference lib="esnext.error" />
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { access, glob, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.route("https://sanguine.build/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ path: join(dist, path, path.endsWith("/") ? "index.html" : "") });
  });

  for await (const file of glob("docs/**/*.html", { cwd: dist })) {
    const path = `/${file.replace(/index\.html$/u, "")}`;
    pages.add(path);
    await page.goto(`https://sanguine.build${path}`);

    for (const id of await page
      .locator("[id]")
      .evaluateAll((nodes) => nodes.map((node) => node.id))) {
      pages.add(`${path}#${id}`);
    }

    for (const link of await page.locator("article a").all()) {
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

    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.locator("h1").isVisible(), path);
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
