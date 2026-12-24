import { db, preferences } from "./screens.mjs";
import { query, writeAutomation } from "./ha.mjs";
import {
  calendar,
  compile,
  weekly,
  shift,
  clock,
  labels,
  lookupTimes,
  upcomingActions,
} from "./calendar.mjs";
import { scheduledActions, verifyAction } from "./scheduled-actions.mjs";
import { discoverKasa, kasaCall, prepareKasa } from "./kasa-plans.mjs";
import {
  displayKasaEvents,
  kasaOptions,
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
const live = () =>
  process.env.HB_PUBLISH === "yes" && process.env.HB_TEST !== "1";
const prefix = (r) => "hassbuddy_" + r.id;
const override = (r, id) =>
  "input_boolean." + prefix(r) + "_" + r.targets.indexOf(id);
function validate(p) {
  const pattern = {
    power: /^(light|switch)\.[a-z0-9_]+$/,
    climate: /^climate\.[a-z0-9_]+$/,
    cover: /^cover\.[a-z0-9_]+$/,
    vacuum: /^vacuum\.[a-z0-9_]+$/,
  };
  if (
    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 80 ||
    !Array.isArray(p.targets) ||
    !p.targets.length ||
    p.targets.length > 40 ||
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
      Math.abs(t.offset) > (p.kasaMode === "hebrew" ? 720 : 180)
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
export async function scheduleInstances(id) {
  const rule = rows().find((item) => item.id === id && !item.deleted);
  if (!rule) return { events: [], missing: ["Schedule not found"] };
  if (!rule.enabled) return { events: [], missing: ["Schedule is paused"] };
  const cal = await dates();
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
    const markers = ["s", "e"].map((edge) => "HB" + rule.id + edge);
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
export async function list() {
  const plans = rows().filter((r) => !r.deleted);
  const [cal, kasa] = await Promise.all([dates(), kasaOptions(query)]);
  return {
    cal,
    kasa,
    live: live(),
    plans: plans.map((r) => ({
      ...r,
      ...(r.kasaMode
        ? {
            events: displayKasaEvents(r),
            blocks: [],
            missing: [],
          }
        : compile(r, cal)),
    })),
  };
}
export function conflicts(rule, others, cal) {
  if (rule.kasaMode) return [];
  const blocks = compile(rule, cal).blocks;
  return others
    .filter(
      (o) =>
        !o.kasaMode &&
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
  const all = rows().filter((r) => !r.deleted);
  const old = all.find((r) => r.id === body.id);
  const cal = await dates();
  if (body.op === "delete" || body.op === "guests") {
    const remove = all.filter((r) =>
      body.op === "guests" ? r.guest : r === old,
    );
    for (const r of remove)
      db.prepare("UPDATE plans SET deleted=1,synced=NULL WHERE id=?").run(r.id);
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
      days,
      exclude,
      start,
      end,
      on,
      force,
      tomorrow,
      reverse,
      enabled,
      kind: body.kind ?? "power",
      ...(body.kasaMode ? { kasaMode: body.kasaMode } : {}),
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
    let result, overlap;
    try {
      validate(p);
      validateKasaMode(p);
      verifyAction(p, home, screen, preferences(screen), old);
      if (p.kasaMode) {
        result = {
          events: await previewKasaMode({ ...p, id }, query),
          blocks: [],
          missing: [],
        };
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
    db.prepare(
      "INSERT INTO plans(id,definition,guest,creator) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition,synced=NULL,error=NULL WHERE deleted=0",
    ).run(
      id,
      JSON.stringify({ ...p, preferKasa: true }),
      Number(user.role === "guest"),
      user.name,
    );
    log(user, "Saved schedule · " + name);
  }
  if (live()) void sync();
  else
    db.exec(
      "DELETE FROM plans WHERE deleted=1 AND error IS NULL AND synced IS NULL AND NOT EXISTS(SELECT 1 FROM published WHERE published.id=plans.id) AND NOT EXISTS(SELECT 1 FROM kasa_published WHERE plan=plans.id) AND NOT EXISTS(SELECT 1 FROM kasa_calendar_published WHERE plan=plans.id)",
    );
  return {};
}
db.exec(
  "CREATE TABLE IF NOT EXISTS published(id TEXT PRIMARY KEY, helper TEXT, flags TEXT)",
);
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
  const triggers = point
    ? [...new Set(times.map(([, time]) => time))].map((time) => ({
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
          toggle(id, r.on),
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
    alias: prefix(r),
    description: "Managed by HassBuddy",
    mode: "queued",
    max: 5,
    triggers,
    conditions: [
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
    actions,
  };
}
export async function publish(
  r,
  cal,
  send = query,
  write = writeAutomation,
  discover = () => discoverKasa(send),
) {
  let blocks = [];
  if (!r.kasaMode && !r.deleted && r.enabled) {
    const compiled = compile(r, cal);
    if (compiled.missing.length || conflicts(r, rows(), cal).length)
      throw Error("Calendar times missing or conflict detected");
    blocks = compiled.blocks;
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

async function publishHome(r, cal, blocks, send, write) {
  const key = prefix(r);
  let record = db.prepare("SELECT * FROM published WHERE id=?").get(r.id);
  async function removeHelper() {
    if (!record?.helper) return;
    const [helpers] = await send("schedule/list");
    if (helpers.some((h) => h.id === record.helper))
      await send({ type: "schedule/delete", schedule_id: record.helper });
    db.prepare("UPDATE published SET helper=NULL WHERE id=?").run(r.id);
  }
  async function removeFlags() {
    const flags = JSON.parse(record?.flags || "[]");
    if (!flags.length) return;
    const [existing] = await send("input_boolean/list");
    for (const f of flags)
      if (existing.some((h) => h.id === f.id && h.name === f.name))
        await send({ type: "input_boolean/delete", input_boolean_id: f.id });
    db.prepare("UPDATE published SET flags='[]' WHERE id=?").run(r.id);
  }
  if (r.deleted || !r.enabled) {
    if (record) {
      await write(key, null);
      await removeHelper();
      await removeFlags();
      db.prepare("DELETE FROM published WHERE id=?").run(r.id);
    }
    return;
  }
  if (r.end === null) {
    db.prepare("INSERT OR IGNORE INTO published VALUES(?,NULL,'[]')").run(r.id);
    await write(key, blocks.length ? automation(r, cal.today, blocks) : null);
    await removeHelper();
    await removeFlags();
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
  const owned = JSON.parse(record.flags);
  if (r.force) {
    const [flags] = await send("input_boolean/list");
    for (const id of r.targets) {
      const name = override(r, id).split(".")[1];
      let flag = flags.find((f) => f.name === name);
      if (!flag) {
        [flag] = await send({ type: "input_boolean/create", name });
        owned.push({ id: flag.id, name });
        db.prepare("UPDATE published SET flags=? WHERE id=?").run(
          JSON.stringify(owned),
          r.id,
        );
      }
      if (!owned.some((f) => f.id === flag.id))
        throw Error("Unexpected override helper");
      const [entity] = await send({
        type: "config/entity_registry/get",
        entity_id: "input_boolean." + name,
      });
      if (entity.unique_id !== flag.id) throw Error("Override helper mismatch");
    }
  }
  if (!r.force) await removeFlags();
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
    if (!rules.some((r) => r.deleted || r.synced !== cal.today)) return;
    if (
      rules.some(
        (r) =>
          !r.kasaMode &&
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
      if (!r.deleted && r.synced === cal.today) continue;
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
    (r) => r.force && r.enabled && !r.deleted && r.synced,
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
  void sync();
  setInterval(sync, 300000).unref();
}
