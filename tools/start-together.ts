import type { Page, WebSocketRoute } from "playwright";
import { expect } from "vite-plus/test";

export const starts = ["offline tabs", "offline devices", "online devices"] as const;

export async function startTogether(
  url: string,
  pages: ReadonlyArray<Page>,
  count: number,
  mode: (typeof starts)[number],
) {
  const sockets = new Set<WebSocketRoute>();
  const pending: Array<() => void> = [];
  let offline = false;
  let pause = false;

  for (const page of pages) {
    await page.routeWebSocket(/\/sanguine\/canvas\//u, async (socket) => {
      if (offline) {
        await socket.close();

        return;
      }

      sockets.add(socket);
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        if (pause) {
          pending.push(() => server.send(message));
        } else {
          server.send(message);
        }
      });
    });
    await page.goto(url);
    await page.getByText("Saved", { exact: true }).waitFor();
  }

  offline = mode !== "online devices";
  pause = !offline;

  if (offline) {
    await Promise.all([...sockets].map((socket) => socket.close()));
    await Promise.all(pages.map((page) => page.getByText("No connection").waitFor()));
  }

  await Promise.all(
    pages.map((page) => page.getByRole("button", { name: `Add ${count} cards` }).click()),
  );

  for (const page of pages) {
    await expect.poll(() => page.locator("article").count(), { timeout: 5000 }).toBe(count);

    if (offline) {
      await page.getByText("Kept on this device. No connection").waitFor();
    }
  }

  if (offline) {
    for (const [index, page] of pages.entries()) {
      const input = page.locator("article input").nth(index);
      await input.fill(`From device ${index}`);
      await input.press("Enter");
      await page.getByText("Kept on this device. No connection").waitFor();
    }
  }

  offline = false;
  pause = false;

  for (const send of pending) {
    send();
  }

  for (const page of pages) {
    await page.getByText("Saved", { exact: true }).waitFor();
  }

  for (const page of pages) {
    await page.reload();
    await page.getByText("Saved", { exact: true }).waitFor();
    await expect.poll(() => page.locator("article").count(), { timeout: 5000 }).toBe(count);

    if (mode !== "online devices") {
      for (const index of pages.keys()) {
        await page.getByLabel(`Title of From device ${index}`, { exact: true }).waitFor();
      }
    }
  }
}
