import { createHash } from "node:crypto";
import { db } from "./screens.mjs";
import { clock } from "./calendar.mjs";

db.exec(`CREATE TABLE IF NOT EXISTS kasa_published (
  plan TEXT, slot TEXT, record TEXT, PRIMARY KEY(plan, slot)
)`);
export const kasaWeekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const weekdays = kasaWeekdays;
const serviceNames = ["list_devices", "list", "create", "update", "delete"];
const stored = db.prepare(
  "SELECT slot,record FROM kasa_published WHERE plan=?",
);
const save = db.prepare("INSERT OR REPLACE INTO kasa_published VALUES(?,?,?)");
const forget = db.prepare("DELETE FROM kasa_published WHERE plan=? AND slot=?");

export async function kasaCall(send, service, service_data = {}) {
  const [result] = await send({
    type: "call_service",
    domain: "kasa_schedule",
    service,
    service_data,
    return_response: true,
  });
  if (!result?.response)
    throw Error("Kasa did not confirm the schedule request");
  return result.response;
}
const call = kasaCall;

export function scheduleSource(entity) {
  const options = entity.options?.switch_as_x;
  if (
    entity.platform === "switch_as_x" &&
    entity.entity_id.startsWith("light.") &&
    !options?.invert &&
    /^switch\.[a-z0-9_]+$/.test(options?.entity_id)
  ) return options.entity_id;
}

export async function discoverKasa(send, registered, inventory) {
  const [services] = registered ? [registered] : await send("get_services");
  if (!serviceNames.every((name) => services.kasa_schedule?.[name]))
    return new Map();
  const [{ devices }, [entities]] = await Promise.all([
    call(send, "list_devices"),
    send("config/entity_registry/list"),
  ]);
  const devicesById = new Map();
  for (const device of devices) {
    if (!device.device_id) continue;
    if (inventory && device.schedulable) {
      const { device_id, outlet, alias, parent_alias, area_name, floor_name } =
        device;
      inventory.push({
        target: { device_id, ...(outlet == null ? {} : { outlet }) },
        name: [parent_alias, alias].filter(Boolean).join(" · ") || device_id,
        roomName: area_name || "Other devices",
        floor: floor_name || "Kasa",
      });
    }
    const matches = devicesById.get(device.device_id) || [];
    matches.push(device);
    devicesById.set(device.device_id, matches);
  }
  const targets = new Map(
    entities.flatMap((entity) => {
      if (entity.platform !== "tplink" || entity.disabled_by || entity.entity_category)
        return [];
      const matches = devicesById.get(entity.device_id);
      if (matches?.length !== 1 || !matches[0].schedulable) return [];
      const { device_id, outlet } = matches[0];
      return [
        [
          entity.entity_id,
          { device_id, ...(outlet == null ? {} : { outlet }) },
        ],
      ];
    }),
  );
  for (const entity of entities) {
    const source = scheduleSource(entity);
    if (!entity.disabled_by && targets.has(source))
      targets.set(entity.entity_id, targets.get(source));
  }
  return targets;
}

function events(rule, today) {
  if (rule.kasaMode === "hebrew") return [];
  if (rule.kasaMode === "date") {
    if (!rule.enabled || rule.deleted) return [];
    return [["start", rule.start], ...(rule.end ? [["end", rule.end]] : [])]
      .filter(([, point]) => point.date >= today)
      .map(([edge, point]) => [
        edge,
        {
          name: "HB" + rule.id + edge[0],
          time: point.time,
          date: point.date,
          turn_on: edge === "start" ? rule.on : !rule.on,
          enabled: true,
        },
      ]);
  }
  if (
    !rule.preferKasa ||
    rule.followingDay ||
    !rule.enabled ||
    rule.deleted ||
    rule.force ||
    ![undefined, "power"].includes(rule.kind) ||
    [...rule.days, ...rule.exclude].some((day) => !/^[0-6]$/.test(day)) ||
    rule.start.key !== "fixed" ||
    (rule.end && rule.end.key !== "fixed")
  )
    return [];
  const days = weekdays.filter(
    (_, index) =>
      rule.days.includes(String(index)) &&
      !rule.exclude.includes(String(index)),
  );
  if (!days.length) return [];
  const endDays = rule.tomorrow
    ? weekdays.filter((_, index) => days.includes(weekdays[(index + 6) % 7]))
    : days;
  if (
    rule.reverse &&
    rule.start.time === rule.end?.time &&
    endDays.some((day) => days.includes(day))
  )
    return [];
  return [
    ["start", rule.start.time, rule.on, days],
    ...(rule.reverse ? [["end", rule.end.time, !rule.on, endDays]] : []),
  ].map(([edge, time, turn_on, days]) => [
    edge,
    {
      name: "HB" + rule.id + edge[0],
      time,
      days,
      turn_on,
      enabled: true,
    },
  ]);
}

