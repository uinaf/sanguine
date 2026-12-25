import type { PagePicture } from "@sanguine.build/client/page";

type Seen = Pick<PagePicture, "list" | "tooOld">;

const isAllKept = ({ list }: Seen): boolean =>
  !list.some(
    (item) =>
      (item.state === "waiting" && item.step === "keeping") ||
      (item.state === "refused" && item.reason === "not kept"),
  );

export const canReload = (picture: Seen): boolean =>
  picture.tooOld === "page" && isAllKept(picture);

export function versionIn(picture: Seen): string {
  if (picture.tooOld === "server") {
    return ". The server is older than this page. The page tries again";
  }

  return canReload(picture)
    ? ". This page is too old. Reload it to go on"
    : ". This page is too old. Do not reload it yet";
}

export const unreadable =
  "A closed tab has changes that this page cannot read. They stay on this device";

/** Why the page did not open, by the name of the error. */
export function sayProblem(name: string): string {
  switch (name) {
    case "DeviceUnavailable":
      return "The browser does not let this page keep your work";
    case "KeptUnreadable":
      return "This page cannot read changes that this device keeps. They stay on the device";
    default:
      return "This page cannot start";
  }
}
