import {
  LiveCanvas,
  type NodeProps,
  useAgentRuns,
  useAgents,
  useCanvas,
  useNodes,
} from "@sanguine.build/react";
import { createContext, useContext, useState } from "react";
import { createRoot } from "react-dom/client";

import { Banner, faces, Festival, inks, Show, variants } from "../design.ts";
import { Bar } from "./Bar.tsx";
import { KeepInput, useTitle, useWatchEdit } from "./problems.tsx";
import { Unsaved } from "./Unsaved.tsx";

const Selection = createContext({ selected: "", select: (_id: string) => {} });

function Masthead({ node }: NodeProps<typeof Banner>) {
  const { selected, select } = useContext(Selection);

  return (
    <button
      type="button"
      className={`banner ${node.ink} ${node.face}`}
      aria-label={node.title}
      aria-pressed={!selected || selected === node.id}
      onClick={() => select(node.id)}
    >
      <span>August 16 · North Pier</span>
      <strong>{node.title}</strong>
      <span>Live by the water</span>
    </button>
  );
}

function SetRow({ node }: NodeProps<typeof Show>) {
  const [theme] = useNodes(Banner);
  const { selected, select } = useContext(Selection);

  return (
    <button
      type="button"
      className={`set ${theme?.ink} ${theme?.face} ${node.variant}`}
      aria-label={node.title}
      aria-pressed={selected === node.id}
      onClick={() => select(node.id)}
    >
      <span>{node.y === 240 ? "18:00" : "20:00"}</span>
      <strong>{node.title}</strong>
    </button>
  );
}

function Options<T extends string>({
  label,
  items,
  value,
  choose,
}: {
  label: string;
  items: ReadonlyArray<T>;
  value: T;
  choose: (item: T) => void;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      {items.map((item) => (
        <button
          type="button"
          key={item}
          aria-pressed={item === value}
          onClick={() => {
            if (item !== value) {
              choose(item);
            }
          }}
        >
          {item}
        </button>
      ))}
    </fieldset>
  );
}

type SetNode = NodeProps<typeof Show>["node"];

type HeaderNode = NodeProps<typeof Banner>["node"];

function ComponentEditor({
  node,
  other,
}: {
  node: SetNode | HeaderNode;
  other: SetNode | undefined;
}) {
  const page = useCanvas(Festival);
  const watch = useWatchEdit();

  const title = useTitle(node.title, (value) =>
    page.edit(
      node.type === "show"
        ? Show.update(node, { title: value })
        : Banner.update(node, { title: value }),
    ),
  );

  return (
    <section>
      <h2>{node.type === "show" ? "Set" : "Banner"}</h2>
      <label>
        {node.type === "show" ? "Artist" : "Festival name"}
        <input
          value={title.value}
          maxLength={24}
          onChange={(event) => title.change(event.target.value)}
          onBlur={() => title.save()}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }

            if (event.key === "Enter") {
              title.save(true);
            }

            if (event.key === "Escape") {
              title.change(null);
            }
          }}
        />
      </label>
      {title.needsRetry && <p>Unsaved name. Press Enter to retry or Escape to discard.</p>}
      {node.type === "show" && (
        <>
          <Options
            label="Variant"
            items={variants}
            value={node.variant}
            choose={(variant) => watch(page.edit(Show.update(node, { variant })))}
          />
          {other && (
            <button
              type="button"
              onClick={() =>
                watch(page.edit([Show.move(node, { y: other.y }), Show.move(other, { y: node.y })]))
              }
            >
              Swap sets
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Agent() {
  const agents = useAgents();
  const runs = useAgentRuns(Festival);
  const [problem, setProblem] = useState<string | null>(null);
  const watch = useWatchEdit();

  return (
    <section>
      <h2>Stylist</h2>
      {agents.map(({ name, task, start, canStart }) => (
        <button
          key={name}
          type="button"
          aria-disabled={!canStart}
          onClick={() => {
            if (canStart) {
              start().then(setProblem, reportError);
            }
          }}
        >
          {task}
        </button>
      ))}
      {problem && <p role="alert">{problem}</p>}
      <ol aria-live="polite">
        {runs.map((run) => (
          <li key={run.number}>
            {run.agent} for {run.person}:{" "}
            {run.state.case === "ended"
              ? run.state.reason
              : run.state.case === "open"
                ? "not finished"
                : "undone"}
            {run.canStop && (
              <button
                type="button"
                aria-label={`Stop run ${run.number}`}
                onClick={() => watch(run.stop())}
              >
                Stop
              </button>
            )}
            {run.canUndo && (
              <button
                type="button"
                aria-label={`Undo run ${run.number}`}
                onClick={() => watch(run.undo())}
              >
                Undo
              </button>
            )}
            {run.state.case === "undone" && run.state.kept.length > 0 && (
              <p>Later changes kept: {run.state.kept.length}</p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Inspector() {
  const page = useCanvas(Festival);
  const [banner] = useNodes(Banner);
  const shows = useNodes(Show);
  const { selected } = useContext(Selection);
  const watch = useWatchEdit();

  if (!banner) {
    return null;
  }

  const node = shows.find((show) => show.id === selected) ?? banner;

  return (
    <aside>
      <section>
        {[banner, ...shows].map((component) => (
          <div key={component.id} hidden={component.id !== node.id}>
            <ComponentEditor
              node={component}
              other={shows.find((show) => show.id !== component.id)}
            />
          </div>
        ))}
      </section>
      <section>
        <h2>Page tokens</h2>
        <Options
          label="Ink"
          items={inks}
          value={banner.ink}
          choose={(ink) => watch(page.edit(Banner.update(banner, { ink })))}
        />
        <Options
          label="Typeface"
          items={faces}
          value={banner.face}
          choose={(face) => watch(page.edit(Banner.update(banner, { face })))}
        />
      </section>
      <Agent />
    </aside>
  );
}

const views = { banner: Masthead, show: SetRow };

function Editor() {
  const [selected, select] = useState("");

  return (
    <Selection value={{ selected, select }}>
      <KeepInput>
        <LiveCanvas canvas={Festival} views={views}>
          <Bar />
          <Unsaved />
          <Inspector />
        </LiveCanvas>
      </KeepInput>
    </Selection>
  );
}

const root = document.querySelector("#root");

if (!root) {
  throw new Error("Missing editor root");
}

createRoot(root).render(<Editor />);