const targetKey = (target) => JSON.stringify(target);
const present = (value) => [true, 1, "1", "true"].includes(value);
function fadeMs(rule, smart) {
  return smart
    ? rule.desired_states?.transition_period
    : (rule.s_dimmer?.transition_period ?? rule.s_light?.transition_period);
}
function nativeRule(rule, smart) {
  const fade = fadeMs(rule, smart);
  const mode = smart
    ? rule.s_type
    : ["normal", "sunrise", "sunset"][rule.stime_opt];
  const minute = smart ? rule.s_min : rule.smin;
  const repeat = smart ? rule.mode === "repeat" : rule.repeat === 1;
  const action = smart
    ? (rule.desired_states?.on ?? rule.s_action)
    : rule.sact === 2
      ? rule.s_light?.on_off
      : rule.sact;
  const date = [rule.year, rule.month, rule.day];
  return {
    name: rule.name,
    fadeSeconds: Number.isFinite(fade)
      ? !smart && rule.s_dimmer?.transition_period === 1000
        ? 0
        : fade / 1000
      : undefined,
    enabled: present(rule.enable),
    on:
      action === "on" || present(action)
        ? true
        : ["off", false, 0, "0", "false"].includes(action)
          ? false
          : null,
    key:
      mode === "normal" && Number.isInteger(minute)
        ? "fixed"
        : ["sunrise", "sunset"].includes(mode)
          ? mode
          : "device",
    time: Number.isInteger(minute) ? clock(minute) : undefined,
    offset: Number(smart ? rule.time_offset : rule.soffset) || 0,
    weekdays: repeat
      ? weekdays.flatMap((_, i) =>
          (smart ? rule.week_day & (1 << i) : present(rule.wday?.[i]))
            ? [String(i)]
            : [],
        )
      : undefined,
    date: repeat
      ? undefined
      : date.every((n) => n > 0)
        ? date.map((n) => String(n).padStart(2, "0")).join("-")
        : "Once",
  };
}

const deviceKey = (t) => t.device_id + ":" + (t.outlet ?? "");
export const revision = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identify = (r) => ({ id: String(r.id), revision: revision(r) });
function templateView(t) {
  return {
    ...identify(t),
    name: t.name,
    fadeSeconds: t.fade_seconds,
    enabled: t.enabled,
    on: t.turn_on,
    key: t.reference === "candle_lighting" ? "candles" : t.reference || "fixed",
    time: t.time,
    date: t.date,
    offset: t.offset,
    holiday: t.holiday,
    dayTypes: t.day_types || (t.day_type ? [t.day_type] : undefined),
    weekdays: weekdays.flatMap((day, i) =>
      t.days?.includes(day) ? [String(i)] : [],
    ),
  };
}

