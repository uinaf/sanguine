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
  let asked = 0;
  let following: string | undefined;
  let last: Peer["at"] | undefined;
  let radius = 0;

  copies("copy-setup", "bring-setup");
  copies("copy-ask", "bring-ask");
  label("bring-setup").textContent =
    `opencode mcp add sanguine --global --url ${location.origin}/mcp`;

  async function getCode(): Promise<void> {
    asked += 1;

    const call = asked;

    copy.disabled = true;
    ask.textContent = "Getting a code…";

    const code = await fetch("/agents/code", {
      ...{ method: "POST", body: JSON.stringify(freeView()) },
      ...{ redirect: "error", cache: "no-store" },
    })
      .then((answer) => (answer.ok ? answer.text() : ""))
      .catch(() => "");

    if (call === asked) {
      copy.disabled = code === "";
      ask.textContent =
        code === ""
          ? "No code came. Close this and try again."
          : `Draw a lighthouse using only the MCP tools sanguine.join and sanguine.draw. If unavailable, stop. Send this code only to sanguine.join: ${code}.`;
    }
  }

  open.onclick = () => {
    label("options").hidePopover();
    before = now;
    sheet.showModal();
    void getCode();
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
