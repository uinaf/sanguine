import { label } from "../../apps/www/src/drawing/controls.ts";
import { drawings } from "./jumps.ts";

function action(text: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;

  return button;
}

export function sharedMenu(jumpTo: (id: string) => boolean) {
  const options = label("options");
  const share = action("Share");
  const feedback = document.createElement("div");
  feedback.setAttribute("role", "status");
  const link = document.createElement("input");
  link.readOnly = true;
  link.ariaLabel = "Canvas link";
  link.hidden = true;
  link.style.width = "100%";
  link.value = new URL("/", location.origin).href;

  share.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      link.hidden = true;
      feedback.textContent = "Link copied";
    } catch {
      feedback.textContent = "Copy this link:";
      link.hidden = false;
      link.focus();
      link.select();
    }
  };

  const recent = drawings();
  const mine = action("My drawings");
  const list = document.createElement("div");
  list.id = "my-drawings";
  list.hidden = true;
  list.style.padding = "0 12px";
  mine.ariaExpanded = "false";
  mine.setAttribute("aria-controls", list.id);
  label("zoom").after(share, feedback, link, mine, list);
  let current: ReadonlySet<string> = new Set();

  function show() {
    list.replaceChildren();
    const entries = recent.list();

    if (recent.temporary()) {
      const warning = document.createElement("div");
      warning.textContent = "Storage unavailable. New locations last only in this tab.";
      list.append(warning);
    }

    if (!entries.length) {
      list.append("No saved drawings in this browser.");
    }

    for (const { id, position } of entries) {
      const item = action(`Drawing at #${position}`);

      function unavailable() {
        item.disabled = true;
        item.textContent = `Drawing at #${position} unavailable`;
      }

      if (!current.has(id)) {
        unavailable();
      }

      item.onclick = () => {
        if (current.has(id) && jumpTo(id)) {
          options.hidePopover();
        } else {
          unavailable();
        }
      };

      list.append(item);
    }
  }

  mine.onclick = () => {
    list.hidden = !list.hidden;
    mine.ariaExpanded = String(!list.hidden);

    if (!list.hidden) {
      show();
    }
  };

  options.addEventListener("beforetoggle", (event) => {
    if (event.newState === "closed") {
      list.hidden = true;
      mine.ariaExpanded = "false";
      feedback.textContent = "";
      link.hidden = true;
    }
  });

  return (author: string, position: number, confirmed: ReadonlySet<string>) => {
    current = confirmed;

    if (recent.update(author, position, confirmed) && !list.hidden) {
      show();
    }
  };
}
