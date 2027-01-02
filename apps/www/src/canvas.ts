import { surface } from "@sanguine.build/client/editor";

import { bindTools, button, element, label, paper } from "./drawing/controls.ts";
import { type BoardCallbacks, join } from "./drawing/shared.ts";

const notice = element<HTMLElement>(".notice:has(#loading)");
const status = label("save");
const options = label("options");
const help = element<HTMLDialogElement>("dialog");

function board(callbacks: BoardCallbacks) {
  const example = element<SVGSVGElement>("#example");

  const view = surface(
    paper,
    {
      ...callbacks,
      select: () => {},
      zoom: (percent) => {
        button("fit").textContent = `${percent}%`;
      },
    },
    example,
  );

  const origin = document.createElementNS("http://www.w3.org/2000/svg", "g");
  origin.id = "origin";
  origin.setAttribute("pointer-events", "none");
  origin.setAttribute("fill", "none");
  origin.setAttribute("stroke-linecap", "round");
  origin.setAttribute("stroke-linejoin", "round");
  origin.append(...example.children);
  paper.prepend(origin);
  example.setAttribute("aria-hidden", "true");
  label("fallback").after(example);
  bindTools(view);
  button("in").onclick = () => view.zoom(1.2);
  button("out").onclick = () => view.zoom(1 / 1.2);
  button("fit").onclick = () => {
    view.fit();
    options.hidePopover();
  };

  return view;
}

export async function startCanvas() {
  button("about").onclick = () => {
    options.hidePopover();
    help.showModal();
  };

  notice.hidden = true;
  status.textContent = "Opening…";

  try {
    await join(board);
    label("fallback").hidden = true;
  } catch (error) {
    label("studio").hidden = true;
    status.textContent = "Unavailable";
    label("loading").textContent = Error.isError(error)
      ? error.message
      : "Couldn’t open this drawing.";
    button("retry").onclick = () => void startCanvas();
    notice.hidden = false;
  }
}
