import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import type { Page } from "playwright";

const root = join(import.meta.dirname, "../../../.sanguine/evidence");
const mark = "the page says: ";

function tellWords(before: string): void {
  let last: string | undefined;

  const look = () => {
    const words = document.querySelector("#root")?.textContent.slice(0, 200) ?? "nothing, no #root";

    if (words !== last) {
      last = words;
      console.debug(before + words);
    }
  };

  new MutationObserver(look).observe(document, {
    ...{ childList: true, subtree: true, characterData: true },
  });
  look();
}

const nameOf = (payload: string | Buffer, isFromPage: boolean): string => {
  const bytes = new Uint8Array(Buffer.from(payload));
  const message = isFromPage ? decodeClientMessage(bytes) : decodeServerMessage(bytes);

  return message.ok ? message.value.kind.case : `${bytes.length} bytes of another kind`;
};

/** Writes down what a page does from now on. `keep` puts it where CI looks for it. */
export async function watchPage(page: Page): Promise<{ keep: (test: string) => Promise<void> }> {
  const start = performance.now();
  const seen: Array<string> = [];
  const wire: Array<string> = [];
  const loading = new Set<string>();

  const note = (lines: Array<string>, what: string) => {
    lines.push(`${String(Math.round(performance.now() - start)).padStart(6)} ms  ${what}`);
  };

  page.on("request", (request) => loading.add(request.url()));
  page.on("requestfinished", (request) => loading.delete(request.url()));
  page.on("requestfailed", (request) => {
    loading.delete(request.url());
    note(seen, `did not load ${request.url()}: ${request.failure()?.errorText ?? "no reason"}`);
  });
  page.on("response", (response) => {
    if (!response.ok()) {
      note(seen, `got ${response.status()} for ${response.url()}`);
    }
  });
  page.on("console", (line) => {
    note(seen, line.type() === "debug" ? line.text() : `console ${line.type()}: ${line.text()}`);
  });
  page.on("pageerror", ({ stack = "", message }) => {
    note(seen, `threw ${message}\n${stack}`);
  });
  page.on("crash", () => {
    note(seen, "crashed");
  });
  page.on("domcontentloaded", () => {
    note(seen, "has its document");
  });
  page.on("load", () => {
    note(seen, "is loaded");
  });
  page.on("websocket", (socket) => {
    note(wire, `opens ${socket.url()}`);
    socket.on("framesent", ({ payload }) => {
      note(wire, `page: ${nameOf(payload, true)}`);
    });
    socket.on("framereceived", ({ payload }) => {
      note(wire, `server: ${nameOf(payload, false)}`);
    });
    socket.on("socketerror", (error) => {
      note(wire, `error: ${error}`);
    });
    socket.on("close", () => {
      note(wire, "closed");
    });
  });
  await page.addInitScript(tellWords, mark);

  return {
    keep: async (test) => {
      const folder = join(root, `states-${test.replaceAll(/[^a-z0-9_]+/giu, "-")}`);

      note(seen, `the test failed. Still loading: ${[...loading].join(" ") || "nothing"}`);
      await rm(folder, { recursive: true, force: true });
      await mkdir(folder, { recursive: true });
      await page
        .screenshot({ path: join(folder, "seen-by-page.png"), timeout: 5000 })
        .catch((error: unknown) => {
          note(seen, `gives no picture: ${String(error)}`);
        });
      await writeFile(join(folder, "wire.txt"), `${wire.join("\n")}\n`);
      await writeFile(join(folder, "seen.txt"), `${seen.join("\n")}\n`);
    },
  };
}
