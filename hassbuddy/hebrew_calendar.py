# MIT License
#
# Copyright (c) 2026 Samuel Engelman
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.
"""Plan local device actions using configured Jewish observance boundaries."""
from datetime import date, datetime, time, timedelta, timezone
from base64 import urlsafe_b64decode
from pathlib import Path
from zoneinfo import ZoneInfo
import json
import sys

class ScheduleError(ValueError):
    pass

INDIVIDUAL_DAY_TYPES = ("regular", "erev_shabbos", "erev_yom_tov", "shabbos", "yom_tov",
                        "motzei_shabbos", "motzei_yom_tov", "chol_hamoed", "holiday")
LEGACY_DAY_TYPES = {"erev": ("erev_shabbos", "erev_yom_tov"),
                    "holy": ("shabbos", "yom_tov"),
                    "motzei": ("motzei_shabbos", "motzei_yom_tov")}
DAY_TYPES = INDIVIDUAL_DAY_TYPES + tuple(LEGACY_DAY_TYPES)
PRIMARY_TYPES = ("erev_shabbos", "erev_yom_tov", "shabbos", "yom_tov")


def selected_day_types(rule):
    """Expand old shorthand without changing its original OR semantics."""
    if "day_types" in rule and "day_type" in rule:
        raise ScheduleError("Specify day_types or legacy day_type, not both")
    raw = rule.get("day_types", [rule.get("day_type")])
    if not isinstance(raw, (list, tuple)) or not raw:
        raise ScheduleError("Select at least one calendar day type")
    expanded = set()
    for value in raw:
        if value not in DAY_TYPES:
            raise ScheduleError("Invalid calendar day type")
        expanded.update(LEGACY_DAY_TYPES.get(value, (value,)))
    return [value for value in INDIVIDUAL_DAY_TYPES if value in expanded]


WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
LABELS = {"regular":"Regular weekday","erev":"Erev Shabbos / Yom Tov","erev_shabbos":"Erev Shabbos",
          "erev_yom_tov":"Erev Yom Tov","shabbos":"Shabbos","yom_tov":"Yom Tov",
          "holy":"Shabbos / Yom Tov","motzei":"Motzei Shabbos / Yom Tov",
          "motzei_shabbos":"Motzei Shabbos","motzei_yom_tov":"Motzei Yom Tov",
          "chol_hamoed":"Chol Hamoed","holiday":"Specific holiday"}


