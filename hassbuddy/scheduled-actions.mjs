import { isGuestScreen } from "./screens.mjs";

const statesCondition = (id, states) => ({
  condition: "state",
  entity_id: id,
  state: states,
});
const service = (action, id, data) => ({
  action,
  target: { entity_id: id },
  ...(data && { data }),
});

export function verifyAction(rule, home, screen, prefs, old) {
  const devices = new Map(
    home.rooms.flatMap((room) => room.devices.map((d) => [d.id, d])),
  );
  if (rule.kind === "power") {
    if (
      !rule.targets.every(
        (id) =>
          /^(light|switch)\.[a-z0-9_]+$/.test(id) &&
          (devices.has(id) ||
            ((old?.kind ?? "power") === "power" && old?.targets.includes(id))),
      )
    )
      throw Error("Choose lights or switches that are visible on this screen.");
    return;
  }

  if (rule.kind === "scene") {
    const [id] = rule.targets;
    const entity = devices.get(id)?.entity;
    const shared = entity?.startsWith("scene.") && entity === id.split("@")[0];
    const available = home.scheduleScenes?.some(scene => scene.id === id);
    if (rule.targets.length !== 1 || !rule.on || rule.end || !(shared || available))
      throw Error("Choose one scene available on this screen.");
    return;
  }

  if (rule.kind === "cover") {
    const start = rule.on ? "open_cover" : "close_cover";
    const end = rule.on ? "close_cover" : "open_cover";
    if (
      !rule.targets.every((id) => {
        const actions = devices.get(id)?.coverActions;
        return (
          id.startsWith("cover.") &&
          (!isGuestScreen(screen) || prefs[id]?.guestControl === true) &&
          actions?.includes(start) &&
          (!rule.reverse || actions.includes(end))
        );
      })
    )
      throw Error(
        "Choose doors that support these actions and can be controlled on this screen.",
      );
    return;
  }

  if (rule.targets.length !== 1)
    throw Error("Choose one device for this schedule.");
  const [id] = rule.targets;
  if (rule.kind === "vacuum") {
    const robot = home.robots.find((device) => device.id === id);
    if (!robot) throw Error("Choose a vacuum that is visible on this screen.");
    if (rule.on) {
      const validRooms = new Set(home.rooms.map((room) => room.id));
      if (
        !rule.areas.length ||
        rule.areas.length > 40 ||
        !rule.areas.every(
          (area) => validRooms.has(area) && robot.areaSegments?.[area]?.length,
        )
      ) {
        throw Error(
          "Choose one or more rooms assigned to the vacuum on its current map.",
        );
      }
      if (rule.areas.some(area => robot.cleanRooms?.[area]?.override)) {
        if (!robot.mapEntity || !robot.mapSelection)
          throw Error("This vacuum cannot verify its active map for scheduled room overrides.");
        rule.vacuumSegments = [...new Set(rule.areas.flatMap(area => robot.areaSegments[area]))];
        rule.vacuumMap = { entity: robot.mapEntity, state: robot.mapSelection };
      }
    } else if (rule.reverse)
      throw Error("A return-to-dock action has no reverse action.");
    return;
  }

  const device = devices.get(id);
  const { mode, heat, cool } = rule.climate;
  const keepMode = mode === "keep";
  if (!id.startsWith("climate.") || !device?.modes?.length ||
      (!keepMode && !device.modes.includes(mode)))
    throw Error("Choose a supported thermostat mode.");
  if (rule.reverse && !device.modes.includes("off"))
    throw Error("This thermostat cannot be turned off at the end.");
  if (heat === null && cool === null) {
    if (keepMode) throw Error("Enter a heat or cool target when keeping the current mode.");
    return;
  }
  const range = mode === "heat_cool" && device.supportsRange;
  const check = (value, side) => {
    const min = device[side + "Min"] ?? device.min;
    const max = device[side + "Max"] ?? device.max;
    if (
      value !== null &&
      (!Number.isFinite(value) || !(min <= value && value <= max))
    )
      throw Error("The target temperature is outside this thermostat’s range.");
  };
  check(heat, "heat");
  check(cool, "cool");
  if (keepMode) {
    const keepRange = device.supportsRange && device.modes.includes("heat_cool");
    const keepHeat = heat !== null && device.supportsTemperature && device.modes.includes("heat");
    const keepCool = cool !== null && device.supportsTemperature && device.modes.includes("cool");
    if (!keepRange && ((heat !== null && !keepHeat) || (cool !== null && !keepCool)))
      throw Error("Choose a heat or cool target supported by this thermostat.");
    if (keepRange) {
      const gap = device.gap || device.step || 1;
      if (heat !== null && cool !== null && cool - heat < gap - 0.00001)
        throw Error("Keep the heat and cool targets at least " + gap + "° apart.");
      rule.climate.gap = gap;
    }
    rule.climate.keepModes = [
      ...(keepHeat ? ["heat"] : []),
      ...(keepCool ? ["cool"] : []),
      ...(keepRange ? ["heat_cool"] : []),
    ];
    return;
  }
  if (range) {
    if ((heat === null || cool === null) && device.state !== "heat_cool")
      throw Error(
        "Enter both targets when switching the thermostat to Heat & cool.",
      );
    const low = heat ?? device.low;
    const high = cool ?? device.high;
    const gap = device.gap || device.step || 1;
    if (
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      high - low < gap - 0.00001
    )
      throw Error(
        "Keep the heat and cool targets at least " + gap + "° apart.",
      );
    rule.climate.gap = gap;
  } else if (
    !device.supportsTemperature ||
    !(
      (mode === "heat" && heat !== null && cool === null) ||
      (mode === "cool" && cool !== null && heat === null)
    )
  ) {
    throw Error(
      "Choose a heat or cool target supported by this thermostat mode.",
    );
  }
}

