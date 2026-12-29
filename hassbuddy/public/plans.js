import { esc, post } from "./account.js";
import { coolTargetForHeat, formatTemperature } from "./climate.js";
const main = document.querySelector("main");
let showKasaNativeSchedules = false;
const editIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6 4 4M4 20l4.8-1L20 7.8a1.4 1.4 0 0 0 0-2l-1.8-1.8a1.4 1.4 0 0 0-2 0L5 15.2Z"/></svg>';
const saveIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z"/><path d="M7 3v6h9V3M7 21v-8h10v8"/></svg>';
const scheduleIcon = (path) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
const calendarIcon = scheduleIcon("M4 5h16v15H4zM4 10h16M8 3v4m8-4v4");
const clockIcon = scheduleIcon("M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zm0-16v6l4 2");
const powerIcon = scheduleIcon("M12 3v9M7 6a8 8 0 1 0 10 0");
const duplicateIcon = scheduleIcon("M8 8h12v12H8zM16 4H4v12");
const deleteIcon = scheduleIcon("M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5");
const refreshIcon = scheduleIcon("M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5");
function scheduleIconButton(attributes, label, icon) {
  return `<button ${attributes} aria-label="${esc(label)}" title="${esc(label)}">${icon}</button>`;
}
function scheduleTools(index, locked = false) {
  return `<div class="schedule-tools">${locked ? "" : `
    <button type="button" data-editplan="${index}" aria-label="Edit" title="Edit">${editIcon}</button>
    <button type="button" data-remove="${index}" aria-label="Delete" title="Delete">${deleteIcon}</button>`}
    <button type="button" data-duplicate="${index}" aria-label="Duplicate" title="Duplicate">${duplicateIcon}</button>
  </div>`;
}
function scheduleInstances(index) {
  return `<details class="schedule-instances" data-instances="${index}"><summary class="disclosure"><span>${calendarIcon}Upcoming instances</span><small>Next 2 weeks</small></summary><div class="instance-list" aria-live="polite"></div></details>`;
}
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const types = {
  fixed: "Fixed time",
  candles: "Candle lighting",
  havdalah: "Havdalah",
  sunrise: "Sunrise",
  sunset: "Sunset",
  alos: "Alos",
  chatzos: "Chatzos",
  plag: "Plag",
  night: "Tzeis",
};
const hebrewTypes = {
  regular: "Regular weekday",
  erev_shabbos: "Erev Shabbos",
  erev_yom_tov: "Erev Yom Tov",
  shabbos: "Shabbos",
  yom_tov: "Yom Tov",
  motzei_shabbos: "Motzei Shabbos",
  motzei_yom_tov: "Motzei Yom Tov",
  chol_hamoed: "Chol Hamoed",
  holiday: "Specific Jewish holiday",
};
// Kasa matches hdate 1.2.2 holiday names exactly.
const holidayNames = {
  rosh_chodesh: "Rosh Chodesh",
  erev_rosh_hashana: "Erev Rosh Hashana",
  rosh_hashana_i: "Rosh Hashana (Day 1)",
  rosh_hashana_ii: "Rosh Hashana (Day 2)",
  tzom_gedaliah: "Tzom Gedaliah",
  erev_yom_kippur: "Erev Yom Kippur",
  yom_kippur: "Yom Kippur",
  erev_sukkot: "Erev Sukkos",
  sukkot: "Sukkos (Day 1)",
  sukkot_ii: "Sukkos (Day 2)",
  hol_hamoed_sukkot: "Chol Hamoed Sukkos",
  hoshana_raba: "Hoshana Rabba",
  shmini_atzeret: "Shemini Atzeres",
  simchat_torah: "Simchas Torah",
  chanukah: "Chanukah",
  asara_btevet: "Asara B’Teves",
  tu_bshvat: "Tu B’Shvat",
  taanit_esther: "Taanis Esther",
  purim: "Purim",
  shushan_purim: "Shushan Purim",
  erev_pesach: "Erev Pesach",
  pesach: "Pesach (Day 1)",
  pesach_ii: "Pesach (Day 2)",
  hol_hamoed_pesach: "Chol Hamoed Pesach",
  pesach_vii: "Pesach (Day 7)",
  pesach_viii: "Pesach (Day 8)",
  lag_bomer: "Lag B’Omer",
  erev_shavuot: "Erev Shavuos",
  shavuot: "Shavuos (Day 1)",
  shavuot_ii: "Shavuos (Day 2)",
  tzom_tammuz: "17 Tammuz",
  tisha_bav: "Tisha B’Av",
  tu_bav: "Tu B’Av",
  yom_hashoah: "Yom HaShoah",
  yom_hazikaron: "Yom HaZikaron",
  yom_haatzmaut: "Yom HaAtzmaut",
  yom_yerushalayim: "Yom Yerushalayim",
  family_day: "Family Day",
  memorial_day_unknown:
    "Memorial Day for Fallen Soldiers Whose Burial Place Is Unknown",
  rabin_memorial_day: "Rabin Memorial Day",
  zeev_zhabotinsky_day: "Ze’ev Jabotinsky Day",
};
function holidayOptions(current, diaspora) {
  const excluded =
    diaspora === undefined
      ? []
      : diaspora
        ? [
            "family_day",
            "memorial_day_unknown",
            "rabin_memorial_day",
            "zeev_zhabotinsky_day",
          ]
        : ["sukkot_ii", "pesach_ii", "pesach_viii", "shavuot_ii"];
  const options = Object.entries(holidayNames).filter(
    ([key]) => key === current || !excluded.includes(key),
  );
  if (current && !Object.hasOwn(holidayNames, current))
    options.push([current, current]);
  return options
    .map(
      ([id, label]) =>
        `<option value="${esc(id)}" ${current === id ? "selected" : ""}>${esc(label)}</option>`,
    )
    .join("");
}
const kasaReferences = [
  "fixed",
  "candles",
  "havdalah",
  "sunrise",
  "sunset",
  "chatzos",
];
const standardReferences = ["fixed", "sunrise", "sunset"];
const checked = (v) => (v ? "checked" : "");
const choice = (key, v, label, selected) =>
  `<label><input type="checkbox" name="${key}" value="${esc(v)}" ${checked(selected)}>${esc(label)}</label>`;
const time = (k, v, diaspora) =>
  `<fieldset data-time="${k}"><legend>${k === "start" ? "Start" : "End"}</legend><select aria-label="${k === "start" ? "Start" : "End"} time reference" name="${k}">${Object.entries(
    types,
  )
    .map(
      ([key, label]) =>
        `<option value="${key}" ${v.key === key ? "selected" : ""}>${label}</option>`,
    )
    .join(
      "",
    )}</select><input type="time" name="${k}Time" value="${esc(v.time || "18:00")}">
    <label>Offset in minutes<input type="number" min="-180" max="180" name="${k}Offset" value="${esc(v.offset || 0)}"></label>
    <label data-event-date hidden>Local date<input type="date" name="${k}Date" value="${esc(v.date || "")}"></label>
    <div data-hebrew-days hidden>
      <fieldset><legend>Hebrew day types</legend>
      ${Object.entries(hebrewTypes)
        .slice(0, 5)
        .map(([key, label]) =>
          choice(k + "Hebrew", key, label, v.dayTypes?.includes(key)),
        )
        .join("")}
      <details ${v.dayTypes?.some((day) => Object.keys(hebrewTypes).indexOf(day) >= 5) ? "open" : ""}><summary>More Hebrew day types</summary>
      ${Object.entries(hebrewTypes)
        .slice(5)
        .map(([key, label]) =>
          choice(k + "Hebrew", key, label, v.dayTypes?.includes(key)),
        )
        .join("")}</details>
      <label hidden data-holiday>Jewish holiday<select name="${k}Holiday"><option value="">Choose a holiday</option>${holidayOptions(v.holiday, diaspora)}</select></label></fieldset>
      <fieldset><legend>Civil weekdays</legend><div class="days">${days.map((day, i) => choice(k + "Civil", i, day, !v.weekdays || v.weekdays.includes(String(i)))).join("")}</div>
      <small>Weekdays follow the time the action actually runs. Friday night is still Friday.</small></fieldset>
    </div>
  </fieldset>`;