class Calendar:
    def __init__(self, settings):
        from hdate import HDateInfo, Location, Zmanim
        self.info_class, self.zman_class = HDateInfo, Zmanim
        self.settings = settings
        self._info_cache, self._zmanim_cache = {}, {}
        self.zone = ZoneInfo(settings["time_zone"])
        self.location = Location(name="Home", latitude=settings["latitude"], longitude=settings["longitude"],
                                 timezone=self.zone, altitude=settings["elevation"], diaspora=settings["diaspora"])

    def info(self, day):
        if day not in self._info_cache:
            self._info_cache[day] = self.info_class(day, diaspora=self.settings["diaspora"])
        return self._info_cache[day]

    def zmanim(self, day):
        if day not in self._zmanim_cache:
            self._zmanim_cache[day] = self.zman_class(day, self.location, candle_lighting_offset=self.settings["candle_offset"],
                                                   havdalah_offset=self.settings["havdalah_offset"])
        return self._zmanim_cache[day]

    def protected(self, now):
        return self.zmanim(now.astimezone(self.zone).date()).issur_melacha_in_effect(now.astimezone(self.zone))

    def classify(self, day):
        today, tomorrow = self.info(day), self.info(day + timedelta(days=1))
        labels = set()
        if today.is_shabbat: labels.add("shabbos")
        if today.is_yom_tov: labels.add("yom_tov")
        if labels: labels.add("holy")
        if tomorrow.is_shabbat: labels.add("erev_shabbos")
        if tomorrow.is_yom_tov and not today.is_yom_tov: labels.add("erev_yom_tov")
        if labels & {"erev_shabbos","erev_yom_tov"}: labels.add("erev")
        # Motzei means the end of the continuous block, not the middle of a two-day holiday.
        if "holy" in labels and not (tomorrow.is_shabbat or tomorrow.is_yom_tov):
            labels.add("motzei")
            if today.is_shabbat: labels.add("motzei_shabbos")
            if today.is_yom_tov: labels.add("motzei_yom_tov")
        holidays = [h.name for h in today.holidays if getattr(h, "name", None)]
        if any(getattr(getattr(h,"type",None),"name",None) == "HOL_HAMOED" for h in today.holidays):
            labels.add("chol_hamoed")
        if holidays: labels.add("holiday")
        if not labels & {"holy","erev","chol_hamoed"}: labels.add("regular")
        return labels, holidays

    def classify_at(self, when):
        """Classify the execution instant, not the civil date of the reference.

        Enter holy days at configured candle lighting, leave an uninterrupted
        holy block at configured havdalah, and otherwise roll the Hebrew date
        at sunset. For holy-to-holy transitions use hdate's candle-lighting
        boundary (which may be after sunset). No motzei inside a holy block.
        """
        when = when.astimezone(self.zone)
        day = when.date()
        tomorrow = day + timedelta(days=1)
        today_labels, today_holidays = self.classify(day)
        next_labels, next_holidays = self.classify(tomorrow)
        z = self.zmanim(day)
        today_holy = "holy" in today_labels
        next_holy = "holy" in next_labels
        if next_holy:
            boundary = z.candle_lighting
        elif today_holy:
            boundary = z.havdalah
        else:
            boundary = z.zmanim["shkia"].local
        if boundary is None or boundary.tzinfo is None:
            raise ScheduleError(f"Jewish day boundary is unavailable for {day}")
        if when >= boundary:
            labels, holidays = set(next_labels), next_holidays
            # Motzei is the evening following the end of the holy block.
            if today_holy and not next_holy:
                labels.update(today_labels & {"motzei", "motzei_shabbos", "motzei_yom_tov"})
                labels.discard("regular")
        else:
            labels, holidays = set(today_labels), today_holidays
        # Civil-date classification includes potential Motzei, not actual Motzei.
        if not (today_holy and not next_holy and when >= boundary):
            labels -= {"motzei", "motzei_shabbos", "motzei_yom_tov"}
        # Erev Shabbos starts at civil Friday midnight, even after the
        # Hebrew date changes on Thursday evening.
        if day.weekday() != 4 and "erev_shabbos" in labels:
            labels.discard("erev_shabbos")
            if "erev_yom_tov" not in labels:
                labels.discard("erev")
                if not labels & {"holy", "motzei", "chol_hamoed"}:
                    labels.add("regular")
        return labels, holidays

    def at(self, day, rule):
        ref = rule["reference"]
        if ref == "fixed":
            value = datetime.combine(day, time.fromisoformat(rule["time"]), self.zone)
            # Fail closed for nonexistent or ambiguous DST wall times.
            if value.astimezone(timezone.utc).astimezone(self.zone).replace(tzinfo=None) != value.replace(tzinfo=None) or value.utcoffset() != value.replace(fold=1).utcoffset():
                raise ScheduleError("Fixed time falls in a daylight-saving clock transition")
        else:
            # Candle lighting and Havdalah are absent on ordinary days; an
            # unavailable reference there is not a failed schedule.
            if ref == "candle_lighting" and "holy" not in self.classify(day + timedelta(days=1))[0]:
                return None
            if ref == "havdalah" and "motzei" not in self.classify(day)[0]:
                return None
            z = self.zmanim(day)
            key = {"sunset":"shkia","sunrise":"netz_hachama","chatzos":"chatzot_hayom"}.get(ref)
            value = z.zmanim[key].local if key else getattr(z, ref)
            if value is None:
                raise ScheduleError(f"{ref} is not available for {day}")
            if value.tzinfo is None:
                raise ScheduleError("Calendar returned a time without a timezone")
            value = (value.astimezone(timezone.utc) + timedelta(minutes=rule["offset"])).astimezone(self.zone)
        # Devices use whole civil minutes. Do not round up past a requested boundary.
        value = value.replace(second=0, microsecond=0)
        if value.utcoffset() != value.replace(fold=1-value.fold).utcoffset():
            raise ScheduleError("Result falls in an ambiguous daylight-saving clock transition")
        return value


