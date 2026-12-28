import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { clock, compile, labels, shift } from "./calendar.mjs";
import { scheduledActions } from "./scheduled-actions.mjs";
import { query } from "./ha.mjs";
const civilDays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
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
const validDate = (date) =>
  typeof date === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date;

export function normalizeActions(actions) {
  if (!Array.isArray(actions) || !actions.length)
    throw Error("Add at least one action.");
  return actions.map((a, i) => {
    const fail = (reason) => {
      throw Error("Action " + (i + 1) + " · " + reason);
    };
    if (
      !a ||
      !["weekly", "once", "calendar", "yidcal"].includes(a.mode) ||
      (typeof a.turn_on !== "boolean" && a.turn_on !== null) ||
      (a.force !== undefined && typeof a.force !== "boolean") ||
      (a.turn_on === null && (a.force || a.fade_seconds != null))
    )
      fail("Choose a schedule type and power state.");
    const out = { mode: a.mode, turn_on: a.turn_on };
    if (a.force) out.force = true;
    if (a.mode === "once") {
      if (!validDate(a.date)) fail("Choose a valid date.");
      out.date = a.date;
    } else if (a.mode === "yidcal") {
      const days = ["0", "1", "2", "3", "4", "5", "6", "erev", "special"];
      if (!Array.isArray(a.days) || !a.days.length || !a.days.every((day) => days.includes(day)) ||
          !Array.isArray(a.exclude) || !a.exclude.every((day) => days.includes(day)) ||
          ![0, 1, 2].includes(a.day_offset) ||
          (a.reference !== "fixed" && !Object.hasOwn(labels, a.reference)) ||
          !Number.isInteger(a.offset) || Math.abs(a.offset) > 180 || (a.reference === "fixed" && a.offset))
        fail("Choose valid YidCal days and a time reference.");
      Object.assign(out, {
        days: [...new Set(a.days)], exclude: [...new Set(a.exclude)],
        day_offset: a.day_offset, reference: a.reference, offset: a.offset,
      });
    } else {
      if (
        !Array.isArray(a.days) ||
        !a.days.length ||
        !a.days.every((day) => civilDays.includes(day))
      )
        fail("Select weekdays.");
      out.days = [...new Set(a.days)];
    }
    if (a.mode === "calendar") {
      if (
        !Object.values(references).includes(a.reference) ||
        !Array.isArray(a.day_types) ||
        !a.day_types.length ||
        !a.day_types.every((t) => dayTypes.has(t))
      )
        fail("Select Hebrew days and a time reference.");
      if (
        !Number.isInteger(a.offset) ||
        Math.abs(a.offset) > 720 ||
        (a.reference === "fixed" && a.offset)
      )
        fail("Invalid time offset.");
      Object.assign(out, {
        reference: a.reference,
        offset: a.offset,
        day_types: [...new Set(a.day_types)],
      });
      if (a.day_types.includes("holiday")) {
        if (
          typeof a.holiday !== "string" ||
          !/^[a-z0-9_]{1,64}$/.test(a.holiday)
        )
          fail("Choose a holiday.");
        out.holiday = a.holiday;
      }
    }
    if (["weekly", "once"].includes(a.mode) || a.reference === "fixed") {
      if (
        typeof a.time !== "string" ||
        !/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(a.time)
      )
        fail("Choose a time.");
      out.time = a.time.slice(0, 5);
    }
    if (a.fade_seconds != null) {
      if (
        !Number.isFinite(a.fade_seconds) ||
        a.fade_seconds < 0 ||
        a.fade_seconds > 3600 ||
        Number(a.fade_seconds.toFixed(3)) !== a.fade_seconds
      )
        fail("Fade must be 0–3600 seconds with up to three decimal places.");
      out.fade_seconds = a.fade_seconds;
    }
    return out;
  });
}
export function homeTemplate(body, home, old) {
  const { name, targets, enabled } = body;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 80 ||
    typeof enabled !== "boolean"
  )
    throw Error("Enter a name of up to 80 characters.");
  const devices = new Map(
    home.rooms.flatMap((room) => room.devices.map((d) => [d.id, d])),
  );
  if (
    !Array.isArray(targets) ||
    !targets.length ||
    targets.length > 256 ||
    new Set(targets).size !== targets.length ||
    !targets.every(
      (id) =>
        typeof id === "string" &&
        /^(light|switch)\.[a-z0-9_]+$/.test(id) &&
        (devices.has(id) || old?.targets.includes(id)),
    )
  )
    throw Error("Choose 1 to 256 available lights or switches.");
  const actions = normalizeActions(body.actions);
  if (actions.every((a) => a.turn_on === null))
    throw Error("Choose an action for at least one event.");
  return {
    kind: "power",
    name: name.trim(),
    enabled,
    targets,
    actions,
    end: null,
    transitionTargets: targets.filter(
      (id) =>
        id.startsWith("light.") &&
        (devices.get(id)?.transition ?? old?.transitionTargets?.includes(id)),
    ),
  };
}

