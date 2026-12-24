import { db } from "./screens.mjs";
import { discoverKasa, kasaCall, kasaWeekdays } from "./kasa-plans.mjs";

db.exec(`CREATE TABLE IF NOT EXISTS kasa_calendar_published (
  plan TEXT, slot TEXT, record TEXT, PRIMARY KEY(plan, slot)
)`);
const records = db.prepare(
  "SELECT slot,record FROM kasa_calendar_published WHERE plan=?",
);
const save = db.prepare(
  "INSERT OR REPLACE INTO kasa_calendar_published VALUES(?,?,?)",
);
const remove = db.prepare(
  "DELETE FROM kasa_calendar_published WHERE plan=? AND slot=?",
);

const dayTypes = new Set([
  "regular",
  "erev_shabbos",
  "erev_yom_tov",
  "shabbos",
  "yom_tov",
  "motzei_shabbos",
  "motzei_yom_tov",
  "chol_hamoed",
  "holiday",
]);
const references = {
  fixed: "fixed",
  sunrise: "sunrise",
  sunset: "sunset",
  candles: "candle_lighting",
  havdalah: "havdalah",
  chatzos: "chatzos",
};
const edges = (r) => [
  ["start", r.start, r.on],
  ...(r.end ? [["end", r.end, !r.on]] : []),
];
const displayEvent = ({ date, time, turn_on, day_type }) => ({
  date,
  time,
  turn_on,
  day_type,
});
export function displayKasaEvents(rule, upcoming = []) {
  return rule.kasaMode === "date"
    ? edges(rule).map(([, point, on]) => ({
        date: point.date,
        time: point.time,
        turn_on: on,
      }))
    : [
        ...new Map(
          upcoming
            .filter((event) =>
              ["s", "e"].some((edge) =>
                event.name.endsWith(" · HB" + rule.id + edge),
              ),
            )
            .map((event) => [
              event.date + event.time + event.turn_on,
              displayEvent(event),
            ]),
        ).values(),
      ];
}
const validDate = (date) =>
  typeof date === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date;

export function validateKasaMode(rule) {
  if (!rule.kasaMode) return;
  if (
    !["date", "hebrew"].includes(rule.kasaMode) ||
    rule.kind !== "power" ||
    rule.force ||
    rule.tomorrow ||
    Boolean(rule.end) !== rule.reverse
  )
    throw Error("Choose a valid Kasa On or Off action");
  for (const [, point] of edges(rule)) {
    if (rule.kasaMode === "date") {
      if (point.key !== "fixed" || !validDate(point.date))
        throw Error("Choose a local date and time for each action");
      continue;
    }
    if (
      !Object.hasOwn(references, point.key) ||
      !Array.isArray(point.dayTypes) ||
      !point.dayTypes.length ||
      !point.dayTypes.every((day) => dayTypes.has(day)) ||
      !Array.isArray(point.weekdays) ||
      !point.weekdays.length ||
      !point.weekdays.every((day) => /^[0-6]$/.test(day)) ||
      (point.dayTypes.includes("holiday") &&
        (typeof point.holiday !== "string" ||
          !/^[a-z0-9_]{1,64}$/.test(point.holiday)))
    )
      throw Error(
        "Select Hebrew day types, civil weekdays and a supported time reference",
      );
  }
  if (
    rule.kasaMode === "date" &&
    rule.end &&
    rule.start.date + rule.start.time >= rule.end.date + rule.end.time
  )
    throw Error("The second action must be after the first");
}

export async function kasaOptions(send) {
  try {
    const devices = [...(await discoverKasa(send)).keys()];
    if (!devices.length) return { devices, hebrew: false };
    const calendar = await kasaCall(send, "calendar_get").catch(() => null);
    return { devices, hebrew: Boolean(calendar?.settings?.enabled) };
  } catch {
    return { devices: [], hebrew: false };
  }
}

function template(rule, target, edge, point, on) {
  const marker = " · HB" + rule.id + edge[0];
  return {
    marker,
    value: {
      ...target,
      name:
        rule.name.slice(0, 64 - marker.length - 7) +
        (on ? " · On" : " · Off") +
        marker,
      day_types: [...new Set(point.dayTypes)],
      days: kasaWeekdays.filter((_, i) => point.weekdays.includes(String(i))),
      reference: references[point.key],
      ...(point.key === "fixed" ? { time: point.time } : {}),
      offset: point.offset,
      ...(point.dayTypes.includes("holiday") ? { holiday: point.holiday } : {}),
      turn_on: on,
      enabled: rule.enabled,
    },
  };
}

const sameDevice = (a, b) =>
  a.device_id === b.device_id && (a.outlet ?? null) === (b.outlet ?? null);
