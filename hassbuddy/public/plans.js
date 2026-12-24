import { esc, post } from "./account.js";
import { coolTargetForHeat } from "./climate.js";
const main = document.querySelector("main");
const editIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6 4 4M4 20l4.8-1L20 7.8a1.4 1.4 0 0 0 0-2l-1.8-1.8a1.4 1.4 0 0 0-2 0L5 15.2Z"/></svg>';
const saveIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z"/><path d="M7 3v6h9V3M7 21v-8h10v8"/></svg>';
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
const time = (k, v) =>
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
      <label hidden data-holiday>Holiday identifier<input name="${k}Holiday" value="${esc(v.holiday || "")}" placeholder="e.g. rosh_hashana_i"></label></fieldset>
      <fieldset><legend>Civil weekdays</legend><div class="days">${days.map((day, i) => choice(k + "Civil", i, day, !v.weekdays || v.weekdays.includes(String(i)))).join("")}</div>
      <small>Weekdays follow the time the action actually runs. Friday night is still Friday.</small></fieldset>
    </div>
  </fieldset>`;
function pretty(n, cal) {
  const d = cal.days[Math.floor(n / 1440) + 1];
  return (
    (d ? days[d.dow] + " " + d.date.slice(5) : "Next week") +
    " · " +
    [Math.floor(((n + 1440) % 1440) / 60), (n + 1440) % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":")
  );
}
const preview = (r, cal) =>
  `<div class="schedule-preview">${r.overlap?.length ? `<p>Conflict with ${esc(r.overlap.join(", "))}</p>` : ""}${r.missing.map((x) => `<p>${esc(x)}</p>`).join("")}${
    r.events
      ? r.events
          .map(
            (event) =>
              `<p>${esc(event.date)} · ${esc(event.time)} · ${event.turn_on ? "On" : "Off"}${event.day_type ? " · " + esc(event.day_type) : ""}</p>`,
          )
          .join("") || "No upcoming Kasa events"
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
  cover: "Covers",
};
const modeName = (mode) =>
  ({
    heat_cool: "Auto · Heat & cool",
    fan_only: "Fan only",
  })[mode] || (mode ? mode[0].toUpperCase() + mode.slice(1) : "");
const options = (entries, selected) =>
  entries
    .map(
      ([value, label]) =>
        `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`,
    )
    .join("");