function calendarSettings(settings) {
  const { diaspora, candle_offset, havdalah_offset } = settings || {};
  if (
    typeof diaspora !== "boolean" ||
    !Number.isInteger(candle_offset) || candle_offset < 0 || candle_offset > 120 ||
    !Number.isInteger(havdalah_offset) || havdalah_offset < 0 || havdalah_offset > 180
  ) throw Error("Check calendar observance and offsets.");
  return { diaspora, candle_offset, havdalah_offset };
}

export function hebrewScheduleAction(rule) {
  const { key, time, offset, dayTypes, weekdays, holiday } = rule.start;
  return normalizeActions([{
    mode: "calendar",
    turn_on: rule.on,
    reference: references[key],
    time,
    offset,
    day_types: dayTypes,
    days: weekdays?.map((day) => /^[0-6]$/.test(day) ? civilDays[Number(day)] : undefined),
    holiday,
    fade_seconds: rule.fadeSeconds,
  }])[0];
}
export async function hebrewScheduleEvents(rule, cal, days = 14) {
  const actions = [hebrewScheduleAction(rule)];
  const events = await templateEvents({ actions, settings: calendarSettings(rule.settings) }, cal, days);
  return events.map((event) => ({ ...event, edge: "start" }));
}

const homeCalendarData = (actions, cal, today) => ({
  payload: Buffer.from(JSON.stringify({
    actions,
    location: { ...cal.location, time_zone: cal.zone },
    ...(today ? { today } : {}),
  })).toString("base64url"),
});

