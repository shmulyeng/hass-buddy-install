import { climateCommand, climateInfo, holdDetails } from "./climate.mjs";
import { discoverOvens, ovenInfo, ovenCommand } from "./ovens.mjs";
import { list, edit, markOverride, scheduleCounts, scheduleInstances } from "./plans.mjs";
import { access, session, report, log, setupNeeded, familyProfiles } from "./auth.mjs";
import {
  save,
  preferences,
  deviceDefaults,
  allowed,
  project,
  ordered,
  copyToGuest,
  saveOrder,
  layoutVisibility,
  roomShown,
  saveLayoutVisibility,
  floorControls,
  saveFloorControl,
  guestProfiles,
  guestProfile,
  guestHiddenTabs,
  familyScreen, isGuestScreen, resolvedLayout, prepareFamilyLayout, copyLayout,
  saveLayoutName, layoutNames, roomVacuum, roomVacuumSettings, saveRoomVacuum,
} from "./screens.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { query, read, registry } from "./ha.mjs";
import { manageKasa, readKasaSchedules, readKasaScheduleInventory, scheduleSource } from "./kasa-plans.mjs";
import { vacuumMap } from "./vacuum.mjs";
const port = process.env.HB_TEST === "1" ? 4179 : 4173;
const origin = process.env.PUBLIC_ORIGIN || "http://127.0.0.1:" + port;
const host = new URL(origin).host;
const apkPath = "/HassBuddy.apk";
let setup,
  expires = 0,
  images = new Map();
