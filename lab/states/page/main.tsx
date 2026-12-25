import { LiveCanvas, useCanvas, useNodes, useSaveState } from "@sanguine.build/react";
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { parse } from "valibot";

import { Bar } from "../../../examples/main-demo/page/Bar.tsx";
import { TaskCard } from "../../../examples/main-demo/page/TaskCard.tsx";
import { Unsaved } from "../../../examples/main-demo/page/Unsaved.tsx";
import { Plan, Task } from "../../../examples/main-demo/plan.ts";
import "../../../examples/main-demo/page/style.css";
import { List, listPath, type Setup, wirePath } from "../src/shape.ts";
import { fillDevice, forgetVisits, leaveUnreadable, refuseDevice } from "./device.ts";

const views = { task: TaskCard };
const floodCards = 40;
const floodLetters = 16_000;

function Change({ change, changesOnce, device }: Setup) {
  const plan = useCanvas(Plan);
  const { why } = useSaveState();
  const [first] = useNodes(Task);
  const isMade = useRef(false);
  const isDue = change !== undefined && first !== undefined && why === changesOnce;

  useEffect(() => {
    if (!isDue || isMade.current) {
      return;
    }

    isMade.current = true;

    if (device === "full") {
      fillDevice();
    }

    plan
      .edit(
        change === "move"
          ? Task.update(first, { week: 20 })
          : Array.from({ length: floodCards }, (_, index) =>
              Task.create(
                { title: "A long title. ".padEnd(floodLetters, "x"), week: 10 },
                { x: 210 * index, y: 100 },
              ),
            ),
      )
      .catch(reportError);
  }, [change, device, first, isDue, plan]);

  return null;
}

function newBackend(passes: NonNullable<Setup["passes"]>): () => Promise<string | null> {
  let isFirst = passes.startsWith("once");

  return async () => {
    if (isFirst) {
      isFirst = false;

      return "a pass of the state page";
    }

    if (passes.endsWith("no access")) {
      return null;
    }

    throw new Error("the backend of this state is away");
  };
}

type One = List[number];

const One = ({ name, setup, visit }: One & { visit: string }) => (
  <LiveCanvas
    canvas={Plan}
    views={views}
    id={visit}
    url={`${wirePath}${name}/${encodeURIComponent(visit)}`}
    {...(setup.passes !== undefined && { getPass: newBackend(setup.passes) })}
    {...(setup.isWithoutCore === "yes" && { coreUrl: "/states/no-core.wasm" })}
  >
    <Unsaved />
    <Bar />
    <Change {...setup} />
  </LiveCanvas>
);

const All = ({ list }: { list: List }) =>
  [...Map.groupBy(list, ({ group }) => group)].map(([group, rows]) => (
    <section key={group}>
      <h1>{group}</h1>
      {rows.map(({ name, proof }) => (
        <figure key={name}>
          <figcaption>
            <a href={`?state=${name}`}>{name}</a>. {proof}
          </figcaption>
          <iframe title={name} src={`?state=${name}`} loading="lazy" width="800" height="260" />
        </figure>
      ))}
    </section>
  ));

const root = document.querySelector("#root");

if (root === null) {
  throw new Error("index.html has no element with the id root");
}

const list = parse(List, await (await fetch(listPath)).json());
const chosen = new URLSearchParams(location.search).get("state");
const one = list.find(({ name }) => name === chosen);

const visit = `${chosen} ${crypto.randomUUID()}`;

if (one !== undefined) {
  await forgetVisits(one.name);
}

if (one?.setup.device === "refuses") {
  refuseDevice();
} else if (one?.setup.device === "unreadable") {
  await leaveUnreadable(visit);
}

createRoot(root).render(one === undefined ? <All list={list} /> : <One {...one} visit={visit} />);
