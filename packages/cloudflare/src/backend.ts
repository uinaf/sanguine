import type { EndAccess, EndResult, Reached } from "@sanguine.build/room";
import { literal, number, object, parse, picklist, string, variant } from "valibot";

import { addressOf, backendPaths } from "./asked.ts";
import type { ObjectNamespace } from "./platform.ts";

export const Place = object({ history: string(), position: number() });

export const Ended = variant("tag", [
  object({ tag: literal("stored"), ...Place.entries }),
  object({ tag: picklist(["not_yet", "out_here_only"]) }),
]);

/** What only the backend of the app may ask. The object believes whoever holds its binding. */
export function openBackend(canvases: ObjectNamespace) {
  const ask = async (canvas: string, path: string, init?: RequestInit): Promise<Response> => {
    const request = new Request(addressOf({ canvas }, path), init);
    const answer = await canvases.getByName(canvas).fetch(request);

    if (!answer.ok) {
      throw new Error(await answer.text());
    }

    return answer;
  };

  return {
    reached: async (canvas: string): Promise<Reached> => {
      const answer = await ask(canvas, backendPaths.reached);

      return parse(Place, await answer.json());
    },
    endAccess: async (canvas: string, request: EndAccess): Promise<EndResult> => {
      const answer = await ask(canvas, backendPaths.endAccess, {
        method: "POST",
        body: JSON.stringify({ ...request, requestId: [...request.requestId] }),
      });

      return parse(Ended, await answer.json());
    },
    erase: async (canvas: string, ids: ReadonlySet<string>): Promise<void> => {
      await ask(canvas, backendPaths.erase, { method: "POST", body: JSON.stringify([...ids]) });
    },
    hide: async (canvas: string, ids: ReadonlySet<string>): Promise<void> => {
      await ask(canvas, backendPaths.hide, { method: "POST", body: JSON.stringify([...ids]) });
    },
  };
}
