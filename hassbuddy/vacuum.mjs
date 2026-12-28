export function vacuumMap(load) {
  let cached, pending, retryAt = 0;
  return async (state, selected, fresh = false) => {
    if (!state || state === "unavailable" || state === "unknown") {
      cached = pending = undefined;
      retryAt = 0;
      return;
    }
    if (!selected || ["unknown", "unavailable"].includes(selected)) return;
    if (!fresh && cached?.name.trim() === selected) return cached;
    if (!fresh && Date.now() < retryAt) return;

    // Share concurrent dashboard reads. Cleaning always checks the live map.
    const request = fresh ? load() : pending ?? load();
    pending = request;
    const maps = await request;
    const map = maps?.find((item) => item.name?.trim() === selected);
    if (pending === request) {
      pending = undefined;
      cached = map?.flag != null && Object.keys(map.rooms || {}).length
        ? map
        : undefined;
      retryAt = cached ? 0 : Date.now() + 15000;
    }
    return map;
  };
}
