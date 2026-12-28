import { LiveCanvas, useAgentRuns, useCanvas, useNodes, useSaveState } from "@sanguine.build/react";
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { parse } from "valibot";

import { Bar } from "../../../examples/main-demo/page/Bar.tsx";
import { KeepInput } from "../../../examples/main-demo/page/problems.tsx";
import { TaskCard } from "../../../examples/main-demo/page/TaskCard.tsx";
import { Unsaved } from "../../../examples/main-demo/page/Unsaved.tsx";
import { Plan, Task } from "../../../examples/main-demo/plan.ts";
import "../../../examples/main-demo/page/style.css";
import { List, listPath, type Setup, shownPath, wirePath } from "../src/shape.ts";
import { blockDevice, fillDevice, forgetVisits, leaveBehind, refuseDevice } from "./device.ts";

const views = { task: TaskCard };
const floodCards = 40;
const floodLetters = 16_000;

type Asked = NonNullable<Setup["change"]>;

function Change({ change, changesOnce, device }: Setup) {
  const plan = useCanvas(Plan);
  const { why } = useSaveState();
  const [first] = useNodes(Task);
  const [run] = useAgentRuns(Plan);
  const isMade = useRef(false);

  const isPossible =
    change === "undo" ? run?.canUndo === true : change !== "stop" || run?.canStop === true;

  const isDue = first !== undefined && why === changesOnce && isPossible;

  useEffect(() => {
    if (change === undefined || !isDue || isMade.current) {
      return;
    }

    isMade.current = true;

    if (device === "full" || device === "tiny") {
      fillDevice(device === "full" ? 1 : 0);
    }

    const isReady = device === "blocked" ? blockDevice(String(chosen)) : Promise.resolve();

    const make: Record<Asked, () => Promise<object> | undefined> = {
      move: () => plan.edit(Task.update(first, { week: 20 })),
      wrong: () => plan.edit(Task.update(first, { week: 99 })),
      flood: () =>
        plan.edit(
          Array.from({ length: floodCards }, (_, index) =>
            Task.create(
              { title: "A long title. ".padEnd(floodLetters, "x"), week: 10 },
              { x: 210 * index, y: 100 },
            ),
          ),
        ),
      stop: () => run?.stop(),
      undo: () => run?.undo(),
    };

    isReady.then(() => make[change]()).catch(reportError);
  }, [change, device, first, isDue, plan, run]);

  return null;
}

function Tell({ visit }: { visit: string }) {
  useEffect(() => {
    fetch(`${shownPath}${encodeURIComponent(visit)}`, { method: "POST" }).catch(reportError);
  }, [visit]);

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

function Hand({ hand }: Setup) {
  const isThere = useNodes(Task).length > 0;

  useEffect(() => {
    if (hand === "title" && isThere) {
      document.querySelector<HTMLInputElement>("article input")?.focus();
    }
  }, [hand, isThere]);

  return null;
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
    <Tell visit={visit} />
    <Change {...setup} />
    <Hand {...setup} />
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
} else if (one?.setup.closedTab !== undefined) {
  await leaveBehind(visit, one.setup.closedTab);
}

createRoot(root).render(
  one === undefined ? (
    <All list={list} />
  ) : (
    <KeepInput>
      <One {...one} visit={visit} />
    </KeepInput>
  ),
);