def plan(calendar, templates, now, days=14):
    """Return deterministic dated actions, deduplicate equal actions, reject contradictions."""
    now = now.astimezone(calendar.zone)
    events, errors = {}, []
    rules = [(rule, selected_day_types(rule)) for rule in templates]
    for n in range(-1, days + 1):
        day = now.date() + timedelta(days=n)
        for rule, types in rules:
            if not rule["enabled"]:
                continue
            # Fixed times never cross midnight; skip unrelated civil weekdays.
            if rule["reference"] == "fixed" and (n < 0 or n >= days or WEEKDAYS[day.weekday()] not in rule["days"]):
                continue
            try:
                when = calendar.at(day, rule)
                if when is None or when < now or when.date() >= now.date() + timedelta(days=days):
                    continue
                if WEEKDAYS[when.weekday()] not in rule["days"]:
                    continue
                labels, holidays = calendar.classify_at(when)
            except (ScheduleError, ValueError, KeyError) as exc:
                errors.append(f"{rule['name']} · {day}: {exc}")
                continue
            matched = set(types) & labels
            if "holiday" in matched and rule.get("holiday") not in holidays:
                matched.discard("holiday")
            if not matched:
                continue
            key = (rule["device_id"], rule.get("outlet"), when.isoformat())
            # Show all applicable primary categories on an overlapping day.
            display_types = matched | (set(PRIMARY_TYPES) & labels)
            label = " · ".join(LABELS[t] for t in INDIVIDUAL_DAY_TYPES if t in display_types)
            event = {"key": "|".join(str(v) for v in key), "device_id":rule["device_id"],
                     "outlet":rule.get("outlet"), "when":when.isoformat(), "date":when.date().isoformat(),
                     "time":when.strftime("%H:%M"), "day_type":label,
                     "matched_day_types":[t for t in INDIVIDUAL_DAY_TYPES if t in matched],
                     "name":rule["name"], "turn_on":rule["turn_on"], "template_id":rule["id"]}
            if "fade_seconds" in rule: event["fade_seconds"] = rule["fade_seconds"]
            if rule.get("force"): event["force"] = True
            old = events.get(key)
            if old and any(old.get(field) != event.get(field) for field in ("turn_on", "fade_seconds", "force")):
                errors.append(f"Conflicting actions for {rule['name']} at {when.isoformat()}")
            else:
                events.setdefault(key,event)
    return {"events":sorted(events.values(),key=lambda e:e["when"]), "errors":list(dict.fromkeys(errors))}



def home_assistant_settings(fallback):
    """Read the same stored Jewish Calendar entry as Home Assistant Core."""
    entries = json.loads(Path(".storage/core.config_entries").read_text(encoding="utf-8"))["data"]["entries"]
    active = [entry for entry in entries if entry["domain"] == "jewish_calendar" and not entry.get("disabled_by")]
    if len(active) != 1:
        raise ScheduleError("Configure one active Home Assistant Jewish Calendar entry")
    data, options = active[0]["data"], active[0]["options"]
    core_path = Path(".storage/core.config")
    core = json.loads(core_path.read_text(encoding="utf-8"))["data"] if core_path.exists() else {}
    settings = {key: data.get(key, core.get(key, fallback.get(key)))
                for key in ("latitude", "longitude", "elevation", "time_zone")}
    settings.update(
        diaspora=data.get("diaspora", False),
        candle_offset=options.get("candle_lighting_minutes_before_sunset", 18),
        havdalah_offset=options.get("havdalah_minutes_after_sunset", 0),
    )
    return settings


def calendar_rules(actions):
    return [dict(action, id=str(i), name="Action " + str(i + 1), device_id="group", enabled=True)
            for i, action in enumerate(actions) if action["mode"] == "calendar"]


def run_home_assistant(payload):
    settings = home_assistant_settings(payload["location"])
    rules = calendar_rules(payload["actions"])
    if "today" in payload:
        cal = Calendar(settings)
        start = datetime.combine(date.fromisoformat(payload["today"]), time.min, cal.zone)
        return plan(cal, rules, start, 14)
    now = datetime.now(ZoneInfo(settings["time_zone"])).replace(second=0, microsecond=0)
    rules = [rule for rule in rules if rule["reference"] != "fixed" or rule["time"] == now.strftime("%H:%M")]
    if not rules:
        return {"slots": []}
    cal = Calendar(settings)
    match = plan(cal, rules, now, 1)
    if match["errors"]:
        raise ScheduleError("; ".join(match["errors"]))
    return {"slots": [int(event["template_id"]) for event in match["events"]
                      if event["when"] == now.isoformat()]}


if __name__ == "__main__":
    if len(sys.argv) == 2:
        try:
            encoded = sys.argv[1]
            if not encoded or len(encoded) > 200000 or not all(c.isalnum() or c in "-_" for c in encoded):
                raise ScheduleError("Invalid calendar request")
            payload = json.loads(urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
            print(json.dumps(run_home_assistant(payload)))
        except (ScheduleError, ValueError, KeyError, OSError) as exc:
            print(json.dumps({"error": str(exc) if isinstance(exc, ScheduleError) else "Jewish Calendar configuration could not be read"}))
    else:
        payload = json.load(sys.stdin)
        cal = Calendar(payload["settings"])
        start = datetime.combine(date.fromisoformat(payload["today"]), time.min, cal.zone)
        print(json.dumps(plan(cal, calendar_rules(payload["actions"]), start, payload.get("days", 14))))
