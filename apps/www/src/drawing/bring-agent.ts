import type { Peer } from "@sanguine.build/client/drawing";
import { freeView } from "./agent-bar.ts";
import { isAgentOf } from "./agents.ts";
import { button, element, label } from "./controls.ts";
import type { follower } from "./follow.ts";

function copies(id: string, from: string): void {
  const control = button(id);

  control.onclick = async () => {
    const text = label(from);

    try {
      await navigator.clipboard.writeText(text.textContent);
      control.textContent = "Copied";
    } catch {
      getSelection()?.selectAllChildren(text);
      control.textContent = "Selected";
    }
  };

  control.onblur = () => {
    control.textContent = "Copy";
  };
}

/** "Your agent": what to paste into an agent on the own computer. It closes when that agent is here. */
export function bringAgent(view: ReturnType<typeof follower>) {
  const open = button("bring");
  const sheet = element<HTMLDialogElement>("#bring-sheet");
  const ask = label("bring-ask");
  const copy = button("copy-ask");
  let before: ReadonlyArray<string> = [];
  let now: ReadonlyArray<string> = [];
  const connect = button("connect-agent");
  const status = label("connection");
  const setup = label("bring-setup");
  const terminal = button("copy-setup");
  let client = "";
  let waiting = false;
  let expires = 0;
  let following: string | undefined;
  let last: Peer["at"] | undefined;
  let radius = 0;

  copies("copy-setup", "bring-setup");
  copies("copy-ask", "bring-ask");
  connect.onclick = async () => {
    connect.disabled = true;

    const response = await fetch("/agents/connect", {
      ...{ method: "POST", body: JSON.stringify(freeView()) },
      headers: { "Sanguine-Client": client },
      ...{ redirect: "error", cache: "no-store" },
    }).catch(() => undefined);

    const answer = response?.status;
    const remaining = Number(response?.headers.get("Sanguine-Remaining-Ms"));

    if (answer === 204 && remaining > 0) {
      before = now;
      waiting = true;
      expires = Date.now() + remaining;
      view.start();
      copy.disabled = false;
      status.textContent =
        remaining === 300_000
          ? "Tell OpenCode what to draw within 5 minutes:"
          : "Already connected. Tell OpenCode what to draw now:";
      ask.textContent =
        "Draw a lighthouse using only sanguine.join and sanguine.draw. If either tool is missing, stop. Don’t search the web.";
    } else if (answer === 410) {
      await prepare();

      if (client) {
        status.textContent = "Setup expired. Run the new command above and reconnect.";
      }
    } else {
      connect.disabled = false;

      if (answer === 409) {
        status.textContent =
          "OpenCode hasn’t found the tools. Run the command above, open OpenCode and try again.";
      } else {
        status.textContent =
          answer === 403 ? "You need a drawing place to connect." : "Couldn’t connect. Try again.";
      }
    }
  };

  open.onclick = () => {
    label("options").hidePopover();
    sheet.showModal();

    if (Date.now() >= expires) {
      void prepare();
    }
  };

  async function prepare() {
    waiting = false;
    expires = Date.now() + 300_000;
    copy.disabled = true;
    connect.disabled = true;
    terminal.disabled = true;
    ask.textContent = "";
    status.textContent = "";
    setup.textContent = "Preparing setup…";

    const answer = await fetch("/agents/setup", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
    }).catch(() => undefined);

    client = answer?.ok ? await answer.text().catch(() => "") : "";

    if (!client) {
      expires = 0;
      setup.textContent =
        answer?.status === 403
          ? "You need a drawing place to connect."
          : "Couldn’t prepare setup. Close and try again.";

      return;
    }

    setup.textContent = `opencode mcp add sanguine --global --url ${location.origin}/mcp --header Sanguine-Client=${client}`;
    terminal.disabled = false;
    connect.disabled = false;
  }

  return {
    render(peers: ReadonlyArray<Peer>, you: string | null, enabled: boolean): void {
      now = peers.flatMap(({ writer }) => (isAgentOf(writer, you) ? [writer] : []));
      open.disabled = !enabled;

      const arrived = now.find((writer) => !before.includes(writer));

      if (waiting && arrived !== undefined && Date.now() < expires) {
        sheet.close();
        waiting = false;
        expires = 0;

        if (following) {
          view.forget(following);
        }

        following = arrived;
        last = undefined;
        const { width, height } = freeView();
        radius = Math.min(width, height) / 3;
      }

      if (following === undefined) {
        return;
      }

      const peer = peers.find(({ writer }) => writer === following);

      if (!peer) {
        view.forget(following);
        following = undefined;
      } else if (peer.trail.length > 0) {
        const { x, y } = peer.at;

        if (!last || Math.hypot(x - last.x, y - last.y) > radius) {
          last = peer.at;
          view.place(following, {
            x: x - radius,
            y: y - radius,
            width: radius * 2,
            height: radius * 2,
          });
        }
      }
    },
  };
}
