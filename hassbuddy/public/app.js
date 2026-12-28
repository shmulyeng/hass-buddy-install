import { climate, editClimate, formatTemperature, openRoomClimate } from "./climate.js";
import { ovenCard, openOven } from "./oven.js";
import { arrange, copyDialog } from "./order.js";
import { plans } from "./plans.js";
import { identify, invitationCode, account } from "./account.js";
window.addEventListener("hashchange", () => {
  if (invitationCode()) location.reload();
});
const user = await identify();
const admin = user?.role === "admin";
const guest = user?.role === "guest";
const main = document.querySelector("main"),
  nav = document.querySelector("nav"),
  status = document.querySelector("#status");
let data,
  page = "home",
  area,
  robot,
  chosen = new Set(),
  busy = false,
  pullRefreshing = false;

const guestProfiles = user?.guestProfiles || [];
let previewProfile = guestProfiles[0]?.id;
let screen = user?.role === "guest" ? user.profile : "family",
  prefs = {},
  saving = Promise.resolve(),
  version = 0;
const base = () => (screen === "family" ? "." : "./" + screen);
const profileLabel = () =>
  guestProfiles.find((profile) => profile.id === screen)?.name || "Guest";
const hiddenTabs = (profile = screen) =>
  user?.role === "guest"
    ? user.hiddenTabs || []
    : guestProfiles.find((item) => item.id === profile)?.hiddenTabs || [];
const canOpenPage = (target, profile = screen) =>
  (target !== "settings" || admin) && !hiddenTabs(profile).includes(target);
async function persist(url, changes) {
  const response = await fetch(url + "/preferences", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
    keepalive: true,
  });
  if (!response.ok) throw Error();
}
function deviceScreenPicker() {
  if (!guestProfiles.length) return "";
  return `<div class="device-screen-picker"><label>Screen<select id="device-screen-picker">
    <option value="family" ${screen === "family" ? "selected" : ""}>Family</option>
    ${guestProfiles.map((profile) => `<option value="${esc(profile.id)}" ${profile.id === screen ? "selected" : ""}>${esc(profile.name)}</option>`).join("")}
  </select></label>${screen !== "family" ? '<button class="preview-profile" data-page="home">Preview</button>' : ""}</div>`;
}

const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
const title = (s) => esc(s.charAt(0).toUpperCase() + s.slice(1));
const name = (d) => esc(prefs[d.id]?.name || d.name);
const light = (d) => d.id.startsWith("light.") || prefs[d.id]?.light;
const entryControl = (d) =>
  screen === "family" || prefs[d.id]?.guestControl === true;
const visible = (d) =>
  !(
    prefs[d.id]?.hidden ??
    (screen !== "family" || /^(scene|script|sensor|binary_sensor|button|input_button)\./.test(d.id))
  );
const lights = (r) => r.devices.filter((d) => visible(d) && light(d));
const visibility = (d) =>
  `<label class="visibility"><input role="switch" type="checkbox" data-visible="${d.id}" aria-label="Show ${name(d)}" ${visible(d) ? "checked" : ""}><span></span></label>`;
const usable = (d) => ["on", "off"].includes(d.state);
function switchButton(d) {
  const on = d.state === "on";
  if (!usable(d)) return "Unavailable";
  return `<button class="switch-toggle${on ? " active" : ""}" data-toggle="${d.id}" type="button" role="switch" aria-checked="${on}" aria-label="${name(d)}" title="Turn ${on ? "off" : "on"} ${name(d)}"><svg viewBox="0 0 32 24" aria-hidden="true"><rect x="2" y="5" width="28" height="14" rx="7"/><circle cx="${on ? 23 : 9}" cy="12" r="3.5" fill="currentColor" stroke="none"/></svg></button>`;
}
const bulb = (ds, label = "Toggle lights") =>
  ds.some(usable)
    ? `<button data-toggle="${ds
        .filter(usable)
        .map((d) => d.id)
        .join(
          ",",
        )}" class="bulb ${ds.some((d) => d.state === "on") ? "on" : ""}" aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${ds.some((d) => d.state === "on")}"><svg viewBox="0 0 24 24"><path d="M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9Z M9 20h6m-5 3h4"/></svg></button>`
    : "";
const photo = (r) =>
  r?.photo ? `<img loading="lazy" alt="" src="${base()}/photo/${r.id}">` : "";
function runButton(d, pin = false) {
  const scene = d.entity.startsWith("scene.");
  const unavailable =
    d.state === "unavailable" || (!scene && d.state !== "off");
  const verb = unavailable
    ? d.state === "on"
      ? "Running"
      : "Unavailable"
    : scene
      ? "Activate"
      : "Run";
  return `<button class="run-action ${scene ? "scene" : "script"}" data-run="${d.id}" aria-label="${verb} ${name(d)}" ${unavailable ? "disabled" : ""}><span aria-hidden="true">${scene ? "✦" : "▶"}</span>${pin ? name(d) : verb}</button>`;
}
function actionGroup(r, type) {
  const items = r.devices.filter(
    (d) => d.entity?.startsWith(type + ".") && visible(d),
  );
  return items.length
    ? `<h2>${type === "scene" ? "Scenes" : "Scripts"}</h2>` +
        items
          .map(
            (d) =>
              `<div class="line action-row" data-entity="${d.id}">${name(d)}<span class="device-actions">${runButton(d)}${type === "scene" ? deviceSchedules(d) : ""}</span></div>`,
          )
          .join("")
    : "";
}
function roomControls(room, type) {
  const button = type === "button";
  const devices = room.devices.filter((d) => visible(d) && deviceType(d) === type);
  if (!devices.length) return "";
  return `<h2>${button ? "Buttons" : "Selects"}</h2>` +
    devices.map((device) => {
      const unavailable = device.state === "unavailable";
      let control;
      if (button) {
        control = `<button type="button" class="run-action entity-button" data-press="${esc(device.id)}"
          aria-label="Press ${name(device)}" ${unavailable ? "disabled" : ""}>${unavailable ? "Unavailable" : "Press"}</button>`;
      } else if (unavailable || !device.options?.length) {
        control = `<small>${unavailable ? "Unavailable" : "No options available"}</small>`;
      } else {
        const options = device.options.map((option) =>
          `<option value="${esc(JSON.stringify(option))}" ${option === device.state ? "selected" : ""}>${esc(option)}</option>`,
        ).join("");
        control = `<select class="entity-select" data-select-entity="${esc(device.id)}" aria-label="${name(device)}">
          ${device.options.includes(device.state) ? "" : '<option value="" disabled selected>Choose an option</option>'}
          ${options}</select>`;
      }
      return `<div class="line action-row" data-entity="${esc(device.id)}">${name(device)}${control}</div>`;
    }).join("");
}
const roomClimates = (room) =>
  room?.devices.filter((d) => visible(d) && d.id.startsWith("climate.")) || [];