function findTemplate(snapshot, { marker, value }) {
  const items = snapshot.templates.filter(
    (t) => t.name.endsWith(marker) && sameDevice(t, value),
  );
  if (items.length > 1)
    throw Error("More than one Kasa template matches this schedule");
  return items[0];
}

export async function previewKasaMode(rule, send) {
  const targets = await discoverKasa(send);
  if (!rule.targets.every((id) => targets.has(id)))
    throw Error("Choose only supported Kasa devices for this schedule type");
  if (rule.kasaMode === "date")
    return edges(rule).map(([, point, on]) => ({
      date: point.date,
      time: point.time,
      turn_on: on,
    }));
  const snapshot = await kasaCall(send, "calendar_get");
  if (!snapshot.settings.enabled)
    throw Error("Enable Jewish calendar scheduling in Kasa Native Schedules");
  const target = targets.get(rule.targets[0]);
  const upcoming = [];
  for (const [edge, point, on] of edges(rule)) {
    const spec = template(rule, target, edge, point, on);
    const existing = findTemplate(snapshot, spec);
    const id = existing?.id || rule.id + edge[0];
    const preview = await kasaCall(send, "calendar_preview", {
      template: { ...spec.value, id },
      days: 14,
    });
    const error = preview.errors.find((entry) =>
      entry.includes(spec.marker.trim()),
    );
    if (error) throw Error(error);
    upcoming.push(
      ...preview.events.filter(
        (event) => event.template_id === id && sameDevice(event, target),
      ),
    );
  }
  const byTime = new Map();
  for (const event of upcoming) {
    const key = event.date + event.time;
    if (byTime.has(key) && byTime.get(key).turn_on !== event.turn_on)
      throw Error("On and Off match the same time on " + event.date);
    byTime.set(key, event);
  }
  return [...byTime.values()]
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .map(displayEvent);
}

export async function reconcileKasaCalendar(
  rule,
  send,
  discover,
  afterRemoval,
) {
  const owned = new Map(
    records.all(rule.id).map(({ slot, record }) => [slot, JSON.parse(record)]),
  );
  const desired = new Map();
  const active = rule.kasaMode === "hebrew" && !rule.deleted && rule.enabled;
  if (!active && !owned.size) return afterRemoval();
  if (active) {
    const devices = await discover();
    if (!rule.targets.every((id) => devices.has(id)))
      throw Error(
        "A selected device is unavailable for Kasa Jewish calendar scheduling",
      );
    for (const device of rule.targets) {
      const target = devices.get(device);
      for (const [edge, point, on] of edges(rule)) {
        const slot = JSON.stringify([
          target.device_id,
          target.outlet ?? null,
          edge,
        ]);
        desired.set(slot, template(rule, target, edge, point, on));
      }
    }
  }
  let snapshot = await kasaCall(send, "calendar_get");
  if (active && !snapshot.settings.enabled)
    throw Error("Enable Jewish calendar scheduling in Kasa Native Schedules");
  let waiting = false;
  for (const [slot, spec] of owned) {
    if (desired.has(slot)) continue;
    const found = findTemplate(snapshot, spec);
    const id = found?.id || spec.id;
    if (found) {
      save.run(rule.id, slot, JSON.stringify({ ...spec, id }));
      snapshot = await kasaCall(send, "calendar_delete", { id });
    }
    const key = spec.value.device_id + ":" + (spec.value.outlet ?? "");
    if (
      id &&
      (snapshot.pending.includes(key) ||
        Object.values(snapshot.owned[key]?.rules || {}).some(
          (item) => item.template_id === id,
        ))
    )
      waiting = true;
    else remove.run(rule.id, slot);
  }
  if (waiting)
    throw Error(
      "Waiting for Kasa to remove the previously programmed calendar events",
    );
  await afterRemoval();
  for (const [slot, spec] of desired) {
    const previous = findTemplate(snapshot, spec);
    if (
      previous &&
      Object.entries(spec.value).every(
        ([key, value]) =>
          JSON.stringify(previous[key]) === JSON.stringify(value),
      ) &&
      ["time", "holiday"].every(
        (key) => key in spec.value || !(key in previous),
      )
    ) {
      if (owned.get(slot)?.id !== previous.id)
        save.run(rule.id, slot, JSON.stringify({ ...spec, id: previous.id }));
      continue;
    }
    save.run(rule.id, slot, JSON.stringify({ ...spec, id: previous?.id }));
    snapshot = await kasaCall(send, "calendar_save", {
      template: { ...spec.value, ...(previous ? { id: previous.id } : {}) },
    });
    const stored = findTemplate(snapshot, spec);
    if (!stored?.id) throw Error("Kasa did not confirm the calendar template");
    save.run(rule.id, slot, JSON.stringify({ ...spec, id: stored.id }));
  }
}