function climateTemperatures(id, mode, { heat, cool, gap }) {
  const range = mode === "heat_cool";
  const keep = (value, attr) => value ?? `{{ state_attr('${id}', '${attr}') }}`;
  const temperatures = range
    ? {
        target_temp_low: keep(heat, "target_temp_low"),
        target_temp_high: keep(cool, "target_temp_high"),
      }
    : { temperature: mode === "heat" ? heat : cool };
  const commands = [];
  if (range && (heat == null || cool == null)) {
    const low = heat ?? `state_attr('${id}', 'target_temp_low')`;
    const high = cool ?? `state_attr('${id}', 'target_temp_high')`;
    commands.push({
      condition: "template",
      value_template: `{{ is_number(${low}) and is_number(${high}) and (${high} | float) - (${low} | float) >= ${gap - 0.00001} }}`,
    });
  }
  return [...commands, service("climate.set_temperature", id, temperatures)];
}

function climateActions(rule) {
  const [id] = rule.targets;
  const { mode, heat, cool, keepModes } = rule.climate;
  if (mode === "keep")
    return [{
      choose: keepModes.map((current) => ({
        conditions: [statesCondition(id, current)],
        sequence: climateTemperatures(id, current, rule.climate),
      })),
    }];
  const changeMode = service("climate.set_hvac_mode", id, { hvac_mode: mode });
  if (heat == null && cool == null) return [changeMode];
  return [
    {
      if: [{ condition: "not", conditions: [statesCondition(id, mode)] }],
      then: [
        changeMode,
        {
          wait_template: `{{ is_state('${id}', '${mode}') }}`,
          timeout: "00:00:30",
          continue_on_timeout: false,
        },
      ],
    },
    ...climateTemperatures(id, mode, rule.climate),
  ];
}

export function scheduledActions(rule, end = false) {
  if (rule.kind === "scene")
    return [service("scene.turn_on", rule.targets[0].split("@")[0])];
  if (rule.kind === "cover") {
    const open = end ? !rule.on : rule.on;
    return rule.targets.map((id) => ({
      if: [statesCondition(id, ["open", "closed", "opening", "closing"])],
      then: [service(open ? "cover.open_cover" : "cover.close_cover", id)],
    }));
  }
  if (rule.kind === "vacuum") {
    const [id] = rule.targets;
    if (end || !rule.on) return [service("vacuum.return_to_base", id)];
    return [
      statesCondition(id, ["idle", "docked"]),
      ...(rule.vacuumSegments ? [
        statesCondition(rule.vacuumMap.entity, rule.vacuumMap.state),
        service("vacuum.send_command", id, {
          command: "app_segment_clean", params: [{ segments: rule.vacuumSegments, repeat: 1 }],
        }),
      ] : [service("vacuum.clean_area", id, { cleaning_area_id: rule.areas })]),
    ];
  }
  if (rule.kind === "climate")
    return end
      ? [
          service("climate.set_hvac_mode", rule.targets[0], {
            hvac_mode: "off",
          }),
        ]
      : climateActions(rule);
  throw Error("Unknown scheduled action");
}
