export async function enableOffline() {
  if (!import.meta.env.PROD || location.href.split("#", 1)[0] !== `${location.origin}/`) {
    return;
  }

  try {
    const registration = await navigator.serviceWorker?.register("/offline.js", {
      updateViaCache: "none",
    });

    registration?.active?.postMessage("check-private-cache");
  } catch {}
}
