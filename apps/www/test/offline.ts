import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { number, object, parse } from "valibot";
import { checkBrowser } from "../../../tools/browser.ts";
import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { waitUntil } from "./wait-until.ts";

const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const dist = new URL("../dist/", import.meta.url);
const evidence = new URL("../../../.sanguine/", import.meta.url);

await mkdir(evidence, { recursive: true });

const profile = await mkdtemp(fileURLToPath(new URL("offline-", evidence)));

const types = new Map([
  [".js", "text/javascript"],
  [".html", "text/html"],
  [".css", "text/css"],
  [".png", "image/png"],
  [".woff2", "font/woff2"],
]);

const previousCache = "sanguine-private-home:previous";
let deployment: "previous" | "mixed" | "blocked" | "current" | "retired" = "previous";
let disconnected = false;
let visits = 0;
const anonymous = new Set<string>();

const server = createServer((request, response) => {
  if (disconnected) {
    response.destroy();

    return;
  }

  const url = request.url ?? "";

  if (url !== "/" && !/^\/(?:offline\.js|(?:_astro|fonts)\/[\w.-]+)$/u.test(url)) {
    response.writeHead(404).end();

    return;
  }

  const file = url === "/" ? "index.html" : url.slice(1);

  if (file === "index.html" && request.headers.cookie) {
    visits++;
  }

  const bytes = readFileSync(new URL(file, dist));

  if (!request.headers.cookie && !request.headers.authorization) {
    anonymous.add(url);
  }

  response.setHeader("Content-Type", types.get(extname(file)) ?? "application/octet-stream");
  response.setHeader("Cache-Control", "no-cache");

  if (file === "offline.js" && deployment === "retired") {
    response.end(readFileSync(new URL("../src/offline/retire.js", import.meta.url)));
  } else if (file === "offline.js" && deployment === "previous") {
    response.end(
      bytes
        .toString()
        .replace(/^self\.sanguineVersion = "[^"]+";/u, 'self.sanguineVersion = "previous";'),
    );
  } else if (file === "offline.js" && deployment !== "current") {
    const extra =
      deployment === "mixed"
        ? "\n// next build"
        : '\nCacheStorage.prototype.open = async () => { throw new DOMException("Blocked", "SecurityError") };';

    response.end(Buffer.concat([bytes, Buffer.from(extra)]));
  } else if (deployment === "mixed" && file.endsWith(".woff2")) {
    response.end("wrong build");
  } else {
    response.end(bytes);
  }
});

server.listen(0, "127.0.0.1");

await once(server, "listening");

const address = parse(object({ port: number() }), server.address());

const home = `http://127.0.0.1:${address.port}/`;

async function visit(offline: boolean, check: (page: Page) => Promise<void>, fragment = "") {
  disconnected = offline;

  const context = await chromium
    .launchPersistentContext(profile, { offline })
    .catch(async (cause: unknown) => {
      const finding = await checkBrowser(fileURLToPath(new URL("../../../", import.meta.url)));

      if (finding.tag === "right") {
        throw cause;
      }

      throw new CouldNotRun(`${finding.name}: ${finding.problem}. ${finding.fix}`, { cause });
    });

  try {
    context.setDefaultTimeout(8000);
    await context.addCookies([{ url: home, name: "test", value: "personal" }]);
    const page = await context.newPage();
    const previous = visits;
    const response = await page.goto(home + fragment);
    assert.equal(visits, previous + (offline ? 0 : 1), "Online navigation must fetch current HTML");
    assert.equal(response?.status(), 200);
    assert.equal(await page.locator('meta[name="revision"]').getAttribute("content"), revision);
    await page.locator("#controls:not([inert]) #tools").waitFor();
    assert.equal(await page.locator("#origin path").count(), 60);
    await check(page);
  } finally {
    await context.close();
  }
}

function strokes(page: Page) {
  return page
    .locator("[data-mark]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mark")));
}

async function draw(page: Page, count: number) {
  await page.mouse.click(320 + count * 40, 310);
  await page.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();
  const marks = await strokes(page);
  assert.equal(marks.length, count);

  return marks;
}

function update(page: Page, until: "installed" | "activated" = "installed") {
  return page.evaluate(async (target) => {
    const registration = await navigator.serviceWorker.ready;

    const finished = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Update did not finish")), 8000);
      registration.addEventListener(
        "updatefound",
        () => {
          const worker = registration.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === target || worker.state === "redundant") {
              clearTimeout(timer);
              resolve(worker.state);
            }
          });
        },
        { once: true },
      );
    });

    await registration.update();

    return finished;
  }, until);
}