function roomImage(r, detail = false) {
  const vacuum = data.robots.find(visible);
  const segments = vacuum?.areaSegments?.[r.id];
  const ready = ["idle", "docked"].includes(vacuum?.state);
  const label = esc(r.name);
  const temperature = r.temperature
    ? `<span class="room-temp">${formatTemperature(r.temperature.value)}</span>`
    : "";
  const clean = segments?.length
    ? `<button class="vacuum-shortcut" data-action="clean" data-segment="${segments.join(",")}" data-clean-area="${esc(r.id)}" aria-label="Clean ${label}" title="${ready ? "Clean " + label : "Vacuum unavailable"}" ${ready ? "" : "disabled"}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="9" r="2.5"/><path d="M5 14h14M10 17h4" stroke-linecap="round"/></svg></button>`
    : "";
  const thermostat = roomClimates(r).length
    ? `<button class="climate-shortcut" data-climate-room="${esc(r.id)}" aria-label="Climate settings for ${label}" title="Climate settings" aria-haspopup="dialog"><span class="thermometer-icon" aria-hidden="true"></span></button>`
    : "";
  const actions = `<div class="room-actions">${thermostat}${clean}${bulb(lights(r), "Toggle all lights in " + r.name)}</div>`;
  if (!detail)
    return `<article><button class="tile" data-area="${r.id}">${photo(r)}<span class="tile-caption room-title"><b>${label}</b>${temperature}</span></button>${actions}</article>`;
  const pinned = r.devices.filter(
    (d) => d.entity && visible(d) && prefs[d.id]?.header,
  );
  const scenePins = pinned
    .filter((d) => d.entity.startsWith("scene."))
    .map((d) => runButton(d, true))
    .join("");
  const scriptPins = pinned
    .filter((d) => d.entity.startsWith("script."))
    .map((d) => runButton(d, true))
    .join("");
  return `<div class="hero">${photo(r)}
    <div class="room-caption"><div class="room-title"><h1>${label}</h1>${temperature}</div>${scriptPins ? `<div class="pins">${scriptPins}</div>` : ""}</div>
    ${scenePins ? `<div class="room-overlays"><div class="pins">${scenePins}</div>${actions}</div>` : actions}
  </div>`;
}
const floorKey = (id) =>
  JSON.stringify(["hassbuddy.floor", user.role, user.name, screen, id]);
