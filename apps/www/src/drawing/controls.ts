import type { surface, Tool } from "@sanguine.build/client/editor";

export function element<T extends Element>(selector: string) {
  const node = document.querySelector<T>(selector);

  if (!node) {
    throw new Error(`Missing ${selector}`);
  }

  return node;
}

export const button = (id: string) => element<HTMLButtonElement>(`#${id}`);
export const label = (id: string) => element<HTMLElement>(`#${id}`);
export const paper = element<SVGSVGElement>("#paper");

function keepNextTap(event: TouchEvent) {
  if (event.cancelable && !document.querySelector(":popover-open")) {
    event.preventDefault();
  }
}

export function bindTools(view: ReturnType<typeof surface>) {
  const tools = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-tool]"));
  const names: Array<Tool> = ["select", "pen", "arrow", "box", "ellipse", "eraser", "hand"];
  paper.addEventListener("touchstart", keepNextTap, { passive: false });
  paper.onpointerdown = () => paper.classList.remove("keyboard");
  paper.onkeydown = () => paper.classList.add("keyboard");

  for (const control of tools) {
    const tool = names.find((name) => name === control.dataset["tool"]);

    if (!tool) {
      throw new Error("Unknown drawing tool");
    }

    if (control.ariaPressed === "true") {
      view.tool(tool);
    }

    control.onclick = (event) => {
      view.tool(tool);

      for (const other of tools) {
        other.setAttribute("aria-pressed", String(other === control));
      }

      paper.classList.toggle("keyboard", event.detail === 0);
      paper.focus();
    };
  }

  for (const color of ["red", "white"] as const) {
    if (button(color).ariaPressed === "true") {
      view.color(color);
    }

    button(color).onclick = () => {
      view.color(color);
      button("red").setAttribute("aria-pressed", String(color === "red"));
      button("white").setAttribute("aria-pressed", String(color === "white"));
      button("swatch").ariaLabel = `Ink color: ${color}`;
      label("colors").hidePopover();
      button("swatch").focus();
    };
  }
}
