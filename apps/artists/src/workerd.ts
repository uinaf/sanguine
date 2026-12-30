import { Plugin } from "@opencode/plugin";
import { OpenCodeWorkerd } from "@opencode/sdk/workerd";
import { is } from "valibot";

import { ToolInput } from "./ink.ts";
import { drawingSteps } from "./limits.ts";
import { openTurn, tools, valid, type Grant, type Room, type Transport } from "./turn.ts";

export type ArtistStorage = OpenCodeWorkerd.CreateOptions["storage"];

type Options = {
  storage: ArtistStorage;
  room: Room;
  system: string;
  provider: { baseURL: string; model: string; apiKey?: string; send: Transport };
  blocked?: (request: Request, status: number) => void;
  called?: (name: string) => void;
};

export async function openWorkerdArtist(options: Options) {
  const { provider, room, storage, system } = options;
  const endpoint = `${provider.baseURL}/chat/completions`;
  let current: ReturnType<typeof openTurn> | undefined;
  let busy = false;

  const plugin = Plugin.define({
    id: "canvas",
    async setup(ctx) {
      await ctx.tool.transform((offered) => {
        for (const tool of offered.list()) {
          offered.remove(tool.id);
        }

        for (const [name, { description, properties }] of Object.entries(tools)) {
          offered.add({
            name,
            description,
            input: {
              type: "object",
              properties,
              required: Object.keys(properties),
              additionalProperties: false,
            },
            options: { codemode: false },
            async execute(input, context) {
              const turn = current;

              if (!turn || !is(ToolInput, input)) {
                return { content: "disabled" };
              }

              options.called?.(name);

              return { content: await turn.execute(name, input, context) };
            },
          });
        }
      });
    },
  });

  const host = await OpenCodeWorkerd.create({
    storage,
    plugins: [plugin],
    config: {
      default_agent: "artist",
      model: `canvas/${provider.model}`,
      agents: {
        artist: {
          steps: drawingSteps,
          system,
          permissions: [
            { action: "*", resource: "*", effect: "deny" },
            ...Object.keys(tools).map((action) => ({
              action,
              resource: "*",
              effect: "allow" as const,
            })),
          ],
        },
      },
      providers: {
        canvas: {
          package: "@opencode/ai/providers/openai-compatible",
          settings: {
            baseURL: provider.baseURL,
            ...(provider.apiKey && { apiKey: provider.apiKey }),
          },
          models: { [provider.model]: { capabilities: { tools: true } } },
        },
      },
    },
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);

      const response = await current?.completion(request);

      if (response) {
        return response;
      }

      const denied = new Response(null, { status: 403 });
      options.blocked?.(request, denied.status);

      return denied;
    },
  });

  return {
    wait: (sessionID: string) => host.sessions.wait({ sessionID }),
    async run(grant: Grant, text: string, created?: (sessionID: string) => Promise<void>) {
      if (busy || !valid(grant)) {
        return false;
      }

      busy = true;

      try {
        const { id: sessionID } = await host.sessions.create({
          location: { directory: "/" },
          title: "Drawing",
        });

        await created?.(sessionID);

        if (!valid(grant)) {
          return false;
        }

        const expired = new AbortController();
        const signal = AbortSignal.any([grant.signal, expired.signal]);
        const timer = setTimeout(() => expired.abort(), grant.expiresAt - Date.now());
        const turn = openTurn({ ...grant, sessionID, signal }, room, endpoint, provider.send);
        current = turn;

        const stop = () => {
          turn.close();
          void host.sessions.interrupt({ sessionID, resume: false }).catch(() => {});
        };

        signal.addEventListener("abort", stop, { once: true });

        try {
          await host.sessions.prompt({ sessionID, text });
          await host.sessions.wait({ sessionID });

          return turn.finished();
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          turn.close();
          current = undefined;
        }
      } finally {
        busy = false;
      }
    },
  };
}
