import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
mkdirSync(".private", { recursive: true });
export const db = new DatabaseSync(
  process.env.HB_TEST === "1" ? ":memory:" : ".private/screens.db",
);
export const familyScreen = (name) => "family-" + Buffer.from(name).toString("base64url");
export const isGuestScreen = (screen) => screen === "guest" || screen.startsWith("guest-");
const layoutTables = [
  ["preferences", "entity,value"], ["layout_hidden", "kind,id,hidden"],
  ["layout_order", "scope,ids"], ["floor_controls", "floor,value"],
  ["layout_names", "kind,id,name"], ["room_vacuum", "room,value"],
];
db.exec(`
CREATE TABLE IF NOT EXISTS family_layouts(screen TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS layout_names(screen TEXT, kind TEXT, id TEXT, name TEXT, PRIMARY KEY(screen,kind,id));
CREATE TABLE IF NOT EXISTS room_vacuum(screen TEXT, room TEXT, value TEXT, PRIMARY KEY(screen,room));
`);
export function resolvedLayout(screen) {
  return screen.startsWith("family-") &&
    !db.prepare("SELECT 1 FROM family_layouts WHERE screen=?").get(screen) ? "family" : screen;
}
export function prepareFamilyLayout(screen, inTransaction = false) {
  if (resolvedLayout(screen) === screen) return;
  if (!inTransaction) db.exec("BEGIN");
  try {
    for (const [table, columns] of layoutTables)
      db.prepare(`INSERT INTO ${table}(screen,${columns}) SELECT ?,${columns} FROM ${table} WHERE screen='family'`).run(screen);
    db.prepare("INSERT INTO family_layouts VALUES(?)").run(screen);
    if (!inTransaction) db.exec("COMMIT");
  } catch (error) {
    if (!inTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
export function deleteFamilyLayout(name) {
  const screen = familyScreen(name);
  for (const [table] of layoutTables) db.prepare(`DELETE FROM ${table} WHERE screen=?`).run(screen);
  db.prepare("DELETE FROM family_layouts WHERE screen=?").run(screen);
}
export function layoutNames(screen) {
  const result = { floor: Object.create(null), room: Object.create(null) };
  for (const { kind, id, name } of db.prepare("SELECT kind,id,name FROM layout_names WHERE screen=?").all(screen))
    result[kind][id] = name;
  return result;
}
export function saveLayoutName(screen, rooms, {kind, id, name}) {
  if (!["floor", "room"].includes(kind) || typeof name !== "string" || name.length > 120 ||
      !rooms.some(r => (kind === "floor" ? r.floorId : r.id) === id)) throw Error("Invalid layout name");
  if (name.trim()) db.prepare("INSERT OR REPLACE INTO layout_names VALUES(?,?,?,?)").run(screen,kind,id,name.trim());
  else db.prepare("DELETE FROM layout_names WHERE screen=? AND kind=? AND id=?").run(screen,kind,id);
}
export function roomVacuumSettings(screen) {
  return Object.fromEntries(db.prepare("SELECT room,value FROM room_vacuum WHERE screen=?").all(screen)
    .map(({room,value}) => [room, JSON.parse(value)]));
}
export function roomVacuum(room, robot, setting) {
  if (!robot) return;
  const override = setting?.id === robot.id && setting.map === robot.mapKey &&
    Object.hasOwn(robot.rooms, setting.segment);
  const segments = override ? [setting.segment] : robot.areaSegments?.[room.id] || [];
  return { id: robot.id, segments, override, visible: setting?.hidden !== true && segments.length > 0 };
}
export function saveRoomVacuum(screen, data, { room, key, value }) {
  const area = data.rooms.find(r => r.id === room);
  const robot = area && data.robots.find(r => r.id === floorControls(screen)[area.floorId]?.vacuum);
  if (!robot) throw Error("No vacuum assigned to this floor");
  let settings = roomVacuumSettings(screen)[room] || {};
  if (key === "hidden" && typeof value === "boolean") {
    settings = { ...settings, hidden: value };
  } else if (key === "segment" && (value === "" || (Number.isInteger(value) &&
      robot.mapKey != null && Object.hasOwn(robot.rooms, value)))) {
    const { hidden } = settings;
    settings = value === "" ? { hidden } : { hidden, id: robot.id, map: robot.mapKey, segment: value };
  } else throw Error("Invalid vacuum room");
  db.prepare("INSERT OR REPLACE INTO room_vacuum VALUES(?,?,?)").run(screen,room,JSON.stringify(settings));
  if (roomVacuum(area, robot, settings).visible) {
    setLayoutHidden(screen, "room", room, false);
    setLayoutHidden(screen, "floor", area.floorId, false);
  } else if (!area.devices.some(d => allowed(screen, preferences(screen), d.id))) {
    setLayoutHidden(screen, "room", room, true);
    const hidden = layoutVisibility(screen, data.rooms);
    if (!data.rooms.some(r => r.floorId === area.floorId && !hidden.rooms.includes(r.id)))
      setLayoutHidden(screen, "floor", area.floorId, true);
  }
}
if (
  !db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='guest_profiles'",
    )
    .get()
) {
  db.exec(`CREATE TABLE guest_profiles(id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO guest_profiles(id,name) VALUES('guest','Guest');`);
}
if (
  !db
    .prepare("PRAGMA table_info(guest_profiles)")
    .all()
    .some((column) => column.name === "hide_new_layout")
) {
  db.exec(
    "ALTER TABLE guest_profiles ADD COLUMN hide_new_layout INTEGER NOT NULL DEFAULT 0",
  );
}
db.exec(
  "CREATE TABLE IF NOT EXISTS guest_hidden_tabs(profile TEXT,tab TEXT,PRIMARY KEY(profile,tab))",
);
export const optionalTabs = ["clean", "plans", "account"];
export function guestHiddenTabs(id) {
  return db
    .prepare("SELECT tab FROM guest_hidden_tabs WHERE profile=?")
    .all(id)
    .map((row) => row.tab);
}
export function saveGuestTabs(id, hidden) {
  if (
    !guestProfile(id) ||
    !Array.isArray(hidden) ||
    !hidden.every((tab) => optionalTabs.includes(tab))
  )
    throw Error();
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM guest_hidden_tabs WHERE profile=?").run(id);
    const insert = db.prepare(
      "INSERT OR IGNORE INTO guest_hidden_tabs VALUES(?,?)",
    );
    for (const tab of hidden) insert.run(id, tab);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function guestProfiles() {
  return db
    .prepare(
      "SELECT id,name FROM guest_profiles ORDER BY id!='guest',name COLLATE NOCASE",
    )
    .all()
    .map((profile) => ({
      ...profile,
      hiddenTabs: guestHiddenTabs(profile.id),
    }));
}
export function guestProfile(id) {
  return (
    typeof id === "string" &&
    db.prepare("SELECT id,name FROM guest_profiles WHERE id=?").get(id)
  );
}
export function createGuestProfile(name, copyFrom) {
  if (typeof name !== "string") throw Error();
  name = name.trim();
  if (
    !name ||
    name.length > 60 ||
    guestProfiles().some(
      (profile) => profile.name.toLowerCase() === name.toLowerCase(),
    )
  )
    throw Error();
  const id = "guest-" + randomBytes(8).toString("hex");
  const source = copyFrom
    ? db
        .prepare("SELECT id,hide_new_layout FROM guest_profiles WHERE id=?")
        .get(copyFrom)
    : null;
  if (copyFrom && !source) throw Error("Unknown Guest profile");
  db.exec("BEGIN");
  try {
    db.prepare(
      "INSERT INTO guest_profiles(id,name,hide_new_layout) VALUES(?,?,?)",
    ).run(id, name, source?.hide_new_layout ?? 1);
    if (source) {
      for (const [table, columns] of layoutTables.slice(-2))
        db.prepare(`INSERT INTO ${table}(screen,${columns}) SELECT ?,${columns} FROM ${table} WHERE screen=?`).run(id,source.id);
      db.prepare(
        "INSERT INTO preferences SELECT ?,entity,value FROM preferences WHERE screen=?",
      ).run(id, source.id);
      db.prepare(
        "INSERT INTO layout_hidden(screen,kind,id,hidden) SELECT ?,kind,id,hidden FROM layout_hidden WHERE screen=?",
      ).run(id, source.id);
      db.prepare(
        "INSERT INTO layout_order SELECT ?,scope,ids FROM layout_order WHERE screen=?",
      ).run(id, source.id);
      db.prepare(
        "INSERT INTO guest_hidden_tabs SELECT ?,tab FROM guest_hidden_tabs WHERE profile=?",
      ).run(id, source.id);
      copyFloorControls(source.id, id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { id, name };
}
db.exec(
  "CREATE TABLE IF NOT EXISTS preferences(screen TEXT, entity TEXT, value TEXT, PRIMARY KEY(screen,entity))",
);
// Older Family copies stored the default as if it were a profile override.
if (db.prepare("PRAGMA user_version").get().user_version === 0) {
  db.exec(`BEGIN;
    UPDATE preferences AS profile SET value=json_remove(value,'$.name')
    WHERE screen!='family' AND json_extract(value,'$.name') = (
      SELECT json_extract(f.value,'$.name') FROM preferences AS f
      WHERE f.screen='family' AND f.entity=profile.entity
    );
    PRAGMA user_version=1;
    COMMIT;`);
}
db.exec(
  "CREATE TABLE IF NOT EXISTS layout_hidden(screen TEXT, kind TEXT, id TEXT, PRIMARY KEY(screen,kind,id))",
);
db.exec(
  "CREATE TABLE IF NOT EXISTS floor_controls(screen TEXT, floor TEXT, value TEXT, PRIMARY KEY(screen,floor))",
);
export function floorControls(screen) {
  const rows = db
    .prepare("SELECT floor,value FROM floor_controls WHERE screen=?")
    .all(screen);
  return Object.fromEntries(
    rows.map((row) => [row.floor, JSON.parse(row.value)]),
  );
}
export function saveFloorControl(screen, data, { floor, key, value }) {
  if (!data.rooms.some((room) => room.floorId === floor))
    throw Error("Unknown floor");
  const devices = data.rooms.flatMap((room) => room.devices);
  const device = devices.find((d) => d.id === value);
  const valid =
    key === "lightsOff"
      ? typeof value === "boolean"
      : typeof value === "string" &&
        ((key === "thermostat" &&
          (value === "" ||
            (device?.id.startsWith("climate.") && device.modes?.length))) ||
          (key === "sensor" && (value === "" || device?.ambientTemperature)) ||
          (key === "vacuum" &&
            (value === "" || data.robots.some((robot) => robot.id === value))));
  if (!valid) throw Error("Invalid floor control");
  const controls = floorControls(screen)[floor] || {};
  if (key === "vacuum" && value) save(screen, { [value]: { hidden: false } });
  db.prepare("INSERT OR REPLACE INTO floor_controls VALUES(?,?,?)").run(
    screen,
    floor,
    JSON.stringify({ ...controls, [key]: value }),
  );
}
function copyFloorControls(from, to, floor) {
  const filter = floor === undefined ? [] : [floor];
  const suffix = filter.length ? " AND floor=?" : "";
  db.prepare("DELETE FROM floor_controls WHERE screen=?" + suffix).run(
    to,
    ...filter,
  );
  db.prepare(
    "INSERT INTO floor_controls SELECT ?,floor,value FROM floor_controls WHERE screen=?" +
      suffix,
  ).run(to, from, ...filter);
}
if (
  !db
    .prepare("PRAGMA table_info(layout_hidden)")
    .all()
    .some((column) => column.name === "hidden")
) {
  db.exec(
    "ALTER TABLE layout_hidden ADD COLUMN hidden INTEGER NOT NULL DEFAULT 1",
  );
}
export function layoutVisibility(screen, rooms) {
  const defaultHidden =
    db
      .prepare("SELECT hide_new_layout FROM guest_profiles WHERE id=?")
      .get(screen)?.hide_new_layout === 1;
  const rows = db
    .prepare("SELECT kind,id,hidden FROM layout_hidden WHERE screen=?")
    .all(screen);
  const overrides = new Map(
    rows.map((row) => [row.kind + ":" + row.id, row.hidden === 1]),
  );
  const hidden = (kind, id) => overrides.get(kind + ":" + id) ?? defaultHidden;
  return {
    rooms: rooms.map((room) => room.id).filter((id) => hidden("room", id)),
    floors: [...new Set(rooms.map((room) => room.floorId))].filter((id) =>
      hidden("floor", id),
    ),
  };
}
export function roomShown(room, hidden) {
  return (
    !hidden.rooms.includes(room.id) && !hidden.floors.includes(room.floorId)
  );
}
export function saveLayoutVisibility(screen, rooms, { kind, id, hidden }) {
  if (
    !["room", "floor"].includes(kind) ||
    typeof hidden !== "boolean" ||
    !rooms.some((room) => (kind === "room" ? room.id : room.floorId) === id)
  )
    throw Error("Unknown room or floor");
  setLayoutHidden(screen, kind, id, hidden);
}
function setLayoutHidden(screen, kind, id, hidden) {
  db.prepare(
    "INSERT OR REPLACE INTO layout_hidden(screen,kind,id,hidden) VALUES(?,?,?,?)",
  ).run(screen, kind, id, Number(hidden));
}
function reconcileDeviceVisibility(screen, rooms, changes, vacuumRoomIds) {
  const prefs = preferences(screen);
  const hidden = layoutVisibility(screen, rooms);
  const floors = new Set();
  for (const room of rooms) {
    const touched = room.devices.filter(d => typeof changes[d.id]?.hidden === "boolean");
    if (!touched.length) continue;
    if (touched.some(d => changes[d.id].hidden === false)) {
      setLayoutHidden(screen, "room", room.id, false);
      setLayoutHidden(screen, "floor", room.floorId, false);
      hidden.rooms = hidden.rooms.filter(id => id !== room.id);
    } else if (!vacuumRoomIds.has(room.id) && !room.devices.some(d => allowed(screen, prefs, d.id))) {
      setLayoutHidden(screen, "room", room.id, true);
      hidden.rooms.push(room.id);
    } else continue;
    floors.add(room.floorId);
  }
  for (const floor of floors)
    if (!rooms.some(r => r.floorId === floor && !hidden.rooms.includes(r.id)))
      setLayoutHidden(screen, "floor", floor, true);
}
export function preferences(screen) {
  return Object.fromEntries(
    db
      .prepare("SELECT entity,value FROM preferences WHERE screen=?")
      .all(screen)
      .map((row) => [row.entity, JSON.parse(row.value)]),
  );
}
export function save(screen, changes, rooms, vacuumRoomIds = new Set()) {
  const rows = Object.entries(changes);
  const insert = db.prepare("INSERT OR REPLACE INTO preferences VALUES(?,?,?)");
  db.exec("BEGIN");
  try {
    for (const [id, patch] of rows) {
      if (
        !/^(water_heater|light|switch|climate|cover|lock|fan|sensor|binary_sensor|button|input_button|select|input_select)\.[a-z0-9_]+$/.test(
          id,
        ) &&
        !/^(scene|script)\.[a-z0-9_]+@[a-z0-9_%.-]+$/i.test(id) &&
        id !== "vacuum.cutie"
      )
        throw Error();
      const old = db
        .prepare("SELECT value FROM preferences WHERE screen=? AND entity=?")
        .get(screen, id);
      const next = old ? JSON.parse(old.value) : {};
      for (const [key, value] of Object.entries(patch)) {
        if (key === "name" && typeof value === "string")
          next.name = value.trim().slice(0, 120);
        else if (
          (key === "hidden" ||
            (key === "header" && /^(scene|script)\./.test(id)) ||
            (key === "guestControl" &&
              isGuestScreen(screen) &&
              /^(lock|cover)\./.test(id)) ||
            (key === "light" && id.startsWith("switch."))) &&
          typeof value === "boolean"
        )
          next[key] = value;
        else throw Error();
      }
      insert.run(screen, id, JSON.stringify(next));
    }
    if (rooms) reconcileDeviceVisibility(screen, rooms, changes, vacuumRoomIds);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function allowed(screen, prefs, id) {
  return !(
    prefs[id]?.hidden ??
    (isGuestScreen(screen) || /^(scene|script|sensor|binary_sensor|button|input_button)\./.test(id))
  );
}
export function deviceDefaults(data, screen) {
  const names = layoutNames(screen);
  data = { ...data, rooms: data.rooms.map(r => ({
    ...r, name: names.room[r.id] || r.name, floor: names.floor[r.floorId] || r.floor,
  })) };
  if (!isGuestScreen(screen)) return data;
  const family = preferences("family");
  const inherit = (device) => {
    const name = family[device.id]?.name;
    return name ? { ...device, name } : device;
  };
  return {
    ...data,
    robots: data.robots.map(inherit),
    rooms: data.rooms.map((room) => ({
      ...room,
      devices: room.devices.map(inherit),
    })),
  };
}
export function project(data, screen, prefs) {
  data = deviceDefaults(data, screen);
  const show = (d) => allowed(screen, prefs, d.id);
  const usable = (d) => !["unknown", "unavailable"].includes(d.state);
  const hidden = layoutVisibility(screen, data.rooms);
  const controls = floorControls(screen);
  const vacSettings = roomVacuumSettings(screen);
  const robots = isGuestScreen(screen) && guestHiddenTabs(screen).includes("clean")
    ? [] : data.robots.filter(show);
  const view = {
    robots,
    rooms: data.rooms
      .filter((r) => roomShown(r, hidden))
      .map((r) => {
        const thermostat = r.devices.find(
          (d) =>
            d.id.startsWith("climate.") &&
            show(d) &&
            usable(d) &&
            Number.isFinite(d.current) &&
            ["°F", "°C"].includes(d.unit) &&
            !["kia_uvo", "tesla_fleet"].includes(d.platform),
        );
        const sensors = r.devices.filter(
          (d) =>
            d.ambientTemperature &&
            usable(d) &&
            d.state.trim() !== "" &&
            Number.isFinite(Number(d.state)) &&
            ["°F", "°C"].includes(d.unit) &&
            (!isGuestScreen(screen) && !d.diagnostic
              ? prefs[d.id]?.hidden !== true
              : show(d)),
        );
        const sensor =
          sensors.find((d) => !d.id.includes("outdoor")) || sensors[0];
        const reading = thermostat || sensor;
        const vacuum = roomVacuum(r, robots.find(robot => robot.id === controls[r.floorId]?.vacuum), vacSettings[r.id]);
        return {
          ...r,
          devices: r.devices.filter(show),
          vacuum: vacuum?.visible ? vacuum : undefined,
          temperature: reading && {
            value: thermostat ? thermostat.current : Number(sensor.state),
            unit: reading.unit,
          },
        };
      })
      .filter((r) => (!isGuestScreen(screen) && !r.controlsOnly) || r.devices.length || r.vacuum),
  };
  view.robots = robots.map(robot => ({
    ...robot,
    cleanRooms: Object.fromEntries(view.rooms.filter(r => r.vacuum?.id === robot.id)
      .map(r => [r.id, r.vacuum])),
    areaSegments: Object.fromEntries(Object.entries(robot.areaSegments || {})
      .filter(([id]) => !data.rooms.some(r => r.id === id && controls[r.floorId]?.vacuum === robot.id))
      .concat(view.rooms.filter(r => r.vacuum?.id === robot.id).map(r => [r.id, r.vacuum.segments]))),
  }));
  const visibleDevices = view.rooms.flatMap((room) => room.devices);
  const sensorSources = data.rooms
    .filter((room) => roomShown(room, hidden))
    .flatMap((room) => room.devices);
  view.floorHeaders = Object.fromEntries(
    Object.entries(controls).flatMap(([floor, options]) => {
      const rooms = view.rooms.filter((room) => room.floorId === floor);
      if (!rooms.length) return [];
      const thermostat = visibleDevices.find(
        (d) => d.id === options.thermostat,
      );
      const sensor = sensorSources.find(
        (d) =>
          d.id === options.sensor &&
          d.ambientTemperature &&
          (!isGuestScreen(screen) ? prefs[d.id]?.hidden !== true : show(d)),
      );
      const robot = view.robots.find((item) => item.id === options.vacuum);
      const sensorValue =
        sensor && typeof sensor.state === "string" && sensor.state.trim()
          ? Number(sensor.state)
          : NaN;
      const validTemp = (d, value) =>
        d &&
        usable(d) &&
        Number.isFinite(value) &&
        ["°F", "°C"].includes(d.unit);
      const temperature = validTemp(sensor, sensorValue)
        ? { value: sensorValue, unit: sensor.unit }
        : validTemp(thermostat, thermostat?.current)
          ? { value: thermostat.current, unit: thermostat.unit }
          : undefined;
      const lights = options.lightsOff
        ? rooms
            .flatMap((room) => room.devices)
            .filter(
              (d) =>
                (d.id.startsWith("light.") ||
                  (d.id.startsWith("switch.") && prefs[d.id]?.light)) &&
                ["on", "off"].includes(d.state),
            )
        : [];
      return [
        [
          floor,
          {
            thermostat: thermostat?.id,
            temperature,
            lightsOff: Boolean(options.lightsOff),
            lights: lights.map((d) => d.id),
            lightsOn: lights.some((d) => d.state === "on"),
            vacuum: robot?.id,
            cleanAreas: robot
              ? rooms
                  .filter((room) => room.vacuum?.id === robot.id)
                  .map((room) => room.id)
              : [],
          },
        ],
      ];
    }),
  );
  return view;
}

db.exec(
  "CREATE TABLE IF NOT EXISTS layout_order(screen TEXT, scope TEXT, ids TEXT, PRIMARY KEY(screen,scope))",
);
export function saveOrder(screen, { scope, ids }) {
  if (
    typeof scope !== "string" ||
    !/^(floors|rooms:[^:]+|groups:[^:]+|devices:[^:]+:(lights|ovens|climate|status|switches|scenes|scripts|covers|locks|buttons|selects))$/.test(
      scope,
    ) ||
    scope.length > 400
  )
    throw Error();
  if (
    !Array.isArray(ids) ||
    ids.length > 3000 ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => typeof id === "string" && id.length && id.length <= 300)
  )
    throw Error();
  if (!ids.length)
    db.prepare("DELETE FROM layout_order WHERE screen=? AND scope=?").run(
      screen,
      scope,
    );
  else
    db.prepare("INSERT OR REPLACE INTO layout_order VALUES(?,?,?)").run(
      screen,
      scope,
      JSON.stringify(ids),
    );
}
function deviceGroup(d, prefs) {
  const domain = d.id.split(".")[0];
  if (domain === "scene" || domain === "script") return domain + "s";
  if (domain === "button" || domain === "input_button") return "buttons";
  if (domain === "select" || domain === "input_select") return "selects";
  if (domain === "light" || prefs[d.id]?.light) return "lights";
  if (domain === "water_heater") return "ovens";
  if (domain === "climate") return "climate";
  if (domain === "switch" || domain === "fan") return "switches";
  if (domain === "cover") return "covers";
  if (domain === "lock") return "locks";
  return "status";
}
export function ordered(view, screen, prefs) {
  const lists = new Map(
    db
      .prepare("SELECT scope,ids FROM layout_order WHERE screen=?")
      .all(screen)
      .map((row) => [row.scope, JSON.parse(row.ids)]),
  );
  function sort(scope, items, key = (x) => x) {
    const order = lists.get(scope);
    if (!order) return items;
    const ranks = new Map(order.map((id, i) => [id, i]));
    const rank = (x) => ranks.get(key(x)) ?? order.length;
    return items.sort((a, b) => rank(a) - rank(b));
  }
  const floors = sort("floors", [...new Set(view.rooms.map((r) => r.floorId))]);
  const rooms = floors.flatMap((f) =>
    sort(
      "rooms:" + f,
      view.rooms.filter((r) => r.floorId === f),
      (r) => r.id,
    ),
  );
  return {
    ...view,
    rooms: rooms.map((r) => {
      const groups = sort("groups:" + r.id, [
        "lights",
        "ovens",
        "scenes",
        "scripts",
        "buttons",
        "selects",
        "climate",
        "status",
        "covers",
        "locks",
        "switches",
        ...(r.vacuum ? ["vacuum"] : []),
      ]);
      const devices = groups.flatMap((g) =>
        sort(
          "devices:" + r.id + ":" + g,
          r.devices.filter((d) => deviceGroup(d, prefs) === g),
          (d) => d.id,
        ),
      );
      return { ...r, groups, devices };
    }),
  };
}

// Copy a snapshot, including Family defaults that differ from Guest defaults.
export function copyToGuest(
  raw,
  { scope, floor, room, group, device, visible, destination = "guest" },
) {
  if (!guestProfile(destination)) throw Error("Unknown Guest profile");
  const family = preferences("family");
  const guest = preferences(destination);
  const all = scope === "all";
  const groupOnly = scope === "group";
  const deviceOnly = scope === "device";
  if (!["all", "floor", "room", "group", "device", "clean"].includes(scope))
    throw Error();
  const rooms = raw.rooms.filter(
    (r) =>
      all ||
      (r.floorId === floor &&
        (scope === "floor" || (scope !== "clean" && r.id === room))),
  );
  const devices = rooms.flatMap((r) =>
    r.devices.filter((d) =>
      deviceOnly
        ? d.id === device
        : !groupOnly || deviceGroup(d, family) === group,
    ),
  );
  if (all || scope === "clean") devices.push(...raw.robots);
  if (!devices.length) throw Error();
  const shown = devices
    .filter((d) => deviceOnly || allowed("family", family, d.id))
    .map((d) => d.id);
  if (
    !Array.isArray(visible) ||
    JSON.stringify(shown.sort()) !== JSON.stringify([...visible].sort())
  )
    throw Error();

  const scopes = new Set();
  if (scope === "floor") scopes.add("rooms:" + floor);
  for (const r of deviceOnly ? [] : rooms) {
    if (!groupOnly) scopes.add("groups:" + r.id);
    for (const g of groupOnly
      ? [group]
      : [
          "lights",
          "switches",
          "status",
          "covers",
          "locks",
          "climate",
          "ovens",
          "scenes",
          "scripts",
          "buttons",
          "selects",
        ])
      scopes.add("devices:" + r.id + ":" + g);
  }
  db.exec("BEGIN");
  try {
    const familyLayout = layoutVisibility("family", raw.rooms);
    if (all || scope === "floor")
      copyFloorControls("family", destination, all ? undefined : floor);
    if (all) {
      db.prepare("DELETE FROM layout_hidden WHERE screen=?").run(destination);
      for (const id of new Set(rooms.map((r) => r.floorId)))
        setLayoutHidden(
          destination,
          "floor",
          id,
          familyLayout.floors.includes(id),
        );
    }
    if (scope === "floor")
      setLayoutHidden(
        destination,
        "floor",
        floor,
        familyLayout.floors.includes(floor),
      );
    if (all || scope === "floor" || scope === "room") {
      for (const r of rooms)
        setLayoutHidden(
          destination,
          "room",
          r.id,
          familyLayout.rooms.includes(r.id),
        );
    }
    if (
      deviceOnly ||
      (groupOnly && shown.length) ||
      (scope === "room" && !familyLayout.rooms.includes(room))
    ) {
      setLayoutHidden(destination, "floor", floor, false);
      if (deviceOnly || groupOnly)
        setLayoutHidden(destination, "room", room, false);
    }
    if (all) {
      db.prepare("DELETE FROM preferences WHERE screen=?").run(destination);
      db.prepare("DELETE FROM layout_order WHERE screen=?").run(destination);
    }
    const replace = db.prepare(
      "INSERT OR REPLACE INTO preferences VALUES(?,?,?)",
    );
    for (const { id, entity } of devices) {
      if (entity && !family[id] && !deviceOnly) {
        if (!all)
          db.prepare("DELETE FROM preferences WHERE screen=? AND entity=?").run(
            destination,
            id,
          );
        continue;
      }
      replace.run(
        destination,
        id,
        JSON.stringify({
          ...family[id],
          name: guest[id]?.name || undefined,
          ...(guest[id]?.guestControl ? { guestControl: true } : {}),
          hidden: !deviceOnly && !allowed("family", family, id),
        }),
      );
    }
    if (all)
      db.prepare(
        "INSERT INTO layout_order SELECT ?,scope,ids FROM layout_order WHERE screen='family'",
      ).run(destination);
    else
      for (const key of scopes) {
        db.prepare("DELETE FROM layout_order WHERE screen=? AND scope=?").run(
          destination,
          key,
        );
        db.prepare(
          "INSERT INTO layout_order SELECT ?,scope,ids FROM layout_order WHERE screen='family' AND scope=?",
        ).run(destination, key);
      }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return [
    scope,
    rooms.length === 1 ? rooms[0].name : rooms[0]?.floor,
    groupOnly ? group : deviceOnly ? device : null,
  ]
    .filter(Boolean)
    .slice(0, all ? 1 : 3)
    .join(" · ");
}

export function copyLayout(raw, from, to, { scope, floor, room, group, device }) {
  const all = scope === "all";
  const floors = new Set(raw.rooms.map(r => r.floorId));
  const local = raw.rooms.find(r => r.id === room && r.floorId === floor);
  if (from === to || !["all", "floor", "room", "group", "device"].includes(scope) ||
      (!all && !floors.has(floor)) || (!all && scope !== "floor" && !local))
    throw Error("Invalid layout selection");
  const source = resolvedLayout(from);
  if (source === to) return;
  const prefs = preferences(source);
  const rooms = all ? raw.rooms : scope === "floor" ? raw.rooms.filter(r => r.floorId === floor) : [local];
  const devices = scope === "group" ? local.devices.filter(d => deviceGroup(d, prefs) === group) :
    scope === "device" ? local.devices.filter(d => d.id === device) :
    rooms.flatMap(r => r.devices).concat(all ? raw.robots : []);
  if (scope === "device" && !devices.length ||
      scope === "group" && !devices.length && group !== "vacuum")
    throw Error("Empty layout selection");
  const visibility = layoutVisibility(source, raw.rooms);
  const names = layoutNames(source);
  const vac = roomVacuumSettings(source);
  const sourceControls = floorControls(source);
  const inheritedNames = isGuestScreen(source) ? preferences("family") : {};
  if (group === "vacuum" && !raw.robots.some(robot => robot.id === sourceControls[floor]?.vacuum))
    throw Error("No vacuum is assigned to the source floor");
  const destination = preferences(resolvedLayout(to));
  const copyOrders = (predicate) => {
    for (const { scope } of db.prepare("SELECT scope FROM layout_order WHERE screen=?").all(to))
      if (predicate(scope)) db.prepare("DELETE FROM layout_order WHERE screen=? AND scope=?").run(to,scope);
    for (const { scope, ids } of db.prepare("SELECT scope,ids FROM layout_order WHERE screen=?").all(source))
      if (predicate(scope)) db.prepare("INSERT INTO layout_order VALUES(?,?,?)").run(to,scope,ids);
  };
  db.exec("BEGIN");
  try {
    prepareFamilyLayout(to, true);
    if (all) {
      for (const [table] of layoutTables) db.prepare(`DELETE FROM ${table} WHERE screen=?`).run(to);
    }
    if (all || scope === "floor") {
      copyFloorControls(source,to,all ? undefined : floor);
      for (const id of all ? floors : [floor]) {
        saveLayoutName(to,raw.rooms,{ kind:"floor",id,name:names.floor[id] || "" });
        setLayoutHidden(to,"floor",id,visibility.floors.includes(id));
      }
    }
    for (const r of rooms) {
      if (all || scope === "floor" || scope === "room") {
        saveLayoutName(to,raw.rooms,{ kind:"room",id:r.id,name:names.room[r.id] || "" });
        setLayoutHidden(to,"room",r.id,visibility.rooms.includes(r.id));
      }
      if (all || scope === "floor" || scope === "room" || group === "vacuum") {
        if (vac[r.id]) db.prepare("INSERT OR REPLACE INTO room_vacuum VALUES(?,?,?)").run(to,r.id,JSON.stringify(vac[r.id]));
        else db.prepare("DELETE FROM room_vacuum WHERE screen=? AND room=?").run(to,r.id);
      }
    }
    if (scope === "floor" || scope === "room" || group === "vacuum") {
      const sourceVacuum = sourceControls[floor]?.vacuum;
      if (sourceVacuum && raw.robots.some(robot => robot.id === sourceVacuum)) {
        if (group === "vacuum") {
          const controls = floorControls(to)[floor] || {};
          db.prepare("INSERT OR REPLACE INTO floor_controls VALUES(?,?,?)")
            .run(to,floor,JSON.stringify({ ...controls, vacuum:sourceVacuum }));
        }
        if (scope === "floor" || group === "vacuum")
          devices.push(raw.robots.find(robot => robot.id === sourceVacuum));
      }
    }
    if (!all && !["floor"].includes(scope) &&
        (scope === "room" ? !visibility.rooms.includes(room) :
          devices.some(d => allowed(source,prefs,d.id)) || group === "vacuum")) {
      setLayoutHidden(to,"floor",floor,false);
      if (scope !== "room") setLayoutHidden(to,"room",room,false);
    }
    for (const d of devices) {
      const { guestControl, ...patch } = prefs[d.id] || {};
      if (!patch.name && inheritedNames[d.id]?.name) patch.name = inheritedNames[d.id].name;
      const keepPermission = isGuestScreen(to) && destination[d.id]?.guestControl;
      db.prepare("INSERT OR REPLACE INTO preferences VALUES(?,?,?)").run(to,d.id,JSON.stringify({
        ...patch, ...(keepPermission ? { guestControl: true } : {}), hidden: !allowed(source,prefs,d.id),
      }));
    }
    if (!["device"].includes(scope))
      copyOrders(key => all || (scope === "floor" && key === "rooms:" + floor) ||
        rooms.some(r => scope === "group" ? key === "devices:" + r.id + ":" + group :
          key === "groups:" + r.id || key.startsWith("devices:" + r.id + ":")));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
