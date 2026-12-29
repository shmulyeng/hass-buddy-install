import {
  homeTemplate,
  homeCalendarEvents,
  templateEvents,
  futureEvents,
  templateAutomation,
  templateForceFlags,
  automationName,
} from "./template-engine.mjs";
import { db, preferences } from "./screens.mjs";
import { query, writeAutomation } from "./ha.mjs";
import {
  calendar,
  compile,
  weekly,
  shift,
  clock,
  labels,
  holidays,
  lookupTimes,
  upcomingActions,
} from "./calendar.mjs";
import { scheduledActions, verifyAction } from "./scheduled-actions.mjs";
import {
  discoverKasa,
  kasaCall,
  prepareKasa,
  kasaWeekdays,
} from "./kasa-plans.mjs";
import {
  displayKasaEvents,
  kasaCatalog,
  sharedDraft,
  templateDraft,
  saveShared,
  previewShared,
  deleteShared,
  previewKasaMode,
  reconcileKasaCalendar,
  validateKasaMode,
} from "./kasa-calendar.mjs";
import { randomBytes } from "node:crypto";
import { log } from "./auth.mjs";
db.exec(
  "CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, definition TEXT, guest INTEGER, creator TEXT, synced TEXT, error TEXT, deleted INTEGER DEFAULT 0)",
);
const rows = () =>
  db
    .prepare("SELECT * FROM plans")
    .all()
    .map(({ definition, ...r }) => ({ ...JSON.parse(definition), ...r }));
