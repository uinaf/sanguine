export async function enableOffline() {
  if (!import.meta.env.PROD || location.href !== `${location.origin}/`) {
    return;
  }
  try {
    const registration = await navigator.serviceWorker?.register("/offline.js", {
      updateViaCache: "none",
    });
    registration?.active?.postMessage("check-private-cache");
  } catch {
    // The browser may allow IndexedDB but block service workers.
  }
}
