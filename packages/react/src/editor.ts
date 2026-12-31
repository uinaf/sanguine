import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Mark } from "@sanguine.build/client/editor";
import type { ReactNode } from "react";
import { createElement, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { CanvasEditor, type CanvasEditorProps, type EditorViews } from "./editor/canvas.ts";
import { Frame, type Look } from "./editor/frame.ts";
import { newLocalDrawing } from "./editor/local.ts";
import { type Room, RoomEditor } from "./editor/room.ts";

export type { Box, Color, Item, Mark, Point, Tool } from "@sanguine.build/client/editor";

export type { EditorViews };

export { type EditorView, Place, type PlaceProps, useEditor } from "./editor/place.ts";

export type { Room } from "./editor/room.ts";

export type NoCanvasEditorProps = Look & {
  readonly canvas?: undefined;
  readonly views?: undefined;
  /** Draws together with everybody in this room. Without it, the drawing stays in this page. */
  readonly room?: Room | undefined;
  /** What a drawing without a room begins with. */
  readonly defaultMarks?: ReadonlyArray<Mark>;
  /** Hears each change of a drawing without a room, so your app can keep it. */
  readonly onMarksChange?: (marks: ReadonlyArray<Mark>) => void;
  /** Hears what a developer should see. Without it, the console of the browser. */
  readonly report?: (problem: Error) => void;
};

export type EditorProps<C extends AnyCanvas | undefined = undefined> = C extends AnyCanvas
  ? CanvasEditorProps<C>
  : NoCanvasEditorProps;

type LocalProps = Look & Pick<NoCanvasEditorProps, "defaultMarks" | "onMarksChange">;

function LocalEditor({ defaultMarks = [], onMarksChange, ...look }: LocalProps): ReactNode {
  const [drawing] = useState(() => newLocalDrawing(defaultMarks));
  const marks = useSyncExternalStore(drawing.subscribe, drawing.marks, drawing.marks);

  const changed = useEffectEvent(() => onMarksChange?.(drawing.marks()));

  useEffect(() => drawing.subscribe(() => changed()), [drawing]);

  return createElement(Frame, {
    ...look,
    ...{ marks, save: drawing.save, saveAll: drawing.saveAll, addAll: drawing.addAll },
    history: {
      ...{ canUndo: drawing.canUndo(), canRedo: drawing.canRedo() },
      ...{ undo: drawing.undo, redo: drawing.redo },
    },
  });
}

const toConsole = (problem: Error): void => {
  reportError(problem);
};

function isCanvasProps<C extends AnyCanvas>(
  props: CanvasEditorProps<C> | NoCanvasEditorProps,
): props is CanvasEditorProps<C> {
  return props.canvas !== undefined;
}

/** A whole editor for drawings. It fills the element around it, so give that one a height. */
export function Editor<C extends AnyCanvas = AnyCanvas>(
  props: CanvasEditorProps<C> | NoCanvasEditorProps,
): ReactNode {
  if (isCanvasProps(props)) {
    return createElement(CanvasEditor, props);
  }

  const { room, defaultMarks, onMarksChange, report = toConsole, ...look } = props;

  return room === undefined
    ? createElement(LocalEditor, {
        ...look,
        ...(defaultMarks === undefined ? null : { defaultMarks }),
        ...(onMarksChange === undefined ? null : { onMarksChange }),
      })
    : createElement(RoomEditor, { ...look, room, report });
}