// Run once per paired definition, including upgrades from older add-ons.
export function splitSchedules() {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of db.prepare("SELECT * FROM plans WHERE deleted=0").all()) {
      const r = JSON.parse(row.definition);
      if (!r.end || (r.force && !r.reverse)) continue;
      const first = { ...r, reverse: false };
      if (!r.force) Object.assign(first, { end: null, tomorrow: false });
      db.prepare(
        "UPDATE plans SET definition=?,synced=NULL,error=NULL WHERE id=?",
      ).run(JSON.stringify(first), row.id);
      if (!r.reverse) continue;
      const id = randomBytes(8).toString("hex");
      const second = {
        ...r,
        name: r.name.slice(0, 72) + " (end)",
        start: r.end,
        end: null,
        reverse: false,
        force: false,
        tomorrow: false,
        on: !r.on,
      };
      if (r.kind === "vacuum") Object.assign(second, { on: false, areas: [] });
      if (r.kind === "climate")
        Object.assign(second, {
          on: true,
          climate: { mode: "off", heat: null, cool: null },
        });
      if (r.tomorrow && !r.kasaMode) {
        if ([...r.days, ...r.exclude].some((d) => !/^[0-6]$/.test(d)))
          second.followingDay = true;
        else {
          const next = (d) => String((Number(d) + 1) % 7);
          second.days = r.days.map(next);
          second.exclude = r.exclude.map(next);
        }
      }
      if (r.kasaMode === "hebrew") second.calendarMarker = row.id + "e";
      db.prepare(
        "INSERT INTO plans(id,definition,guest,creator) VALUES(?,?,?,?)",
      ).run(id, JSON.stringify(second), row.guest, row.creator);
      // Keep ownership of installed rules so reconciliation updates them in place.
      db.prepare(
        "UPDATE kasa_published SET plan=?,slot=substr(slot,1,length(slot)-3)||'start' WHERE plan=? AND substr(slot,-3)='end'",
      ).run(id, row.id);
      for (const { slot } of db
        .prepare("SELECT slot FROM kasa_calendar_published WHERE plan=?")
        .all(row.id)) {
        const parts = JSON.parse(slot);
        if (parts[2] !== "end") continue;
        parts[2] = "start";
        db.prepare(
          "UPDATE kasa_calendar_published SET plan=?,slot=? WHERE plan=? AND slot=?",
        ).run(id, JSON.stringify(parts), row.id, slot);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function migrateForceWindows() {
  db.exec("BEGIN IMMEDIATE");
  try {
    const update = db.prepare("UPDATE plans SET definition=?,synced=NULL,error=NULL WHERE id=?");
    for (const { id, definition } of db.prepare("SELECT id, definition FROM plans WHERE deleted=0").all()) {
      const rule = JSON.parse(definition);
      if (!rule.force || !rule.end || rule.actions || rule.kasaMode) continue;
      const { start, end, days, exclude, followingDay, tomorrow, on, fadeSeconds, name, enabled, targets } = rule;
      function event(point, turn_on, dayOffset) {
        if (point.key === "fixed" && days.some((day) => !exclude.includes(day)) &&
            [...days, ...exclude].every((day) => /^[0-6]$/.test(day))) {
          return {
            mode: "weekly", turn_on, time: point.time,
            days: days.filter((day) => !exclude.includes(day))
              .map((day) => kasaWeekdays[(Number(day) + dayOffset) % 7]),
          };
        }
        return {
          mode: "yidcal", turn_on, reference: point.key, offset: point.offset || 0,
          ...(point.key === "fixed" ? { time: point.time } : {}),
          days, exclude, day_offset: dayOffset,
        };
      }
      const dayOffset = Number(!!followingDay);
      const actions = [
        { ...event(start, on, dayOffset), force: true, ...(fadeSeconds != null ? { fade_seconds: fadeSeconds } : {}) },
        event(end, rule.reverse ? !on : null, dayOffset + Number(!!tomorrow)),
      ];
      update.run(JSON.stringify({
        name, enabled, targets, kind: "power", end: null, actions,
        transitionTargets: rule.transitionTargets || [],
      }), id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
migrateForceWindows();
splitSchedules();
const live = () =>
  process.env.HB_PUBLISH === "yes" && process.env.HB_TEST !== "1";
const unscopedScene = (rule) =>
  rule.kind === "scene" && rule.targets.some(id => !id.includes("@"));
const prefix = (r) => "hassbuddy_" + r.id;
const override = (r, id) =>
  "input_boolean." + prefix(r) + "_" + r.targets.indexOf(id);
function validate(p) {
  const pattern = {
    power: /^(light|switch)\.[a-z0-9_]+$/,
    climate: /^climate\.[a-z0-9_]+$/,
    cover: /^cover\.[a-z0-9_]+$/,
    scene: /^scene\.[a-z0-9_]+(?:@[a-z0-9_%.-]+)?$/i,
    vacuum: /^vacuum\.[a-z0-9_]+$/,
  };
  if (
    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 80 ||
    !Array.isArray(p.targets) ||
    !p.targets.length ||
    p.targets.length > (p.kind === "power" ? 256 : 40) ||
    !Object.hasOwn(pattern, p.kind) ||
    !p.targets.every(
      (id) => typeof id === "string" && pattern[p.kind].test(id),
    ) ||
    new Set(p.targets).size !== p.targets.length
  )
    throw Error();
  if (
    !Array.isArray(p.days) ||
    !p.days.length ||
    !Array.isArray(p.exclude) ||
    ![...p.days, ...p.exclude].every((x) => /^(?:[0-6]|special|erev)$/.test(x))
  )
    throw Error();
  for (const t of p.end === null ? [p.start] : [p.start, p.end]) {
    if (!t || typeof t !== "object") throw Error();
    if (t.key === "fixed") {
      t.offset = 0;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time)) throw Error();
    } else if (
      !Object.hasOwn(labels, t.key) ||
      !Number.isInteger(t.offset) ||
      Math.abs(t.offset) > (p.kasaMode === "hebrew" || p.hebrewCalendar ? 720 : 180)
    )
      throw Error();
  }
  if (
    ![p.on, p.force, p.enabled, p.tomorrow, p.reverse].every(
      (v) => typeof v === "boolean",
    ) ||
    ((p.end === null || p.kind !== "power") && p.force) ||
    (p.end === null && (p.tomorrow || p.reverse))
  )
    throw Error();
  if (
    p.kind === "vacuum" &&
    (!Array.isArray(p.areas) ||
      p.areas.length > 40 ||
      !p.areas.every((id) => typeof id === "string" && id.length <= 120) ||
      new Set(p.areas).size !== p.areas.length)
  )
    throw Error();
  if (
    p.kind === "climate" &&
    (typeof p.climate.mode !== "string" ||
      ![p.climate.heat, p.climate.cool].every(
        (value) => value === null || Number.isFinite(value),
      ))
  )
    throw Error();
}
let cache;
let lookupQueue = Promise.resolve();
let forecast;
async function dates(fresh = false) {
  if (!fresh && cache && Date.now() - cache.time < 60000) return cache.cal;
  const [config, states] = await query("get_config", "get_states");
  const cal = calendar(states, config.time_zone);
  Object.defineProperty(cal, "location", {
    value: {
      latitude: config.latitude,
      longitude: config.longitude,
      elevation: config.elevation ?? 0,
    },
  });
  cache = { time: Date.now(), cal };
  return cal;
}
function queueLookup(read) {
  const next = lookupQueue.then(read);
  lookupQueue = next.catch(() => {});
  return next;
}
async function lookupDays(days) {
  const service_data = Object.fromEntries(
    days.map((day, i) => [i ? "date_" + (i + 1) : "date", day.date]),
  );
  await query({
    type: "call_service",
    domain: "yidcal",
    service: "check_zmanim",
    service_data,
  });
  const [states] = await query("get_states");
  return states;
}
export async function scheduleInstances(id, admin = false, allScenes = false) {
  if (live() && String(id).startsWith("kasa-")) {
    try {
      const catalog = await kasaCatalog(query, admin);
      const p = catalog.plans.get(id);
      if (!p?.enabled)
        return { events: [], missing: ["Kasa plan paused or unavailable"] };
      const { name, targets, enabled, actions } = p;
      return {
        events: await previewShared(query, {
          id: p.id,
          name,
          targets,
          enabled,
          actions,
        }),
        missing: [],
      };
    } catch {
      return { events: [], missing: ["Kasa preview unavailable"] };
    }
  }
  const rule = rows().find((item) => item.id === id && !item.deleted);
  if (!rule || (!allScenes && unscopedScene(rule)))
    return { events: [], missing: ["Schedule not found"] };
  if (!rule.enabled) return { events: [], missing: ["Schedule is paused"] };
  const cal = await dates();
  if (rule.actions || rule.hebrewCalendar) {
    try {
      return {
        events: futureEvents(await (rule.hebrewCalendar || rule.actions.some((a) => a.mode === "calendar")
          ? homeCalendarEvents(rule, cal)
          : templateEvents(rule, cal)), cal),
        missing: [],
      };
    } catch (error) {
      return { events: [], missing: [error.message] };
    }
  }
  if (rule.kasaMode) {
    let upcoming;
    if (rule.kasaMode === "hebrew") {
      try {
        upcoming = await kasaCall(query, "calendar_preview", { days: 14 });
      } catch {
        return { events: [], missing: ["Kasa calendar times are unavailable"] };
      }
    }
    const events = displayKasaEvents(rule, upcoming?.events).filter(
      ({ date, time }) =>
        date < shift(cal.today, 14) &&
        date + time >= cal.today + clock(cal.minute),
    );
    const markers = ["HB" + (rule.calendarMarker || rule.id + "s")];
    const missing = (upcoming?.errors || []).filter((error) =>
      markers.some((marker) => error.includes(marker)),
    );
    return { events, missing };
  }
  const relative = [rule.start, rule.end].some(
    (point) => point && point.key !== "fixed",
  );
  if (!relative || !cal.ready || process.env.HB_TEST === "1")
    return upcomingActions(rule, cal);
  if (forecast?.today !== cal.today || Date.now() - forecast.time > 300000) {
    const value = queueLookup(async () => {
      // Leave YidCal's lookup sensor populated with the dates the publisher uses.
      const later = await lookupDays(cal.days.slice(10)).catch(() => []);
      const earlier = await lookupDays(cal.days.slice(0, 10));
      return calendar(earlier, cal.zone, new Date(), lookupTimes(later));
    });
    forecast = { today: cal.today, time: Date.now(), value };
  }
  try {
    return upcomingActions(rule, {
      ...(await forecast.value),
      minute: cal.minute,
    });
  } catch {
    forecast = undefined;
    return upcomingActions(rule, cal);
  }
}
function listedPlans(catalog) {
  const plans = rows().filter((r) => !r.deleted);
  if (catalog && live()) plans.push(...catalog.rules);
  return plans;
}
const readCatalog = (admin) => kasaCatalog(query, admin).catch(() => null);

export async function scheduleCounts(view, admin) {
  const catalog = live() ? await readCatalog(admin) : null;
  const groups = new Map(
    [...view.robots, ...view.rooms.flatMap((room) => room.devices)]
      .map((device) => [device.id, device.scheduleSource || device.id]),
  );
  const visibleGroups = new Set(groups.values());
  const counts = new Map();
  for (const plan of listedPlans(catalog)) {
    for (const group of new Set(plan.targets.map((id) => groups.get(id) || id))) {
      if (visibleGroups.has(group)) counts.set(group, (counts.get(group) || 0) + 1);
    }
  }
  return Object.fromEntries(counts);
}

export async function list(admin = false, allScenes = false) {
  const [cal, catalog] = await Promise.all([
    dates(),
    readCatalog(admin),
  ]);
  const kasa = catalog?.options || { devices: [], hebrew: false };
  return {
    cal,
    kasa,
    live: live(),
    plans: listedPlans(catalog).filter(r => allScenes || !unscopedScene(r)).map((r) => ({
      ...r,
      ...(r.actions || r.hebrewCalendar
        ? { events: [], blocks: [], missing: [] }
        : r.kasaMode
          ? {
              events: displayKasaEvents(r),
              blocks: [],
              missing: [],
            }
          : compile(r, cal)),
    })),
  };
}
function weeklyRules(r) {
  if (!r.actions) return [r];
  return r.actions
    .filter((a) => a.mode === "weekly" && a.turn_on !== null)
    .map((a) => ({
      ...r,
      actions: undefined,
      kasaMode: null,
      days: a.days.map((d) => String(kasaWeekdays.indexOf(d))),
      exclude: [],
      start: { key: "fixed", time: a.time },
    }));
}
export function conflicts(rule, others, cal) {
  if (rule.actions)
    return [
      ...new Set(weeklyRules(rule).flatMap((r) => conflicts(r, others, cal))),
    ];
  others = others.flatMap(weeklyRules);
  if (rule.kasaMode || rule.hebrewCalendar) return [];
  const blocks = compile(rule, cal).blocks;
  return others
    .filter(
      (o) =>
        !o.kasaMode &&
        !o.hebrewCalendar &&
        o.id !== rule.id &&
        o.enabled &&
        !o.deleted &&
        o.targets.some((id) => rule.targets.includes(id)) &&
        compile(o, cal).blocks.some((a) =>
          blocks.some((b) => a.from < b.to && b.from < a.to),
        ),
    )
    .map((o) => o.name);
}
export async function edit(body, user, screen, home) {
  const all = rows().filter((r) => !r.deleted && (home.scheduleScenes || !unscopedScene(r)));
  const admin = user.role === "admin" && screen === "family";
  const catalog =
    live() && !(body.actions && body.engine === "home")
      ? await kasaCatalog(query, admin).catch(() => null)
      : null;
  if (catalog) all.push(...catalog.rules);
  const old = all.find((r) => r.id === body.id);
  if (body.id && !old)
    return {
      error: "Schedule unavailable. Refresh schedules before continuing.",
    };
  if (old?.shared && (old.pending || body.revision !== old.revision))
    return {
      error:
        "This Kasa plan changed or has a pending write. Refresh schedules.",
    };
  const cal = await dates();
  if (body.actions !== undefined) {
    try {
      if (!["save", "preview"].includes(body.op))
        throw Error("Invalid template operation");
      if (body.engine === "home") {
        if (old && (!old.actions || old.shared))
          throw Error("Duplicate the template to change its scheduler.");
        const rule = homeTemplate(body, home, old);
        const overlap = conflicts({ ...rule, id: old?.id }, all, cal);
        const events = await (rule.actions.some((a) => a.mode === "calendar")
          ? homeCalendarEvents(rule, cal) : templateEvents(rule, cal));
        if (body.op === "preview")
          return { events: futureEvents(events, cal), overlap, missing: [] };
        if (rule.enabled && overlap.length)
          throw Error("Overlaps " + overlap.join(", "));
        const id = old?.id || randomBytes(8).toString("hex");
        db.prepare(
          "INSERT INTO plans(id,definition,guest,creator) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition,synced=NULL,error=NULL WHERE deleted=0",
        ).run(
          id,
          JSON.stringify(rule),
          Number(user.role === "guest"),
          user.name,
        );
        log(user, "Saved Home Assistant template · " + rule.name);
        if (live()) void sync();
        return {};
      }
      if (body.engine !== "kasa") throw Error("Choose a scheduler.");
      const visible = new Set(
        admin
          ? (catalog?.options.choices || []).map((t) => t.id)
          : home.rooms.flatMap((r) => r.devices.map((d) => d.id)),
      );
      const draft = templateDraft(body, catalog, old, visible);
      const overlap = conflicts(
        { ...body, id: old?.id, actions: draft.actions, end: null },
        all,
        cal,
      );
      const events = await previewShared(query, draft);
      if (body.op === "preview")
        return { events, overlap, missing: [], shared: true };
      if (overlap.length && draft.enabled)
        return { error: "Overlaps " + overlap.join(", ") };
      await saveShared(query, catalog, draft, user);
      log(user, "Saved shared template · " + draft.name);
      return {};
    } catch (error) {
      return { error: error.message };
    }
  }
  if (old?.actions && !["delete", "guests"].includes(body.op))
    return { error: "Use the shared template editor to preserve all actions." };
  let pendingCleanup;
  if (body.op === "delete" || body.op === "guests") {
    const remove = all.filter((r) =>
      body.op === "guests" ? r.guest : r === old,
    );
    if (remove.some((r) => r.pending))
      return {
        error: "Review pending Kasa writes before deleting these schedules.",
      };
    pendingCleanup = [];
    for (const r of remove) {
      if (r.shared) {
        try {
          if (await deleteShared(query, catalog, r)) pendingCleanup.push(r.name);
        } catch {
          return {
            error:
              "Check Kasa before retrying. Deletion could not be confirmed.",
            pendingCleanup,
          };
        }
      } else
        db.prepare("UPDATE plans SET deleted=1,synced=NULL WHERE id=?").run(
          r.id,
        );
    }
    log(user, "Removed " + remove.length + " schedules");
  } else {
    const {
      name,
      targets,
      days,
      exclude,
      start,
      end,
      on,
      force,
      tomorrow,
      reverse,
      enabled,
    } = body;
    const p = {
      name,
      targets,
      days: body.hebrewCalendar ? start?.weekdays : days,
      exclude,
      start,
      end,
      on,
      force,
      tomorrow,
      reverse,
      enabled,
      preferKasa: !body.hebrewCalendar && (!!body.kasaMode || body.preferKasa !== false),
      kind: body.kind ?? "power",
      ...(old?.calendarMarker ? { calendarMarker: old.calendarMarker } : {}),
      ...(body.followingDay && !body.kasaMode ? { followingDay: true } : {}),
      ...(body.fadeSeconds != null ? { fadeSeconds: body.fadeSeconds } : {}),
      ...(body.kasaMode ? { kasaMode: body.kasaMode } : {}),
      ...(body.hebrewCalendar ? { hebrewCalendar: true } : {}),
      ...(body.kind === "vacuum" ? { areas: body.areas } : {}),
      ...(body.kind === "climate"
        ? {
            climate: {
              mode: body.climate?.mode,
              heat: body.climate?.heat ?? null,
              cool: body.climate?.cool ?? null,
            },
          }
        : {}),
    };
    const id = old?.id || randomBytes(8).toString("hex");
    let result, overlap, draft;
    try {
      if (p.reverse || (p.end && !p.force))
        throw Error("Use a separate schedule for each action.");
      if (p.hebrewCalendar && (p.kasaMode || p.end || p.force || p.followingDay || p.exclude?.length))
        throw Error("Choose Hebrew day types and a single action time.");
      validate(p);
      validateKasaMode(p);
      verifyAction(p, home, screen, preferences(screen), old);
      if (p.fadeSeconds != null) {
        if (
          p.kind !== "power" ||
          !Number.isInteger(p.fadeSeconds) ||
          p.fadeSeconds < 0 ||
          p.fadeSeconds > 3600
        )
          throw Error("Choose a fade from 0 to 3600 seconds.");
        p.transitionTargets = p.kasaMode
          ? []
          : home.rooms
              .flatMap((room) => room.devices)
              .filter((d) => d.transition && p.targets.includes(d.id))
              .map((d) => d.id);
        p.fadeTargets = [];
        if (
          p.kasaMode ||
          (p.preferKasa &&
            !p.followingDay &&
            !p.force &&
            p.start.key === "fixed" &&
            [...p.days, ...p.exclude].every((d) => /^[0-6]$/.test(d)))
        ) {
          const devices =
            catalog?.devices ??
            (await discoverKasa(query).catch(() => new Map()));
          for (const entity of p.targets) {
            const target = devices.get(entity);
            if (!target) continue;
            const snapshot = await kasaCall(query, "list", target).catch(
              () => null,
            );
            if (snapshot?.supports_fade)
              p.fadeTargets.push(
                target.device_id + ":" + (target.outlet ?? ""),
              );
          }
        }
        if (!p.transitionTargets.length && !p.fadeTargets.length)
          throw Error(
            "No selected device confirmed fade support for this schedule.",
          );
      }
      // Existing published standalone rules cannot be adopted by plan_save.
      if (catalog && p.preferKasa && (!old || old.shared))
        draft = sharedDraft(p, catalog, old);
      if (old?.shared && !draft)
        throw Error(
          "Shared plans require Kasa devices and a supported time. Use a separate HassBuddy schedule for other actions.",
        );
      if (draft) {
        result = {
          events: await previewShared(query, draft),
          blocks: [],
          missing: [],
          shared: true,
        };
        overlap = conflicts({ ...p, id: old?.id }, all, cal);
      } else if (p.kasaMode) {
        result = {
          events: await previewKasaMode({ ...p, id }, query),
          blocks: [],
          missing: [],
        };
        overlap = [];
      } else if (p.hebrewCalendar) {
        result = { events: futureEvents(await homeCalendarEvents(p, cal), cal), blocks: [], missing: [] };
        overlap = [];
      } else {
        result = compile(p, cal);
        overlap = conflicts({ ...p, id: old?.id }, all, cal);
      }
    } catch (error) {
      return {
        error: error.message || "Check the schedule’s devices, days and times.",
      };
    }
    if (body.op === "preview") return { ...result, overlap };
    if (enabled && ((result.missing.length && !live()) || overlap.length))
      return {
        error: overlap.length
          ? "Overlaps " + overlap.join(", ")
          : result.missing.join(", "),
      };
    if (draft) {
      try {
        await saveShared(query, catalog, draft, user);
        log(user, "Saved Kasa shared schedule · " + name);
        return {};
      } catch (error) {
        return { error: error.message };
      }
    }
    db.prepare(
      "INSERT INTO plans(id,definition,guest,creator) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition,synced=NULL,error=NULL WHERE deleted=0",
    ).run(id, JSON.stringify(p), Number(user.role === "guest"), user.name);
    log(user, "Saved schedule · " + name);
  }
  if (live()) void sync();
  else
    db.exec(
      "DELETE FROM plans WHERE deleted=1 AND error IS NULL AND synced IS NULL AND NOT EXISTS(SELECT 1 FROM published WHERE published.id=plans.id) AND NOT EXISTS(SELECT 1 FROM kasa_published WHERE plan=plans.id) AND NOT EXISTS(SELECT 1 FROM kasa_calendar_published WHERE plan=plans.id)",
    );
  return pendingCleanup?.length ? { pendingCleanup } : {};
}
db.exec(
  "CREATE TABLE IF NOT EXISTS published(id TEXT PRIMARY KEY, helper TEXT, flags TEXT)",
);
function usesYidCalDays(rule) {
  return [...rule.days, ...rule.exclude].some((day) => day === "erev" || day === "special");
}
function legacyDayCondition(rule, window = false) {
  const offset = rule.dayOffset ?? Number(!!rule.followingDay);
  const dayOffset = window && rule.tomorrow
    ? `${offset} + (1 if now().strftime('%H:%M') <= ${JSON.stringify(rule.end.time)} else 0)`
    : String(offset);
  const prelude = usesYidCalDays(rule)
    ? `{% set day = now().date() - timedelta(days=${dayOffset}) %}
{% set tomorrow = day + timedelta(days=1) %}
{% set flags = namespace(values=[((day.weekday() + 1) % 7) | string]) %}
{% set days = namespace(values=[]) %}
{% for sensor in ${JSON.stringify(holidays.map((day) => "binary_sensor.yidcal_" + day))} %}
  {% set end = state_attr(sensor, 'Window_End') %}
  {% if end %}{% set days.values = days.values + [(end | string)[:10]] %}{% endif %}
{% endfor %}
{% if day.weekday() == 4 or tomorrow | string in days.values %}{% set flags.values = flags.values + ['erev'] %}{% endif %}
{% if day.weekday() == 5 or day | string in days.values %}{% set flags.values = flags.values + ['special'] %}{% endif %}
{% set ready = states('binary_sensor.yidcal_no_melucha_yomtov') in ['on', 'off'] %}`
    : `{% set day = now().date() - timedelta(days=${dayOffset}) %}
{% set flags = namespace(values=[((day.weekday() + 1) % 7) | string]) %}
{% set ready = true %}`;
  return {
    condition: "template",
    value_template: prelude + `
{{ ready and (flags.values | select('in', ${JSON.stringify(rule.days)}) | list | count > 0)
   and (flags.values | select('in', ${JSON.stringify(rule.exclude)}) | list | count == 0) }}`,
  };
}
const recurringPoint = (r) => r.end === null &&
  (r.start.key === "fixed" || (
    ["sunrise", "sunset"].includes(r.start.key) && !usesYidCalDays(r) && !r.followingDay
  ));
const repeatingWindow = (r) => r.end !== null && r.start.key === "fixed" && r.end.key === "fixed";
const yidcalPoint = (r) =>
  r.end === null && !recurringPoint(r) && Object.hasOwn(labels, r.start.key);
function yidcalPointActions(start) {
  const sensor = "sensor.yidcal_zmanim_lookup";
  const overrides = {
    candles: ["zman_erev", "night_2_candle_lighting", "night_3_candle_lighting"],
    havdalah: ["zman_motzi"],
    sunset: ["shkia"],
  }[start.key] || [];
  return [
    {
      if: [{
        condition: "template",
        value_template: `{{ (state_attr('${sensor}', 'Lookup_Date') | string)[-10:] != now().date() | string }}`,
      }],
      then: [{
        action: "yidcal.check_zmanim",
        data: { date: "{{ now().date().isoformat() }}" },
      }],
    },
    {
      condition: "template",
      value_template: `{% set today = now().date() | string %}
{% set ns = namespace(minutes=none) %}
{% if (state_attr('${sensor}', 'Lookup_Date') | string)[-10:] == today %}
  {% set text = ${start.key === "havdalah" ? `state_attr('${sensor}', 'מוצאי יום טוב') or ` : ""}state_attr('${sensor}', ${JSON.stringify(labels[start.key])}) %}
  {% if text is string %}
    {% for format in ['%I:%M %p', '%I:%M:%S %p', '%H:%M', '%H:%M:%S'] %}
      {% set parsed = strptime(text.strip(), format, none) %}
      {% if parsed is not none %}{% set ns.minutes = parsed.hour * 60 + parsed.minute %}{% endif %}
    {% endfor %}
  {% endif %}
{% endif %}
{% for sensor_id in ${JSON.stringify(overrides.map((name) => "sensor.yidcal_" + name))} %}
  {% set stamp = as_datetime(states(sensor_id), none) %}
  {% if stamp is not none %}
    {% set local = as_local(stamp) %}
    {% if local.date() | string == today %}{% set ns.minutes = local.hour * 60 + local.minute %}{% endif %}
  {% endif %}
{% endfor %}
{{ ns.minutes is not none and ns.minutes + ${start.offset || 0} == now().hour * 60 + now().minute }}`,
    },
  ];
}
function solarOffset(minutes) {
  return (minutes < 0 ? "-" : "") + clock(Math.abs(minutes)) + ":00";
}
function yidcalEventTiming(action) {
  const start = { key: action.reference, offset: action.offset };
  const rule = { days: action.days, exclude: action.exclude, dayOffset: action.day_offset };
  const fixed = start.key === "fixed";
  const solar = ["sunrise", "sunset"].includes(start.key) &&
    !usesYidCalDays(rule) && !action.day_offset;
  const trigger = fixed
    ? { trigger: "time", at: action.time + ":00", id: "local_" + action.time }
    : solar
      ? { trigger: "sun", event: start.key, offset: solarOffset(start.offset), id: "local_" + start.key + start.offset }
      : { trigger: "time_pattern", minutes: "/1", id: "local_yidcal" };
  return {
    trigger,
    conditions: [`{{ trigger.id == ${JSON.stringify(trigger.id)} }}`, legacyDayCondition(rule)],
    checks: fixed || solar ? [] : yidcalPointActions(start),
  };
}
export function automation(r, today, blocks = []) {
  const schedule = "schedule." + prefix(r);
  const actions = [];
  const toggle = (id, on) => ({
    action: "homeassistant.turn_" + (on ? "on" : "off"),
    target: { entity_id: id },
  });
  const point = r.end === null;
  const times = point
    ? blocks
        .filter((block) => block.from >= 0 && block.from < 7 * 1440)
        .map(({ from }) => [
          shift(today, Math.floor(from / 1440)),
          clock(from % 1440),
        ])
    : [];
  const nativePoint = recurringPoint(r);
  const triggers = nativePoint
    ? [r.start.key === "fixed"
      ? { trigger: "time", at: r.start.time + ":00", id: "on" }
      : { trigger: "sun", event: r.start.key, offset: solarOffset(r.start.offset || 0), id: "on" }]
    : yidcalPoint(r) ? [{ trigger: "time_pattern", minutes: "/1", id: "on" }]
    : point ? [...new Set(times.map(([, time]) => time))].map((time) => ({
        trigger: "time",
        at: time + ":00",
        id: "on",
      }))
    : ["on", "off"].map((to) => ({
        trigger: "state",
        entity_id: schedule,
        from: to === "on" ? "off" : "on",
        to,
        id: to,
      }));
  if (r.force)
    triggers.push(
      {
        trigger: "state",
        entity_id: r.targets,
        to: r.on ? "off" : "on",
        id: "correct",
      },
      { trigger: "homeassistant", event: "start", id: "boot" },
    );
  if (r.kind && r.kind !== "power") {
    const branches = [
      { conditions: "{{ trigger.id == 'on' }}", sequence: scheduledActions(r) },
    ];
    if (r.reverse)
      branches.push({
        conditions: "{{ trigger.id == 'off' }}",
        sequence: scheduledActions(r, true),
      });
    actions.push({ choose: branches });
  }
  for (const id of !r.kind || r.kind === "power" ? r.targets : []) {
    const branches = [
      {
        conditions: "{{ trigger.id == 'on' }}",
        sequence: [
          ...(r.force ? [toggle(override(r, id), false)] : []),
          ...(r.transitionTargets?.includes(id) && r.fadeSeconds != null
            ? [
                {
                  action: "light.turn_" + (r.on ? "on" : "off"),
                  target: { entity_id: id },
                  data: { transition: r.fadeSeconds },
                },
              ]
            : [toggle(id, r.on)]),
        ],
      },
    ];
    if (r.reverse)
      branches.push({
        conditions: "{{ trigger.id == 'off' }}",
        sequence: [toggle(id, !r.on)],
      });
    if (r.force)
      branches.push({
        conditions: `{{ trigger.id in ['correct','boot'] and is_state('${schedule}','on') and is_state('${override(r, id)}','off') and is_state('${id}','${r.on ? "off" : "on"}') }}`,
        sequence: [toggle(id, r.on)],
      });
    actions.push({ choose: branches, continue_on_error: true });
  }
  return {
    alias: automationName(prefix(r), r),
    description: "Managed by HassBuddy",
    mode: "queued",
    max: 5,
    triggers,
    conditions: nativePoint || yidcalPoint(r) ? [legacyDayCondition(r)]
      : repeatingWindow(r) ? [legacyDayCondition(r, true)] : [
      {
        condition: "template",
        value_template: `{{ '${today}' <= now().date() | string < '${shift(today, 7)}' }}`,
      },
      ...(point
        ? [
            {
              condition: "template",
              value_template: `{{ now().strftime('%Y-%m-%d %H:%M') in ${JSON.stringify(times.map(([date, time]) => date + " " + time))} }}`,
            },
          ]
        : []),
    ],
    actions: yidcalPoint(r) ? [...yidcalPointActions(r.start), ...actions] : actions,
  };
}
export async function publish(
  r,
  cal,
  send = query,
  write = writeAutomation,
  discover = () => discoverKasa(send),
) {
  if (r.actions) {
    if (r.deleted || !r.enabled) return publishHome(r, cal, [], send, write);
    const usesCalendar = r.actions.some((a) => a.mode === "calendar");
    if (usesCalendar) await homeCalendarEvents(r, cal, send);
    const key = prefix(r);
    const forces = r.actions.some((a) => a.force);
    const overrides = forces ? r.targets.map((id) => override(r, id)) : [];
    const config = templateAutomation(key, r, [], {
      calendar: usesCalendar ? cal : undefined,
      overrides,
      yidcal: yidcalEventTiming,
    });
    if (!config && !db.prepare("SELECT 1 FROM published WHERE id=?").get(r.id))
      return;
    db.prepare("INSERT OR IGNORE INTO published VALUES(?,NULL,'[]')").run(r.id);
    if (forces) {
      const flags = templateForceFlags(key);
      await ensureFlags(r, [...flags, ...overrides], send);
      const record = db.prepare("SELECT helper FROM published WHERE id=?").get(r.id);
      if (record.helper) {
        const [states] = await send("get_states");
        if (states.some((state) => state.entity_id === "schedule." + key && state.state === "on")) {
          await send({
            type: "call_service", domain: "input_boolean", service: "turn_on",
            target: { entity_id: flags[Number(r.actions[0].turn_on)] },
          });
        }
      }
    }
    await write(key, config);
    await removePublishedSchedule(r, send);
    if (!forces) await removePublishedFlags(r, send);
    if (!config)
      db.prepare("DELETE FROM published WHERE id=?").run(r.id);
    return;
  }
  let blocks = [];
  if (!r.kasaMode && !r.deleted && r.enabled) {
    if (r.hebrewCalendar) await homeCalendarEvents(r, cal, send);
    else if (!recurringPoint(r) && !yidcalPoint(r)) {
      const publishedRule = repeatingWindow(r)
        ? { ...r, days: ["0", "1", "2", "3", "4", "5", "6"], exclude: [], followingDay: false }
        : r;
      const compiled = compile(publishedRule, cal);
      if (compiled.missing.length || conflicts(r, rows(), cal).length)
        throw Error("Calendar times missing or conflict detected");
      blocks = compiled.blocks;
    }
  }
  await reconcileKasaCalendar(r, send, discover, async () => {
    const kasa = await prepareKasa(r, send, discover, cal.today);
    await kasa.removeObsolete();
    const targets = r.kasaMode
      ? []
      : r.targets.filter((id) => !kasa.nativeEntities.has(id));
    await publishHome(
      { ...r, targets, enabled: r.enabled && targets.length > 0 },
      cal,
      blocks,
      send,
      write,
    );
    await kasa.writeRules();
  });
}

async function removePublishedFlags(r, send) {
  const record = db.prepare("SELECT flags FROM published WHERE id=?").get(r.id);
  const flags = JSON.parse(record?.flags || "[]");
  if (!flags.length) return;
  const [existing] = await send("input_boolean/list");
  for (const f of flags)
    if (existing.some((h) => h.id === f.id && h.name === f.name))
      await send({ type: "input_boolean/delete", input_boolean_id: f.id });
  db.prepare("UPDATE published SET flags='[]' WHERE id=?").run(r.id);
}

async function removePublishedSchedule(r, send) {
  const record = db.prepare("SELECT helper FROM published WHERE id=?").get(r.id);
  if (!record?.helper) return;
  const [helpers] = await send("schedule/list");
  if (helpers.some((h) => h.id === record.helper))
    await send({ type: "schedule/delete", schedule_id: record.helper });
  db.prepare("UPDATE published SET helper=NULL WHERE id=?").run(r.id);
}

async function ensureFlags(r, ids, send) {
  const record = db.prepare("SELECT flags FROM published WHERE id=?").get(r.id);
  const owned = JSON.parse(record.flags);
  const [flags] = await send("input_boolean/list");
  for (const entity_id of ids) {
    const name = entity_id.split(".")[1];
    let flag = flags.find((f) => f.name === name);
    if (!flag) {
      [flag] = await send({ type: "input_boolean/create", name });
      owned.push({ id: flag.id, name });
      db.prepare("UPDATE published SET flags=? WHERE id=?").run(JSON.stringify(owned), r.id);
    }
    if (!owned.some((f) => f.id === flag.id && f.name === name))
      throw Error("Unexpected override helper");
    const [entity] = await send({ type: "config/entity_registry/get", entity_id });
    if (entity.unique_id !== flag.id) throw Error("Override helper mismatch");
  }
}

async function publishHome(r, cal, blocks, send, write) {
  const key = prefix(r);
  let record = db.prepare("SELECT * FROM published WHERE id=?").get(r.id);
  if (r.deleted || !r.enabled) {
    if (record) {
      await write(key, null);
      await removePublishedSchedule(r, send);
      await removePublishedFlags(r, send);
      db.prepare("DELETE FROM published WHERE id=?").run(r.id);
    }
    return;
  }
  if (r.end === null) {
    db.prepare("INSERT OR IGNORE INTO published VALUES(?,NULL,'[]')").run(r.id);
    await write(key, r.hebrewCalendar
      ? templateAutomation(key, r, [], { calendar: cal })
      : recurringPoint(r) || yidcalPoint(r) || blocks.length ? automation(r, cal.today, blocks) : null);
    await removePublishedSchedule(r, send);
    await removePublishedFlags(r, send);
    return;
  }
  const week = weekly(blocks, cal.today);
  if (!record?.helper) {
    const [created] = await send({
      type: "schedule/create",
      name: key,
      ...week,
    });
    if (!created?.id) throw Error("Helper creation not confirmed");
    record = { helper: created.id, flags: record?.flags || "[]" };
    db.prepare(
      "INSERT INTO published VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET helper=excluded.helper",
    ).run(r.id, created.id, record.flags);
  } else
    await send({
      type: "schedule/update",
      schedule_id: record.helper,
      name: key,
      ...week,
    });
  const [reg] = await send({
    type: "config/entity_registry/get",
    entity_id: "schedule." + key,
  });
  if (reg.unique_id !== record.helper) throw Error("Unexpected helper ID");

  const [stored] = await send("schedule/list");
  const actual = stored.find((h) => h.id === record.helper);
  if (
    !actual ||
    Object.entries(week).some(
      ([day, values]) =>
        values.length !== (actual[day]?.length || 0) ||
        values.some(
          (t, i) =>
            t.from !== actual[day][i].from || t.to !== actual[day][i].to,
        ),
    )
  )
    throw Error("Week verification failed");
  if (r.force) await ensureFlags(r, r.targets.map((id) => override(r, id)), send);
  else await removePublishedFlags(r, send);
  await write(key, automation(r, cal.today));
}
let running = false,
  again = false;
export async function sync() {
  if (!live()) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    let cal = await dates(true);
    let kasa;
    const discover = () => (kasa ??= discoverKasa(query));
    const rules = rows();
    const needsPublication = (r) => r.deleted || !r.synced || (
      !r.hebrewCalendar && !r.actions &&
      (r.preferKasa || !(recurringPoint(r) || yidcalPoint(r) || repeatingWindow(r))) &&
      r.synced !== cal.today
    );
    if (!rules.some(needsPublication)) return;
    if (
      rules.some(
        (r) =>
          !r.kasaMode &&
          !r.hebrewCalendar &&
          !recurringPoint(r) &&
          !yidcalPoint(r) &&
          !r.deleted &&
          r.enabled &&
          [r.start, r.end].some((t) => t && t.key !== "fixed"),
      )
    ) {
      try {
        cal = await queueLookup(async () => {
          await lookupDays(cal.days.slice(0, 10));
          return dates(true);
        });
      } catch {
        log(
          "Schedule sync",
          "YidCal lookup failed. Checking available times for each schedule.",
        );
      }
    }
    for (const r of rules) {
      if (!needsPublication(r)) continue;
      try {
        await publish(r, cal, query, writeAutomation, discover);
        if (r.deleted) db.prepare("DELETE FROM plans WHERE id=?").run(r.id);
        else
          db.prepare("UPDATE plans SET synced=?,error=NULL WHERE id=?").run(
            cal.today,
            r.id,
          );
      } catch (error) {
        db.prepare("UPDATE plans SET error=?,synced=NULL WHERE id=?").run(
          error.message,
          r.id,
        );
      }
    }
  } catch (error) {
    log("Schedule sync", error.message);
  } finally {
    running = false;
    if (again) {
      again = false;
      db.exec("UPDATE plans SET synced=NULL");
      void sync();
    }
  }
}
export async function markOverride(ids) {
  if (!live()) return;
  for (const r of rows().filter(
    (r) => (r.force || r.actions?.some((a) => a.force)) && r.enabled && !r.deleted && r.synced,
  )) {
    const flags = ids
      .filter((id) => r.targets.includes(id))
      .map((id) => override(r, id));
    if (flags.length)
      await query({
        type: "call_service",
        domain: "input_boolean",
        service: "turn_on",
        target: { entity_id: flags },
      });
  }
}
if (live()) {
  db.exec(`CREATE TABLE IF NOT EXISTS schedule_publication_revisions (revision TEXT PRIMARY KEY);
    BEGIN IMMEDIATE;
    UPDATE plans SET synced=NULL
      WHERE NOT EXISTS (SELECT 1 FROM schedule_publication_revisions WHERE revision='recurring-automations-v1');
    INSERT OR IGNORE INTO schedule_publication_revisions VALUES ('recurring-automations-v1');
    COMMIT;`);
  void sync();
  setInterval(sync, 300000).unref();
}