export async function homeCalendarEvents(rule, cal, send = query) {
  const actions = rule.actions || [hebrewScheduleAction(rule)];
  const [reply] = await send({
    type: "call_service",
    domain: "shell_command",
    service: "hassbuddy_hebrew_calendar",
    service_data: homeCalendarData(actions, cal, cal.today),
    return_response: true,
  }).catch(() => { throw Error("Configure the Home Assistant Jewish Calendar action for HassBuddy."); });
  let result;
  try {
    if (reply.response.returncode === 0) result = JSON.parse(reply.response.stdout);
  } catch {}
  if (!Array.isArray(result?.events) || result.errors?.length)
    throw Error(result?.error || result?.errors?.join("; ") || "Home Assistant could not calculate Jewish Calendar times.");
  const calendar = result.events.map((event) => rule.actions ? event : { ...event, edge: "start" });
  const ordinary = await templateEvents({ ...rule, actions: actions.filter((a) => a.mode !== "calendar") }, cal);
  const times = new Map();
  for (const event of [...ordinary, ...calendar]) {
    const key = event.date + " " + event.time;
    const previous = times.get(key);
    if (previous && (previous.turn_on !== event.turn_on || previous.fade_seconds !== event.fade_seconds || previous.force !== event.force))
      throw Error("Conflicting actions at " + key);
    times.set(key, event);
  }
  return [...times.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function hebrewDates(rule, cal, days) {
  return new Promise((resolve, reject) => {
    const fail = () =>
      reject(
        Error(
          "Hebrew calendar calculation failed. Check the Home Assistant location and Python hdate installation.",
        ),
      );
    const proc = spawn(
      process.env.HB_PYTHON ||
        (process.platform === "win32" ? "python" : "python3"),
      ["-B", fileURLToPath(new URL("./hebrew_calendar.py", import.meta.url))],
      { windowsHide: true, timeout: 30000, stdio: ["pipe", "pipe", "ignore"] },
    );
    let output = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => (output += chunk));
    proc.on("error", fail);
    proc.stdin.on("error", fail);
    proc.on("close", (code) => {
      if (code) return fail();
      try {
        const result = JSON.parse(output);
        if (result.errors.length) reject(Error(result.errors.join("; ")));
        else resolve(result.events);
      } catch {
        fail();
      }
    });
    proc.stdin.end(
      JSON.stringify({
        actions: rule.actions,
        today: cal.today,
        days,
        settings: { ...rule.settings, ...cal.location, time_zone: cal.zone },
      }),
    );
  });
}

export async function templateEvents(rule, cal, horizon = 14) {
  const byTime = new Map();
  function add(event) {
    const key = event.date + " " + event.time;
    const previous = byTime.get(key);
    if (
      previous &&
      (previous.turn_on !== event.turn_on ||
        previous.fade_seconds !== event.fade_seconds ||
        previous.force !== event.force)
    )
      throw Error("Conflicting actions at " + key);
    byTime.set(key, event);
  }
  const dates = Array.from({ length: horizon }, (_, i) => shift(cal.today, i));
  const slots = new Set();
  for (const a of rule.actions) {
    if (a.mode === "calendar") continue;
    const state = { turn_on: a.turn_on, fade_seconds: a.fade_seconds, ...(a.force ? { force: true } : {}) };
    if (a.mode === "yidcal") {
      const { blocks } = compile({
        days: a.days, exclude: a.exclude, dayOffset: a.day_offset,
        start: { key: a.reference, time: a.time, offset: a.offset }, end: null,
      }, cal, horizon);
      for (const { from } of blocks)
        add({ date: shift(cal.today, Math.floor(from / 1440)), time: clock(from % 1440), ...state });
      continue;
    }
    for (const when of a.mode === "once" ? [a.date] : a.days) {
      const slot = when + " " + a.time;
      if (slots.has(slot)) throw Error("Duplicate action time on " + slot);
      slots.add(slot);
    }
    for (const date of dates) {
      const day = civilDays[new Date(date).getUTCDay()];
      if (a.mode === "once" ? date !== a.date : !a.days.includes(day)) continue;
      add({
        date,
        time: a.time,
        ...state,
      });
    }
  }
  for (const a of rule.actions)
    if (
      a.mode === "once" &&
      slots.has(civilDays[new Date(a.date).getUTCDay()] + " " + a.time)
    )
      throw Error(
        "Dated and weekly actions overlap at " + a.date + " " + a.time,
      );
  if (rule.actions.some((a) => a.mode === "calendar"))
    for (const e of await hebrewDates(rule, cal, horizon)) add(e);
  return [...byTime.values()].sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time),
  );
}
export function futureEvents(events, cal) {
  return events.filter(
    (e) =>
      e.date > cal.today ||
      Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3, 5)) > cal.minute,
  );
}

export const automationName = (key, rule) => rule.name ? rule.name + " · " + key : key;

export const templateForceFlags = (key) =>
  ["off", "on"].map((state) => "input_boolean." + key + "_force_" + state);

