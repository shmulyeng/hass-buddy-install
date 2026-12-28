export const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
export const labels = {
  sunrise: "הנץ החמה",
  sunset: "שקיעת החמה",
  candles: "הדלקת נרות",
  havdalah: "מוצאי שבת",
  alos: "עלות השחר",
  chatzos: "חצות היום",
  plag: "פלג המנחה גר״א",
  night: "צאת הכוכבים",
};
export const holidays =
  "rosh_hashana_1 rosh_hashana_2 yom_kippur sukkos_1 sukkos_2 shemini_atzeres simchas_torah pesach_1 pesach_2 shviei_shel_pesach achron_shel_pesach shavuos_1 shavuos_2".split(
    " ",
  );
export const shift = (date, n) =>
  new Date(Date.parse(date) + 86400000 * n).toISOString().slice(0, 10);
export const clock = (n) =>
  [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, "0")).join(":");
function minutes(value) {
  const m = String(value).match(/^(\d{1,2}):(\d\d)(?::\d\d)?\s*(AM|PM)?$/i);
  if (!m) return null;
  return (
    (m[3] ? (Number(m[1]) % 12) + (/pm/i.test(m[3]) ? 12 : 0) : Number(m[1])) *
      60 +
    Number(m[2])
  );
}
export function calendar(states, zone, now = new Date(), extraLookup = {}) {
  const today = now.toLocaleDateString("sv-SE", { timeZone: zone });
  const attrs = (id) =>
    states.find((s) => s.entity_id === id)?.attributes || {};
  const yt = new Set(
    holidays
      .map((key) =>
        attrs("binary_sensor.yidcal_" + key).Window_End?.slice(0, 10),
      )
      .filter(Boolean),
  );
  const lookup = { ...extraLookup, ...lookupTimes(states) };
  const sh = attrs("sensor.yidcal_upcoming_shabbos_zmanim");
  const yom = attrs("sensor.yidcal_upcoming_yomtov_zmanim");
  const start = yom.Block_Start_Date?.slice(-10);
  const ready = states.some(
    (s) =>
      s.entity_id === "binary_sensor.yidcal_no_melucha_yomtov" &&
      ["on", "off"].includes(s.state),
  );
  const days = Array.from({ length: 16 }, (_, i) => {
    const date = shift(today, i - 1),
      dow = new Date(date).getUTCDay();
    const times = {};
    function add(key, text) {
      const value = minutes(text);
      if (value !== null) times[key] = value;
    }
    if (date === sh.Shabbos_Date?.slice(-10)) {
      for (const [key, label] of Object.entries(labels))
        if (key !== "candles") add(key, sh[label]);
    }
    if (shift(date, 1) === sh.Shabbos_Date?.slice(-10))
      add("candles", sh[labels.candles]);
    if (shift(date, 1) === start) add("candles", yom[labels.candles]);
    for (const [key, value] of Object.entries(lookup[date] || {}))
      times[key] = value;
    for (const [key, sensor] of Object.entries({
      candles: "zman_erev",
      havdalah: "zman_motzi",
      sunset: "shkia",
      second: "night_2_candle_lighting",
      third: "night_3_candle_lighting",
    })) {
      const stamp = new Date(
        states.find((s) => s.entity_id === "sensor.yidcal_" + sensor)?.state,
      );
      if (
        Number.isFinite(+stamp) &&
        stamp.toLocaleDateString("sv-SE", { timeZone: zone }) === date
      )
        add(
          ["second", "third"].includes(key) ? "candles" : key,
          stamp.toLocaleTimeString("sv-SE", { timeZone: zone }),
        );
    }
    const special = dow === 6 || yt.has(date),
      erev = dow === 5 || yt.has(shift(date, 1));
    return { date, dow, erev, special, times };
  });
  const minute = minutes(now.toLocaleTimeString("sv-SE", { timeZone: zone }));
  return { today, zone, ready, days, minute };
}
export function lookupTimes(states) {
  const lookup =
    states.find((s) => s.entity_id === "sensor.yidcal_zmanim_lookup")
      ?.attributes || {};
  return Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => {
      const suffix = i ? "_" + (i + 1) : "";
      const date = lookup["Lookup_Date" + suffix]?.slice(-10);
      const times = Object.fromEntries(
        Object.entries(labels)
          .map(([key, label]) => [
            key,
            minutes(
              (key === "havdalah" && lookup["מוצאי יום טוב" + suffix]) ||
                lookup[label + suffix],
            ),
          ])
          .filter(([, value]) => value !== null),
      );
      return [date, times];
    }).filter(([date]) => /^\d{4}-\d\d-\d\d$/.test(date)),
  );
}
export function compile(rule, cal, horizon = 7) {
  const blocks = [],
    missing = [];
  if (
    !cal.ready &&
    [...rule.days, ...rule.exclude].some((x) => ["special", "erev"].includes(x))
  )
    missing.push("YidCal unavailable");
  for (const [i, d] of cal.days.entries()) {
    if (i > horizon) break;
    const matchDay = cal.days[i - (rule.dayOffset ?? Number(!!rule.followingDay))];
    if (!matchDay) continue;
    const flags = [
      String(matchDay.dow),
      ...(matchDay.erev ? ["erev"] : []),
      ...(matchDay.special ? ["special"] : []),
    ];
    if (
      !flags.some((x) => rule.days.includes(x)) ||
      flags.some((x) => rule.exclude.includes(x))
    )
      continue;
    const at = (point, day) =>
      point.key === "fixed"
        ? minutes(point.time)
        : day.times[point.key] == null
          ? null
          : day.times[point.key] + point.offset;
    const start = at(rule.start, d);
    if (rule.end === null) {
      if (start == null || start < 0 || start >= 1440) {
        if (i) missing.push(d.date + " · check start time");
      } else if (i) {
        const from = (i - 1) * 1440 + start;
        blocks.push({ from, to: from + 1 });
      }
      continue;
    }
    let end = at(rule.end, cal.days[i + Number(rule.tomorrow)]);
    if (
      start == null ||
      end == null ||
      start < 0 ||
      start >= 1440 ||
      end < 0 ||
      end >= 1440
    ) {
      if (i) missing.push(d.date + " · check times");
      continue;
    }
    if (rule.tomorrow) end += 1440;
    if (end <= start || end - start > 1440) {
      missing.push(d.date + " · check next-day setting");
      continue;
    }
    const from = (i - 1) * 1440 + start,
      to = (i - 1) * 1440 + end;
    if (to >= 0) blocks.push({ from, to });
  }
  return { blocks, missing };
}
export function upcomingActions(rule, cal) {
  const { blocks, missing } = compile(rule, cal, 14);
  const events = blocks
    .flatMap(({ from, to }) => [
      [from, "start"],
      ...(rule.end && (rule.reverse || rule.force) ? [[to, "end"]] : []),
    ])
    .filter(([minute]) => minute >= cal.minute && minute < 14 * 1440)
    .sort(([a], [b]) => a - b)
    .map(([minute, edge]) => ({
      date: shift(cal.today, Math.floor(minute / 1440)),
      time: clock(minute % 1440),
      edge,
    }));
  return { events, missing };
}
export function weekly(blocks, today) {
  const week = Object.fromEntries(weekdays.map((k) => [k, []]));
  for (const { from, to } of blocks) {
    for (
      let day = Math.max(0, Math.floor(from / 1440));
      day < 7 && day * 1440 < to;
      day++
    ) {
      const start = Math.max(0, from - day * 1440),
        end = Math.min(1440, to - day * 1440);
      week[weekdays[new Date(shift(today, day)).getUTCDay()]].push({
        from: clock(start) + ":00",
        to: clock(end) + ":00",
      });
    }
  }
  return week;
}
