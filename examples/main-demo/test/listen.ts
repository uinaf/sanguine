declare global {
  var sayAloud: (words: string) => Promise<void>;
}

/**
 * Runs in the page and gives each text that a screen reader should say by itself, by the rules for
 * `aria-live`: what is new in a live region, and an alert that appears. No real one has a part in it.
 */
export function listenToThePage(): void {
  const live = "[aria-live], [role=status], [role=alert]";
  const off = "[aria-live=off]";
  const alert = "[role=alert]";

  const isLoud = (node: Node): boolean => {
    const region = node.parentElement?.closest(live);

    return region !== null && region !== undefined && !region.matches(off);
  };

  const isQuiet = (node: Node): boolean =>
    [...(node.parentElement?.children ?? [])].some((child) => child === node && child.matches(off));

  const isAlert = (node: Node): boolean =>
    [...(node.parentElement?.children ?? [])].some(
      (child) => child === node && child.matches(alert),
    );

  new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) {
      const news = type === "characterData" ? [target] : [...addedNodes];

      for (const node of news) {
        if (!isQuiet(node) && (isLoud(node) || isAlert(node))) {
          const heard = document.createElement("p");

          heard.append(node.cloneNode(true));
          heard.querySelectorAll(off).forEach((quiet) => {
            quiet.remove();
          });
          sayAloud(heard.textContent).catch(reportError);
        }
      }
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
}