export function templateAutomation(key, rule, events, { calendar, overrides = [], yidcal } = {}) {
  const actions = rule.actions || (calendar ? [hebrewScheduleAction(rule)] : []);
  const groups = new Map();
  const times = new Set();
  const special = [];
  const enforcing = actions.some((action) => action.force);
  const forceFlags = templateForceFlags(key);
  const flags = (entity_id, on) => ({
    action: "input_boolean.turn_" + (on ? "on" : "off"),
    target: { entity_id },
  });
  function group(event) {
    const id = JSON.stringify([event.turn_on, event.fade_seconds, !!event.force]);
    if (!groups.has(id)) groups.set(id, { event, dates: [], conditions: [] });
    return groups.get(id);
  }
  for (const event of events)
    group(event).dates.push(event.date + " " + event.time);
  for (const [index, action] of actions.entries()) {
    if (action.mode === "yidcal") {
      special.push({ action, ...yidcal(action, index) });
      continue;
    }
    if (action.mode === "calendar") {
      if (calendar) {
        if (action.reference === "fixed") times.add(action.time);
        group(action).conditions.push(`${index} in hb_slots`);
      }
      continue;
    }
    times.add(action.time);
    const date = action.mode === "once"
      ? `now().date() | string == ${JSON.stringify(action.date)}`
      : `now().weekday() in ${JSON.stringify(action.days.map((day) => (civilDays.indexOf(day) + 6) % 7))}`;
    group(action).conditions.push(`now().strftime('%H:%M') == ${JSON.stringify(action.time)} and ${date}`);
  }
  if (!groups.size && !special.length) return null;
  function eventSequence(event) {
    const suffix = event.turn_on ? "turn_on" : "turn_off";
    const fading =
      event.fade_seconds == null ? [] : rule.transitionTargets || [];
    const regular = rule.targets.filter((id) => !fading.includes(id));
    const power = !rule.kind || rule.kind === "power";
    const sequence = power ? [] : scheduledActions(rule);
    if (enforcing) {
      sequence.push(flags(forceFlags, false));
      if (event.force && overrides.length) sequence.push(flags(overrides, false));
    }
    if (power && event.turn_on !== null && fading.length)
      sequence.push({
        action: "light." + suffix,
        target: { entity_id: fading },
        data: { transition: event.fade_seconds },
        continue_on_error: true,
      });
    if (power && event.turn_on !== null && regular.length)
      sequence.push({
        action: "homeassistant." + suffix,
        target: { entity_id: regular },
        continue_on_error: true,
      });
    if (event.force) sequence.push(flags(forceFlags[Number(event.turn_on)], true));
    return sequence;
  }
  const choose = [...groups.values()].map(({ event, dates, conditions }) => {
    if (dates.length)
      conditions.push(`now().strftime('%Y-%m-%d %H:%M') in ${JSON.stringify(dates)}`);
    return {
      conditions: "{{ " + (special.length ? "trigger.id == 'event' and " : "") +
        "((" + conditions.join(") or (") + ")) }}",
      sequence: eventSequence(event),
    };
  });
  const corrections = enforcing ? rule.targets.map((id, index) => ({
    choose: forceFlags.map((flag, state) => ({
      conditions: `{{ trigger.id in ['correct', 'boot'] and is_state('${flag}', 'on') and is_state('${id}', '${state ? "off" : "on"}')${overrides[index] ? ` and is_state('${overrides[index]}', 'off')` : ""} }}`,
      sequence: [{
        action: "homeassistant.turn_" + (state ? "on" : "off"),
        target: { entity_id: id },
        continue_on_error: true,
      }],
    })),
  })) : [];
  const calendarService = calendar && {
    action: "shell_command.hassbuddy_hebrew_calendar",
    data: homeCalendarData(actions, calendar),
    response_variable: "hb_calendar",
  };
  return {
    alias: automationName(key, rule),
    description: "Managed by HassBuddy",
    mode: "queued",
    max: 5,
    triggers: [
      ...(events.length || calendar
      ? [{ trigger: "time_pattern", minutes: "/1", id: "event" }] : [...times].map((time) => ({
      trigger: "time",
      at: time + ":00",
      id: "event",
      }))),
      ...[...new Map(special.map(({ trigger }) => [JSON.stringify(trigger), trigger])).values()],
      ...(enforcing ? [
        ...["on", "off"].map((to) => ({ trigger: "state", entity_id: rule.targets, to, id: "correct" })),
        { trigger: "homeassistant", event: "start", id: "boot" },
      ] : []),
    ],
    actions: [
      ...(enforcing ? [{
        if: "{{ trigger.id in ['correct', 'boot'] }}",
        then: [...corrections, { stop: "Finished checking enforced state" }],
      }] : []),
      ...(calendar ? [calendarService, {
        variables: { hb_slots: "{{ (hb_calendar.stdout | from_json({})).get('slots', []) if hb_calendar.returncode == 0 else [] }}" },
      }] : []),
      ...(choose.length ? [{ choose }] : []),
      ...special.map(({ action, conditions, checks }) => ({
        if: conditions,
        then: [...checks, ...eventSequence(action)],
      })),
    ],
  };
}