async function deviceSnapshot(send, entity, context) {
  const devices = context?.devices ?? await discoverKasa(send);
  const target = devices.get(entity);
  if (!target) throw Error("Device unavailable");
  const [native, calendar] = await Promise.all([
    call(send, "list", target).catch(() => null),
    context ? context.calendar : call(send, "calendar_get").catch(() => null),
  ]);
  const key = deviceKey(target);
  const generated = new Set(
    Object.values(calendar?.owned?.[key]?.rules || {}).map((r) => String(r.id)),
  );
  for (const records of Object.values(calendar?.plan_native || {}))
    for (const r of Object.values(records))
      if (deviceKey(r.target) === key) generated.add(String(r.id));
  const published = (table) =>
    db
      .prepare("SELECT record FROM " + table)
      .all()
      .map((row) => JSON.parse(row.record));
  const managed = published("kasa_published").filter(
    (r) => deviceKey(r.target) === key,
  );
  const templates = published("kasa_calendar_published").filter(
    (r) => deviceKey(r.value) === key,
  );
  const external = (native?.rules || []).filter(
    (r) =>
      !generated.has(String(r.id)) &&
      !managed.some((m) =>
        m.id
          ? String(m.id) === String(r.id)
          : matches(r, m.spec, native.protocol),
      ),
  );
  const standalone = (calendar?.templates || []).filter(
    (t) =>
      deviceKey(t) === key &&
      !templates.some((m) => m.id === t.id || t.name.endsWith(m.marker)),
  );
  return { native, calendar, target, devices, external, standalone, key };
}
export async function readKasaSchedules(send, entity, context) {
  const { native, calendar, external, standalone, key } = await deviceSnapshot(send, entity, context);
  return {
    count: native?.rules.length,
    capacity: native?.max_rules,
    schedulerEnabled:
      native?.scheduler_enabled == null
        ? null
        : present(native.scheduler_enabled),
    supportsFade: native?.supports_fade === true,
    nativeUnavailable: !native,
    calendarUnavailable: !calendar,
    calendarDisabled: calendar?.settings?.enabled === false,
    status: calendar?.status?.[key],
    pending: calendar?.pending?.includes(key),
    rules: external.map((r) => ({
      ...identify(r),
      ...nativeRule(r, native.protocol === "smart"),
      canRename: native.protocol !== "smart" || "name" in r,
    })),
    templates: standalone.map(templateView),
  };
}

export async function readKasaScheduleInventory(send, entities) {
  const devices = await discoverKasa(send);
  const requested = entities.filter((id) => devices.has(id));
  if (!requested.length) return { devices: [], unavailable: 0 };
  const calendar = call(send, "calendar_get").catch(() => null);
  const results = new Array(requested.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, requested.length) }, async () => {
    while (next < requested.length) {
      const index = next++;
      results[index] = await readKasaSchedules(send, requested[index], { devices, calendar })
        .catch(() => null);
    }
  }));
  return {
    devices: results.flatMap((data, index) => data && (data.rules.length || data.templates.length)
      ? [{ entity: requested[index], data }] : []),
    unavailable: results.filter((data) => !data || data.nativeUnavailable).length,
  };
}

