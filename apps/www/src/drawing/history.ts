import type { OpenDrawing } from "@sanguine.build/client/drawing";
import type { Mark } from "@sanguine.build/client/editor";
import { button } from "./controls.ts";

type Change = Pick<Mark, "id" | "ink">;

type Step = ReadonlyArray<Change & { readonly expected: string }>;

export function historyFor(room: OpenDrawing, watch: (saving: Promise<void>) => void) {
  const past: Array<Step> = [];
  const future: Array<Step> = [];
  const undo = button("undo");
  const redo = button("redo");

  function render() {
    const enabled = room.state().canEdit;
    undo.disabled = !enabled || !past.length;
    redo.disabled = !enabled || !future.length;
  }

  function remember(step: Step) {
    if (step.length) {
      past.push(step);

      if (past.length > 100) {
        past.shift();
      }

      future.length = 0;
      render();
    }
  }

  function apply(from: Array<Step>, to: Array<Step>) {
    const { you, canEdit } = room.state();

    if (!canEdit || !you) {
      return;
    }

    const marks = new Map(room.marks().map((mark) => [mark.id, mark]));

    while (from.length) {
      const step = from.pop()?.filter(({ id, expected }) => {
        const mark = marks.get(id);

        return mark?.writer === you && mark.ink === expected;
      });

      if (step?.length) {
        const reverse = step.map(({ id, ink, expected }) => ({ id, ink: expected, expected: ink }));
        const at = from.length;
        to.push(reverse);
        watch(
          room.saveAll(step).catch((error: unknown) => {
            const index = to.indexOf(reverse);

            if (index !== -1) {
              to.splice(index, 1);
              from.splice(at, 0, step);
              render();
            }

            throw error;
          }),
        );
        break;
      }
    }

    render();
  }

  undo.onclick = () => apply(past, future);
  redo.onclick = () => apply(future, past);
  window.addEventListener("keydown", (event) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      !(event.metaKey || event.ctrlKey) ||
      event.key.toLowerCase() !== "z" ||
      document.querySelector("dialog[open]") ||
      document.activeElement?.closest("input, textarea, [contenteditable]")
    ) {
      return;
    }

    event.preventDefault();
    (event.shiftKey ? redo : undo).click();
  });

  function saveAll(changes: ReadonlyArray<Change>) {
    const before = new Map(room.marks().map(({ id, ink }) => [id, ink]));
    watch(room.saveAll(changes));
    remember(
      changes.flatMap(({ id, ink: expected }) => {
        const ink = before.get(id);

        return ink === undefined || ink === expected ? [] : [{ id, ink, expected }];
      }),
    );
  }

  return {
    render,
    saveAll,
    save(this: void, id: string | null, ink: string) {
      if (id !== null) {
        saveAll([{ id, ink }]);

        return;
      }

      const before = room.marks();
      watch(room.save(null, ink));
      const added = room.marks().at(-1);

      if (added && room.marks().length > before.length) {
        remember([{ id: added.id, ink: "", expected: added.ink }]);
      }
    },
    addAll(this: void, inks: ReadonlyArray<string>) {
      const { ids, saved } = room.addAll(inks);
      watch(saved);
      remember(ids.map((id, i) => ({ id, ink: "", expected: inks[i] ?? "" })));

      return ids;
    },
  };
}
