const ended = (request: IDBOpenDBRequest): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(new Error("the device does not answer", { cause: request.error }));
    });
  });

/** The browser gives no storage from now on. */
export function refuseDevice(): void {
  indexedDB.open = () => {
    throw new DOMException("the state wants no storage", "SecurityError");
  };
}

/** The browser takes one more record, the next change, and nothing after it. */
export function fillDevice(): void {
  const { prototype } = IDBObjectStore;
  const usual: unknown = Object.getOwnPropertyDescriptor(prototype, "put")?.value;
  let taken = 0;

  const full = new DOMException("the state wants a full device", "QuotaExceededError");

  const refuse = () => {
    throw full;
  };

  Object.defineProperty(prototype, "put", {
    get: () => {
      taken += 1;

      return taken > 1 ? refuse : usual;
    },
  });
}

/** Throws away what earlier visits of this state left. A tab that is still open keeps its own. */
export async function forgetVisits(state: string): Promise<void> {
  for (const { name = "" } of await indexedDB.databases()) {
    if (name.startsWith(`sanguine ${state} `)) {
      indexedDB.deleteDatabase(name);
    }
  }
}

/** Leaves the record of a closed tab that had a version to come. */
export async function leaveUnreadable(id: string): Promise<void> {
  const request = indexedDB.open(`sanguine ${id}`, 1);

  request.addEventListener("upgradeneeded", () => {
    request.result
      .createObjectStore("tabs")
      .put({ person: "you", from: "a newer version" }, "a closed tab");
  });

  (await ended(request)).close();
}