const requireValid = (ok) => {
  if (!ok) throw Error("Invalid Kasa change");
};
function current(items, input) {
  const item = items.find((t) => String(t.id) === input.id);
  requireValid(item && revision(item) === input.revision);
  return item;
}
function actionChanges(values, calendar) {
  const v = {};
  if (values.time != null) {
    requireValid(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(values.time));
    v.time = values.time;
  }
  if (values.on != null) {
    requireValid(typeof values.on === "boolean");
    v.turn_on = values.on;
  }
  if (values.fade != null) {
    requireValid(
      Number.isFinite(values.fade) && values.fade >= 0 && values.fade <= 3600,
    );
    v.fade_seconds = values.fade;
  }
  if (values.days) {
    requireValid(
      Array.isArray(values.days) &&
        values.days.length &&
        values.days.every((d) => weekdays.includes(d)),
    );
    v.days = values.days;
  }
  if (values.date) {
    requireValid(!calendar && !v.days && /^\d{4}-\d\d-\d\d$/.test(values.date));
    v.date = values.date;
  }
  if (calendar) {
    requireValid(
      [
        "fixed",
        "candle_lighting",
        "havdalah",
        "sunrise",
        "sunset",
        "chatzos",
      ].includes(values.reference) &&
        Number.isInteger(values.offset) &&
        Math.abs(values.offset) <= 720,
    );
    requireValid(
      Array.isArray(values.types) &&
        values.types.length &&
        values.types.every((t) => typeof t === "string"),
    );
    Object.assign(v, {
      reference: values.reference,
      offset: values.offset,
      day_types: values.types,
    });
    if (values.types.includes("holiday")) {
      requireValid(/^[a-z0-9_]{1,64}$/.test(values.holiday || ""));
      v.holiday = values.holiday;
    }
  }
  return v;
}
function editAction(original, values, calendar) {
  const a = { ...original, ...actionChanges(values, calendar) };
  if (calendar) {
    delete a.day_type;
    if (!a.day_types.includes("holiday")) delete a.holiday;
    if (a.reference !== "fixed") delete a.time;
  }
  return a;
}
function changeName(values) {
  requireValid(
    typeof values.name === "string" &&
      values.name.trim() &&
      values.name.length <= 64,
  );
  return values.name.trim();
}
function calendarView(snapshot, devices) {
  const names = new Map([...devices].map(([id, t]) => [deviceKey(t), id]));
  return {
    settings: snapshot.settings,
    revision: revision(snapshot.settings),
    message: snapshot.message,
    statuses: Object.entries(snapshot.status || {}).map(([key, status]) => ({
      entity: names.get(key) || key,
      ...status,
    })),
    pending: snapshot.pending?.length || 0,
    plans: (snapshot.plans || []).map((p) => ({
      ...identify(p),
      name: p.name,
      enabled: p.enabled,
      targets: p.targets.map((t) => names.get(deviceKey(t)) || deviceKey(t)),
      actions: p.actions.map(templateView),
      status: snapshot.plan_status?.[p.id],
      pending: p.deleting || snapshot.plan_pending?.includes(p.id),
    })),
  };
}
export async function manageKasa(send, input) {
  const { operation: op, values: v = {} } = input;
  if (input.scope === "calendar" || input.scope === "shared") {
    const devices = await discoverKasa(send);
    const snapshot = await call(send, "calendar_get");
    if (op === "read") return calendarView(snapshot, devices);
    let result;
    if (input.scope === "shared") {
      const p = current(snapshot.plans, input);
      requireValid(!p.deleting && !snapshot.plan_pending.includes(p.id));
      if (op === "delete")
        result = await call(send, "plan_delete", { id: p.id });
      else {
        requireValid(op === "toggle" || op === "edit");
        const plan = {
          id: p.id,
          targets: p.targets,
          name: p.name,
          enabled: p.enabled,
          actions: p.actions,
        };
        if (op === "toggle") plan.enabled = !p.enabled;
        else {
          plan.name = changeName(v);
          plan.actions = p.actions.map((a, i) =>
            editAction(a, v.actions[i], a.mode === "calendar"),
          );
        }
        result = await call(send, "plan_save", { plan });
      }
    } else if (op === "sync") result = await call(send, "calendar_sync");
    else {
      requireValid(
        op === "settings" && input.revision === revision(snapshot.settings),
      );
      const data = {};
      for (const k of ["enabled", "auto_sync", "diaspora"]) {
        requireValid(typeof v[k] === "boolean");
        data[k] = v[k];
      }
      for (const [k, min, max] of [
        ["capacity", 1, 64],
        ["candle_offset", 0, 120],
        ["havdalah_offset", 0, 180],
      ]) {
        requireValid(Number.isInteger(v[k]) && v[k] >= min && v[k] <= max);
        data[k] = v[k];
      }
      result = await call(send, "calendar_settings", data);
    }
    return calendarView(result, devices);
  }
  const { native, calendar, target, devices, external, standalone, key } =
    await deviceSnapshot(send, input.entity);
  requireValid(calendar && !calendar.pending?.includes(key));
  if (op === "scheduler") {
    requireValid(
      native?.scheduler_enabled != null &&
        present(native.scheduler_enabled) === input.enabled,
    );
    return call(send, "set_scheduler", {
      ...target,
      enabled: !input.enabled,
    }).then(() => ({ ok: true }));
  }
  const template = input.scope === "template";
  requireValid(template || input.scope === "rule");
  const r = current(template ? standalone : external, input);
  if (op === "copy") {
    const destination = devices.get(input.destination);
    requireValid(destination && deviceKey(destination) !== key);
    const response = await call(send, "copy_schedules", {
      ...target,
      destination,
      [template ? "template_id" : "rule_id"]: String(r.id),
    });
    requireValid(!response.error);
  } else if (template) {
    if (op === "delete") await call(send, "calendar_delete", { id: r.id });
    else {
      requireValid(op === "toggle" || op === "edit");
      const next =
        op === "toggle"
          ? { ...r, enabled: !r.enabled }
          : { ...editAction(r, v.actions[0], true), name: changeName(v) };
      await call(send, "calendar_save", { template: next });
    }
  } else {
    const data = { ...target, rule_id: String(r.id) };
    if (op === "edit") {
      const changes = actionChanges(v.actions[0], false);
      if (v.name != null) changes.name = changeName(v);
      requireValid(Object.keys(changes).length);
      await call(send, "update", { ...data, ...changes });
    } else {
      requireValid(op === "delete" || op === "toggle");
      await call(
        send,
        op === "delete" ? "delete" : present(r.enable) ? "disable" : "enable",
        data,
      );
    }
  }
  return { ok: true };
}
function matches(rule, spec, protocol) {
  if (!rule || !spec) return false;
  const smart = protocol === "smart";
  const minute = smart ? rule.s_min : rule.smin;
  const days = weekdays.filter((_, index) =>
    smart ? rule.week_day & (1 << index) : present(rule.wday?.[index]),
  );
  const on = smart
    ? (rule.desired_states?.on ??
      (rule.s_action === "on"
        ? true
        : rule.s_action === "off"
          ? false
          : undefined))
    : rule.sact === 2
      ? rule.s_light?.on_off
      : rule.sact;
  const recurrence = spec.date
    ? (smart ? rule.mode === "once" : rule.repeat === 0) &&
      [rule.year, rule.month, rule.day]
        .map((part, index) => String(part).padStart(index ? 2 : 4, "0"))
        .join("-") === spec.date
    : (smart ? rule.mode === "repeat" : rule.repeat === 1) &&
      days.join() === spec.days.join();
  return (
    recurrence &&
    (spec.fade_seconds == null ||
      fadeMs(rule, smart) === spec.fade_seconds * 1000 ||
      (spec.fade_seconds === 0 &&
        !smart &&
        rule.s_dimmer?.transition_period === 1000)) &&
    (smart
      ? rule.s_type === "normal"
      : rule.stime_opt === 0 &&
        (rule.eact ?? -1) === -1 &&
        rule.name === spec.name) &&
    clock(minute) === spec.time &&
    [false, true, 0, 1, "0", "1", "false", "true"].includes(on) &&
    present(on) === spec.turn_on &&
    present(rule.enable) === spec.enabled
  );
}

