import { WebSocket } from "ws";

export async function admission(url: URL, path: string, cookie: string, origin?: string) {
  const socket = new WebSocket(new URL(path, url), {
    headers: { cookie, ...(origin && { origin }) },
  });

  const reply = Promise.withResolvers<number>();
  socket.once("unexpected-response", (_, response) => {
    response.resume();
    reply.resolve(response.statusCode ?? 0);
  });
  socket.once("open", () => {
    socket.close();
    reply.resolve(101);
  });
  socket.once("error", reply.reject);

  return reply.promise;
}