function displayClock(value) {
  const parsed = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(value);
  if (!parsed || Number(parsed[1]) > 23) return value || "";
  const hours = Number(parsed[1]);
  return `${hours % 12 || 12}:${parsed[2]} ${hours < 12 ? "AM" : "PM"}`;
}
function pretty(n, cal) {
  const d = cal.days[Math.floor(n / 1440) + 1];
  const minutes = ((n % 1440) + 1440) % 1440;
  return (
    (d ? days[d.dow] + " " + d.date.slice(5) : "Next week") +
    " · " +
    displayClock(Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0"))
  );
}
const preview = (r, cal, actionLabel) =>
  `<div class="schedule-preview">${r.overlap?.length ? `<p>Conflict with ${esc(r.overlap.join(", "))}</p>` : ""}${r.missing.map((x) => `<p>${esc(x)}</p>`).join("")}${
    r.events
      ? r.events
          .map(
            (event) =>
              `<p>${esc(event.date)} · ${esc(displayClock(event.time))} · ${esc(actionLabel || eventActionLabel(event))}${event.day_type ? " · " + esc(event.day_type) : ""}</p>`,
          )
          .join("") || "No events in the next 14 days"
      : r.blocks
          .map(
            (b) =>
              `<p>${pretty(b.from, cal)}${r.end === null ? "" : " → " + pretty(b.to, cal)}</p>`,
          )
          .join("") || "No matching times this week"
  }</div>`;
function targetPicker(devices, targets, key = "target") {
  const selected = new Set(targets);
  const floors = new Map();
  for (const d of devices) {
    if (!floors.has(d.floorId))
      floors.set(d.floorId, { name: d.floor, rooms: new Map() });
    const rooms = floors.get(d.floorId).rooms;
    if (!rooms.has(d.room))
      rooms.set(d.room, { name: d.roomName, devices: [] });
    rooms.get(d.room).devices.push(d);
    selected.delete(d.id);
  }
  const group = (type, label, open, content) =>
    `<details class="target-${type}" ${open ? "open" : ""}><summary class="disclosure">${esc(label)}<span class="selection" aria-live="polite"></span></summary>${content}</details>`;
  const tree = Array.from(floors.values(), (floor) => {
    const rooms = Array.from(floor.rooms.values(), (r) => {
      const open =
        r.devices.some((d) => targets.includes(d.id)) ||
        (floors.size === 1 && floor.rooms.size === 1);
      return group(
        "room",
        r.name,
        open,
        r.devices
          .map((d) => choice(key, d.id, d.name, targets.includes(d.id)))
          .join(""),
      );
    }).join("");
    return group("floor", floor.name, true, rooms);
  }).join("");
  const other = selected.size
    ? group(
        "floor",
        "Other saved targets",
        true,
        Array.from(selected, (id) => choice(key, id, id, true)).join(""),
      )
    : "";
  return tree + other || "No matching devices on this screen.";
}
const kinds = {
  power: "Lights & switches",
  climate: "Thermostat",
  vacuum: "Vacuum",
  cover: "Door",
  scene: "Scene",
};
const singleTargetKinds = new Set(["climate", "vacuum", "scene"]);
const modeName = (mode) =>
  ({
    heat_cool: "Auto · Heat & cool",
    fan_only: "Fan only",
    keep: "Keep current",
  })[mode] || (mode ? mode[0].toUpperCase() + mode.slice(1) : "");
const options = (entries, selected) =>
  entries
    .map(
      ([value, label]) =>
        `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`,
    )
    .join("");
function startLabel(rule) {
  if (rule.kind === "scene") return "Activate";
  if (rule.kind === "vacuum")
    return rule.on ? "Clean selected rooms" : "Return to dock";
  if (rule.kind === "cover") return rule.on ? "Open" : "Close";
  if (rule.kind === "climate") {
    const { mode, heat, cool } = rule.climate;
    return [
      modeName(mode),
      heat != null ? "Heat " + formatTemperature(heat) : "",
      cool != null ? "Cool " + formatTemperature(cool) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return rule.on ? "On" : "Off";
}
const repeatLabel = (values) => {
  const selected = days.filter((_, i) => values.includes(String(i)));
  const calendar = [
    ...(values.includes("erev") ? ["Erev Shabbos & Yom Tov"] : []),
    ...(values.includes("special") ? ["Shabbos & Yom Tov"] : []),
  ];
  return [selected.length === 7 ? "Daily" : selected.join(", "), ...calendar]
    .filter(Boolean)
    .join(" · ");
};
const pointTime = (point) =>
  point.key === "fixed"
    ? displayClock(point.time)
    : point.offset
      ? Math.abs(point.offset) +
        " min " +
        (point.offset < 0 ? "before " : "after ") +
        types[point.key].toLowerCase()
      : types[point.key];
const pointLabel = (point) =>
  [
    point.date,
    pointTime(point),
    point.dayTypes
      ?.map((type) =>
        type === "holiday"
          ? Object.hasOwn(holidayNames, point.holiday)
            ? holidayNames[point.holiday]
            : point.holiday
          : hebrewTypes[type],
      )
      .join(", "),
    point.weekdays && repeatLabel(point.weekdays),
  ]
    .filter(Boolean)
    .join(" · ");
function endLabel(rule) {
  if (!rule.reverse) return rule.force ? "Force window ends" : "Window ends";
  if (rule.kind === "vacuum") return "Return to dock";
  if (rule.kind === "cover") return rule.on ? "Close" : "Open";
  if (rule.kind === "climate") return "Turn thermostat off";
  return rule.on ? "Off" : "On";
}
function scheduleCard(rule, index, targets, areas, live) {
  const start = startLabel(rule);
  const mode =
    rule.kasaMode === "hebrew"
      ? "Kasa Jewish calendar"
      : rule.kasaMode === "date"
        ? "Kasa one-time date"
        : rule.hebrewCalendar ? "Hebrew calendar" : kinds[rule.kind || "power"];
  const repeat = rule.kasaMode || rule.hebrewCalendar ? "" : repeatLabel(rule.days);
  const summary = [
    !rule.enabled ? "Paused" : "",
    start +
      " at " +
      pointTime(rule.start) +
      (rule.end && rule.reverse
        ? " → " + endLabel(rule) + " at " + pointTime(rule.end)
        : ""),
    rule.followingDay ? "Day after " + repeat : repeat || mode,
  ]
    .filter(Boolean)
    .join(" · ");
  const status = !rule.enabled
    ? "Paused"
    : !live
      ? "Draft"
      : rule.shared
        ? "Kasa shared plan"
        : rule.error || (rule.synced ? "Synced " + rule.synced : "Pending");
  const facts = [
    ["Schedule type", mode],
    ["Managed by", rule.shared && "Kasa shared plan"],
    [
      "Kasa status",
      rule.pending ? "Pending write · Review in Kasa" : rule.sharedStatus,
    ],
    ["Devices", targets],
    ["Rooms to clean", areas],
    ["Repeat", repeat && (rule.followingDay ? "Day after " : "") + repeat],
    ["Fade", fadeLabel(rule)],
    ["Exclude", repeatLabel(rule.exclude)],
    ["Start", start + " · " + pointLabel(rule.start)],
    [
      "End",
      rule.end &&
        endLabel(rule) +
          " · " +
          pointLabel(rule.end) +
          (rule.tomorrow ? " · Next day" : ""),
    ],
    ["Override", rule.force && "Force scheduled state during the window"],
    ["Status", (rule.guest ? "Guest · " : "") + rule.creator + " · " + status],
  ];
  return `<details class="device schedule-card">
    <summary class="disclosure schedule-summary"><span class="schedule-name">${esc(rule.name)}</span><span class="schedule-description">${esc(summary)}</span></summary>
    <dl class="schedule-facts">${facts
      .filter(([, value]) => value)
      .map(
        ([label, value]) =>
          `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`,
      )
      .join("")}</dl>
    ${scheduleTools(index)}
    ${scheduleInstances(index)}
  </details>`;
}
function updateSelections(form) {
  for (const group of form.querySelectorAll(".targets details")) {
    const count = group.querySelectorAll("input:checked").length;
    group.querySelector(":scope > summary .selection").textContent = count
      ? `${count} selected`
      : "";
  }
}
const fadeLabel = (rule) =>
  rule.fadeSeconds == null
    ? ""
    : rule.fadeSeconds === 0
      ? "Instant"
      : rule.fadeSeconds + " s fade";
const kasaDays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function externalEditor(item, supportsFade) {
  const actions = item.actions || [item];
  return `<form class="plan">
 ${item.canRename === false ? "" : `<label>Name<input name="title" maxlength="64" value="${esc(item.name || "")}" ${item.dayTypes || item.actions ? "required" : ""}></label>`}
 ${actions
   .map(
     (a, i) => `<fieldset data-action><legend>Action ${i + 1}</legend>
 <label>Power<select name="power">${options([...(a.on == null ? [["", "Keep device action"]] : []), ["on", "On"], ["off", "Off"]], a.on == null ? "" : a.on ? "on" : "off")}</select></label>
 ${
   a.dayTypes
     ? `<label>Time reference<select name="ref">${options(
         kasaReferences.map((k) => [k, types[k]]),
         a.key,
       )}</select></label>
 <label>Offset in minutes<input type="number" min="-720" max="720" name="offset" value="${esc(a.offset || 0)}" required></label>
 ${Object.entries(hebrewTypes)
   .map(([k, label]) => choice("types", k, label, a.dayTypes.includes(k)))
   .join("")}
 <label>Holiday<select name="holiday"><option value="">Choose a holiday</option>${holidayOptions(a.holiday)}</select></label>`
     : ""
 }
 <label>${!a.dayTypes && a.key !== "fixed" ? "Leave blank to keep device timing" : "Time"}<input type="time" name="time" value="${a.key === "fixed" ? esc(a.time?.slice(0, 5) || "") : ""}"></label>
 ${a.date ? (a.date === "Once" ? "<small>One-time device rule</small>" : `<label>Date<input type="date" name="date" value="${esc(a.date)}" required></label>`) : `<div class="days">${days.map((d, j) => choice("days", kasaDays[j], d, a.weekdays?.includes(String(j)))).join("")}</div>`}
 ${supportsFade || a.fadeSeconds != null ? `<label>Fade (seconds)<input type="number" min="0" max="3600" step="0.001" name="fade" value="${esc(a.fadeSeconds ?? "")}"></label>` : ""}
 </fieldset>`,
   )
   .join("")}
 <div class="tabs"><button class="active">Save to Kasa</button><button type="button" data-cancel>Cancel</button></div></form>`;
}
function wireExternal(form, item, save) {
  const sets = [...form.querySelectorAll("[data-action]")];
  function adjust() {
    for (const set of sets) {
      const { time, ref, holiday, offset } = set.elements;
      time.required = ref ? ref.value === "fixed" : !!time.defaultValue;
      time.parentElement.hidden = !!ref && !time.required;
      if (ref) {
        offset.parentElement.hidden = time.required;
        holiday.required = !!set.querySelector(
          '[name="types"][value="holiday"]:checked',
        );
        holiday.parentElement.hidden = !holiday.required;
      }
    }
  }
  form.onchange = adjust;
  adjust();
  form.onsubmit = (e) => {
    e.preventDefault();
    const actions = sets.map((set, i) => {
      const a = (item.actions || [item])[i];
      const { power, ref, offset, time, holiday, date, fade } = set.elements;
      const selected = (k) =>
        [...set.querySelectorAll(`[name="${k}"]:checked`)].map((n) => n.value);
      const v = {};
      if (power.value) v.on = power.value === "on";
      if (ref)
        Object.assign(v, {
          reference: ref.value === "candles" ? "candle_lighting" : ref.value,
          offset: ref.value === "fixed" ? 0 : Number(offset.value),
          types: selected("types"),
          holiday: holiday.value,
        });
      if (time.value && (!ref || ref.value === "fixed")) v.time = time.value;
      if (date) v.date = date.value;
      if (!a.date) v.days = selected("days");
      if (fade?.value) v.fade = Number(fade.value);
      return v;
    });
    if (actions.some((a) => a.days?.length === 0 || a.types?.length === 0))
      return alert(
        "Select at least one weekday and each applicable Hebrew day type.",
      );
    save({ name: form.elements.title?.value || undefined, actions });
  };
}
function statusTime(value) {
  const time = new Date(value);
  return Number.isFinite(time.valueOf())
    ? time.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", hour12: true })
    : value;
}
function statusLabel(s) {
  return [
    s?.error,
    s?.checked_at && "Checked " + statusTime(s.checked_at),
    s?.programmed != null && s.programmed + " programmed",
    s?.through && "Through " + statusTime(s.through),
    ...(s?.warnings || []),
  ]
    .filter(Boolean)
    .join(" · ");
}
function calendarControls(data, write, label) {
  const s = data.settings;
  return `<details class="device"><summary class="disclosure">Kasa calendar settings · ${s.enabled ? "Enabled" : "Disabled"}</summary>
 <form class="plan" data-settings><fieldset ${write ? "" : "disabled"}>
 ${choice("enabled", 1, "Enable calendar", s.enabled)}
 ${choice("auto_sync", 1, "Automatic sync", s.auto_sync)}
 ${choice("diaspora", 1, "Diaspora observance", s.diaspora)}
 ${[
   ["candle_offset", "Minutes before sunset", 0, 120],
   ["havdalah_offset", "Havdalah minutes after sunset", 0, 180],
   ["capacity", "Fallback rule capacity", 1, 64],
 ]
   .map(
     ([k, title, min, max]) =>
       `<label>${title}<input type="number" name="${k}" min="${min}" max="${max}" required value="${esc(s[k])}"></label>`,
   )
   .join("")}
 <div class="tabs"><button>Save settings</button></div></fieldset></form>
 ${data.pending ? `<p>${data.pending} pending writes. Review in Kasa.</p>` : ""}
 ${data.statuses.map((t) => `<p>${esc(label(t.entity))}<small>${esc(statusLabel(t))}</small></p>`).join("")}</details>`;
}
function mountKasa(root, { endpoint, devices, admin, live, linked, snapshots, onSnapshot, onInventoryChange }) {
  const write = admin && live;
  const label = (id) => devices.find((d) => d.id === id)?.label || id;
  const api = (body) => post(endpoint, { op: "manageKasa", ...body });
  const panels = [...root.querySelectorAll("[data-kasa]")];
  const global = root.querySelector("[data-global]");
  const notice = root.querySelector("[data-notice]");
  const refresh = () => {
    for (const p of panels) if (p.open) load(p);
  };
  async function mutate(button, body, question) {
    if (!confirm(question)) return;
    button.disabled = true;
    notice.textContent = "Waiting for Kasa…";
    try {
      const result = await api(body);
      notice.textContent = result.message || "Saved in Kasa.";
      if (result.settings && global) renderGlobal(result);
      if (body.operation === "copy") onInventoryChange();
      else refresh();
    } catch {
      notice.textContent =
        "Kasa could not confirm the change. Refresh and check the device before retrying.";
      alert(notice.textContent);
    } finally {
      button.disabled = false;
    }
  }
  function group(host, items, scope, entity, canFade, locked) {
    for (const item of items) {
      const row = document.createElement("details");
      row.className = "device schedule-card";
      const actions = item.actions || [item];
      const summary = actions
        .map((a) =>
          [
            a.on == null ? "Device action" : a.on ? "On" : "Off",
            a.key === "device" ? "Device-defined time" : pointLabel(a),
            fadeLabel(a),
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .join(" / ");
      row.innerHTML = `<summary class="disclosure schedule-summary"><span class="schedule-name">${esc(item.name || "Kasa " + scope)}${item.enabled ? "" : " · Disabled"}</span><span class="schedule-description">${esc(summary)}</span></summary>
 ${item.targets ? `<p>${esc(item.targets.map(label).join(", "))}</p>` : ""}
 <small>${esc(item.status || "")}</small>
 ${item.pending || locked ? "<p>Check pending writes and ownership in Kasa.</p>" : write ? `<div class="schedule-tools">
 ${scheduleIconButton('type="button" data-edit', "Edit", editIcon)}
 ${scheduleIconButton('type="button" data-toggle', item.enabled ? "Disable schedule" : "Enable schedule", powerIcon)}
 ${entity && devices.length > 1 ? scheduleIconButton('type="button" data-copy', "Copy schedule", duplicateIcon) : ""}
 ${scheduleIconButton('type="button" data-delete', "Delete", deleteIcon)}
 </div><div data-editor></div>` : ""}`;
      host.append(row);
      const editor = row.querySelector("[data-editor]");
      if (!editor) continue;
      const base = { scope, entity, id: item.id, revision: item.revision };
      const run = (b, operation, extra = {}) =>
        mutate(
          b,
          { ...base, operation, ...extra },
          `${operation === "edit" ? "Save changes to" : operation} ${item.name || summary}${item.targets ? " for all " + item.targets.length + " devices" : " on " + label(entity)} in Kasa?`,
        );
      row.querySelector("[data-toggle]").onclick = (e) =>
        run(e.currentTarget, "toggle");
      row.querySelector("[data-delete]").onclick = (e) =>
        run(e.currentTarget, "delete");
      row.querySelector("[data-edit]").onclick = () => {
        editor.innerHTML = externalEditor(item, canFade);
        const form = editor.querySelector("form");
        form.querySelector("[data-cancel]").onclick = () =>
          editor.replaceChildren();
        wireExternal(form, item, (values) =>
          run(form.querySelector("button.active"), "edit", { values }),
        );
      };
      const copy = row.querySelector("[data-copy]");
      if (copy)
        copy.onclick = () => {
          editor.innerHTML = `<label>Destination<select>${options(
            devices.filter((d) => d.id !== entity).map((d) => [d.id, d.label]),
            "",
          )}</select></label><button>Copy to device</button>`;
          editor.querySelector("button").onclick = (e) => {
            const destination = editor.querySelector("select").value;
            mutate(
              e.currentTarget,
              { ...base, operation: "copy", destination },
              `Copy this schedule to ${label(destination)}?`,
            );
          };
        };
    }
  }
  function renderGlobal(data) {
    global.innerHTML = calendarControls(data, write, label);
    group(
      global,
      data.plans.filter((p) => !linked.has("kasa-" + p.id)),
      "shared",
      null,
      false,
      false,
    );
    const form = global.querySelector("[data-settings]");
    form.onsubmit = (e) => {
      e.preventDefault();
      const values = Object.fromEntries(
        [...form.querySelectorAll("input")].map((n) => [
          n.name,
          n.type === "checkbox" ? n.checked : Number(n.value),
        ]),
      );
      mutate(
        e.submitter,
        {
          scope: "calendar",
          operation: "settings",
          revision: data.revision,
          values,
        },
        "Change global Kasa calendar settings for all devices?",
      );
    };
  }
  async function load(panel, snapshot) {
    const entity = panel.dataset.kasa;
    const host = panel.querySelector("div");
    const token = Symbol();
    panel.request = token;
    const focused = panel.contains(document.activeElement);
    host.textContent = "Loading schedules…";
    try {
      const d = snapshot || await post(endpoint, { op: "kasaSchedules", entity });
      if (panel.request !== token || !panel.isConnected) return;
      if (!snapshot && !onSnapshot(entity, d)) return;
      const capacity = d.capacity == null
        ? `${d.count} ${d.count === 1 ? "rule" : "rules"}`
        : `${d.count} of ${d.capacity} slots used · ${Math.max(0, d.capacity - d.count)} free`;
      const scheduler = d.schedulerEnabled ? "Scheduler enabled" : "Scheduler disabled";
      const calendarMessage = [
        d.calendarUnavailable && "Calendar unavailable",
        d.calendarDisabled && "Calendar disabled",
        d.pending && "Pending write",
        d.status?.error,
        ...(d.status?.warnings || []),
      ].filter(Boolean);
      host.innerHTML = `<div class="kasa-device-overview">
 <span class="kasa-rule-count">${d.nativeUnavailable ? "Device unavailable" : esc(capacity)}</span>
 ${d.schedulerEnabled == null ? "" : `<span class="kasa-scheduler-state ${d.schedulerEnabled ? "is-enabled" : ""}">${scheduler}</span>`}
 <div class="schedule-tools">
 ${write && d.schedulerEnabled != null ? scheduleIconButton('type="button" data-scheduler', d.schedulerEnabled ? "Disable device scheduler" : "Enable device scheduler", powerIcon) : ""}
 ${scheduleIconButton('type="button" data-kasa-refresh', "Refresh device schedules", refreshIcon)}
 </div></div>
 ${calendarMessage.length ? `<p class="kasa-device-warning">${esc(calendarMessage.join(" · "))}</p>` : ""}
 ${d.status ? `<div class="kasa-device-status">
 ${d.status.checked_at ? `<span>${clockIcon}Checked ${esc(statusTime(d.status.checked_at))}</span>` : ""}
 ${d.status.programmed != null ? `<span>${d.status.programmed} programmed</span>` : ""}
 ${d.status.through ? `<span>${calendarIcon}Through ${esc(statusTime(d.status.through))}</span>` : ""}
 </div>` : ""}`;
      const refreshButton = host.querySelector("[data-kasa-refresh]");
      refreshButton.onclick = () => load(panel);
      if (focused && document.activeElement === document.body) refreshButton.focus();
      const switcher = host.querySelector("[data-scheduler]");
      if (switcher)
        switcher.onclick = () =>
          mutate(
            switcher,
            {
              scope: "rule",
              operation: "scheduler",
              entity,
              enabled: d.schedulerEnabled,
            },
            `${d.schedulerEnabled ? "Disable" : "Enable"} all device schedules on ${label(entity)}?`,
          );
      for (const [scope, items, title] of [
        ["rule", d.rules, "Device rules"],
        ["template", d.templates, "Hebrew calendar templates"],
      ]) {
        if (!items.length) continue;
        const h = document.createElement("h3");
        h.textContent = title;
        host.append(h);
        group(
          host,
          items,
          scope,
          entity,
          d.supportsFade,
          d.pending || d.calendarUnavailable,
        );
      }
      if (
        !d.rules.length &&
        !d.templates.length &&
        !d.nativeUnavailable &&
        !d.calendarUnavailable
      )
        host.insertAdjacentHTML("beforeend", '<p class="kasa-device-empty">No additional schedules</p>');
    } catch {
      host.textContent = "Couldn’t read schedules. Reopen to retry.";
    }
  }
  for (const panel of panels)
    panel.ontoggle = () => {
      if (panel.open) load(panel, snapshots.get(panel.dataset.kasa));
    };
  for (const panel of panels) if (panel.open) load(panel, snapshots.get(panel.dataset.kasa));
  if (admin && global)
    api({ scope: "calendar", operation: "read" })
      .then(renderGlobal)
      .catch(
        () =>
          (global.textContent = "Kasa calendar and shared plans unavailable."),
      );
}
const missingForceEnd = "No end time for forced state was selected. Use Add event to set when enforcement ends.";
const eventActionLabel = (a) => a.turn_on === null ? "No action · End enforcement"
  : (a.turn_on ? "On" : "Off") + (a.force ? " · Enforce state" : "");

function sharedActionRow(a) {
  const point = {
    key: a.reference === "candle_lighting" ? "candles" : a.reference || "fixed",
    offset: a.offset || 0,
    time: a.time,
    date: a.date,
    holiday: a.holiday,
    dayTypes: a.day_types,
    weekdays: a.mode === "yidcal" ? undefined : a.days?.map((day) => String(kasaDays.indexOf(day))),
  };
  const timing = [
    point.date,
    point.dayTypes?.map((type) => type === "holiday"
      ? holidayNames[point.holiday] || point.holiday
      : hebrewTypes[type]).join(", "),
    point.weekdays?.length < 7 && repeatLabel(point.weekdays),
    a.mode === "yidcal" && repeatLabel(a.days),
    fadeLabel({ fadeSeconds: a.fade_seconds }),
  ].filter(Boolean).join(" · ");
  return `<li><span class="schedule-power ${a.turn_on ? "is-on" : ""}">${a.turn_on === null ? clockIcon : powerIcon}${eventActionLabel(a)}</span>
    <span class="schedule-action-time">${clockIcon}${esc(pointTime(point))}</span>
    ${timing ? `<span class="schedule-action-repeat">${esc(timing)}</span>` : ""}</li>`;
}
function sharedCard(rule, index, targets) {
  const status = rule.pending ? "Pending write · Review in Kasa" :
    rule.error || rule.sharedStatus || (!rule.shared && (rule.synced ? "Synced " + rule.synced : "Saved locally"));
  return `<details class="device schedule-card shared-schedule-card">
 <summary class="disclosure schedule-summary"><span class="schedule-name">${esc(rule.name)}</span>
 <span class="schedule-description"><span class="schedule-source">${rule.shared ? "Kasa" : "Home Assistant"}</span>${rule.enabled ? "" : '<span class="schedule-source">Paused</span>'}${rule.actions.length > 1 ? `<span>${rule.actions.length} actions</span>` : ""}</span></summary>
 ${rule.targets.length > 1 ? `<p class="schedule-targets">${esc(targets)}</p>` : ""}
 <ul class="schedule-action-list">${rule.actions.map(sharedActionRow).join("")}</ul>
 ${status ? `<small class="schedule-card-status">${esc(status)}</small>` : ""}
 ${scheduleTools(index, rule.pending)}
 ${scheduleInstances(index)}</details>`;
}
function sharedEditor(
  container,
  endpoint,
  kasa,
  choices,
  plan,
  navigate,
  cal,
  localChoices,
  canShare,
  addEvent,
) {
  const sync = plan.shared === true;
  const picker = (ids) => targetPicker(sync ? choices : localChoices, ids);
  container.innerHTML = `<h1>${plan.id ? "Edit" : "New"} schedule</h1>
 <form class="plan" id="shared-editor">
 <label>Schedule name<input name="title" maxlength="${sync ? 64 : 80}" required value="${esc(plan.name || "")}"></label>
 <label>Scheduler<select name="engine" ${plan.id ? "disabled" : ""}><option value="home">Home Assistant</option>${canShare ? '<option value="kasa">Kasa Native · sync both apps</option>' : ""}</select></label>
 <small data-engine-note></small>
 <details class="device" ${plan.id ? "" : "open"}><summary class="disclosure">Devices · <span data-count></span></summary>
 <input type="search" placeholder="Find a device or room" aria-label="Find a device or room" name="find">
 <fieldset class="targets"><legend>Apply all actions to</legend><div class="tabs"><button type="button" data-select>All matching</button><button type="button" data-clear>Clear</button></div><div data-picker>${picker(plan.targets || [])}</div></fieldset></details>
 <div data-steps></div>
 <button type="button" data-add>＋ Add event</button>
 <small data-force-warning role="status" hidden></small>
 ${choice("enabled", 1, "Enabled", plan.enabled ?? true)}
 <div role="status"></div>
 <div class="tabs"><button type="button" data-cancel>Cancel</button><button name="preview">Preview</button><button name="save" class="active">Save schedule</button></div></form>`;
  const form = container.querySelector("form"),
    steps = form.querySelector("[data-steps]"),
    result = form.querySelector('div[role="status"]');
  const add = form.querySelector("[data-add]");
  const engine = form.elements.engine;
  engine.value = sync ? "kasa" : "home";
  const isKasa = () => engine.value === "kasa";
  const region = () => isKasa() ? kasa.diaspora : undefined;
  const changeRegion = () => {
    for (const sel of steps.querySelectorAll('[name="holiday"]')) {
      sel.innerHTML =
        '<option value="">Choose a holiday</option>' +
        holidayOptions(sel.value, region());
    }
  };
  engine.onchange = () => {
    const powers = [...steps.children].map((f) => f.elements.power.value);
    if (isKasa() && [...steps.children].some((f) =>
      f.elements.force.checked || f.elements.power.value === "none" || f.elements.mode.value === "yidcal")) {
      engine.value = "home";
      adjust();
      result.textContent = "Enforced state, events without an action and YidCal run through Home Assistant.";
      return;
    }
    if (
      isKasa() &&
      !kasa.multiAction &&
      (powers.length > 2 || (powers.length === 2 && powers[0] === powers[1]))
    ) {
      engine.value = "home";
      alert(
        "Kasa 0.6.0 is required for repeated actions or more than two actions.",
      );
      return;
    }
    if (
      isKasa() &&
      !kasa.hebrew &&
      [...steps.children].some((f) => f.elements.mode.value === "calendar")
    ) {
      engine.value = "home";
      alert("Enable the Jewish calendar in Kasa before syncing these actions.");
      return;
    }
    const ids = new FormData(form).getAll("target");
    const available = isKasa() ? choices : localChoices;
    if (ids.some((id) => !available.some((d) => d.id === id))) {
      engine.value = isKasa() ? "home" : "kasa";
      alert(
        "Deselect devices that are unavailable in the other scheduler first.",
      );
      return;
    }
    form.querySelector("[data-picker]").innerHTML = targetPicker(
      available,
      ids.filter((id) => available.some((d) => d.id === id)),
    );
    form.elements.find.value = "";
    form.elements.title.maxLength = isKasa() ? 64 : 80;
    changeRegion();
  };
  form.querySelector("[data-select]").onclick = () => {
    for (const input of form.querySelectorAll('[name="target"]'))
      if (!input.closest("[hidden]")) input.checked = true;
    adjust();
  };
  form.querySelector("[data-clear]").onclick = () => {
    for (const input of form.querySelectorAll('[name="target"]'))
      input.checked = false;
    adjust();
  };
  function append(a = {}) {
    const typesAvailable = [
      ["weekly", "Weekly"],
      ["once", "One-time date"],
    ];
    typesAvailable.push(["calendar", "Jewish calendar"], ["yidcal", "YidCal / sunrise and sunset"]);
    const fields = document.createElement("fieldset");
    fields.className = "shared-action";
    fields.innerHTML = `<legend></legend>
 <label>Action<select name="power">${options(
   [
     ["on", "Turn on"],
     ["off", "Turn off"],
     ["none", "No action"],
   ],
   a.turn_on === null ? "none" : a.turn_on === false ? "off" : "on",
 )}</select></label>
 <div data-force>${choice("force", 1, "Enforce state until the next event", a.force)}</div>
 <label>Schedule type<select name="mode">${options(typesAvailable, a.mode || "weekly")}</select></label>
 <div data-calendar>${Object.entries(hebrewTypes)
   .map(([k, label]) =>
     choice("type", k, label, (a.day_types || ["erev_shabbos"]).includes(k)),
   )
   .join("")}
 <label>Jewish holiday<select name="holiday"><option value="">Choose a holiday</option>${holidayOptions(a.holiday, region())}</select></label>
 <label>Time reference<select name="reference">${options(
   kasaReferences.map((k) => [
     k === "candles" ? "candle_lighting" : k,
     types[k],
   ]),
   a.reference || "fixed",
 )}</select></label>
 <label>Offset in minutes (negative for before)<input type="number" name="offset" min="-720" max="720" value="${esc(a.offset ?? 0)}"></label></div>
 <div data-yidcal>
 <label>Time reference<select name="yidcalReference">${options(Object.entries(types), a.mode === "yidcal" ? a.reference : "fixed")}</select></label>
 <label>Offset in minutes<input type="number" name="yidcalOffset" min="-180" max="180" value="${esc(a.mode === "yidcal" ? a.offset : 0)}"></label>
 <div class="days">${days.map((label, day) => choice("legacyDay", day, label, (a.mode === "yidcal" ? a.days : days.map((_, i) => String(i))).includes(String(day)))).join("")}</div>
 ${choice("legacyDay", "erev", "Erev Shabbos & Yom Tov", a.mode === "yidcal" && a.days.includes("erev"))}
 ${choice("legacyDay", "special", "Shabbos & Yom Tov", a.mode === "yidcal" && a.days.includes("special"))}
 ${choice("legacyExclude", "erev", "Exclude Erev Shabbos & Yom Tov", a.exclude?.includes("erev"))}
 ${choice("legacyExclude", "special", "Exclude Shabbos & Yom Tov", a.exclude?.includes("special"))}
 <label>Run after matching day<select name="dayOffset">${options([["0", "Same day"], ["1", "Next day"], ["2", "Two days later"]], String(a.day_offset ?? 0))}</select></label>
 </div>
 <label>Local time<input name="time" type="time" value="${esc(a.time?.slice(0, 5) ?? "18:00")}"></label>
 <label>Date<input name="date" type="date" value="${esc(a.date || "")}"></label>
 <div class="days">${kasaDays.map((day, i) => choice("day", day, days[i], (a.days || kasaDays).includes(day))).join("")}</div>
 <label>Fade (seconds)<input name="fade" type="number" min="0" max="3600" step="0.001" placeholder="Device default" value="${esc(a.fade_seconds ?? "")}"></label>
 <button type="button" data-remove-step>Remove event</button>`;
    steps.append(fields);
    fields.querySelector("[data-remove-step]").onclick = () => {
      fields.remove();
      adjust();
    };
    return fields;
  }
  function adjust() {
    result.textContent = "";
    const count = form.querySelectorAll('[name="target"]:checked').length;
    form.querySelector("[data-count]").textContent = count + " selected";
    updateSelections(form);
    const limited = isKasa() && !kasa.multiAction;
    form.querySelector("[data-engine-note]").textContent = isKasa()
      ? limited
        ? "Kasa 0.5 supports one action or an On/Off pair."
        : "Kasa programs the selected devices. Changes appear in both apps."
      : "Runs through Home Assistant. Hebrew actions use its Jewish Calendar settings.";
    add.hidden = limited && steps.children.length >= 2;
    const warning = form.querySelector("[data-force-warning]");
    warning.hidden = !(steps.children.length === 1 && steps.firstElementChild.elements.force.checked);
    warning.textContent = warning.hidden ? "" : missingForceEnd;
    [...steps.children].forEach((fields, i) => {
      fields.querySelector("legend").textContent = "Event " + (i + 1);
      fields.querySelector("[data-remove-step]").hidden =
        steps.children.length === 1;
      const { mode, time, date, holiday, offset, reference, power, force, fade, yidcalReference, yidcalOffset } =
        fields.elements;
      const calendar = mode.value === "calendar", yidcal = mode.value === "yidcal",
        fixed = calendar ? reference.value === "fixed" : !yidcal || yidcalReference.value === "fixed";
      if (limited && i === 1)
        power.value =
          steps.firstElementChild.elements.power.value === "on" ? "off" : "on";
      power.disabled = limited && i === 1;
      const noAction = power.value === "none";
      const release = power.querySelector('[value="none"]');
      release.hidden = release.disabled = isKasa();
      force.disabled = force.closest("[data-force]").hidden = isKasa() || noAction;
      if (force.disabled) force.checked = false;
      fade.disabled = fade.parentElement.hidden = noAction;
      mode.querySelector('[value="calendar"]').disabled =
        isKasa() && !kasa.hebrew;
      mode.querySelector('[value="yidcal"]').hidden = mode.querySelector('[value="yidcal"]').disabled = isKasa();
      fields.querySelector("[data-calendar]").hidden = !calendar;
      fields.querySelector("[data-yidcal]").hidden = !yidcal;
      fields.querySelector(":scope > .days").hidden = mode.value === "once" || yidcal;
      for (const [input, shown] of [
        [time, fixed],
        [date, mode.value === "once"],
        [offset, calendar && !fixed],
        [yidcalOffset, yidcal && !fixed],
        [
          holiday,
          calendar &&
            !!fields.querySelector('[name="type"][value="holiday"]:checked'),
        ],
      ]) {
        input.disabled = input.parentElement.hidden = !shown;
        input.required = shown;
      }
    });
  }
  for (const a of plan.actions || [{ turn_on: true }]) append(a);
  add.onclick = () => {
    const last = steps.lastElementChild;
    const release = !isKasa() && last.elements.force.checked;
    const next = append({
      ...(release ? {
        mode: last.elements.mode.value,
        date: last.elements.date.value,
        days: [...last.querySelectorAll('[name="day"]:checked')].map((day) => day.value),
        day_types: [...last.querySelectorAll('[name="type"]:checked')].map((type) => type.value),
        holiday: last.elements.holiday.value,
        ...(last.elements.mode.value === "yidcal" ? {
          reference: "fixed",
          days: [...last.querySelectorAll('[name="legacyDay"]:checked')].map((day) => day.value),
          exclude: [...last.querySelectorAll('[name="legacyExclude"]:checked')].map((day) => day.value),
          day_offset: Number(last.elements.dayOffset.value),
        } : {}),
      } : {}),
      turn_on: release ? null : last.elements.power.value !== "on",
      time: "",
    });
    next.elements.time.value = "";
    adjust();
    (next.elements.power.value === "none" ? next.elements.time : next.elements.power).focus();
  };
  form.onchange = adjust;
  form.oninput = () => {
    result.textContent = "";
  };
  form.elements.find.oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    for (const group of form.querySelectorAll(".target-room")) {
      const labels = [...group.querySelectorAll("label")];
      for (const l of labels)
        l.hidden = ![
          l.textContent,
          group.querySelector("summary").textContent,
          group.parentElement.querySelector("summary").textContent,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q);
      group.hidden = labels.every((l) => l.hidden);
      if (q && !group.hidden) {
        group.open = true;
        group.parentElement.open = true;
      }
    }
  };
  form.querySelector("[data-cancel]").onclick = () => navigate(null, true);
  adjust();
  if (addEvent) add.click();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.ariaBusy === "true") return;
    const op = e.submitter?.name === "save" ? "save" : "preview";
    const data = new FormData(form);
    const actions = [...steps.children].map((fields) => {
      const { mode, power, time, date, reference, offset, holiday, fade, force } =
        fields.elements;
      const values = (name) =>
        [...fields.querySelectorAll(`[name="${name}"]:checked`)].map(
          (el) => el.value,
        );
      const a = { mode: mode.value, turn_on: power.value === "none" ? null : power.value === "on" };
      if (!force.disabled && force.checked) a.force = true;
      if (!time.disabled) a.time = time.value;
      if (mode.value === "once") a.date = date.value;
      else if (mode.value !== "yidcal") a.days = values("day");
      if (mode.value === "calendar") {
        a.reference = reference.value;
        a.offset = offset.disabled ? 0 : Number(offset.value);
        a.day_types = values("type");
        if (!holiday.disabled) a.holiday = holiday.value;
      }
      if (mode.value === "yidcal") Object.assign(a, {
        reference: fields.elements.yidcalReference.value,
        offset: fields.elements.yidcalOffset.disabled ? 0 : Number(fields.elements.yidcalOffset.value),
        days: values("legacyDay"),
        exclude: values("legacyExclude"),
        day_offset: Number(fields.elements.dayOffset.value),
      });
      if (!fade.disabled && fade.value !== "") a.fade_seconds = Number(fade.value);
      return a;
    });
    form.ariaBusy = "true";
    result.textContent =
      op === "save" ? "Saving schedule…" : "Checking the next 14 days…";
    try {
      const reply = await post(endpoint, {
        op,
        engine: engine.value,
        id: plan.id,
        revision: plan.revision,
        name: data.get("title"),
        enabled: data.has("enabled"),
        targets: data.getAll("target"),
        actions,
      });
      if (reply.error) result.textContent = reply.error;
      else if (op === "preview") result.innerHTML = preview(reply, cal);
      else await navigate(null, true);
    } catch {
      result.textContent =
        "Could not confirm the request. Check schedules before retrying.";
    } finally {
      form.ariaBusy = "false";
    }
  };
}
export async function plans(base, home, room, selected, navigate, device, scheduledAreas = []) {
  const endpoint = base + "/plans";
  const container = document.createElement("section");
  main.replaceChildren(container);
  container.textContent = "Loading schedules…";
  const {
    cal,
    plans: items,
    live,
    kasa,
    kasaAdmin,
  } = await (await fetch(endpoint)).json();
  if (!container.isConnected) return;
  const activeRoom = !device && home.rooms.find((r) => r.id === room);
  const roomLabel = (r) => [r.floor, r.name].filter(Boolean).join(" · ");
  const devices = home.rooms.flatMap((r) =>
    r.devices.map((d) => ({
      ...d,
      id: d.id,
      name: home.prefs[d.id]?.name || d.name,
      floorId: r.floorId,
      floor: r.floor,
      roomName: r.name,
      label: r.name + " · " + (home.prefs[d.id]?.name || d.name),
      room: r.id,
    })),
  );
  const roomScenes = devices.filter(d => d.entity?.startsWith("scene."));
  const sceneCatalog = (home.scheduleScenes || []).map(d => ({ ...d, label: d.name }));
  const scheduleGroups = new Map(devices.map((d) => [d.id, d.scheduleSource || d.id]));
  const groupFor = (id) => scheduleGroups.get(id) || id;
  if (device) device = groupFor(device);
  const preferredDevices = new Map();
  const displayPriority = (d) =>
    Number(Boolean(home.prefs[d.id]?.name)) * 2 + Number(Boolean(d.scheduleSource));
  for (const d of devices) {
    const key = groupFor(d.id);
    const current = preferredDevices.get(key);
    if (!current || displayPriority(d) > displayPriority(current))
      preferredDevices.set(key, d);
  }
  const visibleSwitch = (id) =>
    !/^(switch\.|kasa:)/.test(id) || preferredDevices.has(groupFor(id));
  if (device && !visibleSwitch(device)) device = null;
  const nativeByGroup = new Map();
  for (const d of devices) {
    if (!kasa?.devices?.includes(d.id)) continue;
    const key = groupFor(d.id);
    if (!nativeByGroup.has(key) || preferredDevices.get(key) === d)
      nativeByGroup.set(key, d);
  }
  const kasaDevicesToShow = [...nativeByGroup.values()];
  const selectedTarget = preferredDevices.get(device)?.id || device;
  const roomDevices = new Map();
  for (const d of devices) {
    if (!activeRoom || d.room !== activeRoom.id) continue;
    const key = groupFor(d.id);
    const current = roomDevices.get(key);
    if (!current || displayPriority(d) > displayPriority(current)) roomDevices.set(key, d);
  }
  const roomTargets = (kind) => {
    const matches = [...roomDevices.values()].filter((d) => {
      if (kind === "power") return /^(light|switch)\./.test(d.id);
      if (kind === "cover") return d.id.startsWith("cover.") &&
        (!base.startsWith("./guest") || home.prefs[d.id]?.guestControl) &&
        d.coverActions?.includes("open_cover");
      if (kind === "scene") return d.entity?.startsWith("scene.");
      return kind === "climate" && d.id.startsWith("climate.") && d.modes?.length;
    });
    return singleTargetKinds.has(kind) && matches.length !== 1 ? [] : matches.map((d) => d.id);
  };
  let defaultKind = "power";
  if (/^(climate|cover|vacuum|scene)\./.test(device || "")) {
    defaultKind = device.split(".")[0];
  } else if (!device && !roomTargets("power").length) {
    if (roomTargets("cover").length) defaultKind = "cover";
    else if ([...roomDevices.values()].some((d) => d.id.startsWith("climate.") && d.modes?.length))
      defaultKind = "climate";
    else if ([...roomDevices.values()].some((d) => d.entity?.startsWith("scene.")))
      defaultKind = "scene";
  }
  const sharedChoices = (kasa?.choices || []).flatMap((c) => {
    const d = devices.find((d) => d.id === c.id) || preferredDevices.get(groupFor(c.id));
    return d
      ? [{ ...d, id: c.id }]
      : kasaAdmin
        ? [
            {
              ...c,
              label: c.name,
              floorId: c.floor,
              room: c.floor + " " + c.roomName,
            },
          ]
        : [];
  });
  const canShare = live && kasa?.shared && sharedChoices.some((d) => visibleSwitch(d.id));
  const canProgram = live && kasaAdmin && kasa?.calendarSync;
  const localChoices = devices.filter((d) => /^(light|switch)\./.test(d.id));
  const openShared = (p, addEvent = false) =>
    sharedEditor(
      container,
      endpoint,
      kasa,
      sharedChoices.filter((d) => visibleSwitch(d.id) || (p.id && p.targets.includes(d.id))),
      p,
      navigate,
      cal,
      localChoices,
      canShare,
      addEvent,
    );
  const knownDevices = new Map(
    [...sharedChoices, ...preferredDevices.values(), ...sceneCatalog, ...home.robots.map((d) => ({
      ...d, label: home.prefs[d.id]?.name || d.name,
    }))].map((d) => [groupFor(d.id), d.label || d.name]),
  );
  const byDevice = new Map();
  items.forEach((rule, index) => {
    for (const id of new Set(rule.targets.length ? rule.targets.map(groupFor).filter(visibleSwitch) : [""])) {
      if (!byDevice.has(id)) byDevice.set(id, []);
      byDevice.get(id).push(index);
    }
  });
  const baseLabel = (id) => knownDevices.get(id) || id || "No device assigned";
  const nativeIds = new Set(nativeByGroup.keys());
  const sortedIds = (ids) => [...new Set(ids)].sort((a, b) =>
    baseLabel(a).localeCompare(baseLabel(b)) || a.localeCompare(b),
  );
  const inScope = (id) => device ? id === device : !activeRoom || roomDevices.has(id);
  const nativeTargets = [...nativeByGroup].filter(([id]) => inScope(id)).map(([, d]) => d.id);
  let snapshots = new Map();
  let inventoryVersion = 0;
  let nativeBusy = false;
  let nativeMessage = "";
  const filterIds = sortedIds([
    ...[...knownDevices.keys()].filter((id) => /^(light|switch|climate|cover|vacuum|scene)\./.test(id) && visibleSwitch(id)),
    ...[...byDevice.keys()].filter(Boolean),
    ...nativeIds,
    ...(device ? [device] : []),
  ]);
  const labelCounts = new Map();
  for (const id of filterIds) {
    const label = baseLabel(id).trim().toLowerCase();
    labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
  }
  const deviceLabel = (id) => {
    const label = baseLabel(id);
    return labelCounts.get(label.trim().toLowerCase()) > 1 ? label + " (" + id + ")" : label;
  };
  const deviceRooms = new Map();
  for (const id of filterIds) {
    const d = preferredDevices.get(id) || sharedChoices.find((choice) => groupFor(choice.id) === id);
    const labelRoom = [d?.floor, d?.roomName].filter(Boolean).join(" · ") ||
      (id.startsWith("vacuum.") ? "Whole home" :
        id.startsWith("scene.") && !id.includes("@") ? "Home Assistant scenes" : "Other devices");
    const actualRoom = home.rooms.find((r) => r.id === d?.room);
    const roomKey = actualRoom ? "room:" + actualRoom.id : "other:" + labelRoom;
    if (!deviceRooms.has(roomKey))
      deviceRooms.set(roomKey, { id: actualRoom?.id, label: labelRoom, entries: [] });
    const label = deviceLabel(id);
    const prefix = d?.roomName ? d.roomName + " · " : "";
    deviceRooms.get(roomKey).entries.push({ id, name: prefix && label.startsWith(prefix) ? label.slice(prefix.length) : label });
  }
  const sortedRooms = [...deviceRooms.values()].sort((a, b) => a.label.localeCompare(b.label));
  const roomChoice = ({ id }, label = "All devices in this room") =>
    `<button type="button" data-room-choice="${esc(id)}" aria-pressed="${id === activeRoom?.id}">${esc(label)}</button>`;
  const roomPanel = sortedRooms
    .map((r) => `<details class="schedule-picker-room">
      <summary class="disclosure">${esc(r.label)}</summary>
      <ul>${r.id ? `<li>${roomChoice(r)}</li>` : ""}${r.entries.map(({ id, name }) => `<li><button type="button" data-device-choice="${esc(id)}" aria-pressed="${id === device}">${esc(name)}</button></li>`).join("")}</ul>
    </details>`)
    .join("");
  function renderCard(index) {
    const rule = items[index];
    return (rule.actions ? sharedCard : scheduleCard)(
      rule,
      index,
      [...new Set(rule.targets.map(groupFor))].map(deviceLabel).join(", "),
      rule.kind === "vacuum" && rule.on
        ? rule.areas.map((id) => home.rooms.find((r) => r.id === id)?.name || id).join(", ")
        : "",
      live,
    );
  }
  function list() {
    container.innerHTML = `<h1>Schedules</h1><div class="device">${live ? "Home Assistant sync enabled" : "Draft mode · Schedules are saved here but won’t run until Home Assistant publishing is enabled."}<small>${esc(cal.zone)} · Shared with family and guests</small></div>
 ${kasa?.unavailable ? "<p role=alert>Kasa shared plans could not be loaded. Refresh before creating a replacement.</p>" : ""}
 ${filterIds.length ? `<details class="schedule-device-picker">
 <summary class="disclosure"><span>Filter by room or device</span><small>${esc(device ? deviceLabel(device) : activeRoom ? roomLabel(activeRoom) : "All devices")}</small></summary>
 <div class="schedule-picker-body">
 <label>Find a device<input type="search" id="schedule-device-search" placeholder="Search by device or room" autocomplete="off"></label>
 ${device || activeRoom ? '<button type="button" data-clear-device>Show all devices</button>' : ""}
 <div data-device-matches hidden><p role="status"></p><ul></ul></div>
 <div class="schedule-picker-rooms">${roomPanel}</div>
 </div></details>` : ""}
 <button class="active" id="create">＋ New schedule</button>
 ${canProgram ? `<button type="button" class="with-icon" data-program-kasa>${calendarIcon}Program Kasa devices</button><p class="kasa-program-status" role="status"></p>` : ""}
 ${nativeTargets.length ? `<label class="schedule-native-toggle"><input type="checkbox" data-show-native ${checked(showKasaNativeSchedules)}> Show Kasa native schedules</label>` : ""}
 <div data-schedule-list></div>
 ${!device && !activeRoom && items.some((x) => x.guest) ? '<button id="bulk">Delete all guest schedules</button>' : ""}`;
    const picker = container.querySelector(".schedule-device-picker");
    if (picker) {
      const search = picker.querySelector("input");
      const results = picker.querySelector("[data-device-matches]");
      const status = results.querySelector("[role=status]");
      const matches = results.querySelector("ul");
      const rooms = picker.querySelector(".schedule-picker-rooms");
      const clear = picker.querySelector("[data-clear-device]");
      if (clear) clear.onclick = () => navigate(null, false, null, null);
      search.oninput = () => {
        const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        results.hidden = !terms.length;
        rooms.hidden = !!terms.length;
        const roomMatches = terms.length ? sortedRooms.filter((r) =>
          r.id && terms.every((term) => r.label.toLowerCase().includes(term)),
        ) : [];
        const found = terms.length ? sortedRooms.flatMap(({ label, entries }) =>
          entries.map((entry) => entry.id).filter((id) => {
            const text = [deviceLabel(id), label, id].join(" ").toLowerCase();
            return terms.every((term) => text.includes(term));
          }),
        ) : [];
        const count = found.length + roomMatches.length;
        status.textContent = count
          ? `${count} match${count === 1 ? "" : "es"}`
          : "No matching devices";
        matches.innerHTML = roomMatches.map((r) => `<li>${roomChoice(r, r.label + " · All devices")}</li>`).join("") + found.map((id) =>
          `<li><button type="button" data-device-choice="${esc(id)}" aria-pressed="${id === device}">${esc(deviceLabel(id))}</button></li>`,
        ).join("");
      };
      picker.addEventListener("click", (event) => {
        const button = event.target.closest("[data-device-choice], [data-room-choice]");
        if (button) navigate(null, false, button.dataset.deviceChoice || null, button.dataset.roomChoice || null);
      });
      search.onkeydown = (event) => {
        if (event.key === "Enter" && !results.hidden)
          matches.querySelector("button")?.click();
      };
    }
    const toggle = container.querySelector("[data-show-native]");
    if (toggle) toggle.onchange = () => {
      showKasaNativeSchedules = toggle.checked;
      void loadInventory();
    };
    const program = container.querySelector("[data-program-kasa]");
    if (program) program.onclick = async () => {
      if (!confirm("Apply calendar schedules to all Kasa devices now?")) return;
      const status = container.querySelector(".kasa-program-status");
      program.disabled = true;
      status.textContent = "Programming Kasa devices…";
      try {
        const result = await post(endpoint, { op: "manageKasa", scope: "calendar", operation: "sync" });
        const attention = result.pending || result.statuses?.some((d) => d.error);
        status.textContent = result.message || (attention
          ? "Kasa finished with device issues. Check the calendar status in Kasa."
          : "Kasa calendar sync completed.");
        if (showKasaNativeSchedules && container.isConnected) void loadInventory();
      } catch {
        status.textContent = "Kasa couldn’t confirm programming. Check calendar status in Kasa before retrying.";
      } finally {
        program.disabled = false;
      }
    };
    container.querySelector("#create").onclick = () => navigate("new");
    const bulk = container.querySelector("#bulk");
    if (bulk) bulk.onclick = () => remove();
    if (showKasaNativeSchedules && nativeTargets.length) void loadInventory();
    else renderScheduleList();
  }
  async function loadInventory() {
    const version = ++inventoryVersion;
    nativeBusy = showKasaNativeSchedules && nativeTargets.length > 0;
    nativeMessage = "";
    if (!nativeBusy) snapshots = new Map();
    renderScheduleList();
    if (!nativeBusy) return;
    try {
      const inventory = await post(endpoint, { op: "kasaScheduleInventory", entities: nativeTargets });
      if (version !== inventoryVersion || !container.isConnected) return;
      snapshots = new Map(inventory.devices.map(({ entity, data }) => [entity, data]));
      if (inventory.unavailable) nativeMessage = "Couldn’t read schedules on some Kasa devices.";
    } catch {
      if (version !== inventoryVersion || !container.isConnected) return;
      nativeMessage = "Couldn’t load Kasa schedules. Toggle them off and on to retry.";
    }
    nativeBusy = false;
    renderScheduleList();
  }
  function renderScheduleList() {
    const list = container.querySelector("[data-schedule-list]");
    if (!list) return;
    const showNative = showKasaNativeSchedules && nativeTargets.length > 0;
    const nativeGroups = showNative
      ? [...nativeByGroup].filter(([, d]) => snapshots.has(d.id)).map(([id]) => id)
      : [];
    const groupIds = sortedIds([...byDevice.keys(), ...nativeGroups].filter(inScope));
    const visibleNative = new Set(nativeGroups);
    list.innerHTML = `${showNative ? `<p data-notice role="status">${esc(nativeBusy ? "Loading Kasa schedules…" : nativeMessage)}</p>` : ""}
      ${groupIds.map((id) => `<section data-schedule-group="${esc(id)}"><h2>${esc(deviceLabel(id))}</h2>
        ${(byDevice.get(id) || []).map(renderCard).join("")}
        ${visibleNative.has(id) ? `<details class="device schedule-card" data-kasa="${esc(nativeByGroup.get(id).id)}" ${device ? "open" : ""}>
          <summary class="disclosure"><span class="kasa-device-heading">${calendarIcon}Kasa Native Schedules</span></summary><div aria-live="polite"></div>
        </details>` : ""}
      </section>`).join("")}
      ${!nativeBusy && !groupIds.length ? `<p>${device ? "No schedules for this device." : activeRoom ? "No schedules in this room yet." : "No schedules yet."}</p>` : ""}
      ${showNative && !nativeBusy && !device && !activeRoom ? "<div data-global></div>" : ""}`;
    if (showNative && !nativeBusy)
      mountKasa(list, {
        endpoint,
        devices: kasaDevicesToShow,
        admin: kasaAdmin,
        linked: new Set(items.filter((p) => p.shared).map((p) => p.id)),
        live,
        snapshots,
        onInventoryChange: loadInventory,
        onSnapshot(entity, data) {
          if (data.rules.length || data.templates.length) {
            snapshots.set(entity, data);
            return true;
          }
          if ((data.nativeUnavailable || data.calendarUnavailable) && snapshots.has(entity))
            return true;
          snapshots.delete(entity);
          renderScheduleList();
          return false;
        },
      });
    for (const b of list.querySelectorAll("[data-duplicate]"))
      b.onclick = () => {
        const source = items[b.dataset.duplicate];
        (source.actions ? openShared : edit)({
          ...source,
          id: undefined,
          shared: source.shared,
          revision: undefined,
          name: source.name.slice(0, source.actions ? 57 : 73) + " (copy)",
          enabled: false,
        });
        container.scrollIntoView();
      };
    for (const b of list.querySelectorAll("[data-editplan]"))
      b.onclick = () => navigate(items[b.dataset.editplan].id);
    for (const b of list.querySelectorAll("[data-remove]"))
      b.onclick = () => remove(items[b.dataset.remove]);
    for (const panel of list.querySelectorAll("[data-instances]")) {
      panel.ontoggle = async () => {
        if (!panel.open || panel.dataset.loaded) return;
        const rule = items[panel.dataset.instances];
        const list = panel.querySelector(".instance-list");
        panel.dataset.loaded = "true";
        list.textContent = "Loading instances…";
        try {
          const { events, missing } = await post(endpoint, {
            op: "instances",
            id: rule.id,
          });
          list.innerHTML =
            missing.map((message) => `<p>${esc(message)}</p>`).join("") +
            (events.length
              ? `<ul>${events
                  .map((event) => {
                    const label =
                      event.edge === "start"
                        ? startLabel(rule)
                        : event.edge === "end"
                          ? endLabel(rule)
                          : eventActionLabel(event);
                    return `<li><time datetime="${esc(event.date)}T${esc(event.time)}">${esc(event.date)} · ${esc(displayClock(event.time))}</time><span>${esc(label)}${event.day_type ? " · " + esc(event.day_type) : ""}</span></li>`;
                  })
                  .join("")}</ul>`
              : missing.length
                ? ""
                : "<p>No upcoming instances.</p>");
        } catch {
          delete panel.dataset.loaded;
          list.textContent =
            "Could not load instances. Close and reopen to try again.";
        }
      };
    }
  }
  async function remove(item) {
    if (
      confirm(
        "Delete " +
          (item
            ? item.name
            : "all guest schedules · " +
              items
                .filter((x) => x.guest)
                .map((x) => x.name)
                .join(", ")) +
          "?",
      )
    ) {
      const response = await post(endpoint, {
        op: item ? "delete" : "guests",
        id: item?.id,
        revision: item?.revision,
      });
      if (response.pendingCleanup?.length) {
        alert(
          "Removed from Kasa's shared plans. Device rules are still programmed for " +
          response.pendingCleanup.join(", ") +
          ". Check Calendar status in Kasa for pending writes or the next safe sync.",
        );
      }
      if (response.error) {
        alert(response.error);
        return;
      }
      if (container.isConnected) await navigate(null, true);
    }
  }
  function edit(
    p = {
      name: "",
      kind: defaultKind,
      targets: selectedTarget ? [selectedTarget] : roomTargets(defaultKind),
      ...(defaultKind === "vacuum" ? { areas: scheduledAreas } : {}),
      days: ["0", "1", "2", "3", "4", "5", "6"],
      exclude: [],
      on: true,
      reverse: false,
      start: { key: "fixed", time: "18:00" },
      end: null,
      enabled: true,
    },
  ) {
    const kasaDevices = new Set(kasa?.devices || []);
    const legacyWindow = Boolean(p.id && p.end && p.force);
    const visibleKasa = devices.some(
      (d) => kasaDevices.has(d.id) && /^(light|switch)\./.test(d.id),
    );
    const usesYidcal =
      p.followingDay ||
      p.exclude.length > 0 ||
      p.days.some((day) => day === "erev" || day === "special") ||
      [p.start, p.end].some(
        (point) => point && !standardReferences.includes(point.key),
      );
    const scheduleTypes = [
      ["", "Standard"],
      ["home-hebrew", "Hebrew calendar (Home Assistant)"],
      ["yidcal", "Hebrew calendar (YidCal)"],
      ...(visibleKasa || p.kasaMode ? [["date", "Kasa one-time date"]] : []),
      ...((visibleKasa && kasa?.hebrew) || p.kasaMode === "hebrew"
        ? [["hebrew", "Kasa Jewish calendar"]]
        : []),
    ];
    const calendarRegion = p.kasaMode === "hebrew" ? kasa?.diaspora : undefined;
    container.innerHTML = `<h1>${p.id ? "Edit" : "New"} schedule</h1><form class="plan">
 <label>Name<input name="title" required maxlength="${p.shared ? 64 : 80}" placeholder="Evening lights" value="${esc(p.name)}"></label>
 <label>Device type<select name="kind">${options(Object.entries(kinds), p.kind || "power")}</select></label>
 <label>Schedule type<select name="scheduleType">${options(scheduleTypes, p.kasaMode || (p.hebrewCalendar ? "home-hebrew" : usesYidcal ? "yidcal" : ""))}</select></label>
 <small data-calendar-source hidden>Uses Home Assistant’s Jewish Calendar settings.</small>
 <div id="schedule-action"></div>
 ${visibleKasa ? '<div id="prefer-kasa">' + choice("preferKasa", 1, "Use Kasa for compatible weekly devices", p.preferKasa !== false) + "</div>" : ""}
 <fieldset id="weekly-repeat"><legend>Repeat</legend>
 <div class="tabs"><button type="button" data-days="0123456">Daily</button><button type="button" data-days="01234">Weekdays</button><button type="button" data-days="56">Weekend</button><button type="button" data-days="">Clear</button></div>
 <div class="days">${days.map((d, i) => choice("day", i, d, p.days.includes(String(i)))).join("")}</div>
 <fieldset id="yidcal-days" hidden disabled><legend>Hebrew days</legend>
 ${choice("day", "erev", "Erev Shabbos & Yom Tov", p.days.includes("erev"))}
 ${choice("day", "special", "Shabbos & Yom Tov", p.days.includes("special"))}
 <small>Any selected day matches. Exclusions take priority.</small>
 ${choice("exclude", "erev", "Exclude Erev Shabbos & Yom Tov", p.exclude.includes("erev"))}
 ${choice("exclude", "special", "Exclude Shabbos & Yom Tov", p.exclude.includes("special"))}</fieldset></fieldset>
 <div id="following-day">${choice("followingDay", 1, "Run the day after each matching day", p.followingDay)}</div>
 <label id="fade-option" hidden>Fade (seconds)<input name="fade" type="number" min="0" max="3600" step="1" placeholder="Device default" value="${p.fadeSeconds ?? ""}">
 <small>Applies to supported devices only. Enter 0 for instant.</small></label>
 <div id="force-option">${choice("force", 1, legacyWindow ? "Keep this state until a set time" : "Enforce state until the next event", p.force)}</div>
 ${time("start", p.start, calendarRegion)}<div id="schedule-end">${time("end", p.end || { key: "fixed", time: "23:00" }, calendarRegion)}
 <div id="legacy-tomorrow">${choice("tomorrow", 1, "End the following day", p.tomorrow)}</div>
</div>
 ${choice("enabled", 1, "Enabled", p.enabled)}
 ${p.id ? "" : '<button type="button" data-add-event>＋ Add event</button>'}
 <small data-force-warning role="status" hidden>${missingForceEnd}</small>
 <div id="result" role="status"></div><div class="tabs"><button type="button" id="cancel">Cancel</button><button type="button" id="check">Preview</button><button class="active with-icon">${saveIcon}Save</button></div></form>`;
    const form = container.querySelector("form"),
      result = form.querySelector("#result");
    const addEvent = form.querySelector("[data-add-event]");
    const kind = () => form.elements.kind.value;
    const scheduleType = form.elements.scheduleType;
    const kasaMode = () =>
      ["date", "hebrew"].includes(scheduleType.value) ? scheduleType.value : "";
    const localHebrew = () => scheduleType.value === "home-hebrew";
    const pointOnly = () => !!kasaMode() || localHebrew();
    function updateHolidayRegion() {
      const diaspora = kasaMode() === "hebrew" ? kasa?.diaspora : undefined;
      for (const key of ["startHoliday", "endHoliday"]) {
        const select = form.elements[key];
        select.innerHTML = '<option value="">Choose a holiday</option>' +
          holidayOptions(select.value, diaspora);
      }
    }
    const selectedKind = p.kind || "power";
    const action = form.querySelector("#schedule-action");
    function renderAction(selected, power) {
      const current = kind();
      const targets = selected || (selectedKind === current ? p.targets : p.id ? [] : roomTargets(current));
      if (current === "scene") {
        const scenes = roomScenes.concat(sceneCatalog.filter(d =>
          targets.includes(d.id) || !roomScenes.some(scene => scene.entity === d.id)));
        const choices = scenes.map(d => [d.id, d.label]);
        action.innerHTML = `<label>Scene<select name="device" required>
          ${options([["", "Choose a scene"], ...choices], targets[0] || "")}</select></label>
          ${choices.length ? "" : "<small>No scenes are available on this screen.</small>"}`;
      } else if (current === "climate" || current === "vacuum") {
        const candidates =
          current === "vacuum"
            ? home.robots
            : devices.filter(
                (d) => d.id.startsWith("climate.") && d.modes?.length,
              );
        action.innerHTML = `<label>${kinds[current]}<select name="device" required>
          ${options([["", "Choose a device"], ...candidates.map((d) => [d.id, d.label || d.name])], targets[0] || "")}</select></label>
          ${
            current === "vacuum"
              ? `<label>Action<select name="action">${options(
                  [
                    ["on", "Clean selected rooms"],
                    ["off", "Return to dock"],
                  ],
                  selectedKind === current && !p.on ? "off" : "on",
                )}</select></label>`
              : ""
          }
          <div id="device-options"></div>`;
        renderDeviceOptions();
      } else {
        const candidates =
          current === "power"
            ? devices.filter(
                (d) =>
                  /^(light|switch)\./.test(d.id) &&
                  (!kasaMode() ||
                    kasaDevices.has(d.id) ||
                    targets.includes(d.id)),
              )
            : devices.filter(
                (d) =>
                  d.id.startsWith("cover.") &&
                  (!base.startsWith("./guest") || home.prefs[d.id]?.guestControl) &&
                  d.coverActions?.some((action) =>
                    ["open_cover", "close_cover"].includes(action),
                  ),
              );
        action.innerHTML = `<fieldset class="targets"><legend>${kinds[current]}</legend>${targetPicker(candidates, targets)}</fieldset>
          <label>Action<select name="action">${options(
            current === "power"
              ? [
                  ["on", "Turn on"],
                  ["off", "Turn off"],
                ]
              : [
                  ["on", "Open"],
                  ["off", "Close"],
                ],
            power || (selectedKind === current && !p.on ? "off" : "on"),
          )}</select></label>`;
      }
      updateSelections(form);
    }
    function renderDeviceOptions() {
      if (!["climate", "vacuum"].includes(kind())) return;
      const target = form.elements.device.value;
      const dest = form.querySelector("#device-options");
      if (kind() === "climate") {
        const d = devices.find((item) => item.id === target);
        if (!d) {
          dest.innerHTML = "";
          return;
        }
        const settings = target === p.targets[0] && p.climate ? p.climate : {};
        const targetInput = (side) => {
          const min = Math.ceil(d[side + "Min"] ?? d.min ?? -Infinity);
          const max = Math.floor(d[side + "Max"] ?? d.max ?? Infinity);
          const original = settings[side];
          const initial = Number.isFinite(original)
            ? Math.min(max, Math.max(min, Math.round(original)))
            : "";
          return `<label> ${side === "heat" ? "Heat target" : "Cool target"} (°)
          <input name="${side}" type="number" inputmode="numeric" step="1" min="${Number.isFinite(min) ? min : ""}" max="${Number.isFinite(max) ? max : ""}" value="${initial}" data-original="${esc(original ?? "")}" placeholder="Keep current"></label>`;
        };
        dest.innerHTML = `<label>Mode<select name="mode">${options(
          [...d.modes, "keep"].map((mode) => [mode, modeName(mode)]),
          settings.mode || d.state,
        )}</select></label>
          <div class="scheduled-setpoints">${targetInput("heat")}${targetInput("cool")}</div>`;
      } else {
        const robot = home.robots.find((item) => item.id === target);
        const mappedRooms = home.rooms
          .filter((r) => robot?.areaSegments?.[r.id]?.length)
          .map((r) => ({
            id: r.id,
            name: r.name,
            room: r.id,
            roomName: r.name,
            floor: r.floor,
            floorId: r.floorId,
          }));
        dest.innerHTML = robot
          ? `<fieldset class="targets"><legend>Rooms to clean</legend>${targetPicker(mappedRooms, target === p.targets[0] ? p.areas || [] : [], "area")}</fieldset>`
          : "";
      }
      updateSelections(form);
    }
    const fadeSupport = new Map();
    function refreshFade() {
      const selected = new FormData(form).getAll("target");
      const native = kasaMode();
      const canUseKasa =
        native ||
        (!localHebrew() && form.elements.preferKasa?.checked &&
          !(
            form.elements.followingDay.checked &&
            scheduleType.value === "yidcal"
          ) &&
          !form.elements.force.checked &&
          form.elements.start.value === "fixed" &&
          (scheduleType.value !== "yidcal" ||
            !form.querySelector(
              '[name="day"][value="special"]:checked,[name="day"][value="erev"]:checked,[name="exclude"]:checked',
            )));
      if (kind() === "power" && canUseKasa) {
        for (const entity of selected) {
          if (!kasaDevices.has(entity) || fadeSupport.has(entity)) continue;
          fadeSupport.set(entity, null);
          post(endpoint, { op: "kasaSchedules", entity })
            .then((data) => data.supportsFade)
            .catch(() => false)
            .then((value) => {
              fadeSupport.set(entity, value);
              if (form.isConnected) refreshFade();
            });
        }
      }
      const supported =
        kind() === "power" &&
        selected.some(
          (id) =>
            (!native && devices.some((d) => d.id === id && d.transition)) ||
            (canUseKasa && fadeSupport.get(id)),
        );
      const keep =
        kind() === "power" &&
        p.fadeSeconds != null &&
        form.elements.fade.value !== "";
      form.querySelector("#fade-option").hidden = form.elements.fade.disabled =
        !(supported || keep);
    }
    const adjust = () => {
      const native = kasaMode();
      const hebrew = native === "hebrew" || localHebrew();
      const yidcal = scheduleType.value === "yidcal";
      for (const option of scheduleType.options) {
        const kasaOption = ["date", "hebrew"].includes(option.value);
        option.disabled = option.hidden = kasaOption && kind() !== "power";
      }
      const preference = form.querySelector("#prefer-kasa");
      if (preference)
        preference.hidden =
          pointOnly() ||
          kind() !== "power" ||
          yidcal ||
          form.elements.force.checked;
      const yidcalDays = form.querySelector("#yidcal-days");
      yidcalDays.disabled = yidcalDays.hidden = !yidcal;
      form.querySelector("#weekly-repeat").hidden = pointOnly();
      form.querySelector("[data-calendar-source]").hidden = !localHebrew();
      const windowed = legacyWindow && kind() === "power" && form.elements.force.checked;
      form.querySelector("#following-day").hidden = !yidcal;
      refreshFade();
      for (const k of ["start", "end"]) {
        const reference = form.elements[k];
        const references = hebrew ? kasaReferences : standardReferences;
        for (const option of reference.options)
          option.disabled = option.hidden =
            !yidcal && !references.includes(option.value);
        if (native === "date" || reference.selectedOptions[0].hidden)
          reference.value = "fixed";
        reference.hidden = native === "date";
        const fixed = reference.value === "fixed";
        const event = form.querySelector(`[data-time="${k}"]`);
        event.querySelector("legend").textContent =
          k === "end" ? "Stop enforcing" : "Action time";
        event.querySelector("[data-hebrew-days]").hidden = !hebrew;
        event.querySelector("[data-event-date]").hidden = native !== "date";
        const holidayField = event.querySelector("[data-holiday]");
        holidayField.hidden =
          !hebrew ||
          ![...form.querySelectorAll(`[name="${k}Hebrew"]:checked`)].some(
            (input) => input.value === "holiday",
          );
        form.elements[k + "Holiday"].required =
          !holidayField.hidden && (k === "start" || windowed);
        form.elements[k + "Time"].hidden = !fixed;
        form.elements[k + "Offset"].parentElement.hidden = fixed;
        form.elements[k + "Offset"].min = hebrew ? -720 : -180;
        form.elements[k + "Offset"].max = hebrew ? 720 : 180;
        form.elements[k + "Offset"].disabled =
          fixed || (k === "end" && !windowed);
      }

      form.querySelector("#schedule-end").hidden = !windowed;
      const forceAvailable = kind() === "power" && (legacyWindow || (!p.id && !native));
      form.elements.force.disabled = !forceAvailable;
      form.querySelector("[data-force-warning]").hidden =
        !forceAvailable || legacyWindow || !form.elements.force.checked;
      form.querySelector("#force-option").hidden = !forceAvailable;
      if (addEvent) addEvent.hidden = kind() !== "power";
      form.querySelector("#legacy-tomorrow").hidden = pointOnly();
      if (kind() === "vacuum")
        form.querySelector("#device-options").hidden =
          form.elements.action.value === "off";
      if (kind() === "climate" && form.elements.mode) {
        const d = devices.find(
          (item) => item.id === form.elements.device.value,
        );
        const mode = form.elements.mode.value;
        for (const side of ["heat", "cool"]) {
          const single = d.supportsTemperature && d.modes.includes(side);
          const range = d.supportsRange && d.modes.includes("heat_cool");
          const show =
            (single && (mode === side || mode === "keep")) ||
            (range && (mode === "heat_cool" || mode === "keep"));
          form.elements[side].parentElement.hidden = !show;
          form.elements[side].disabled = !show;
        }
      }
    };
    renderAction();
    adjust();
    updateSelections(form);
    function temperature(key) {
      const input = form.elements[key];
      if (!input?.value || input.disabled) return null;
      // Preserve the exact target of an older schedule until the field is edited.
      return Number(
        input.value === input.defaultValue && input.dataset.original
          ? input.dataset.original
          : input.value,
      );
    }
    form.onchange = (event) => {
      const { name } = event.target;
      if (name === "kind") {
        if (kind() !== "power") {
          if (kasaMode()) scheduleType.value = "";
        }
        renderAction();
      }
      if (name === "scheduleType" && kind() === "power") {
        const selection = new FormData(form);
        renderAction(
          selection
            .getAll("target")
            .filter((id) => !kasaMode() || kasaDevices.has(id)),
          selection.get("action"),
        );
      }
      if (name === "device") renderDeviceOptions();
      if (
        name === "heat" &&
        form.elements.mode.value === "heat_cool" &&
        Number.isInteger(event.target.valueAsNumber) &&
        event.target.validity.valid
      ) {
        const d = devices.find(
          (item) => item.id === form.elements.device.value,
        );
        const cool = form.elements.cool;
        const previous = temperature("cool") ?? d.high;
        if (Number.isFinite(previous)) {
          const next = coolTargetForHeat(
            d,
            event.target.valueAsNumber,
            previous,
          );
          if (next > previous && next <= (d.coolMax ?? d.max)) {
            cool.value = next;
            delete cool.dataset.original;
          }
        }
      }
      if (name === "target" || name === "area") updateSelections(form);
      if (name === "scheduleType") updateHolidayRegion();
      adjust();
      result.innerHTML = "";
    };
    for (const b of form.querySelectorAll("[data-days]"))
      b.onclick = () => {
        for (const el of form.elements.day)
          el.checked = b.dataset.days.includes(el.value);
        refreshFade();
        result.innerHTML = "";
      };
    form.querySelector("#cancel").onclick = () => navigate(null, true);
    const actionTime = (data, key) => ({
      key: data.get(key),
      time: data.get(key + "Time"),
      offset: Number(data.get(key + "Offset")),
      ...(kasaMode() === "date" ? { date: data.get(key + "Date") } : {}),
      ...(kasaMode() === "hebrew" || localHebrew()
        ? {
            dayTypes: data.getAll(key + "Hebrew"),
            weekdays: data.getAll(key + "Civil"),
            holiday: data.get(key + "Holiday").trim(),
          }
        : {}),
    });
    let saving = false;
    function eventDraft() {
      const data = new FormData(form);
      const start = actionTime(data, "start");
      const native = kasaMode();
      const force = data.has("force") && !legacyWindow;
      const name = data.get("title");
      const selected = data.getAll("target");
      const legacyTiming = !pointOnly() && (scheduleType.value === "yidcal" || start.key !== "fixed");
      const kasaTargets = selected.map((id) => sharedChoices.find((d) => visibleSwitch(d.id) && groupFor(d.id) === groupFor(id))?.id);
      const shared = Boolean(!force && !legacyTiming && canShare && (native || (!localHebrew() && data.has("preferKasa") && selected.length))
        && kasaTargets.every(Boolean));
      if (native && !shared) {
        result.textContent = "Choose devices that support Kasa shared schedules before adding an event.";
        return;
      }
      if (shared && name.length > 64) {
        result.textContent = "Use a name of up to 64 characters for Kasa schedules.";
        return;
      }
      const action = { mode: "weekly", turn_on: data.get("action") !== "off" };
      if (force) action.force = true;
      if (native === "date") {
        Object.assign(action, { mode: "once", date: start.date, time: start.time });
      } else if (start.dayTypes) {
        Object.assign(action, {
          mode: "calendar",
          reference: start.key === "candles" ? "candle_lighting" : start.key,
          offset: start.offset,
          days: start.weekdays.map((i) => kasaDays[Number(i)]),
          day_types: start.dayTypes,
          holiday: start.holiday,
          ...(start.key === "fixed" ? { time: start.time } : {}),
        });
      } else if (legacyTiming) {
        Object.assign(action, {
          mode: "yidcal",
          reference: start.key,
          offset: start.key === "fixed" ? 0 : start.offset,
          time: start.time,
          days: data.getAll("day"),
          exclude: data.getAll("exclude"),
          day_offset: Number(data.has("followingDay") && scheduleType.value === "yidcal"),
        });
      } else {
        Object.assign(action, {
          time: start.time,
          days: data.getAll("day").map((i) => kasaDays[Number(i)]),
        });
      }
      if (data.get("fade")) action.fade_seconds = Number(data.get("fade"));
      return { name, shared, enabled: data.has("enabled"),
        targets: shared ? [...new Set(kasaTargets)] : selected, actions: [action] };
    }
    if (addEvent) addEvent.onclick = () => {
      if (saving) return;
      const draft = eventDraft();
      if (draft) openShared(draft, true);
    };
    async function submit(op) {
      if (saving) return;
      const f = new FormData(form);
      const native = kasaMode();
      const current = kind();
      const windowed = legacyWindow && current === "power" && f.has("force");
      const on = current === "climate" || f.get("action") !== "off";
      const end = windowed ? actionTime(f, "end") : null;
      if (
        current === "climate" &&
        [form.elements.heat, form.elements.cool].some(
          (input) => input && !input.reportValidity(),
        )
      )
        return;
      try {
        const eventPlan = !legacyWindow && f.has("force");
        const draft = eventPlan && eventDraft();
        if (eventPlan && !draft) return;
        saving = op === "save";
        const reply = await post(endpoint, draft ? { ...draft, op, engine: "home" } : {
          op,
          id: p.id,
          revision: p.revision,
          name: f.get("title"),
          kind: current,
          preferKasa:
            !!native || (scheduleType.value === "" && f.has("preferKasa")),
          ...(native ? { kasaMode: native } : {}),
          ...(localHebrew() ? { hebrewCalendar: true } : {}),
          targets:
            singleTargetKinds.has(current)
              ? [f.get("device")]
              : f.getAll("target"),
          days: f.getAll("day"),
          exclude: f.getAll("exclude"),
          start: actionTime(f, "start"),
          end,
          on,
          ...(current === "vacuum"
            ? { areas: on ? f.getAll("area") : [] }
            : {}),
          ...(current === "climate"
            ? {
                climate: {
                  mode: f.get("mode"),
                  heat: temperature("heat"),
                  cool: temperature("cool"),
                },
              }
            : {}),
          force: !native && windowed && current === "power" && f.has("force"),
          reverse: false,
          followingDay:
            scheduleType.value === "yidcal" && f.has("followingDay"),
          fadeSeconds: f.get("fade") ? Number(f.get("fade")) : null,
          enabled: f.has("enabled"),
          tomorrow: !native && windowed && f.has("tomorrow"),
        });
        if (reply.error) result.textContent = reply.error;
        else if (op === "preview")
          result.innerHTML =
            (reply.shared ? "<p>Kasa shared plan · Next 14 days</p>" : "") +
            preview({ ...reply, end }, cal, !draft && (localHebrew() || current === "scene") ? startLabel({
              kind: current, on, climate: { mode: f.get("mode"), heat: temperature("heat"), cool: temperature("cool") },
            }) : undefined);
        else if (container.isConnected) await navigate(null, true);
      } catch {
        result.textContent = "Check the name, device actions, days and times.";
      } finally {
        saving = false;
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      submit("save");
    };
    form.querySelector("#check").onclick = () => submit("preview");
  }
  if (selected === "shared" && (canShare || localChoices.length))
    openShared({ targets: selectedTarget
      ? localChoices.some((d) => d.id === selectedTarget) ? [selectedTarget] : []
      : roomTargets("power") });
  else if (selected === "new") edit();
  else if (selected) {
    const item = items.find((p) => p.id === selected);
    if (item?.actions) openShared(item);
    else if (item) edit(item);
    else await navigate(null, true);
  } else list();
}
