import { normalizeActions } from "./template-engine.mjs";
import { db } from "./screens.mjs";
import {
  discoverKasa,
  kasaCall,
  kasaWeekdays,
  revision,
} from "./kasa-plans.mjs";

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
              (rule.calendarMarker
                ? [rule.calendarMarker]
                : edges(rule).map(([edge]) => rule.id + edge[0])
              ).some((edge) => event.name.endsWith(" · HB" + edge)),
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

// Only ownership is local. Kasa owns timing, targets, state and device writes.
db.exec(
  "CREATE TABLE IF NOT EXISTS kasa_links (id TEXT PRIMARY KEY, creator TEXT, guest INTEGER)",
);
const links = db.prepare("SELECT * FROM kasa_links");
const numericDays = (days) =>
  kasaWeekdays.flatMap((day, i) => (days?.includes(day) ? [String(i)] : []));
const targetKey = (t) => t.device_id + ":" + (t.outlet ?? "");
export async function kasaCatalog(send, admin = false) {
  const [services] = await send("get_services");
  const registered = services.kasa_schedule;
  const inventory = [];
  const devices = await discoverKasa(send, services, inventory);
  const aliases = new Map();
  for (const [entity, t] of devices) {
    const key = targetKey(t);
    if (/^(light|switch)\./.test(entity) && !aliases.has(key))
      aliases.set(key, entity);
  }
  const choices = inventory.flatMap(({ target, ...details }) => {
    const key = targetKey(target);
    let id = aliases.get(key);
    if (!id && !admin) return [];
    if (!id) {
      id = "kasa:" + key;
      aliases.set(key, id);
      devices.set(id, target);
    }
    return [{ ...details, id }];
  });
  const shared = [
    "calendar_get",
    "plan_save",
    "plan_preview",
    "plan_delete",
  ].every((k) => registered?.[k]);
  const snapshot =
    registered?.calendar_get
      ? await kasaCall(send, "calendar_get").catch(() => null)
      : null;
  const options = {
    choices,
    multiAction: snapshot?.multi_action === true,
    diaspora: snapshot?.settings?.diaspora ?? true,
    unavailable: shared && !snapshot && devices.size > 0,
    devices: [...devices.keys()],
    calendarSync: !!(registered?.calendar_sync && snapshot?.settings),
    hebrew: !!snapshot?.settings?.enabled,
    shared: shared && Array.isArray(snapshot?.plans),
  };
  const rules = [];
  const plans = new Map();
  if (options.shared) {
    const targets = aliases;
    const owners = new Map(links.all().map((l) => [l.id, l]));
    for (const p of snapshot.plans) {
      const owner = owners.get(p.id);
      if ((!owner && !admin) || !p.actions?.length || p.deleting) continue;
      const ids = p.targets.map((t) => targets.get(targetKey(t)));
      if (ids.some((id) => !id) || ids.length > 256) continue;
      const a = p.actions[0];
      const calendar = a.mode === "calendar";
      const mode = calendar ? "hebrew" : a.mode === "once" ? "date" : null;
      const id = "kasa-" + p.id;
      const start = {
        key: calendar
          ? a.reference === "candle_lighting"
            ? "candles"
            : a.reference
          : "fixed",
        time: a.time?.slice(0, 5),
        offset: a.offset || 0,
      };
      if (calendar)
        Object.assign(start, {
          dayTypes: a.day_types,
          weekdays: numericDays(a.days),
          holiday: a.holiday,
        });
      if (mode === "date") start.date = a.date;
      const status = snapshot.plan_status?.[p.id];
      rules.push({
        creator: "Kasa",
        ...owner,
        external: !owner,
        actions: p.actions,
        id,
        shared: true,
        revision: revision(p),
        name: p.name,
        kind: "power",
        targets: ids,
        enabled: p.enabled,
        on: a.turn_on,
        days: mode ? ["0", "1", "2", "3", "4", "5", "6"] : numericDays(a.days),
        exclude: [],
        start,
        end: null,
        force: false,
        reverse: false,
        tomorrow: false,
        kasaMode: mode,
        fadeSeconds: a.fade_seconds,
        sharedStatus: status,
        pending: snapshot.plan_pending?.includes(p.id),
      });
      plans.set(id, p);
    }
  }
  return { options, devices, plans, rules, snapshot, shared };
}
export function templateDraft(body, catalog, old, visible) {
  if (!catalog?.options.shared)
    throw Error(
      "Shared scheduling requires Kasa Native Schedules and publishing.",
    );
  if (old && !old.shared) throw Error("This schedule is managed separately.");
  const { name, enabled, actions, targets } = body;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 64 ||
    typeof enabled !== "boolean"
  )
    throw Error("Enter a name of up to 64 characters.");
  if (!Array.isArray(targets) || !targets.length || targets.length > 256)
    throw Error("Choose 1 to 256 devices.");
  const devices = targets.map((id) => {
    const t = catalog.devices.get(id);
    if (
      !t ||
      !catalog.options.choices.some((d) => d.id === id) ||
      (!visible.has(id) && !old?.targets.includes(id))
    )
      throw Error("Choose an available Kasa device.");
    return t;
  });
  if (new Set(devices.map(targetKey)).size !== devices.length)
    throw Error("Select each device only once.");
  if (!Array.isArray(actions) || !actions.length)
    throw Error("Add at least one action.");
  if (actions.some((action) => action?.force || action?.turn_on === null || action?.mode === "yidcal"))
    throw Error("Enforced state, events without an action and YidCal run through Home Assistant.");
  if (
    !catalog.options.multiAction &&
    (actions.length > 2 ||
      (actions.length === 2 && actions[0].turn_on === actions[1].turn_on))
  )
    throw Error(
      "Update Kasa Native Schedules to 0.6.0 for repeated actions or more than two actions.",
    );
  const normalized = normalizeActions(actions);
  return {
    name: name.trim(),
    enabled,
    targets: devices,
    actions: normalized,
    ...(old ? { id: catalog.plans.get(old.id).id } : {}),
  };
}