function startLabel(rule) {
  if (rule.kind === "vacuum")
    return rule.on ? "Clean selected rooms" : "Return to dock";
  if (rule.kind === "cover") return rule.on ? "Open" : "Close";
  if (rule.kind === "climate") {
    const { mode, heat, cool } = rule.climate;
    return [
      modeName(mode),
      heat != null ? "Heat " + heat + "°" : "",
      cool != null ? "Cool " + cool + "°" : "",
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
    ? point.time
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
          ? hebrewTypes.holiday + " (" + point.holiday + ")"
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
        : kinds[rule.kind || "power"];
  const repeat = rule.kasaMode ? "" : repeatLabel(rule.days);
  const summary = [
    !rule.enabled ? "Paused" : "",
    start +
      " at " +
      pointTime(rule.start) +
      (rule.end && rule.reverse
        ? " → " + endLabel(rule) + " at " + pointTime(rule.end)
        : ""),
    repeat || mode,
  ]
    .filter(Boolean)
    .join(" · ");
  const status = !rule.enabled
    ? "Paused"
    : !live
      ? "Draft"
      : rule.error || (rule.synced ? "Synced " + rule.synced : "Pending");
  const facts = [
    ["Schedule type", mode],
    ["Devices", targets],
    ["Rooms to clean", areas],
    ["Repeat", repeat],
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
    <div class="tabs"><button class="with-icon" data-editplan="${index}">${editIcon}Edit</button><button data-remove="${index}">Delete</button></div>
    <details class="schedule-instances" data-instances="${index}"><summary class="disclosure">Instances · Next 2 weeks</summary><div class="instance-list" aria-live="polite"></div></details>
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
export async function plans(base, home, room, selected, navigate) {
  const endpoint = base + "/plans";
  const container = document.createElement("section");
  main.replaceChildren(container);
  container.textContent = "Loading schedules…";
  const {
    cal,
    plans: items,
    live,
    kasa,
  } = await (await fetch(endpoint)).json();
  if (!container.isConnected) return;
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
  function list() {
    container.innerHTML = `<h1>Schedules</h1><div class="device">${live ? "Home Assistant sync enabled" : "Draft mode · Schedules are saved here but won’t run until Home Assistant publishing is enabled."}<small>${esc(cal.zone)} · Shared with family and guests</small></div>
 <button class="active" id="create">＋ New schedule</button>
 ${items
   .map((r, i) =>
     scheduleCard(
       r,
       i,
       r.targets
         .map(
           (id) =>
             devices.find((d) => d.id === id)?.label ||
             home.robots.find((d) => d.id === id)?.name ||
             id,
         )
         .join(", "),
       r.kind === "vacuum" && r.on
         ? r.areas
             .map((id) => home.rooms.find((room) => room.id === id)?.name || id)
             .join(", ")
         : "",
       live,
     ),
   )
   .join("")}
 ${items.some((x) => x.guest) ? '<button id="bulk">Delete all guest schedules</button>' : ""}`;
    container.querySelector("#create").onclick = () => navigate("new");
    for (const b of container.querySelectorAll("[data-editplan]"))
      b.onclick = () => navigate(items[b.dataset.editplan].id);
    for (const b of container.querySelectorAll("[data-remove]"))
      b.onclick = () => remove(items[b.dataset.remove]);
    for (const panel of container.querySelectorAll("[data-instances]")) {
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
                          : event.turn_on
                            ? "On"
                            : "Off";
                    return `<li><time datetime="${esc(event.date)}T${esc(event.time)}">${esc(event.date)} · ${esc(event.time)}</time><span>${esc(label)}${event.day_type ? " · " + esc(event.day_type) : ""}</span></li>`;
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
    const bulk = container.querySelector("#bulk");
    if (bulk) bulk.onclick = () => remove();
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
      await post(endpoint, { op: item ? "delete" : "guests", id: item?.id });
      if (container.isConnected) await navigate(null, true);
    }
  }
  function edit(
    p = {
      name: "",
      targets: devices
        .filter((d) => d.room === room && /^(light|switch)\./.test(d.id))
        .map((d) => d.id),
      days: ["0", "1", "2", "3", "4", "5", "6"],
      exclude: [],
      on: true,
      reverse: true,
      start: { key: "fixed", time: "18:00" },
      end: { key: "fixed", time: "23:00" },
      enabled: true,
    },
  ) {
    const kasaDevices = new Set(kasa?.devices || []);
    const visibleKasa = devices.some(
      (d) => kasaDevices.has(d.id) && /^(light|switch)\./.test(d.id),
    );
    const usesYidcal =
      p.exclude.length > 0 ||
      p.days.some((day) => day === "erev" || day === "special") ||
      [p.start, p.end].some(
        (point) => point && !standardReferences.includes(point.key),
      );
    const scheduleTypes = [
      ["", "Standard"],
      ["yidcal", "Hebrew calendar (Home Assistant)"],
      ...(visibleKasa || p.kasaMode ? [["date", "Kasa one-time date"]] : []),
      ...((visibleKasa && kasa?.hebrew) || p.kasaMode === "hebrew"
        ? [["hebrew", "Kasa Jewish calendar"]]
        : []),
    ];
    container.innerHTML = `<h1>${p.id ? "Edit" : "New"} schedule</h1><form class="plan">
 <label>Name<input name="title" required maxlength="80" placeholder="Evening lights" value="${esc(p.name)}"></label>
 <label>Device type<select name="kind">${options(Object.entries(kinds), p.kind || "power")}</select></label>
 <label>Schedule type<select name="scheduleType">${options(scheduleTypes, p.kasaMode || (usesYidcal ? "yidcal" : ""))}</select></label>
 <div id="schedule-action"></div>
 <fieldset id="weekly-repeat"><legend>Repeat</legend>
 <div class="tabs"><button type="button" data-days="0123456">Daily</button><button type="button" data-days="01234">Weekdays</button><button type="button" data-days="56">Weekend</button><button type="button" data-days="">Clear</button></div>
 <div class="days">${days.map((d, i) => choice("day", i, d, p.days.includes(String(i)))).join("")}</div>
 <fieldset id="yidcal-days" hidden disabled><legend>Hebrew days</legend>
 ${choice("day", "erev", "Erev Shabbos & Yom Tov", p.days.includes("erev"))}
 ${choice("day", "special", "Shabbos & Yom Tov", p.days.includes("special"))}
 <small>Any selected day matches. Exclusions take priority.</small>
 ${choice("exclude", "erev", "Exclude Erev Shabbos & Yom Tov", p.exclude.includes("erev"))}
 ${choice("exclude", "special", "Exclude Shabbos & Yom Tov", p.exclude.includes("special"))}</fieldset></fieldset>
 <label>Timing<select name="timing">${options(
   [
     ["window", "Start and end times"],
     ["point", "At one time"],
   ],
   p.end === null ? "point" : "window",
 )}</select></label>
 ${time("start", p.start)}<div id="schedule-end">${time("end", p.end || { key: "fixed", time: "23:00" })}
 <div id="legacy-tomorrow">${choice("tomorrow", 1, "End the following day", p.tomorrow)}</div>
 <div id="schedule-end-action"></div>
 <div id="force-option">${choice("force", 1, "Force schedule during this period", p.force)}
 <small>Force corrects external changes. HassBuddy overrides last until the next period.</small></div></div>
 ${choice("enabled", 1, "Enabled", p.enabled)}
 <div id="result" role="status"></div><div class="tabs"><button type="button" id="cancel">Cancel</button><button type="button" id="check">Preview</button><button class="active with-icon">${saveIcon}Save</button></div></form>`;
    const form = container.querySelector("form"),
      result = form.querySelector("#result");
    const kind = () => form.elements.kind.value;
    const scheduleType = form.elements.scheduleType;
    const kasaMode = () =>
      ["date", "hebrew"].includes(scheduleType.value) ? scheduleType.value : "";
    const selectedKind = p.kind || "power";
    const action = form.querySelector("#schedule-action");
    function renderAction(selected, power) {
      const current = kind();
      const targets = selected || (selectedKind === current ? p.targets : []);
      if (current === "climate" || current === "vacuum") {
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
              ? `<label>At start<select name="action">${options(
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
                  (base === "." || home.prefs[d.id]?.guestControl) &&
                  d.coverActions?.some((action) =>
                    ["open_cover", "close_cover"].includes(action),
                  ),
              );
        action.innerHTML = `<fieldset class="targets"><legend>${kinds[current]}</legend>${targetPicker(candidates, targets)}</fieldset>
          <label>At start<select name="action">${options(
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
      const endLabels = {
        power: "Reverse the action at the end",
        cover: "Reverse the cover action at the end",
        climate: "Turn the thermostat off at the end",
        vacuum: "Return to dock at the end",
      };
      form.querySelector("#schedule-end-action").innerHTML = choice(
        "reverse",
        1,
        endLabels[current],
        current === selectedKind && p.reverse,
      );
      updateSelections(form);
    }
    function renderDeviceOptions() {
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
          return `<label> ${side === "heat" ? "Heat target" : "Cool target"} ${esc(d.unit || "")}
          <input name="${side}" type="number" inputmode="numeric" step="1" min="${Number.isFinite(min) ? min : ""}" max="${Number.isFinite(max) ? max : ""}" value="${initial}" data-original="${esc(original ?? "")}" placeholder="Keep current"></label>`;
        };
        dest.innerHTML = `<label>At start<select name="mode">${options(
          d.modes.map((mode) => [mode, modeName(mode)]),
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
    const adjust = () => {
      const native = kasaMode();
      const hebrew = native === "hebrew";
      const yidcal = scheduleType.value === "yidcal";
      for (const option of scheduleType.options) {
        const kasaOption = ["date", "hebrew"].includes(option.value);
        option.disabled = option.hidden = kasaOption && kind() !== "power";
      }
      const yidcalDays = form.querySelector("#yidcal-days");
      yidcalDays.disabled = yidcalDays.hidden = !yidcal;
      form.querySelector("#weekly-repeat").hidden = !!native;
      const hasTwoActions = form.elements.timing.value === "window";
      form.elements.timing.options[0].textContent = native
        ? "Two actions (On and Off)"
        : "Start and end times";
      form.elements.timing.options[1].textContent = native
        ? "One action"
        : "At one time";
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
        event.querySelector("legend").textContent = native
          ? (form.elements.action?.value !== "off") === (k === "start")
            ? "Turn on"
            : "Turn off"
          : k === "start"
            ? "Start"
            : "End";
        event.querySelector("[data-hebrew-days]").hidden = !hebrew;
        event.querySelector("[data-event-date]").hidden = native !== "date";
        event.querySelector("[data-holiday]").hidden =
          !hebrew ||
          ![...form.querySelectorAll(`[name="${k}Hebrew"]:checked`)].some(
            (input) => input.value === "holiday",
          );
        form.elements[k + "Time"].hidden = !fixed;
        form.elements[k + "Offset"].parentElement.hidden = fixed;
        form.elements[k + "Offset"].min = hebrew ? -720 : -180;
        form.elements[k + "Offset"].max = hebrew ? 720 : 180;
        form.elements[k + "Offset"].disabled =
          fixed || (k === "end" && !hasTwoActions);
      }
      const windowed = form.elements.timing.value === "window";
      form.querySelector("#schedule-end").hidden = !windowed;
      form.querySelector("#force-option").hidden =
        kind() !== "power" || !!native;
      form.querySelector("#legacy-tomorrow").hidden = !!native;
      form.querySelector("#schedule-end-action").hidden =
        !!native ||
        (kind() === "vacuum" && form.elements.action.value === "off");
      if (kind() === "vacuum")
        form.querySelector("#device-options").hidden =
          form.elements.action.value === "off";
      if (kind() === "climate" && form.elements.mode) {
        const d = devices.find(
          (item) => item.id === form.elements.device.value,
        );
        const mode = form.elements.mode.value;
        for (const side of ["heat", "cool"]) {
          const show =
            (mode === side && d.supportsTemperature) ||
            (mode === "heat_cool" && d.supportsRange);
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
          form.elements.timing.value = "point";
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
      adjust();
      result.innerHTML = "";
    };
    for (const b of form.querySelectorAll("[data-days]"))
      b.onclick = () => {
        for (const el of form.elements.day)
          el.checked = b.dataset.days.includes(el.value);
        result.innerHTML = "";
      };
    form.querySelector("#cancel").onclick = () => navigate(null, true);
    async function submit(op) {
      const f = new FormData(form);
      const native = kasaMode();
      const t = (k) => ({
        key: f.get(k),
        time: f.get(k + "Time"),
        offset: Number(f.get(k + "Offset")),
        ...(native === "date" ? { date: f.get(k + "Date") } : {}),
        ...(native === "hebrew"
          ? {
              dayTypes: f.getAll(k + "Hebrew"),
              weekdays: f.getAll(k + "Civil"),
              holiday: f.get(k + "Holiday").trim(),
            }
          : {}),
      });
      const current = kind();
      const windowed = f.get("timing") === "window";
      const on = current === "climate" || f.get("action") !== "off";
      const end = windowed ? t("end") : null;
      if (
        current === "climate" &&
        [form.elements.heat, form.elements.cool].some(
          (input) => input && !input.reportValidity(),
        )
      )
        return;
      try {
        const reply = await post(endpoint, {
          op,
          id: p.id,
          name: f.get("title"),
          kind: current,
          ...(native ? { kasaMode: native } : {}),
          targets:
            current === "vacuum" || current === "climate"
              ? [f.get("device")]
              : f.getAll("target"),
          days: f.getAll("day"),
          exclude: f.getAll("exclude"),
          start: t("start"),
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
          reverse:
            windowed &&
            (!!native || ((current !== "vacuum" || on) && f.has("reverse"))),
          enabled: f.has("enabled"),
          tomorrow: !native && windowed && f.has("tomorrow"),
        });
        if (reply.error) result.textContent = reply.error;
        else if (op === "preview")
          result.innerHTML = preview({ ...reply, end }, cal);
        else if (container.isConnected) await navigate(null, true);
      } catch {
        result.textContent = "Check the name, device actions, days and times.";
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      submit("save");
    };
    form.querySelector("#check").onclick = () => submit("preview");
  }
  if (selected === "new") edit();
  else if (selected) {
    const item = items.find((p) => p.id === selected);
    if (item) edit(item);
    else await navigate(null, true);
  } else list();
}