const buttonEntity = /^(button|input_button)\.[a-z0-9_]+$/;
const selectEntity = /^(select|input_select)\.[a-z0-9_]+$/;
const actionControl = (id) => buttonEntity.test(id) || selectEntity.test(id);
async function maps(id) {
  try {
    const [m] = await query({
      type: "call_service",
      domain: "roborock",
      service: "get_maps",
      target: { entity_id: id },
      return_response: true,
    });
    return m.response[id].maps;
  } catch {
    return [];
  }
}
async function areaSegments(id, map) {
  if (map?.flag == null || !map.rooms) return {};
  try {
    const [entity] = await query({
      type: "config/entity_registry/get",
      entity_id: id,
    });
    const mapping = entity.options?.vacuum?.area_mapping || {};
    const current = new Map(
      Object.keys(map.rooms)
        .filter((k) => /^\d+$/.test(k))
        .map((k) => [map.flag + "_" + k, Number(k)]),
    );
    return Object.fromEntries(
      Object.entries(mapping)
        .map(([area, keys]) => [
          area,
          [
            ...new Set(
              keys
                .filter((key) => current.has(key))
                .map((key) => current.get(key)),
            ),
          ],
        ])
        .filter(([, ids]) => ids.length),
    );
  } catch {
    return {};
  }
}
async function home(freshMap = false) {
  if (Date.now() > expires) {
    const [floors, areas, devices, entities, states] = await query(...registry);
    const device = new Map(devices.map((d) => [d.id, d]));
    const vacs = entities.filter(
      (e) =>
        e.platform === "roborock" &&
        e.entity_id === "vacuum.cutie" &&
        states.some((s) => s.entity_id === e.entity_id),
    );
    const robots = await Promise.all(
      vacs.map(async (v) => {
        const id = v.entity_id;
        const sensors = entities
          .filter((e) => e.device_id === v.device_id)
          .map((e) => e.entity_id);
        return {
          id,
          sensors,
          getMap: vacuumMap(() => maps(id)),
        };
      }),
    );
    const ovens = discoverOvens(entities);
    const diagnosticSensors = new Set(
      entities
        .filter(
          (e) =>
            e.entity_category === "diagnostic" &&
            /^(sensor|binary_sensor)\./.test(e.entity_id),
        )
        .map((e) => e.entity_id),
    );
    const rooms = areas.map((a) => ({
      id: a.area_id,
      name: a.name,
      icon: a.icon || undefined,
      floorId: a.floor_id || "_unassigned",
      floor: floors.find((f) => f.floor_id === a.floor_id)?.name || "Other",
      photo: /^\/api\/image\/serve\/[\w-]+\/\d+x\d+$/.test(a.picture)
        ? a.picture
        : null,
      ids: entities
        .filter(
          (e) =>
            !e.hidden_by &&
            !e.disabled_by &&
            (!e.entity_category || diagnosticSensors.has(e.entity_id) || actionControl(e.entity_id)) &&
            (ovens.has(e.entity_id) || actionControl(e.entity_id) ||
              /^(light|switch|climate|cover|lock|fan|sensor|binary_sensor)\./.test(
                e.entity_id,
              )) &&
            ![...ovens.values()].some((refs) => refs.sabbath === e.entity_id) &&
            (e.area_id || device.get(e.device_id)?.area_id) === a.area_id,
        )
        .map((e) => e.entity_id),
    }));
    const unassignedLocks = entities
      .filter(
        (entity) =>
          entity.entity_id.startsWith("lock.") &&
          !entity.hidden_by &&
          !entity.disabled_by &&
          !entity.entity_category &&
          !areas.some(
            (area) =>
              area.area_id ===
              (entity.area_id || device.get(entity.device_id)?.area_id),
          ),
      )
      .map((entity) => entity.entity_id);
    if (unassignedLocks.length) {
      let id = "_hassbuddy_unassigned_locks";
      while (rooms.some((room) => room.id === id)) id += "_";
      rooms.push({
        id,
        name: "Unassigned locks",
        floorId: "_unassigned",
        floor: "Other",
        photo: null,
        ids: unassignedLocks,
      });
    }
    const unassignedControls = entities
      .filter((entity) =>
        actionControl(entity.entity_id) && !entity.hidden_by && !entity.disabled_by &&
        !areas.some((area) =>
          area.area_id === (entity.area_id || device.get(entity.device_id)?.area_id),
        ),
      )
      .map((entity) => entity.entity_id);
    const registered = new Set(entities.map((entity) => entity.entity_id));
    for (const { entity_id } of states) {
      if (actionControl(entity_id) && !registered.has(entity_id)) unassignedControls.push(entity_id);
    }
    if (unassignedControls.length) {
      let id = "_hassbuddy_unassigned_controls";
      while (rooms.some((room) => room.id === id)) id += "_";
      rooms.push({
        id,
        name: "Unassigned controls",
        floorId: "_unassigned",
        floor: "Other",
        controlsOnly: true,
        photo: null,
        ids: unassignedControls,
      });
    }
    images = new Map(rooms.filter((r) => r.photo).map((r) => [r.id, r.photo]));
    const excluded = new Set(
      entities
        .filter((e) => e.hidden_by || e.disabled_by)
        .map((e) => e.entity_id),
    );
    setup = {
      robots,
      rooms,
      ovens,
      excluded,
      diagnosticSensors,
      platforms: new Map(entities.map((e) => [e.entity_id, e.platform])),
      entityIcons: new Map(entities
        .filter((e) => e.icon || e.original_icon)
        .map((e) => [e.entity_id, { custom: e.icon, original: e.original_icon }])),
      scheduleSources: new Map(entities.map((e) => [e.entity_id, scheduleSource(e)])),
    };
    expires = Date.now() + 300000;
  }
  const [[states], holds] = await Promise.all([
    query("get_states"),
    holdDetails(),
  ]);
  const byId = new Map(states.map((s) => [s.entity_id, s]));
  const state = (id) => byId.get(id)?.state;
  const name = (id) => byId.get(id)?.attributes.friendly_name || id;
  // Actions are opt-in per room, even when HA hasn't assigned them an area.
  const actions = [...byId.keys()].filter(
    (id) => /^(scene|script)\.[a-z0-9_]+$/.test(id) && !setup.excluded.has(id),
  );
  setup.actions = actions;
  return {
    scheduleScenes: actions.filter(id => id.startsWith("scene.")).map(id => ({ id, name: name(id) })),
    rooms: setup.rooms.map(({ ids, photo, ...r }) => ({
      ...r,
      photo: !!photo,
      devices: ids
        .filter((id) => byId.has(id))
        .map((id) => {
          const a = byId.get(id).attributes;
          const icons = setup.entityIcons.get(id);
          const info = {
            id,
            name: name(id),
            icon: icons?.custom || a.icon || icons?.original || undefined,
            state: state(id),
            unit: a.unit_of_measurement || "",
          };
          if (selectEntity.test(id)) {
            info.options = Array.isArray(a.options)
              ? a.options.filter((option) => typeof option === "string")
              : [];
          }
          const source = setup.scheduleSources.get(id);
          if (source) info.scheduleSource = source;
          if (setup.diagnosticSensors.has(id)) info.diagnostic = true;
          if (id.startsWith("sensor.") && a.device_class === "temperature") {
            info.temperatureSensor = true;
            info.ambientTemperature = ![
              "octoprint",
              "bambu_lab",
              "kia_uvo",
              "tesla_fleet",
            ].includes(setup.platforms.get(id));
          }
          if (id.startsWith("binary_sensor.") && a.device_class) info.sensorClass = a.device_class;
          if (
            id.startsWith("light.") &&
            a.supported_color_modes?.some(
              (m) => !["onoff", "unknown"].includes(m),
            )
          )
            info.brightness = Math.round(((a.brightness || 0) * 100) / 255);
          if (id.startsWith("light.") && (a.supported_features & 32)) info.transition = true;
          if (setup.ovens.has(id))
            Object.assign(info, ovenInfo(id, setup.ovens.get(id), byId));
          if (id.startsWith("cover.")) {
            info.coverActions = Object.keys(coverFeatures).filter(
              (service) => a.supported_features & coverFeatures[service],
            );
            info.coverPosition = a.current_position;
            info.tiltPosition = a.current_tilt_position;
            info.coverClass = a.device_class;
          }
          if (id.startsWith("lock.")) info.lockCode = Boolean(a.code_format);
          if (id.startsWith("climate."))
            Object.assign(
              info,
              climateInfo(byId.get(id), setup.platforms.get(id), holds[id]),
            );
          return info;
        })
        .concat(
          actions.map((entity) => {
            const icons = setup.entityIcons.get(entity);
            return {
              entity,
              id: entity + "@" + encodeURIComponent(r.id),
              name: name(entity),
              state: state(entity),
              icon: icons?.custom || byId.get(entity)?.attributes.icon || icons?.original || undefined,
            };
          }),
        ),
    })),
    robots: await Promise.all(
      setup.robots.map(async ({ id, sensors, getMap }) => {
        const value = (key) =>
          state(sensors.find((x) => x.endsWith("_" + key)));
        const selected = value("selected_map")?.trim();
        const map = await getMap(state(id), selected, freshMap);
        const image = sensors.find(
          (x) =>
            x.startsWith("image.") &&
            state(x) &&
            !["unavailable", "unknown"].includes(state(x)),
        );
        if (image) images.set(id, "/api/image_proxy/" + image);
        return {
          id,
          name: name(id),
          state: state(id),
          room: value("current_room"),
          progress: value("cleaning_progress"),
          battery: value("battery"),
          map: map?.name,
          mapKey: map?.flag,
          mapEntity: sensors.find(x => x.endsWith("_selected_map")),
          mapSelection: selected,
          rooms: map?.rooms || {},
          areaSegments: await areaSegments(id, map),
          image: !!image,
        };
      }),
    ),
  };
}
function dispatch(cmd) {
  if (process.env.HB_TEST === "1") return;
  return query(cmd);
}
const coverFeatures = {
  open_cover: 1,
  close_cover: 2,
  stop_cover: 8,
  open_cover_tilt: 16,
  close_cover_tilt: 32,
  stop_cover_tilt: 64,
  set_cover_tilt_position: 128,
};
async function command(
  { id, segments, ids, on, action, value, area, floor },
  screen,
) {
  const raw = await home(action === "clean" || action === "floor-clean");
  const prefs = preferences(screen);
  const data = project(raw, screen, prefs);
  if (action === "floor-lights-off" || action === "floor-clean") {
    const header = data.floorHeaders[floor];
    const room = data.rooms.find((room) => room.floorId === floor);
    if (!room || !header) throw Error("Floor controls unavailable");
    if (action === "floor-lights-off") {
      if (!header.lightsOff || !header.lights.length)
        throw Error("No controllable lights");
      await markOverride(header.lights);
      await dispatch({
        type: "call_service",
        domain: "homeassistant",
        service: "turn_off",
        target: { entity_id: header.lights },
      });
      return "Turned off lights on " + room.floor;
    }
    const robot = data.robots.find((item) => item.id === header.vacuum);
    if (
      !robot ||
      !["idle", "docked"].includes(robot.state) ||
      !header.cleanAreas.length
    )
      throw Error("Floor cleaning unavailable");
    const overrides = header.cleanAreas.some(id => robot.cleanRooms?.[id]?.override);
    await dispatch({
      type: "call_service",
      domain: "vacuum",
      service: overrides ? "send_command" : "clean_area",
      target: { entity_id: robot.id },
      service_data: overrides ? {
        command: "app_segment_clean",
        params: [{ segments: [...new Set(header.cleanAreas.flatMap(id => robot.areaSegments[id]))], repeat: 1 }],
      } : { cleaning_area_id: header.cleanAreas },
    });
    return "Started cleaning " + room.floor;
  }
  const entryControl = !isGuestScreen(screen) || prefs[id]?.guestControl === true;

  const devices = data.rooms.flatMap((r) => r.devices);
  if (action === "press" || action === "select") {
    const device = devices.find((item) => item.id === id);
    const press = action === "press";
    if (
      !device || device.state === "unavailable" ||
      (press ? !buttonEntity.test(id) : !selectEntity.test(id) || !device.options.includes(value))
    ) throw Error("Control unavailable");
    await dispatch({
      type: "call_service",
      domain: id.split(".")[0],
      service: press ? "press" : "select_option",
      target: { entity_id: id },
      ...(!press && { service_data: { option: value } }),
    });
    const name = prefs[id]?.name || device.name;
    return press ? "Pressed " + name : "Set " + name + " to " + value;
  }
  if (action === "lock") {
    const lock = devices.find(
      (item) => item.id === id && item.id.startsWith("lock."),
    );
    const { service, confirmed, code } = value || {};
    if (
      !entryControl ||
      !lock ||
      !["locked", "unlocked", "jammed", "open"].includes(lock.state) ||
      !["lock", "unlock"].includes(service) ||
      (service === "unlock" && confirmed !== true) ||
      (lock.lockCode && !code) ||
      (code !== undefined &&
        (typeof code !== "string" || !code || code.length > 64))
    )
      throw Error("Lock action unavailable");
    return dispatch({
      type: "call_service",
      domain: "lock",
      service,
      target: { entity_id: id },
      service_data: code === undefined ? {} : { code },
    });
  }
  if (action === "cover") {
    const device = devices.find(
      (item) => item.id === id && item.id.startsWith("cover."),
    );
    const service = value?.service;
    if (
      !entryControl ||
      !device?.coverActions?.includes(service) ||
      (value?.previous !== undefined && value.previous !== device.state) ||
      !["open", "closed", "opening", "closing"].includes(device.state)
    )
      throw Error("Cover control unavailable");
    const positionAction = service === "set_cover_tilt_position";
    if (
      positionAction &&
      (!Number.isInteger(value.position) ||
        value.position < 0 ||
        value.position > 100)
    )
      throw Error("Invalid cover position");
    return dispatch({
      type: "call_service",
      domain: "cover",
      service,
      target: { entity_id: id },
      service_data: positionAction ? { tilt_position: value.position } : {},
    });
  }
  if (action === "run") {
    const d = devices.find((item) => item.id === id && item.entity);
    if (
      !d ||
      d.state === "unavailable" ||
      (d.entity.startsWith("script.") && d.state !== "off")
    )
      throw Error();
    return dispatch({
      type: "call_service",
      domain: d.entity.split(".")[0],
      service: "turn_on",
      target: { entity_id: d.entity },
      service_data: {},
    });
  }
  if (["mode", "targets", "hold", "climate-power"].includes(action)) {
    return dispatch(
      climateCommand(
        devices.find((x) => x.id === id),
        { id, action, value },
      ),
    );
  }
  if (action === "brightness") {
    if (
      !Number.isInteger(value) ||
      value < 1 ||
      value > 100 ||
      !Array.isArray(ids) ||
      !ids.length ||
      !ids.every((i) =>
        devices.some((d) => d.id === i && d.brightness !== undefined),
      )
    )
      throw Error();
    await markOverride(ids);
    return dispatch({
      type: "call_service",
      domain: "light",
      service: "turn_on",
      target: { entity_id: ids },
      service_data: { brightness_pct: value },
    });
  }
  if (action === "lights") {
    const known = devices
      .filter((d) => /^(light|switch|fan)\./.test(d.id))
      .map((d) => d.id);
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      !ids.every((i) => known.includes(i)) ||
      typeof on !== "boolean"
    )
      throw Error();
    await markOverride(ids);
    await dispatch({
      type: "call_service",
      domain: "homeassistant",
      service: on ? "turn_on" : "turn_off",
      target: { entity_id: ids },
    });
    const names = ids.map(
      (id) =>
        prefs[id]?.name ||
        devices.find((device) => device.id === id)?.name ||
        id,
    );
    return (on ? "Turned on " : "Turned off ") + names.join(", ");
  }
  const robot = data.robots.find((v) => v.id === id);
  if (!robot || ["unavailable", "unknown"].includes(robot.state)) throw Error();
  if (
    area !== undefined &&
    (!data.rooms.some((r) => r.id === area) ||
      JSON.stringify(robot.areaSegments[area]) !== JSON.stringify(segments))
  )
    throw Error();
  const cmd = {
    type: "call_service",
    domain: "vacuum",
    target: { entity_id: id },
  };
  if (action === "resume" && robot.state === "paused")
    return dispatch({ ...cmd, service: "start" });
  if (["pause", "return_to_base"].includes(action))
    return dispatch({ ...cmd, service: action });
  if (
    action !== "clean" ||
    !["idle", "docked"].includes(robot.state) ||
    !Array.isArray(segments) ||
    !segments.length ||
    !segments.every((n) => Number.isInteger(n) && Object.hasOwn(robot.rooms, n))
  )
    throw Error();
  return dispatch({
    ...cmd,
    service: "send_command",
    service_data: {
      command: "app_segment_clean",
      params: [{ segments, repeat: 1 }],
    },
  });
}
const ingressEnabled = process.env.HB_INGRESS === "yes";
function serve(ingress) {
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors " + (ingress ? "'self'" : "'none'"),
    );
    try {
      if (ingress) {
        if (req.socket.remoteAddress !== "172.30.32.2") throw Error();
      } else if (req.headers.host !== host) throw Error();
      if (req.url === apkPath && ["GET", "HEAD"].includes(req.method)) {
        const apk = await readFile("public" + apkPath);
        return res
          .writeHead(200, {
            "content-type": "application/vnd.android.package-archive",
            "content-disposition": 'attachment; filename="HassBuddy.apk"',
            "content-length": apk.length,
            "x-content-type-options": "nosniff",
          })
          .end(req.method === "GET" ? apk : undefined);
      }
      const user = session(req);
      const json = (value) =>
        res
          .writeHead(res.statusCode, { "content-type": "application/json" })
          .end(JSON.stringify(value));
      if (req.url === "/session")
        return json({
          user,
          apkUrl: (process.env.PUBLIC_ORIGIN || ".") + apkPath,
          setup: setupNeeded(),
          remote: !!process.env.PUBLIC_ORIGIN,
          ...(user?.role === "admin" ? { guestProfiles: guestProfiles(), familyProfiles: familyProfiles() } : {}),
        });
      const profileRoute = req.url.match(/^\/(guest(?:-[a-f0-9]{16})?|family-[a-zA-Z0-9_-]{2,224})(\/.*)$/);
      const requested = profileRoute?.[1];
      const layoutProfile = id => id === "family" ? { id, name: "Family default" } :
        isGuestScreen(id) ? guestProfile(id) : familyProfiles().find(p => p.id === id);
      if (
        requested &&
        (!layoutProfile(requested) ||
          (user?.role !== "admin" && user?.profile !== requested))
      ) {
        return res.writeHead(user ? 403 : 401).end();
      }
      const targetScreen = user?.role === "guest" ? user.profile :
        user?.role === "family" ? familyScreen(user.name) : requested || "family";
      const screen = resolvedLayout(targetScreen);
      const guest = isGuestScreen(screen);
      const allScenes = user?.role === "admin" && targetScreen === "family";
      const requestPath = profileRoute?.[2] || req.url;
      const roomScheduleCounts = req.method === "GET" && requestPath === "/home?counts=1";
      const path = roomScheduleCounts ? "/home" : requestPath;
      const hiddenTabs = guest ? guestHiddenTabs(screen) : user?.hiddenTabs ?? [];
      if (path === "/plans" && hiddenTabs.includes("plans"))
        return res.writeHead(403).end();
      if (
        req.method === "POST" &&
        (ingress || req.headers.origin === origin) &&
        req.headers["content-type"] === "application/json"
      ) {
        let body = "";
        for await (const part of req) {
          body += part;
          if (body.length > 128000) throw Error();
        }
        const input = JSON.parse(body);
        if (path === "/plans" && user) {
          if (input.op === "instances") return json(await scheduleInstances(input.id,!guest&&user.role==="admin",allScenes));
          const raw = await home();
          if (input.op === "manageKasa") {
            if (guest || user.role !== "admin" || (input.operation !== "read" &&
                (process.env.HB_PUBLISH !== "yes" || process.env.HB_TEST === "1")))
              return res.writeHead(403).end();
            const view = project(raw,screen,preferences(screen));
            const visible = id => view.rooms.some(room => room.devices.some(d => d.id === id));
            if (!["calendar","shared"].includes(input.scope) &&
                (!visible(input.entity) || (input.operation === "copy" && !visible(input.destination))))
              return res.writeHead(403).end();
            const result = await manageKasa(query,input);
            if (input.operation !== "read") log(user,"Kasa schedules · " + input.operation,"admin");
            return json(result);
          }
          if (input.op === "kasaSchedules") {
            const view = project(raw, screen, preferences(screen));
            if (!view.rooms.some(room => room.devices.some(d => d.id === input.entity)))
              return res.writeHead(403).end();
            return json(await readKasaSchedules(query, input.entity));
          }
          if (input.op === "kasaScheduleInventory") {
            if (!Array.isArray(input.entities)) return res.writeHead(400).end();
            const view = project(raw, screen, preferences(screen));
            const visible = new Set(view.rooms.flatMap((room) => room.devices.map((d) => d.id)));
            const targets = [...new Set(input.entities.filter((id) => visible.has(id)))];
            return json(await readKasaScheduleInventory(query, targets));
          }
          const view = project(raw, screen, preferences(screen));
          if (allScenes) view.scheduleScenes = raw.scheduleScenes;
          return json(
            await edit(
              input,
              user,
              screen,
              view,
            ),
          );
        }
        if (path === "/oven") {
          if (!user || guest || !["admin", "family"].includes(user.role))
            throw Error();
          const view = project(await home(), screen, preferences(screen));
          const d = view.rooms
            .flatMap((r) => r.devices)
            .find((d) => d.id === input.id);
          const cmd = ovenCommand(d, input, "family", setup.ovens.get(input.id));
          await dispatch(cmd);
          log(
            user,
            d.name +
              " · " +
              cmd.service +
              " " +
              JSON.stringify(cmd.service_data),
          );
          return json({ accepted: true });
        }
        if (path === "/command") {
          if (!user) throw Error();
          const detail = await command(input, screen);
          log(
            user,
            typeof detail === "string"
              ? detail
              : (input.action === "lock" || input.action === "cover"
                  ? input.value.service
                  : input.action) +
                  " · " +
                  (input.id || input.ids?.join(", ") || ""),
          );
        } else if (path === "/copy-layout") {
          if (user?.role !== "admin" || typeof input.destination !== "string") throw Error();
          const destination = layoutProfile(input.destination);
          if (!destination || destination.id === targetScreen) throw Error();
          copyLayout(await home(),targetScreen,destination.id,input);
          log(user, "Copied " + layoutProfile(targetScreen).name + " layout to " + destination.name, "admin");
        } else if (path === "/copy-to-guest") {
          if (user?.role !== "admin") throw Error();
          const copied = copyToGuest(await home(), input);
          const destination = guestProfile(input.destination ?? "guest");
          log(
            user,
            "Copied Family to " + destination.name + " · " + copied,
            "admin",
          );
        } else if (path === "/order") {
          if (user?.role !== "admin") throw Error();
          prepareFamilyLayout(targetScreen);
          saveOrder(targetScreen, input);
          log(user, "Reordered " + screen + " · " + input.scope, "admin");
        } else if (path === "/layout-visibility") {
          if (user?.role !== "admin") throw Error();
          const { rooms } = await home();
          prepareFamilyLayout(targetScreen);
          saveLayoutVisibility(targetScreen, rooms, input);
          log(
            user,
            `${input.hidden ? "Hid" : "Showed"} ${input.kind} ${input.id} on ${screen}`,
            "admin",
          );
        } else if (path === "/floor-controls") {
          if (user?.role !== "admin") throw Error();
          const raw = await home();
          prepareFamilyLayout(targetScreen);
          saveFloorControl(targetScreen, raw, input);
          log(
            user,
            "Edited floor controls for " +
              raw.rooms.find((r) => r.floorId === input.floor).floor,
            "admin",
          );
        } else if (path === "/layout-name" || path === "/room-vacuum") {
          if (user?.role !== "admin") throw Error();
          const raw = await home();
          prepareFamilyLayout(targetScreen);
          if (path === "/layout-name") saveLayoutName(targetScreen,raw.rooms,input);
          else saveRoomVacuum(targetScreen,raw,input);
          log(user, "Edited " + (path === "/layout-name" ? "layout name" : "room vacuum") + " on " + targetScreen, "admin");
        } else if (path === "/preferences") {
          if (user?.role !== "admin") throw Error();
          const raw = Object.values(input).some(patch => typeof patch?.hidden === "boolean") ? await home() : undefined;
          prepareFamilyLayout(targetScreen);
          const controls = raw && floorControls(targetScreen);
          const vacuum = raw && roomVacuumSettings(targetScreen);
          const currentPrefs = raw && preferences(targetScreen);
          const vacuumRooms = raw && new Set(raw.rooms.filter(r => roomVacuum(r,
            raw.robots.find(v => v.id === controls[r.floorId]?.vacuum && allowed(targetScreen,currentPrefs,v.id)),
            vacuum[r.id])?.visible).map(r => r.id));
          save(targetScreen, input, raw?.rooms, vacuumRooms);
          const updates = Object.entries(input).filter(
            ([, patch]) => typeof patch?.guestControl === "boolean",
          );
          for (const [id, patch] of updates)
            log(
              user,
              `${patch.guestControl ? "Allowed" : "Revoked"} control of ${id} for ${guestProfile(screen).name}`,
              "admin",
            );
          if (!updates.length)
            log(user, "Edited " + screen + " devices", "admin");
        } else return json(access(user, path, input, res));
        return res.end("ok");
      }
      if (req.method !== "GET") throw Error();
      if (
        ![
          "/",
          "/app.js",
          "/style.css",
          "/climate.js",
          "/oven.js",
          "/order.js",
          "/account.js",
          "/plans.js",
        ].includes(path) &&
        !user
      )
        return res.writeHead(401).end();
      if (path === "/plans") return json({ ...await list(!guest && user?.role==="admin",allScenes), kasaAdmin: !guest && user?.role === "admin" });
      if (path === "/admin") {
        if (user?.role !== "admin") throw Error();
        const [cfg, states] = await query("get_config", "get_states");
        return json({
          ...report(),
          shareOrigin: ingressEnabled ? process.env.PUBLIC_ORIGIN : origin,
          version: cfg.version,
          zone: cfg.time_zone,
          yidcal: states.filter((s) => s.entity_id.includes(".yidcal_")).length,
          robot: states.find((s) => s.entity_id === "vacuum.cutie")?.state,
        });
      }
      if (path === "/editor" && user?.role !== "admin") throw Error();
      if (path === "/home" || path === "/editor") {
        const raw = await home(),
          prefs = preferences(screen);
        const editor = path === "/editor";
        const controls = editor && floorControls(screen);
        const view = editor ? deviceDefaults({
          ...raw, rooms: raw.rooms.map(r => ({
            ...r, vacuum: raw.robots.some(robot => robot.id === controls[r.floorId]?.vacuum),
          })),
        }, screen) : project(raw, screen, prefs);
        const counts = (editor || roomScheduleCounts) && !hiddenTabs.includes("plans")
          ? await scheduleCounts(editor ? project(raw, screen, prefs) : view, !guest && user.role === "admin")
          : undefined;
        return res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            ...ordered(view, screen, prefs),
            ...(allScenes ? { scheduleScenes: raw.scheduleScenes } : {}),
            ...(editor
              ? {
                  layoutHidden: layoutVisibility(screen, raw.rooms),
                  floorControls: controls,
                  layoutNames: layoutNames(screen),
                  roomVacuum: roomVacuumSettings(screen),
                }
              : {}),
            prefs:
              editor
                ? prefs
                : Object.fromEntries(
                    [
                      ...view.robots,
                      ...view.rooms.flatMap((r) => r.devices),
                    ].map((d) => [d.id, prefs[d.id] || {}]),
                  ),
            scheduleCounts: counts,
          }),
        );
      }
      if (path.startsWith("/photo/") && images.has(path.slice(7))) {
        const id = path.slice(7),
          prefs = preferences(screen);
        if (id === "vacuum.cutie" && hiddenTabs.includes("clean"))
          throw Error();
        const room = setup.rooms.find((r) => r.id === id);
        if (room && !roomShown(room, layoutVisibility(screen, [room])))
          throw Error();
        if (
          guest &&
          !(id === "vacuum.cutie"
            ? allowed(screen, prefs, id)
            : room?.ids.some((i) => allowed(screen, prefs, i)) ||
              setup.actions?.some((entity) =>
                allowed(screen, prefs, entity + "@" + encodeURIComponent(id)),
              ))
        )
          throw Error();
        const r = await read(images.get(id));
        const type = r.headers.get("content-type");
        if (!/^image\/(jpeg|png|webp)/.test(type)) throw Error();
        return res
          .writeHead(200, { "content-type": type })
          .end(Buffer.from(await r.arrayBuffer()));
      }
      const type = {
        "/": "text/html",
        "/app.js": "text/javascript",
        "/climate.js": "text/javascript",
        "/oven.js": "text/javascript",
        "/order.js": "text/javascript",
        "/account.js": "text/javascript",
        "/plans.js": "text/javascript",
        "/style.css": "text/css",
      }[path];
      if (!type) throw Error();
      const content = await readFile(
        "public" + (path === "/" ? "/index.html" : path),
      );
      res
        .writeHead(200, { "content-type": type + "; charset=utf-8" })
        .end(content);
    } catch {
      res.writeHead(400).end("Unable to complete request");
    }
  });
}
if (ingressEnabled) serve(true).listen(8099, "0.0.0.0");
if (!ingressEnabled || process.env.PUBLIC_ORIGIN)
  serve(false).listen(port, process.env.HB_BIND || "127.0.0.1");