try {
  let ids: Array<string | null> = [];
  await visit(
    false,
    async (page) => {
      ids = await draw(page, 1);
      await waitUntil(
        page,
        async () =>
          (await navigator.serviceWorker.getRegistration())?.active?.state === "activated",
      );

      const keys = await page.evaluate(async () => {
        const [key] = await caches.keys();

        if (!key) {
          throw new Error("No offline cache");
        }

        return (await (await caches.open(key)).keys()).map((request) => request.url);
      });

      assert.ok(keys.includes(home));

      for (const key of keys) {
        const url = new URL(key);
        assert.equal(url.origin, new URL(home).origin);
        assert.equal(url.search, "");
        assert.match(url.pathname, /^\/(?:_astro\/[\w.-]+\.(js|css|png)|fonts\/[\w.-]+\.woff2)?$/u);
        assert.ok(anonymous.has(url.pathname), `Credentials on ${url.pathname}`);
      }
    },
    "#section",
  );
  await visit(true, async (page) => {
    assert.deepEqual(await strokes(page), ids);
  });
  await visit(
    true,
    async (page) => {
      assert.equal(await page.locator("[data-mark]").getAttribute("data-mark"), ids[0]);
      ids = await draw(page, 2);

      for (const path of ["/", "/review/", "/?room=shared", "/api/data"]) {
        assert.equal(
          await page.evaluate(
            (url) =>
              fetch(url).then(
                () => true,
                () => false,
              ),
            path,
          ),
          false,
        );
      }

      const other = await page.context().newPage();
      await assert.rejects(other.goto(`${home}?room=shared`));
      await assert.rejects(other.goto(`${home}review/`));
    },
    "#section",
  );
  await visit(false, async (page) => {
    const second = await page.context().newPage();
    await second.goto(home);
    await second.locator("#undo:enabled").waitFor();
    await page.evaluate(() => {
      BroadcastChannel.prototype.postMessage = () => {};
    });
    await page.locator("#undo").click();
    await page.locator("#redo:enabled").waitFor();
    await second.locator("#undo").click();
    await second.getByText("Drawing history changed in another tab", { exact: true }).waitFor();
    assert.equal(await second.locator("#retry").isVisible(), false, "Stale undo offers retry");
    await second.getByRole("button", { name: "Return to drawing" }).click();
    assert.deepEqual(await strokes(second), ids.slice(0, 1));
    await second.locator("#redo").click();
    await second.locator("#undo:enabled").waitFor();
    assert.equal(await second.locator("#redo").isDisabled(), true);
    assert.deepEqual(await strokes(second), ids);
  });
  await visit(false, async (page) => {
    assert.deepEqual(await strokes(page), ids);
    await page.locator("#undo").click();
    await page.locator("#redo:enabled").waitFor();

    for (const fault of ["mixed", "blocked"] as const) {
      deployment = fault;
      assert.equal(await update(page), "redundant", `Installed despite ${fault} cache`);
    }

    deployment = "previous";
  });
  await visit(true, async (page) => {
    assert.equal(await page.locator("[data-mark]").count(), 1);
    await page.locator("#redo").click();
    await page.locator("#undo:enabled").waitFor();
    assert.equal(await page.locator("[data-mark]").count(), 2);
    await page.evaluate(async () => {
      for (const key of await caches.keys()) {
        await caches.delete(key);
      }
    });
    await assert.rejects(page.reload());
  });
  await visit(false, async (page) => {
    assert.equal(await page.locator("[data-mark]").count(), 2);
    ids = await draw(page, 3);
    await waitUntil(page, async () => (await caches.match("/")) !== undefined);
    const context = page.context();
    const second = await context.newPage();
    await second.goto(home);
    await second.locator("#controls:not([inert]) #tools").waitFor();
    await page.evaluate(async () => {
      await (await caches.open("independent")).put("/other", new Response("kept"));
    });
    deployment = "current";
    assert.equal(await update(page), "installed");
    await page.close();
    assert.equal(
      await second.evaluate(async () => (await navigator.serviceWorker.ready).waiting?.state),
      "installed",
    );
    assert.ok(await second.evaluate((key) => caches.has(key), previousCache));
    await second.close();
    const fresh = await context.newPage();
    await fresh.goto(home);
    await fresh.locator("#controls:not([inert]) #tools").waitFor();
    await waitUntil(fresh, async (key) => !(await caches.has(key)), previousCache);
    assert.deepEqual(await strokes(fresh), ids);
  });
  await visit(true, async (page) => {
    assert.deepEqual(await strokes(page), ids);
    ids = await draw(page, 4);
  });
  await visit(false, async (page) => {
    deployment = "retired";
    assert.equal(await update(page, "activated"), "activated");
    assert.equal(
      await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())),
      false,
    );
    assert.deepEqual(await page.evaluate(() => caches.keys()), ["independent"]);
    assert.equal(await page.evaluate(async () => (await caches.match("/other"))?.text()), "kept");
    await page.reload();
    await page.locator("#controls:not([inert]) #tools").waitFor();
    assert.deepEqual(await strokes(page), ids);
  });
  process.stdout.write(
    `Chromium reopened ${revision} offline across updates and retained the drawing after retirement\n`,
  );
} catch (error) {
  if (!Error.isError(error) || error.name !== CouldNotRun.name) {
    throw error;
  }

  process.stderr.write(`${error.message}\n`);
  process.exitCode = exit.couldNotRun;
} finally {
  server.close();
  await rm(profile, { recursive: true, force: true });
}
