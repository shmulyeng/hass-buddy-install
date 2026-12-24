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

export async function discoverKasa(send) {
  const [services] = await send("get_services");
  if (!serviceNames.every((name) => services.kasa_schedule?.[name]))
    return new Map();
  const [{ devices }, [entities]] = await Promise.all([
    call(send, "list_devices"),
    send("config/entity_registry/list"),
  ]);
  const devicesById = new Map();
  for (const device of devices) {
    if (!device.device_id) continue;
    const matches = devicesById.get(device.device_id) || [];
    matches.push(device);
    devicesById.set(device.device_id, matches);
  }
  return new Map(
    entities.flatMap((entity) => {
      if (entity.platform !== "tplink" || entity.disabled_by) return [];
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
      nativeEntities.add(entity);
      for (const [edge, spec] of slots)
        wanted.set(key + edge, { target, spec });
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