export function sharedDraft(rule, catalog, old) {
  if (
    !catalog.shared ||
    rule.kind !== "power" ||
    rule.force ||
    rule.end ||
    rule.followingDay ||
    rule.name.length > 64
  )
    return null;
  if (
    rule.fadeSeconds != null &&
    rule.transitionTargets?.some((id) => {
      const target = catalog.devices.get(id);
      return target && !rule.fadeTargets?.includes(targetKey(target));
    })
  )
    return null;
  const point = rule.start;
  if (
    !rule.kasaMode &&
    (point.key !== "fixed" ||
      [...rule.days, ...rule.exclude].some((d) => !/^[0-6]$/.test(d)))
  )
    return null;
  const targets = rule.targets.map((id) => catalog.devices.get(id));
  if (
    targets.some((t) => !t) ||
    new Set(targets.map(targetKey)).size !== targets.length
  )
    return null;
  if (!catalog.options.shared)
    throw Error("Kasa shared plans are unavailable. Refresh before saving.");
  const action = { turn_on: rule.on };
  if (rule.fadeSeconds != null) action.fade_seconds = rule.fadeSeconds;
  if (rule.kasaMode === "hebrew") {
    Object.assign(action, {
      mode: "calendar",
      reference: references[point.key],
      offset: point.offset,
      day_types: [...new Set(point.dayTypes)],
      days: kasaWeekdays.filter((d, i) => point.weekdays.includes(String(i))),
    });
    if (point.dayTypes.includes("holiday")) action.holiday = point.holiday;
    if (point.key === "fixed") action.time = point.time;
  } else if (rule.kasaMode === "date")
    Object.assign(action, { mode: "once", time: point.time, date: point.date });
  else {
    const days = kasaWeekdays.filter(
      (d, i) =>
        rule.days.includes(String(i)) && !rule.exclude.includes(String(i)),
    );
    if (!days.length) throw Error("Select at least one active weekday.");
    Object.assign(action, { mode: "weekly", time: point.time, days });
  }
  return {
    name: rule.name,
    enabled: rule.enabled,
    targets,
    actions: [action],
    ...(old ? { id: catalog.plans.get(old.id).id } : {}),
  };
}
export async function previewShared(send, plan) {
  const result = await kasaCall(send, "plan_preview", { plan });
  if (result.errors?.length) throw Error(result.errors.join("; "));
  return [
    ...new Map(
      result.events.map((e) => [e.date + e.time + e.turn_on, displayEvent(e)]),
    ).values(),
  ];
}
function sameDraft(p, draft) {
  return (
    p.name === draft.name &&
    p.enabled === draft.enabled &&
    p.targets.map(targetKey).join() === draft.targets.map(targetKey).join() &&
    p.actions.length === draft.actions.length &&
    draft.actions.every((expected, i) => {
      const a = p.actions[i];
      return (
        Object.entries(expected).every(
          ([key, value]) => JSON.stringify(a[key]) === JSON.stringify(value),
        ) && (a.fade_seconds ?? null) === (expected.fade_seconds ?? null)
      );
    })
  );
}
const saving = new Set();
export async function saveShared(send, catalog, draft, user) {
  const key = draft.id || revision(draft);
  if (saving.has(key)) throw Error("This plan is already being saved.");
  saving.add(key);
  try {
    return await writeShared(send, catalog, draft, user);
  } finally {
    saving.delete(key);
  }
}
async function writeShared(send, catalog, draft, user) {
  const before = new Set(catalog.snapshot.plans.map((p) => p.id));
  if (!draft.id && catalog.snapshot.plans.some((p) => sameDraft(p, draft)))
    throw Error("This Kasa shared plan already exists. Refresh schedules.");
  let result;
  try {
    result = await kasaCall(send, "plan_save", { plan: draft });
  } catch {
    // A lost response may follow a successful write. Never retry as a standalone rule.
    result = await kasaCall(send, "calendar_get").catch(() => null);
  }
  const matches = (result?.plans || []).filter(
    (p) =>
      (draft.id ? p.id === draft.id : !before.has(p.id)) && sameDraft(p, draft),
  );
  if (matches.length !== 1)
    throw Error(
      "Kasa did not confirm the plan. Refresh and inspect Kasa before retrying.",
    );
  const id = matches[0].id;
  if (!draft.id)
    db.prepare("INSERT OR IGNORE INTO kasa_links VALUES(?,?,?)").run(
      id,
      user.name,
      Number(user.role === "guest"),
    );
  if (
    result.plan_pending?.includes(id) ||
    /^(Programming|Partially programmed)/.test(result.plan_status?.[id] || "")
  )
    throw Error(
      "Kasa recorded the plan but programming is incomplete. Inspect the plan in Kasa before retrying.",
    );
  return id;
}
export async function deleteShared(send, catalog, rule) {
  const p = catalog.plans.get(rule.id);
  const result = await kasaCall(send, "plan_delete", { id: p.id });
  if (!Array.isArray(result.plans) || result.plans.some((t) => t.id === p.id))
    throw Error("Kasa has not confirmed deletion. Check the shared plan.");
  db.prepare("DELETE FROM kasa_links WHERE id=?").run(p.id);
  const calendarIds = new Set(p.actions.flatMap((action, index) =>
    action.mode === "calendar"
      ? p.targets.map((target) => `${p.id}-${index}-${targetKey(target)}`)
      : [],
  ));
  return p.targets.some((target) => {
    const key = targetKey(target);
    return Object.values(result.owned?.[key]?.rules || {}).some(
      (record) => calendarIds.has(record.template_id),
    );
  });
}
function template(rule, target, edge, point, on) {
  const marker = " · HB" + (rule.calendarMarker || rule.id + edge[0]);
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
      ...(rule.fadeTargets?.includes(
        target.device_id + ":" + (target.outlet ?? ""),
      )
        ? { fade_seconds: rule.fadeSeconds }
        : {}),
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
      ["time", "holiday", "fade_seconds"].every(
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
