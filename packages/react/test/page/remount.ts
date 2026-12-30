import { createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { Editor } from "../../src/editor.ts";

const reported: Array<string> = [];
const roots = new Map<string, Root>();

function show(name: string, keys: ReadonlyArray<string>, isStrict: boolean): void {
  let root = roots.get(name);

  if (root === undefined) {
    const main = document.createElement("main");

    main.id = name;
    main.style.height = "300px";
    document.body.append(main);
    root = createRoot(main);
    roots.set(name, root);
  }

  const editors = keys.map((key) =>
    createElement(Editor, {
      ...{ key, room: { id: "drawing" }, className: key },
      report: ({ message }) => reported.push(message),
    }),
  );

  root.render(isStrict ? createElement(StrictMode, null, editors) : editors);
}

function leave(name: string): void {
  roots.get(name)?.unmount();
  roots.delete(name);
  document.getElementById(name)?.remove();
}

const editors = { show, leave, reported };

export type Editors = typeof editors;

Object.assign(globalThis, { editors });
