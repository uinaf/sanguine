import type { Peer } from "@sanguine.build/client/drawing";
import { freeView } from "./agent-bar.ts";
import { isAgentOf } from "./agents.ts";
import { button, element, label } from "./controls.ts";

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
export function bringAgent() {
  const open = button("bring");
  const sheet = element<HTMLDialogElement>("#bring-sheet");
  const ask = label("bring-ask");
  const copy = button("copy-ask");
  let before: ReadonlyArray<string> = [];
  let now: ReadonlyArray<string> = [];
  let asked = 0;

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
    }).then(
      async (answer) => (answer.ok ? answer.text() : ""),
      () => "",
    );

    if (call === asked) {
      copy.disabled = code === "";
      ask.textContent =
        code === ""
          ? "No code came. Close this and try again."
          : `Draw a lighthouse on Sanguine. Join with code ${code}.`;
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

      if (sheet.open && now.some((writer) => !before.includes(writer))) {
        sheet.close();
      }
    },
  };
}
