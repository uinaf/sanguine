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
  let client = "";
  let following: string | undefined;
  let last: Peer["at"] | undefined;
  let radius = 0;

  copies("copy-setup", "bring-setup");
  copies("copy-ask", "bring-ask");
  connect.onclick = async () => {
    const current = client;
    connect.disabled = true;

    const ready = await fetch("/agents/connect", {
      ...{ method: "POST", body: JSON.stringify(freeView()) },
      headers: { "Sanguine-Client": current },
      ...{ redirect: "error", cache: "no-store" },
    })
      .then((answer) => answer.status === 204)
      .catch(() => false);

    if (current === client && sheet.open) {
      connect.disabled = ready;
      copy.disabled = !ready;
      status.textContent = ready
        ? "Tell OpenCode what to draw within 5 minutes:"
        : "OpenCode hasn’t found the tools. Run the command above, open OpenCode and try again.";
      ask.textContent = ready
        ? "Draw a lighthouse using only sanguine.join and sanguine.draw. If either tool is missing, stop. Don’t search the web."
        : "";
    }
  };

  open.onclick = () => {
    label("options").hidePopover();
    before = now;
    client = crypto.randomUUID();
    label("bring-setup").textContent =
      `opencode mcp add sanguine --global --url ${location.origin}/mcp --header Sanguine-Client=${client}`;
    copy.disabled = true;
    connect.disabled = false;
    ask.textContent = "";
    status.textContent = "";
    sheet.showModal();
  };

  return {
    render(peers: ReadonlyArray<Peer>, you: string | null, enabled: boolean): void {
      now = peers.flatMap(({ writer }) => (isAgentOf(writer, you) ? [writer] : []));
      open.disabled = !enabled;

      const arrived = now.find((writer) => !before.includes(writer));

      if (sheet.open && arrived !== undefined) {
        sheet.close();
        following = arrived;
        last = undefined;
        const { width, height } = freeView();
        radius = Math.min(width, height) / 3;
        view.start();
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