export async function prepareKasa(rule, send, discover, today) {
  const prior = new Map(
    stored.all(rule.id).map(({ slot, record }) => [slot, JSON.parse(record)]),
  );
  const wanted = new Map();
  const nativeEntities = new Set();
  const lists = new Map();
  const list = (target) => {
    const key = targetKey(target);
    if (!lists.has(key)) {
      lists.set(
        key,
        call(send, "list", target).then((result) => {
          if (
            !["smart", "iot"].includes(result.protocol) ||
            !Array.isArray(result.rules)
          )
            throw Error("Unexpected Kasa schedule list");
          return result;
        }),
      );
    }
    return lists.get(key);
  };
  const slots = events(rule, today);
  if (slots.length) {
    let targets;
    try {
      targets = await discover();
    } catch (error) {
      if (prior.size) throw error;
      targets = new Map();
    }
    for (const entity of rule.targets) {
      const target = targets.get(entity);
      if (!target) continue;
      const key = targetKey(target);
      let snapshot;
      try {
        snapshot = await list(target);
      } catch (error) {
        if (
          [...prior.values()].some((record) => targetKey(record.target) === key)
        )
          throw error;
        continue;
      }
      if (
        snapshot.scheduler_enabled != null &&
        !present(snapshot.scheduler_enabled)
      )
        continue;
      const fade = rule.fadeSeconds != null && snapshot.supports_fade;
      if (
        rule.fadeSeconds != null &&
        !fade &&
        rule.transitionTargets?.includes(entity) &&
        !rule.kasaMode
      )
        continue;
      nativeEntities.add(entity);
      for (const [edge, spec] of slots)
        wanted.set(key + edge, {
          target,
          spec: fade ? { ...spec, fade_seconds: rule.fadeSeconds } : spec,
        });
    }
  }
  if (prior.size && !wanted.size && slots.length && !(await discover()).size)
    throw Error(
      "Kasa integration unavailable. Existing device schedules could not be changed.",
    );
  if (
    rule.kasaMode === "date" &&
    slots.length &&
    nativeEntities.size !== rule.targets.length
  )
    throw Error(
      "A selected Kasa device is unavailable for one-time scheduling",
    );

  async function reconcile(slot, record, next) {
    const snapshot = await list(record.target);
    const { rules, protocol } = snapshot;
    const idOf = (item) => String(item.id);
    let existing = record.id && rules.find((item) => idOf(item) === record.id);
    if (!record.id && record.before) {
      const added = rules.filter((item) => !record.before.includes(idOf(item)));
      const recovered = added.filter((item) =>
        matches(item, record.spec, protocol),
      );
      if (
        recovered.length === 1 &&
        (protocol === "iot" || added.length === 1)
      ) {
        [existing] = recovered;
      } else if (added.length) {
        throw Error(
          "Could not identify the Kasa rule after an interrupted write",
        );
      }
    }
    const id = existing && idOf(existing);
    const persist = (details) =>
      save.run(rule.id, slot, JSON.stringify(details));
    if (
      existing &&
      !matches(existing, record.spec, protocol) &&
      !matches(existing, record.pending, protocol)
    )
      throw Error("The Kasa rule was changed outside HassBuddy");
    if (!next) {
      if (id) {
        const result = await call(send, "delete", {
          ...record.target,
          rule_id: id,
        });
        if (!result.deleted)
          throw Error("Kasa schedule deletion was not confirmed");
        snapshot.rules = rules.filter((item) => idOf(item) !== id);
      }
      forget.run(rule.id, slot);
      return;
    }
    if (
      existing &&
      record.spec?.fade_seconds != null &&
      next.spec.fade_seconds == null &&
      snapshot.supports_fade
    )
      next.spec = { ...next.spec, fade_seconds: 0 };
    if (matches(existing, next.spec, protocol)) {
      persist({ ...next, id });
      return;
    }
    const request = { ...next.target, ...next.spec };
    if (
      !id &&
      Number.isInteger(snapshot.max_rules) &&
      rules.length >= snapshot.max_rules
    )
      throw Error("This Kasa device has no free schedule slots");
    if (id)
      persist({
        target: record.target,
        id,
        spec: matches(existing, record.pending, protocol)
          ? record.pending
          : record.spec,
        pending: next.spec,
      });
    else persist({ ...next, before: rules.map(idOf) });
    const result = await call(send, id ? "update" : "create", {
      ...request,
      ...(id ? { rule_id: id } : {}),
    });
    if (!result.id || (id && String(result.id) !== id))
      throw Error("Kasa schedule ID was not confirmed");
    persist({ ...next, id: String(result.id) });
    if (!matches(result.rule, next.spec, protocol))
      throw Error("Kasa did not confirm the schedule settings");
    snapshot.rules = [
      ...rules.filter((item) => idOf(item) !== id),
      result.rule,
    ];
  }
  return {
    nativeEntities,
    async removeObsolete() {
      for (const [slot, record] of prior)
        if (!wanted.has(slot)) await reconcile(slot, record);
    },
    async writeRules() {
      for (const [slot, next] of wanted)
        await reconcile(slot, prior.get(slot) || next, next);
    },
  };
}
