import { type Core, CoreTrapped, settledIn } from "@sanguine.build/core";

import { decodeCoreInput } from "../../core/gen/core.ts";
import { ask, openTab } from "./harness.ts";

export const press = (
  port: number,
  name: string,
  origin: string | null = `http://localhost:${port}`,
) =>
  ask({
    ...{ port, method: "POST", path: `/sanguine/agents/${encodeURIComponent(name)}` },
    ...(origin === null ? null : { origin }),
  });

export type Tab = Awaited<ReturnType<typeof openTab>>;

export const fieldsOf = (tab: Tab, name: string) =>
  [...tab.picture().objects.values()].flatMap(({ fields }) =>
    fields.filter((field) => field.name === name),
  );

export const weeks = (tab: Tab): Array<number> =>
  fieldsOf(tab, "week").flatMap(({ value: { kind } }) =>
    kind.case === "whole" ? [kind.value] : [],
  );

export const agentTab = (port: number) => openTab(port, "weeks");

export const moved = (tab: Tab): number => weeks(tab).filter((week) => week === 2).length;

export const stopsAtSecond =
  (isPlanted: () => boolean) =>
  (core: Core): Core => ({
    ...core,
    step: (bytes) => {
      const input = decodeCoreInput(bytes);

      if (isPlanted() && input.ok && input.value.kind.case === "load") {
        const { entries } = input.value.kind.value;

        if (entries.some((entry) => settledIn(entry)?.number === 2)) {
          throw new CoreTrapped("planted");
        }
      }

      return core.step(bytes);
    },
  });
