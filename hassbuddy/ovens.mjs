const names = new Map([
  ["water_heater.dairy_oven", "Dairy oven"],
  ["water_heater.fleishig_oven", "Fleishig oven"],
]);
const supported = new Set([
  "Bake",
  "Warm",
  "Conv. Multi-Bake",
  "Air Fry",
  "Convection Roast",
]);
export function discoverOvens(entities) {
  const result = new Map();
  for (const e of entities) {
    if (
      !names.has(e.entity_id) ||
      e.platform !== "ge_home" ||
      !e.device_id ||
      e.disabled_by ||
      e.hidden_by
    )
      continue;
    const stem = e.entity_id.split(".")[1];
    const siblings = entities.filter(
      (x) =>
        x.platform === "ge_home" &&
        x.device_id === e.device_id &&
        !x.disabled_by,
    );
    const find = (s) => siblings.find((x) => x.entity_id === s)?.entity_id;
    result.set(e.entity_id, {
      remote: find("binary_sensor." + stem + "_remote_enabled"),
      sabbath: find("switch." + stem + "_sabbath_mode"),
      cooktop: find("binary_sensor." + stem + "_cooktop_status"),
      lock: siblings.find((x) => x.entity_id.endsWith("_control_lock"))
        ?.entity_id,
      timer: find("sensor." + stem + "_kitchen_timer"),
    });
  }
  return result;
}
export function ovenInfo(id, refs, states) {
  const st = states.get(id),
    a = st.attributes;
  const value = (k) => states.get(refs[k])?.state;
  const mode = a.operation_mode;
  const modes = (a.operation_list || []).filter((m) => supported.has(m));
  const online =
    !["unavailable", "unknown"].includes(st.state) &&
    typeof mode === "string" &&
    !["unknown", "unavailable", ""].includes(mode);
  const remote = value("remote") === "on";
  const locked = !!refs.lock && value("lock") !== "off";
  const sabbath = value("sabbath") !== "off";
  const timer = states.get(refs.timer);
  const canStop =
    online &&
    remote &&
    a.operation_list?.includes("off") &&
    !!(a.supported_features & 2);
  const min = Math.max(170, a.min_temp),
    max = Math.min(550, a.max_temp);
  const reason = !online
    ? "Oven unavailable"
    : !remote
      ? "Remote control is off"
      : locked
        ? "Control lock · Check the oven panel"
        : sabbath
          ? "Check Sabbath mode at the oven"
          : (mode !== "off" && !modes.includes(mode)) ||
              !canStop ||
              !(a.supported_features & 1) ||
              a.temperature_unit !== "°F" ||
              !(min <= max)
            ? "Remote heating unavailable"
            : "";
  return {
    name: names.get(id),
    mode: online ? mode : null,
    modes,
    reason,
    canStop,
    current: online ? a.current_temperature : null,
    target: online ? a.temperature : null,
    display: online ? a.display_state : null,
    min,
    max,
    cooktop: refs.cooktop ? value("cooktop") || "unknown" : null,
    timer:
      timer?.attributes.unit_of_measurement === "s" &&
      Number.isFinite(Number(timer.state))
        ? Number(timer.state)
        : null,
  };
}
export function ovenCommand(d, req, screen, refs) {
  const { id, action, mode, temp, minutes } = req;
  if (
    screen !== "family" ||
    !refs ||
    !names.has(id) ||
    d?.id !== id ||
    req.confirmed !== true
  )
    throw Error("Invalid oven request");
  const call = (domain, service, service_data, entity_id = id) => ({
    type: "call_service",
    domain,
    service,
    target: { entity_id },
    service_data,
  });
  if (action === "timer" || action === "clear") {
    if (!refs.timer || d.timer === null || !d.mode || d.reason)
      throw Error("Timer unavailable");
    if (
      action === "timer" &&
      (!Number.isInteger(minutes) || minutes < 1 || minutes > 360)
    )
      throw Error("Invalid duration");
    return call(
      "ge_home",
      action === "timer" ? "set_timer" : "clear_timer",
      action === "timer" ? { duration: minutes } : {},
      refs.timer,
    );
  }
  if (action === "stop" && d.canStop)
    return call("water_heater", "set_operation_mode", {
      operation_mode: "off",
    });
  if (
    action !== "heat" ||
    d.reason ||
    !d.modes.includes(mode) ||
    !supported.has(mode) ||
    d.mode !== req.previous ||
    !Number.isInteger(temp) ||
    temp < d.min ||
    temp > d.max
  )
    throw Error("Check oven state");
  // GE's temperature action starts Bake from off, or keeps the current mode.
  if (
    mode !== "Warm" &&
    (mode === d.mode || (d.mode === "off" && mode === "Bake"))
  )
    return call("water_heater", "set_temperature", { temperature: temp });
  // The GE mode action uses its own retained setpoint. Never send two start commands.
  if (d.mode !== "off" || temp !== (mode === "Warm" ? 170 : d.target || 350))
    throw Error("Oven setpoint changed");
  return call("water_heater", "set_operation_mode", { operation_mode: mode });
}
