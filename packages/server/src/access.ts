import type { IncomingMessage } from "node:http";

type Asked = Pick<IncomingMessage, "headers" | "url">;

export interface Access {
  /**
   * Whether the browser asked for this computer by its own name. A site can let its name point to
   * 127.0.0.1, and then its pages could read everything here. A request that names a whole address
   * instead of a path is meant for a proxy, and its `Host` says nothing.
   */
  readonly isForUs: (request: Asked) => boolean;
  /** Whether a page of this server asks. A request without `Origin` does not come from one. */
  readonly isFromOurPage: (request: Asked) => boolean;
}

/** There is no login, so only a browser on this computer may come in, and only from our own page. */
export function openAccess(port: number): Access {
  const ours = ["localhost", "127.0.0.1", "[::1]"].map((name) => new URL(`http://${name}:${port}`));
  const [hosts, origins] = [ours.map(({ host }) => host), ours.map(({ origin }) => origin)];

  const isForUs = ({ url, headers: { host } }: Asked): boolean =>
    url?.startsWith("/") === true && host !== undefined && hosts.includes(host.toLowerCase());

  return {
    isForUs,
    isFromOurPage: (request) =>
      isForUs(request) &&
      request.headers.origin !== undefined &&
      origins.includes(request.headers.origin),
  };
}
