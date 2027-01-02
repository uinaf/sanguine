/** The name under which the owner changes the drawing. No visitor has it. */
export const owner = "owner";

export const escaped = (text: string): string =>
  text.replaceAll(/[&<>"']/gu, (one) => `&#${one.codePointAt(0)};`);

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const style =
  "body{font:16px/1.5 system-ui;max-width:36rem;margin:2rem auto;padding:0 1rem}li{margin:1rem 0}button{font:inherit;padding:.5rem 1rem}svg{display:block;width:100%;max-height:70vh;background:#111;margin:1rem 0}path{fill:none;stroke-linecap:round;stroke-linejoin:round}.hit{stroke:transparent;pointer-events:stroke}";

/** A page for the owner. It has no script. */
export const ownerHtml = (title: string, body: string, status = 200): Response =>
  new Response(
    `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${style}</style><h1>${title}</h1>${body}</html>`,
    { status, headers },
  );

export const button = (action: string, name: string, value: string, text: string): string =>
  `<form method="post" action="/owner/${action}"><input type="hidden" name="${name}" value="${escaped(value)}"><button>${text}</button></form>`;
