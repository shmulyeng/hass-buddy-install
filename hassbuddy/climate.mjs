import { query } from "./ha.mjs";

function defaultOnMode(modes) {
  const active = modes?.filter((mode) => mode !== "off") || [];
  return active.length === 1
    ? active[0]
    : ["heat_cool", "heat", "cool"].find((mode) => active.includes(mode));
}

export async function holdDetails() {
  try {
    const [r] = await query({
      type: "call_service",
      domain: "hassbuddy_climate",
      service: "read_holds",
      service_data: {},
      return_response: true,
    });
    return r.response.holds || {};
  } catch {
    return {};
  }
}

export function climateInfo(s, platform, details) {
  const a = s.attributes;
  const range =
    Number.isFinite(a.target_temp_low) &&
    Number.isFinite(a.target_temp_high) &&
    s.state === "heat_cool";
  const eco = platform === "ecobee",
    lyric = platform === "lyric";
  const info = {
    current: a.current_temperature,
    temp: a.temperature,
    low: a.target_temp_low,
    high: a.target_temp_high,
    min: a.min_temp,
    max: a.max_temp,
    step: a.target_temp_step || 1,
    unit: a.temperature_unit,
    modes: a.hvac_modes,
    activity: a.hvac_action,
    range,
    supportsRange: Boolean(a.supported_features & 2),
    supportsTemperature: Boolean(a.supported_features & 1),
    supportsTurnOff: Boolean(a.supported_features & 128),
    supportsTurnOn: Boolean(a.supported_features & 256),
    platform,
    preset: a.preset_mode,
    gap: range ? a.target_temp_step || 1 : 0,
  };
  if (eco) {
    info.program = a.climate_mode;
    if (details && a.temperature_unit === "°F") {
      Object.assign(info, details);
      info.timed = true;
    } else if (
      ["temp", "vacation", "away_indefinitely"].includes(info.preset)
    ) {
      info.kind = info.preset === "vacation" ? "vacation" : "hold";
      info.indefinite = info.preset === "away_indefinitely";
    } else info.uncertain = true;
    info.presets = (a.preset_modes || []).filter(
      (v) => !["vacation", "temp"].includes(v),
    );
  }
  if (lyric) {
    info.kind =
      a.preset_mode === "NoHold"
        ? null
        : a.preset_mode === "VacationHold"
          ? "vacation"
          : "hold";
    info.indefinite = a.preset_mode === "PermanentHold";
    if (info.kind && !info.indefinite) info.end = details?.end;
    info.presets = (a.preset_modes || []).filter((v) =>
      ["TemporaryHold", "PermanentHold", "NoHold", "HoldUntil"].includes(v),
    );
  }
  info.canTurnOn = info.supportsTurnOn || Boolean(defaultOnMode(info.modes));
  info.canTurnOff = info.supportsTurnOff || Boolean(info.modes?.includes("off"));
  return info;
}

export function climateCommand(d, { action, id, value }) {
  if (
    !d ||
    id !== d.id ||
    !id.startsWith("climate.") ||
    ["unavailable", "unknown"].includes(d.state)
  )
    throw Error();
  const call = (domain, service, service_data, target = true) => ({
    type: "call_service",
    domain,
    service,
    service_data,
    ...(target ? { target: { entity_id: id } } : {}),
  });
  if (action === "mode") {
    if (!d.modes?.includes(value)) throw Error();
    return call("climate", "set_hvac_mode", { hvac_mode: value });
  }
  if (action === "climate-power") {
    if (typeof value?.on !== "boolean" || value.previous !== d.state || value.on !== (d.state === "off")) {
      throw Error("Thermostat power changed");
    }
    if (value.on ? d.supportsTurnOn : d.supportsTurnOff) {
      return call("climate", value.on ? "turn_on" : "turn_off", {});
    }
    const mode = value.on ? defaultOnMode(d.modes) : "off";
    if (!mode || !d.modes?.includes(mode)) throw Error("Thermostat power control unavailable");
    return call("climate", "set_hvac_mode", { hvac_mode: mode });
  }
  if (d.kind === "vacation" || d.state === "off" || value.previous !== d.state)
    throw Error();
  if (
    value.before !==
    JSON.stringify([d.temp, d.low, d.high, d.kind, d.end, d.preset])
  )
    throw Error("Thermostat changed");
  if (action === "hold") {
    const key = value.hold;
    if (key === "resume" && d.platform === "ecobee" && d.kind)
      return call(
        "ecobee",
        "resume_program",
        { entity_id: id, resume_all: false },
        false,
      );
    if (!d.presets?.includes(key)) throw Error();
    if (d.platform === "lyric" && key === "HoldUntil") {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)) throw Error();
      return call("lyric", "set_hold_time", {
        time_period: value.time + ":00",
      });
    }
    return call("climate", "set_preset_mode", { preset_mode: key });
  }
  if (action !== "targets") throw Error();
  function check(t, side, original) {
    const min = d[side + "Min"] ?? d.min,
      max = d[side + "Max"] ?? d.max;
    if (
      !Number.isFinite(original) ||
      (!Number.isInteger(t) && t !== original) ||
      !(t >= min && t <= max)
    )
      throw Error();
    return t;
  }
  let heat, cool;
  if (d.range) {
    heat = check(value.low, "heat", d.low);
    cool = check(value.high, "cool", d.high);
    if (cool - heat < d.gap - 0.00001) throw Error();
  } else heat = cool = check(value.temp, d.state, d.temp);
  if (d.timed) {
    if (!["2h", "4h", "next", "permanent"].includes(value.duration))
      throw Error();
    return call(
      "hassbuddy_climate",
      "set_hold",
      { thermostat: id, mode: d.state, heat, cool, duration: value.duration },
      false,
    );
  }
  if (value.duration) throw Error();
  return call(
    "climate",
    "set_temperature",
    d.range
      ? { target_temp_low: heat, target_temp_high: cool }
      : { temperature: heat },
  );
}