function floorActions(id, label) {
  const controls = data.floorHeaders?.[id];
  if (!controls) return "";
  const robot = data.robots.find((item) => item.id === controls.vacuum);
  const button = (action, text, color, icon, disabled = false) =>
    `<button class="${color}" data-floor-action="${action}" data-floor-id="${esc(id)}" aria-label="${esc(text)}" title="${esc(text)}" ${disabled ? "disabled" : ""}>${icon}</button>`;
  const temp = controls.temperature
    ? `<span class="floor-temp">${formatTemperature(controls.temperature.value)}</span>`
    : "";
  const thermostat = controls.thermostat
    ? button(
        "climate",
        "Climate settings for " + label,
        "climate-shortcut",
        '<span class="thermometer-icon" aria-hidden="true"></span>',
      )
    : "";
  const lights = controls.lightsOff
    ? button(
        "lights",
        "Turn off all lights on " + label,
        "bulb" + (controls.lightsOn ? " on" : ""),
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9Z M9 20h6m-5 3h4"/></svg>',
        !controls.lights.length,
      )
    : "";
  const vacuum = robot
    ? button(
        "clean",
        "Clean all mapped rooms on " + label,
        "vacuum-shortcut",
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="9" r="2.5"/><path d="M5 14h14M10 17h4" stroke-linecap="round"/></svg>',
        !controls.cleanAreas.length ||
          !["idle", "docked"].includes(robot.state),
      )
    : "";
  return temp || thermostat || lights || vacuum
    ? `<div class="floor-actions">${temp}${thermostat}${vacuum}${lights}</div>`
    : "";
}
function home() {
  const floors = Array.from(new Map(data.rooms.map((r) => [r.floorId, r.floor])));
  return (
    (screen !== "family"
      ? "<h1>Guest home</h1>" +
        (admin
          ? `<div class="guest-preview-note"><small>Previewing ${esc(profileLabel())} · Live controls</small><button id="exit-guest-preview">Exit preview</button></div>`
          : "")
      : "<h1>My home</h1>") +
    (data.rooms.length
      ? ""
      : guest
        ? "<p>No rooms shown. Ask the administrator to share a room.</p>"
        : "<p>No rooms shown. Open Devices to choose what appears here.</p>") +
    floors
      .map(([id, label], index) => {
        const tiles = data.rooms
          .filter((r) => r.floorId === id)
          .map((r) => roomImage(r))
          .join("");
        if (guest && floors.length === 1)
          return `<section class="home-floor">${floorActions(id, label)}<div class="grid">${tiles}</div></section>`;
        const expanded = localStorage.getItem(floorKey(id)) !== "closed";
        return `<section class="home-floor"><div class="floor-header"><h2><button class="disclosure" data-floor="${esc(id)}" aria-expanded="${expanded}" aria-controls="floor-${index}">${esc(label)}</button></h2>${floorActions(id, label)}</div><div class="grid" id="floor-${index}" ${expanded ? "" : "hidden"}>${tiles}</div></section>`;
      })
      .join("")
  );
}
function dim(ds) {
  const capable = ds.filter((d) => d.brightness !== undefined && usable(d));
  if (!capable.length) return "";
  return `<input aria-label="Brightness" type="range" min="1" max="100" data-dim="${capable.map((d) => d.id).join(",")}" value="${Math.max(...capable.map((d) => d.brightness))}">`;
}
async function control(body) {
  if (busy) return;
  busy = true;
  status.textContent = "Sending…";
  try {
    const r = await fetch(base() + "/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw Error();
    await new Promise((resolve) => setTimeout(resolve, 900));
    await refresh(true);
    if (
      ["run", "targets", "hold", "mode", "climate-power", "cover", "lock", "press", "select"].includes(body.action)
    )
      status.textContent = "✓ Sent";
    return true;
  } catch {
    status.textContent = "Command failed";
  } finally {
    busy = false;
  }
}
const coverLabels = {
  open_cover: "Open",
  close_cover: "Close",
  stop_cover: "Stop",
  open_cover_tilt: "Tilt open",
  close_cover_tilt: "Tilt closed",
  stop_cover_tilt: "Stop tilt",
  set_cover_tilt_position: "Set tilt",
};
const coverIcons = {
  open_cover: "↑",
  close_cover: "↓",
  stop_cover: "■",
};
function coverCard(d) {
  const position = Number.isFinite(d.coverPosition)
    ? ` · ${d.coverPosition}% open`
    : "";
  const available = ["open", "closed", "opening", "closing"].includes(d.state);
  const buttons = (d.coverActions || [])
    .filter((service) => coverLabels[service])
    .map((service) => {
      const label = coverLabels[service];
      const icon = coverIcons[service];
      return `<button data-cover-action="${service}" aria-label="${label}" title="${label}" ${available ? "" : "disabled"}>${icon ? `<span class="cover-icon" aria-hidden="true">${icon}</span>` : label}</button>`;
    })
    .join("");
  return `<div class="device cover-card" data-entity="${esc(d.id)}">${name(d)}
    <small>${title(d.state)}${available ? position : ""}</small>
    ${entryControl(d) && buttons ? `<div class="cover-actions">${buttons}</div>` : ""}
    ${!entryControl(d) && buttons ? "<small>Guest view · Status only</small>" : ""}
  </div>`;
}
function operateCover(d, service) {
  const send = (position) =>
    control({ action: "cover", id: d.id, value: { service, position } });
  if (!service.startsWith("set_")) {
    const needsConfirmation =
      ["garage", "door", "gate"].includes(d.coverClass) &&
      !service.startsWith("stop_");
    if (
      !needsConfirmation ||
      confirm(`${coverLabels[service]} ${prefs[d.id]?.name || d.name}?`)
    )
      return send();
    return;
  }
  const dialog = document.createElement("dialog");
  dialog.className = "arrange";
  dialog.setAttribute("aria-labelledby", "cover-title");
  const current = d.tiltPosition;
  dialog.innerHTML = `<h2 id="cover-title">${name(d)}</h2><label>${coverLabels[service]}
    <input type="range" min="0" max="100" value="${Number.isFinite(current) ? current : 50}">
    <output></output></label><div class="tabs"><button>Cancel</button><button class="active">Apply</button></div>`;
  const slider = dialog.querySelector("input");
  const update = () => {
    dialog.querySelector("output").textContent = slider.value + "% open";
  };
  slider.oninput = update;
  const [cancel, apply] = dialog.querySelectorAll("button");
  cancel.onclick = () => dialog.close();
  apply.onclick = () => {
    dialog.close();
    send(slider.valueAsNumber);
  };
  dialog.onclick = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  update();
  document.body.append(dialog);
  dialog.showModal();
}
function lockIcon(service) {
  const shackle =
    service === "lock"
      ? "M7 11V7a5 5 0 0 1 10 0v4"
      : "M7 11V7a5 5 0 0 1 9.6-2";
  return `<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="${shackle} M12 15v2"/></svg>`;
}
function lockCard(device) {
  const service = device.state === "locked"
    ? "unlock"
    : ["unlocked", "open"].includes(device.state) ? "lock" : null;
  const permitted = entryControl(device);
  return `<div class="device lock-card" data-entity="${esc(device.id)}">
    <div class="lock-caption">${name(device)}<small>${title(device.state)}</small>
      ${permitted ? "" : "<small>Guest view · Status only</small>"}
    </div>
    ${permitted && service
      ? `<button type="button" class="lock-button" data-lock-action="${service}" aria-label="${title(service)}" title="${title(service)}">${lockIcon(service)}</button>`
      : ""}
  </div>`;
}
function operateLock(device, service) {
  const send = (code) =>
    control({
      action: "lock",
      id: device.id,
      value: { service, confirmed: true, code },
    });
  if (service === "lock" && !device.lockCode) return send();
  const dialog = document.createElement("dialog");
  dialog.className = "arrange";
  dialog.setAttribute("aria-labelledby", "lock-title");
  dialog.innerHTML = `<h2 id="lock-title">${title(service)} ${name(device)}?</h2>
    <form class="manage-user">
      ${device.lockCode ? '<label>Lock code<input type="password" name="code" required maxlength="64" autocomplete="off"></label>' : ""}
      <small role="alert"></small>
      <div class="tabs"><button type="button">Cancel</button><button type="submit" class="active lock-button" aria-label="${title(service)}" title="${title(service)}">${lockIcon(service)}</button></div>
    </form>`;
  dialog.querySelector("[type=button]").onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    const submit = dialog.querySelector("[type=submit]");
    if (submit.disabled) return;
    const input = dialog.querySelector('[name="code"]');
    const code = input?.value;
    if (input) input.value = "";
    submit.disabled = true;
    if (await send(code)) dialog.close();
    else {
      dialog.querySelector("[role=alert]").textContent =
        "Command failed. Check the lock state and try again.";
      submit.disabled = false;
    }
  };
  dialog.onclick = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
function room(r) {
  const climates = roomClimates(r);
  const other = r.devices.filter(
    (d) => visible(d) && /^(sensor|binary_sensor)\./.test(d.id),
  );
  const locks = r.devices.filter((d) => visible(d) && d.id.startsWith("lock."));
  const covers = r.devices.filter(
    (d) => visible(d) && d.id.startsWith("cover."),
  );
  const switches = r.devices.filter(
    (d) => visible(d) && !light(d) && /^(switch|fan)\./.test(d.id),
  );
  const ovens = r.devices.filter(
    (d) => d.id.startsWith("water_heater.") && visible(d),
  );
  const parts = {
    locks: locks.length ? "<h2>Locks</h2>" + locks.map(lockCard).join("") : "",
    covers: covers.length
      ? "<h2>Doors</h2>" + covers.map((d) => coverCard(d) + deviceSchedules(d)).join("")
      : "",
    scenes: actionGroup(r, "scene"),
    scripts: actionGroup(r, "script"),
    buttons: roomControls(r, "button"),
    selects: roomControls(r, "select"),
    ovens: ovens.length
      ? "<h2>Ovens</h2>" +
        ovens.map((d) => ovenCard(d, prefs, screen !== "family")).join("")
      : "",
    lights:
      `<h2>Lights</h2>` +
      (lights(r).length
        ? dim(lights(r)) +
          lights(r)
            .map(
              (d) =>
                `<div class="line" data-entity="${d.id}">${name(d)}<span class="device-actions">${usable(d) ? bulb([d]) : "Unavailable"}${deviceSchedules(d)}</span></div>${lights(r).length > 1 ? dim([d]) : ""}`,
            )
            .join("")
        : "<p>No lights assigned yet.</p>"),
    climate: climates.length
      ? "<h2>Climate</h2>" + climates.map((d) => climate(d, name(d)) + deviceSchedules(d)).join("")
      : "",
    status: other.length
      ? "<h2>Room status</h2>" +
        other
          .map(
            (d) =>
              `<div class="line" data-entity="${d.id}">${name(d)}<small>${esc(sensorReading(d))}</small></div>`,
          )
          .join("")
      : "",
    switches: switches.length
      ? "<h2>Switches</h2>" +
        switches
          .map(
            (d) =>
              `<div class="line" data-entity="${d.id}">${name(d)}<span class="device-actions">${switchButton(d)}${deviceSchedules(d)}</span></div>`,
          )
          .join("")
      : "",
  };
  if (!lights(r).length) parts.lights = "";
  return (
    (onlyGuestRoom() ? "" : `<button data-page="home">‹ All rooms</button>`) +
    roomImage(r, true) +
    r.groups
      .map((g) =>
        parts[g] ? `<section data-group="${g}">${parts[g]}</section>` : "",
      )
      .join("") +
    (admin ? `<button data-edit="${r.id}">Configure devices</button>` : "")
  );
}
function sensorReading(device) {
  if (device.temperatureSensor || /^(?:°[CF]|[℃℉K])$/i.test(device.unit)) {
    const state = String(device.state ?? "");
    const value = state.trim() ? Number(state) : NaN;
    return Number.isFinite(value) ? formatTemperature(value) : device.state;
  }
  return [device.state, device.unit].filter(Boolean).join(" ");
}
const typeLabels = {
  light: "Lights",
  switch: "Switches",
  scene: "Scenes",
  script: "Scripts",
  button: "Buttons",
  select: "Selects",
  water_heater: "Ovens",
  climate: "Climate",
  fan: "Fans",
  cover: "Doors",
  lock: "Locks",
  sensor: "Sensors",
  binary_sensor: "Binary sensors",
};
const groupState = new Map();
const deviceType = (d) => (light(d) ? "light" : d.id.split(".")[0].replace(/^input_/, ""));
function deviceSchedules(d) {
  if (!canOpenPage("plans") || !/^(light|switch|climate|cover|vacuum|scene)\./.test(d.id))
    return "";
  const params = new URLSearchParams({ device: d.id });
  if (admin && screen !== "family") params.set("screen", screen);
  const count = data.scheduleCounts?.[d.scheduleSource || d.id];
  const label = "Schedules for " + name(d) + (count ? ` (${count})` : "");
  return `<a class="device-schedule-link" href="#/schedules?${esc(params.toString())}" data-schedule-device="${esc(d.id)}" aria-label="${label}" title="${label}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16v16H4ZM4 10h16M8 3v4m8-4v4M9 15l2 2 4-4" /></svg>${count ? `<span class="device-schedule-count" aria-hidden="true">${count}</span>` : ""}</a>`;
}
function deviceCard(d) {
  const option = d.entity
    ? `<label><input type="checkbox" data-header="${d.id}" ${visible(d) && prefs[d.id]?.header ? "checked" : ""}> Add to room header</label>`
    : d.id.startsWith("switch.")
      ? `<label><input type="checkbox" data-light="${d.id}" ${light(d) ? "checked" : ""}> Treat as light</label>`
      : "";
  const guestControl =
    screen !== "family" && /^(lock|cover)\./.test(d.id)
      ? `<label><input type="checkbox" data-guest-control="${esc(d.id)}" ${prefs[d.id]?.guestControl ? "checked" : ""} ${visible(d) ? "" : "disabled"}> Allow guest control</label>`
      : "";
  return `<div class="device"><div class="device-name"><input aria-label="Friendly name" data-name="${d.id}" placeholder="${esc(d.name)}" value="${esc(prefs[d.id]?.name || "")}">${visibility(d)}</div>
    <small>${esc(d.entity || d.id)}${d.diagnostic ? " · Diagnostic" : ""}${d.state === "unavailable" ? " · Unavailable" : ""}</small>${option}${guestControl}${visible(d) ? deviceSchedules(d) : ""}</div>`;
}
function deviceGroups(r) {
  return Object.entries(typeLabels)
    .map(([type, label]) => {
      const items = r.devices
        .filter((d) => deviceType(d) === type)
        .sort((a, b) => Number(visible(b)) - Number(visible(a)));
      if (!items.length) return "";
      const expanded =
        groupState.get(type) ?? ["light", "switch"].includes(type);
      const hint = items[0].entity
        ? `<small>Choose ${label.toLowerCase()} for ${esc(r.name)}. Pinning also makes the action visible. ${type === "script" ? "Scripts run without inputs." : ""} ${screen !== "family" ? "Guests can run the entire action, including changes to hidden devices." : ""}</small>`
        : "";
      return `<details class="device-type" data-type="${type}" ${expanded ? "open" : ""}><summary class="disclosure">${label}</summary>${hint}${items.map(deviceCard).join("")}</details>`;
    })
    .join("");
}
main.addEventListener(
  "toggle",
  (e) => {
    const type = e.target.dataset.type;
    if (type && !main.querySelector("#filter")?.value.trim())
      groupState.set(type, e.target.open);
  },
  true,
);
function floorControlSettings(floor, label) {
  const selected = data.floorControls?.[floor] || {};
  const choices = data.rooms.flatMap((room) =>
    room.devices.map((d) => ({
      ...d,
      label: room.name + " · " + (prefs[d.id]?.name || d.name),
    })),
  );
  const picker = (key, title, devices) =>
    `<label>${title}<select data-floor-setting="${key}" data-floor-id="${esc(floor)}"><option value="">None</option>${devices.map((d) => `<option value="${esc(d.id)}" ${d.id === selected[key] ? "selected" : ""}>${esc(d.label || prefs[d.id]?.name || d.name)}</option>`).join("")}</select></label>`;
  return `<details class="floor-settings"><summary class="disclosure">Floor header · ${esc(label)}</summary>
    ${picker(
      "thermostat",
      "Floor thermostat",
      choices.filter((d) => d.id.startsWith("climate.") && d.modes?.length),
    )}
    ${picker(
      "sensor",
      "Floor temperature sensor",
      choices.filter((d) => d.ambientTemperature),
    )}
    ${picker("vacuum", "Floor vacuum", data.robots)}
    <label class="floor-light-option"><input type="checkbox" data-floor-setting="lightsOff" data-floor-id="${esc(floor)}" ${selected.lightsOff ? "checked" : ""}> Show an all-lights-off button</label>
    <small>The vacuum cleans mapped rooms shown on this screen. Guest devices must be shared with the profile.</small>
    </details>`;
}
function settings(r) {
  const hidden = data.layoutHidden;
  const roomHidden = hidden.rooms.includes(r.id);
  const floorHidden = hidden.floors.includes(r.floorId);
  const originRoom = data.rooms.find((room) => room.id === configurationRoom);
  return (
    `${originRoom ? `<button id="back-to-room">‹ Back to ${esc(originRoom.name)}</button>` : ""}<h1>Devices</h1>${deviceScreenPicker()}<button id="arrange">↕ Reorder floors, rooms & devices</button>${guestProfiles.length ? `<button id="copy-guest">Copy Family to Guest →</button>` : ""}<p>Changes save automatically across browsers. Hidden devices stay here for editing.</p>
    ${data.robots.length ? `<details class="device-type" open><summary class="disclosure">Vacuums · Whole home</summary>${data.robots.map((v) => `<div class="line">${title(v.name)} ${visibility(v)}${visible(v) ? deviceSchedules(v) : ""}</div>`).join("")}</details>` : ""}
    <h2>Room devices</h2><select aria-label="Room" id="area">${data.rooms.map((a) => `<option value="${a.id}" ${r.id === a.id ? "selected" : ""}>${esc(a.name)}${hidden.rooms.includes(a.id) || hidden.floors.includes(a.floorId) ? " · Hidden" : ""}</option>`).join("")}</select>
    <fieldset class="layout-visibility"><legend>Visibility on ${screen !== "family" ? esc(profileLabel()) : "Family"}</legend>
      <label><input type="checkbox" data-layout-kind="floor" data-layout-id="${esc(r.floorId)}" ${floorHidden ? "" : "checked"}> Show floor · ${esc(r.floor)}</label>
      <label><input type="checkbox" data-layout-kind="room" data-layout-id="${esc(r.id)}" ${roomHidden ? "" : "checked"}> Show room · ${esc(r.name)}</label>
      ${floorHidden ? "<small>Show this floor to see any of its rooms.</small>" : ""}
    </fieldset>
    ${floorControlSettings(r.floorId, r.floor)}
    <div class="tabs actions"><button class="preview" data-area="${r.id}" ${roomHidden || floorHidden ? "disabled" : ""}>View room →</button><button data-hide="${r.id}">Hide all devices</button></div><input id="filter" type="search" placeholder="Filter names or entity IDs" aria-label="Filter devices">` +
    `<div id="device-groups">${deviceGroups(r)}</div>`
  );
}
const vacuumButtons = {
  pause: '<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  resume: '<path d="m8 5 11 7-11 7z"/>',
  return_to_base:
    '<path d="M3 10 12 3l9 7v11h-6v-7H9v7H3Z"/>',
};
const vacuumButton = (action, label) =>
  `<button class="icon-only" data-action="${action}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">${vacuumButtons[action]}</svg></button>`;
function clean() {
  const v = data.robots.find((v) => v.id === robot) || data.robots[0];
  if (!v) return "<h1>No Roborock found</h1>";
  robot = v.id;
  const active = ["cleaning", "paused", "returning"].includes(v.state);
  const list = Object.entries(v.rooms);
  return `<h1>${title(v.name)}</h1>${deviceSchedules(v)}
 <div class="line mint">${title(v.state)} ${v.map ? " · " + esc(v.map) : ""}<span>${Number.isFinite(Number(v.battery)) ? v.battery + "% battery" : ""}</span></div>
 ${v.room && !["unavailable", "unknown"].includes(v.room) ? `<h2>${active ? "Current" : "Last reported"} room · ${esc(v.room)}</h2>` : ""}
 ${active && Number.isFinite(Number(v.progress)) ? `<progress max="100" value="${v.progress}"></progress> ${v.progress}%` : ""}
 ${active ? `<div class="vacuum-controls">${v.state === "cleaning" ? vacuumButton("pause", "Pause") : v.state === "paused" ? vacuumButton("resume", "Resume") : ""}${vacuumButton("return_to_base", "Dock")}</div>` : ""}
 ${v.image ? `<details ${active ? "open" : ""}><summary>Roborock map</summary><img class="map" src="${base()}/photo/${v.id}" alt="Vacuum map"></details>` : ""}
 ${!list.length ? "<p>No active room map available.</p>" : active ? "" : `<h2>Choose rooms</h2><div class="grid">${list.map(([id, n]) => `<button class="zone ${chosen.has(id) ? "selected" : ""}" data-zone="${id}">${photo(data.rooms.find((r) => r.name.toLowerCase() === n.toLowerCase()))}<b>${esc(n)} ${chosen.has(id) ? "✓" : "＋"}</b></button>`).join("")}</div><button class="go" data-action="clean" ${chosen.size ? "" : "disabled"}>Clean ${chosen.size || ""} room${chosen.size === 1 ? "" : "s"}</button>`}`;
}
const routes = {
  home: "home",
  room: "room",
  thermostat: "thermostat",
  settings: "devices",
  plans: "schedules",
  clean: "clean",
  account: "account",
};
let planId, planRoom, planDevice, thermostatId, loadedScreen, configurationRoom;
function selectedThermostat() {
  for (const room of data.rooms) {
    const device = roomClimates(room).find((item) => item.id === thermostatId);
    if (device) return { device, room };
  }
}
function thermostatSettings() {
  const selected = selectedThermostat();
  if (!selected) return "<h1>Thermostat settings</h1><p>Thermostat unavailable.</p>";
  const { device, room } = selected;
  const off = device.state === "off";
  const canPower = off ? device.canTurnOn : device.canTurnOff && !["unknown", "unavailable"].includes(device.state);
  return `<h1>${esc(room.name)}</h1>${climate(device, name(device))}
    ${canPower ? `<button type="button" data-thermostat-power>Turn ${off ? "on" : "off"}</button>` : ""}`;
}
const onlyGuestRoom = () =>
  guest && loadedScreen === screen && data.rooms.length === 1
    ? data.rooms[0]
    : undefined;
const cleanVisible = () =>
  !hiddenTabs().includes("clean") && data?.robots.some(visible);
function writeRoute(replace = false) {
  if (invitationCode()) return;
  if (guest && page === "room" && loadedScreen !== screen) return;
  const params = new URLSearchParams();
  if (admin && screen !== "family") params.set("screen", screen);
  const homeHash = "#/home" + (params.size ? "?" + params : "");
  if ((page === "room" || page === "settings") && area)
    params.set("room", area);
  if (page === "plans" && planId) params.set("edit", planId);
  if (page === "plans" && planRoom) params.set("room", planRoom);
  if (page === "plans" && planDevice) params.set("device", planDevice);
  if (page === "thermostat" && thermostatId) params.set("device", thermostatId);
  const hash = "#/" + routes[page] + (params.size ? "?" + params : "");
  const directRoom = page === "room" && onlyGuestRoom();
  if (page === "room" && !directRoom) {
    const currentHasParent = history.state?.roomParent === homeHash;
    if (currentHasParent && location.hash === hash) return;
    if (!currentHasParent && location.hash !== homeHash) {
      // A direct room link needs a Home entry without leaving an extra room in history.
      history[replace ? "replaceState" : "pushState"](null, "", homeHash);
    }
    history[currentHasParent ? "replaceState" : "pushState"](
      { roomParent: homeHash },
      "",
      hash,
    );
    return;
  }
  if (location.hash !== hash || (directRoom && history.state?.roomParent)) {
    const fromRoom = page === "settings" && configurationRoom;
    const updateConfiguration =
      fromRoom && history.state?.configurationRoom === fromRoom;
    history[replace || updateConfiguration ? "replaceState" : "pushState"](
      fromRoom ? { configurationRoom: fromRoom } : null,
      "",
      hash,
    );
  }
}
function highlightTab() {
  for (const button of nav.querySelectorAll("[data-page]")) {
    const tab = button.dataset.page;
    button.hidden = tab === "clean" ? !cleanVisible() : !canOpenPage(tab);
    button.classList.toggle("active", tab === (page === "room" ? "home" : page));
  }
  nav.hidden =
    page === "thermostat" ||
    (guest && !nav.querySelector('button:not([hidden]):not([data-page="home"])'));
}
async function navigate(
  next,
  { roomId, profile = screen, edit, device, replace = false, fromRoom } = {},
) {
  if (!canOpenPage(next, profile)) next = "home";
  if (admin && profile !== "family") previewProfile = profile;
  if (profile !== screen) {
    chosen.clear();
    robot = undefined;
  }
  screen = profile;
  configurationRoom =
    next === "settings"
      ? (fromRoom ??
        (page === "settings" && !replace ? configurationRoom : undefined))
      : undefined;
  page = next;
  if (roomId && page !== "plans") area = roomId;
  planId = edit;
  planRoom = page === "plans" && !device ? roomId : undefined;
  planDevice = page === "plans" ? device : undefined;
  thermostatId = page === "thermostat" ? device : undefined;
  writeRoute(replace);
  highlightTab();
  window.scrollTo(0, 0);
  if (
    loadedScreen === screen &&
    ["home", "room", "clean"].includes(page) &&
    !(guest && page === "home")
  ) {
    render();
    return refresh();
  }
  main.textContent = "Loading…";
  const rev = ++version;
  await saving;
  if (rev !== version) return;
  if (page === "account") {
    await Promise.all([account(user), refresh()]);
    return;
  }
  await refresh(true);
}
function restoreRoute() {
  // A same-page invitation is redeemed on reload, before restoring a route.
  if (invitationCode()) return;
  const [slug, query] = location.hash.slice(2).split("?");
  const params = new URLSearchParams(query);
  const next =
    Object.keys(routes).find((key) => routes[key] === slug) || "home";
  const requested = params.get("screen");
  const profile =
    user.role === "guest"
      ? user.profile
      : admin && guestProfiles.some((item) => item.id === requested)
        ? requested
        : "family";
  area = undefined;
  return navigate(next, {
    profile,
    roomId: params.get("room"),
    fromRoom: history.state?.configurationRoom,
    edit: params.get("edit"),
    device: params.get("device"),
    replace: true,
  });
}
function render() {
  if (!data) return;
  if (!cleanVisible() && page === "clean") page = "home";
  if (page === "room" && !data.rooms.some((r) => r.id === area)) page = "home";
  const directRoom = onlyGuestRoom();
  if (page === "home" && directRoom) {
    page = "room";
    area = directRoom.id;
  }
  const r = data.rooms.find((a) => a.id === area) || data.rooms[0];
  if (page === "settings") {
    if (!r) page = "home";
    else area = r.id;
  }
  writeRoute(true);
  highlightTab();
  if (page === "thermostat") {
    main.innerHTML = thermostatSettings();
    return;
  }
  main.innerHTML =
    page === "home"
      ? home()
      : page === "room"
        ? room(r)
        : page === "settings"
          ? settings(r)
          : clean();
}
async function refresh(force = false, background = false) {
  const rev = ++version;
  try {
    await saving;
    if (rev !== version) return;
    const old = localStorage.getItem("prefs");
    if (old && admin) {
      await persist(".", JSON.parse(old));
      localStorage.removeItem("prefs");
    }
    const roomCounts = (page === "room" || (guest && page === "home")) && canOpenPage("plans");
    const fetchCounts = roomCounts && (!background || loadedScreen !== screen || !data?.scheduleCounts);
    const response = await fetch(
      base() + (page === "settings" ? "/editor" : fetchCounts ? "/home?counts=1" : "/home"),
    );
    if (response.status === 401) {
      location.reload();
      return;
    }
    const next = await response.json();
    if (rev !== version) return;
    if (roomCounts && !fetchCounts && loadedScreen === screen)
      next.scheduleCounts = data.scheduleCounts;
    prefs = next.prefs;
    const changed = JSON.stringify(next) !== JSON.stringify(data);
    data = next;
    loadedScreen = page === "settings" ? undefined : screen;
    status.textContent = "● Connected";
    if (page === "plans" || page === "account") {
      highlightTab();
      if (page === "plans")
        await plans(
          base(),
          data,
          planRoom,
          planId,
          (edit, replace, device = planDevice, roomId = planRoom) =>
            navigate("plans", { edit, replace, device, roomId }),
          planDevice,
        );
      return;
    }
    if (force || (changed && page !== "settings")) render();
  } catch {
    status.textContent = "Offline · retrying";
    if (!data) main.textContent = "Home Assistant unavailable";
  }
}
function enablePullToRefresh() {
  const threshold = 120;
  const dragStart = 24;
  const indicator = document.createElement("div");
  indicator.className = "pull-refresh";
  indicator.hidden = true;
  indicator.setAttribute("role", "status");
  document.body.append(indicator);
  let start;
  let armed = false;

  function canRefresh() {
    if (
      busy ||
      pullRefreshing ||
      (page === "plans" && planId) ||
      document.querySelector("dialog[open]")
    )
      return false;
    return !Array.from(
      main.querySelectorAll("form input, form select, form textarea"),
    ).some((input) =>
      input.matches("select")
        ? input.selectedIndex !==
          Math.max(
            0,
            Array.from(input.options).findIndex(
              (option) => option.defaultSelected,
            ),
          )
        : input.matches('[type="checkbox"], [type="radio"]')
          ? input.checked !== input.defaultChecked
          : input.value !== input.defaultValue,
    );
  }
  function reset() {
    start = undefined;
    armed = false;
    indicator.hidden = true;
  }
  function insideScrollablePanel(target) {
    for (let element = target; element && element !== document.body; element = element.parentElement) {
      if (
        element.scrollHeight > element.clientHeight + 1 &&
        /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)
      ) return true;
    }
    return false;
  }
  window.addEventListener(
    "touchstart",
    (event) => {
      if (pullRefreshing) return;
      reset();
      if (
        window.scrollY > 1 ||
        event.touches.length !== 1 ||
        !canRefresh() ||
        event.target.closest("button, a, input, select, textarea, summary, nav") ||
        insideScrollablePanel(event.target)
      )
        return;
      const touch = event.touches[0];
      start = { x: touch.clientX, y: touch.clientY };
    },
    { passive: true },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      if (!start) return;
      if (event.touches.length !== 1) return reset();
      const touch = event.touches[0];
      const down = touch.clientY - start.y;
      const across = Math.abs(touch.clientX - start.x);
      if (down < -8 || (across > dragStart && across * 1.5 > down)) return reset();
      if (down < dragStart) {
        armed = false;
        indicator.hidden = true;
        return;
      }
      if (window.scrollY > 1) return reset();
      if (event.cancelable) event.preventDefault();
      armed = down >= threshold;
      indicator.textContent = armed ? "Release to refresh" : "Pull to refresh";
      indicator.hidden = false;
    },
    { passive: false },
  );
  window.addEventListener(
    "touchcancel",
    () => {
      if (!pullRefreshing) reset();
    },
    { passive: true },
  );
  window.addEventListener(
    "touchend",
    async () => {
      if (!start) return;
      if (!armed || !canRefresh()) return reset();
      start = undefined;
      pullRefreshing = true;
      indicator.textContent = "Refreshing…";
      try {
        if (page === "account") {
          await account(user);
        } else {
          await refresh(true);
        }
      } catch {
        status.textContent = "Could not refresh";
      } finally {
        pullRefreshing = false;
        reset();
      }
    },
    { passive: true },
  );
}
document.oninput = ({ target: t }) => {
  if (t.id !== "filter") return;
  for (const card of main.querySelectorAll(".device")) {
    const input = card.querySelector("[data-name]");
    card.hidden = ![
      input.value,
      input.placeholder,
      input.dataset.name.split("@")[0],
      typeLabels[card.closest("details").dataset.type],
    ]
      .join(" ")
      .toLowerCase()
      .includes(t.value.toLowerCase().trim());
  }
  for (const group of main.querySelectorAll("[data-type]")) {
    const type = group.dataset.type;
    group.hidden = !group.querySelector(".device:not([hidden])");
    group.open = t.value.trim()
      ? !group.hidden
      : (groupState.get(type) ?? ["light", "switch"].includes(type));
  }
};
document.onchange = ({ target: t }) => {
  if (t.dataset.floorSetting) {
    const url = base();
    const change = {
      floor: t.dataset.floorId,
      key: t.dataset.floorSetting,
      value: t.type === "checkbox" ? t.checked : t.value,
    };
    data.floorControls[change.floor] ??= {};
    data.floorControls[change.floor][change.key] = change.value;
    status.textContent = "Saving…";
    saving = saving
      .then(async () => {
        const response = await fetch(url + "/floor-controls", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(change),
          keepalive: true,
        });
        if (!response.ok) throw Error();
        status.textContent = "✓ Saved";
      })
      .catch(() => {
        alert("Could not save this floor control.");
        refresh(true);
      });
    return;
  }
  if (t.id === "device-screen-picker" && admin)
    return navigate(page, { profile: t.value });
  if (t.dataset.layoutKind) {
    const url = base();
    const change = {
      kind: t.dataset.layoutKind,
      id: t.dataset.layoutId,
      hidden: !t.checked,
    };
    const ids = data.layoutHidden[change.kind === "floor" ? "floors" : "rooms"];
    if (change.hidden) ids.push(change.id);
    else ids.splice(ids.indexOf(change.id), 1);
    render();
    status.textContent = "Saving…";
    saving = saving
      .then(async () => {
        const result = await fetch(url + "/layout-visibility", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(change),
          keepalive: true,
        });
        if (!result.ok) throw Error();
        status.textContent = "✓ Saved";
      })
      .catch(() => {
        alert(
          "Could not save visibility. Check the current room and floor settings.",
        );
        refresh(true);
      });
    return;
  }
  if (t.dataset.dim)
    return control({
      action: "brightness",
      ids: t.dataset.dim.split(","),
      value: Number(t.value),
    });
  if (t.dataset.selectEntity && t.value !== "") {
    t.disabled = true;
    return control({
      action: "select",
      id: t.dataset.selectEntity,
      value: JSON.parse(t.value),
    }).then((ok) => {
      if (!ok && t.isConnected) render();
    });
  }
  if (t.dataset.mode) {
    t.disabled = true;
    return control({
      action: "mode",
      id: t.dataset.mode,
      value: t.value,
    }).finally(() => refresh(true));
  }
  if (t.id === "area") {
    area = t.value;
    writeRoute();
    render();
    return;
  }
  const id =
    t.dataset.name ||
    t.dataset.light ||
    t.dataset.visible ||
    t.dataset.header ||
    t.dataset.guestControl;
  if (!id) return;
  prefs[id] ??= {};
  if (t.dataset.guestControl) {
    prefs[id].guestControl = t.checked;
  } else if (t.dataset.header) {
    prefs[id].header = t.checked;
    if (t.checked) {
      prefs[id].hidden = false;
      t.closest(".device").querySelector("[data-visible]").checked = true;
    }
  } else if (t.dataset.name) prefs[id].name = t.value.trim();
  else if (t.dataset.visible) {
    prefs[id].hidden = !t.checked;
    const pin = t.closest(".device")?.querySelector("[data-header]");
    const guestToggle = t
      .closest(".device")
      ?.querySelector("[data-guest-control]");
    if (guestToggle) guestToggle.disabled = !t.checked;
    if (pin) pin.checked = t.checked && !!prefs[id].header;
    if (data.robots.some((v) => v.id === id)) {
      chosen.clear();
      render();
    }
  } else {
    prefs[id].light = t.checked;
    groupState.set(t.checked ? "light" : "switch", true);
    const room = data.rooms.find(
      (r) => r.id === main.querySelector("#area").value,
    );
    main.querySelector("#device-groups").innerHTML = deviceGroups(room);
    main
      .querySelector("#filter")
      .dispatchEvent(new Event("input", { bubbles: true }));
  }
  const url = base(),
    key = t.dataset.guestControl
      ? "guestControl"
      : t.dataset.name
        ? "name"
        : t.dataset.light
          ? "light"
          : t.dataset.header
            ? "header"
            : "hidden";
  const patch = {
    [id]: {
      [key]: prefs[id][key],
      ...(t.dataset.header && t.checked ? { hidden: false } : {}),
    },
  };
  status.textContent = "Saving…";
  saving = saving
    .then(() => persist(url, patch))
    .then(() => (status.textContent = "✓ Saved"))
    .catch(() => {
      status.textContent = "Save failed";
      alert(
        "Could not save this change. Reopen Devices to check your settings.",
      );
    });
};
document.onclick = async (e) => {
  const link = e.target.closest("[data-schedule-device]");
  if (link && user && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    return navigate("plans", { device: link.dataset.scheduleDevice });
  }
  const b = e.target.closest("button");
  if (!b || !user || busy) return;
  const d = b.dataset;
  if (d.floorAction) {
    const floor = d.floorId;
    if (d.floorAction === "climate") {
      return openRoomClimate(
        () =>
          data.rooms
            .flatMap((room) => roomClimates(room))
            .filter(
              (item) => item.id === data.floorHeaders?.[floor]?.thermostat,
            ),
        name,
        control,
      );
    }
    if (d.floorAction === "lights")
      return control({ action: "floor-lights-off", floor });
    if (d.floorAction === "clean") {
      const vacuum = data.floorHeaders?.[floor]?.vacuum;
      if (await control({ action: "floor-clean", floor })) {
        robot = vacuum;
        chosen.clear();
        return navigate("clean");
      }
    }
    return;
  }
  if (d.coverAction || d.lockAction) {
    const id = b.closest("[data-entity]").dataset.entity;
    const device = data.rooms
      .find((r) => r.id === area)
      ?.devices.find((item) => item.id === id);
    if (device && entryControl(device))
      return d.lockAction
        ? operateLock(device, d.lockAction)
        : operateCover(device, d.coverAction);
  }
  if (d.climateRoom) {
    const getThermostats = () =>
      roomClimates(data.rooms.find((r) => r.id === d.climateRoom));
    return openRoomClimate(getThermostats, name, control);
  }
  if (d.run) return control({ action: "run", id: d.run });
  if (d.press) return control({ action: "press", id: d.press });
  if (b.id === "copy-guest" && admin) {
    busy = true;
    try {
      await saving;
      const result = await fetch("./editor");
      if (!result.ok) throw Error();
      copyDialog(
        await result.json(),
        document.querySelector("#area").value,
        guestProfiles,
        previewProfile,
        async (id, destination) => {
          if (id) area = id;
          screen = destination;
          previewProfile = destination;
          writeRoute();
          robot = undefined;
          chosen.clear();
          await refresh(true);
          status.textContent = "✓ Copied to " + profileLabel();
        },
      );
    } catch {
      alert("Could not load Family settings.");
    } finally {
      busy = false;
    }
    return;
  }
  if (d.oven && screen === "family") {
    const oven = data.rooms
      .flatMap((r) => r.devices)
      .find((x) => x.id === d.oven);
    if (!oven) return;
    openOven(oven, d.task, prefs, async (req) => {
      busy = true;
      try {
        for (let i = 0; i < 4; i++) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const response = await fetch("./home");
          if (!response.ok) return false;
          const next = await response.json();
          const current = next.rooms
            .flatMap((r) => r.devices)
            .find((x) => x.id === req.id);
          if (page === "room" && screen === "family") {
            if (data.scheduleCounts) next.scheduleCounts = data.scheduleCounts;
            data = next;
            prefs = next.prefs;
            render();
          }
          if (
            current &&
            (req.action === "stop"
              ? current.mode === "off"
              : req.action === "timer"
                ? current.timer > 0
                : req.action === "clear"
                  ? current.timer === 0
                  : current.mode === req.mode && current.target === req.temp)
          )
            return true;
        }
        return false;
      } finally {
        busy = false;
      }
    });
    return;
  }
  if (d.floor) {
    const expanded = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(expanded));
    document.getElementById(b.getAttribute("aria-controls")).hidden = !expanded;
    localStorage.setItem(floorKey(d.floor), expanded ? "open" : "closed");
    return;
  }
  if (b.id === "arrange" && admin && page === "settings") {
    arrange({
      data,
      room: data.rooms.find((r) => r.id === area) || data.rooms[0],
      screen: screen === "family" ? "family" : "guest",
      base: base(),
      visible,
      done: (id) => {
        if (page !== "settings") return;
        area = id;
        writeRoute();
        refresh(true);
      },
    });
    return;
  }
  if (d.hide) {
    if (
      !confirm("Hide every device in this room on the " + screen + " screen?")
    )
      return;
    const devices = data.rooms.find((r) => r.id === d.hide).devices;
    const url = base();
    saving = saving
      .then(() =>
        persist(
          url,
          Object.fromEntries(devices.map((d) => [d.id, { hidden: true }])),
        ),
      )
      .catch(() => alert("Could not hide devices"));
    return refresh(true);
  }
  if (b.hasAttribute("data-thermostat-power")) {
    const selected = selectedThermostat();
    if (!selected) return;
    const { device } = selected;
    return control({
      action: "climate-power",
      id: device.id,
      value: { on: device.state === "off", previous: device.state },
    });
  }
  if (d.thermo) {
    const id = b.closest("[data-climate]").dataset.climate;
    const item = data.rooms.flatMap((r) => r.devices).find((x) => x.id === id);
    return editClimate(item, name(item), d.thermo, control);
  }
  if (d.page === "home" && page === "room") {
    if (onlyGuestRoom()) return;
    if (history.state?.roomParent) return history.back();
  }
  if (d.page)
    return navigate(d.page, {
      roomId: d.room,
      edit: d.room ? "new" : undefined,
    });
  if (b.id === "exit-guest-preview" && admin)
    return navigate("home", { profile: "family" });
  if (b.id === "back-to-room" && configurationRoom) return history.back();
  if (d.edit)
    return navigate("settings", {
      roomId: d.edit,
      fromRoom: page === "room" ? area : undefined,
    });
  if (d.area) return navigate("room", { roomId: d.area });
  if (["plans", "account"].includes(page)) return;
  if (!data) return;
  if (d.toggle || d.action) {
    const ids = d.toggle?.split(",");
    const on =
      ids &&
      !data.rooms.some((r) =>
        r.devices.some((x) => ids.includes(x.id) && x.state === "on"),
      );
    const action = d.action || "lights";
    busy = true;
    status.textContent = "Sending…";
    try {
      const res = await fetch(base() + "/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ids,
          on,
          id: d.segment ? data.robots.find(visible).id : robot,
          area: d.cleanArea,
          segments: d.segment
            ? d.segment.split(",").map(Number)
            : Array.from(chosen, Number),
        }),
      });
      if (!res.ok) throw Error();
      chosen.clear();
      if (action === "clean") {
        page = "clean";
        writeRoute();
        window.scrollTo(0, 0);
      }
      await new Promise((r) => setTimeout(r, 800));
      await refresh(true);
    } catch {
      status.textContent = "Command failed";
    } finally {
      busy = false;
    }
    return;
  }
  if (d.robot) {
    robot = d.robot;
    chosen.clear();
  }
  if (d.zone) {
    if (chosen.has(d.zone)) chosen.delete(d.zone);
    else chosen.add(d.zone);
  } else window.scrollTo(0, 0);
  render();
};
if (user) {
  document.querySelector("[data-page=settings]").hidden = !admin;
  window.addEventListener("popstate", restoreRoute);
  enablePullToRefresh();
  await restoreRoute();
  setInterval(() => {
    if (
      !document.hidden &&
      !busy &&
      !pullRefreshing &&
      !["plans", "account", "settings"].includes(page)
    )
      refresh(false, true);
  }, 10000);
}
