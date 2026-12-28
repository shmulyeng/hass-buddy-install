import { esc } from "./account.js";
const labels = {
  heat_cool: "Auto · Heat & cool",
  fan_only: "Fan only",
  temp: "Temperature",
  away_indefinitely: "Away indefinitely",
  NoHold: "Resume schedule",
  PermanentHold: "Permanent hold",
  TemporaryHold: "Temporary hold",
  HoldUntil: "Hold until",
  vacation: "Vacation",
};
const label = (v) =>
  esc(
    labels[v] ||
      v?.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()) ||
      "",
  );
function until(d) {
  if (d.indefinite) return "Until resumed";
  const match = d.end?.match(/^(?:(\d{4}-\d\d-\d\d)T)?(\d\d):(\d\d)/);
  if (!match) return "End time unavailable";
  const [, date, h, m] = match;
  const day =
    date && date !== d.today
      ? new Date(date + "T12:00").toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        }) + " · "
      : "";
  return (
    "Until " +
    day +
    (Number(h) % 12 || 12) +
    ":" +
    m +
    (Number(h) >= 12 ? " PM" : " AM")
  );
}
export const formatTemperature = (value) =>
  Number.isFinite(value) ? Math.round(value) + "°" : "—";
export function coolTargetForHeat(d, heat, cool) {
  const minimum = heat + (d.gap || d.step || 1);
  return cool >= minimum
    ? cool
    : Math.ceil(Math.max(minimum, d.coolMin ?? d.min ?? -Infinity));
}
const sides = (d) =>
  d.range
    ? [
        ["low", "Heat", "heat"],
        ["high", "Cool", "cool"],
      ]
    : Number.isFinite(d.temp)
      ? [
          [
            "temp",
            d.state === "heat"
              ? "Heat"
              : d.state === "cool"
                ? "Cool"
                : "Target",
            d.state,
          ],
        ]
      : [];
function holdStatus(d) {
  if (!["ecobee", "lyric"].includes(d.platform)) return "";
  const text = d.kind
    ? d.kind === "vacation"
      ? "Vacation"
      : d.platform === "lyric"
        ? label(d.preset)
        : label(d.preset) + " hold"
    : d.uncertain
      ? "Hold status unavailable"
      : "Following schedule";
  return `<div class="hold-status"><div>${text}<small>${d.kind ? until(d) : esc(d.program || "")}</small></div>${d.kind && d.kind !== "vacation" && d.state !== "off" ? '<button data-thermo="resume">Resume schedule</button>' : ""}</div>`;
}
export function climate(d, name) {
  const online = !["unknown", "unavailable"].includes(d.state);
  const editable = online && d.state !== "off" && d.kind !== "vacation";
  const targets = sides(d);
  return `<section class="device thermostat" data-climate="${d.id}">
 <div class="air-heading"><div>${name}<small>${label(d.activity || d.state)}</small></div><strong>${formatTemperature(d.current)}</strong></div>
 ${
   online
     ? `<select aria-label="Climate mode" data-mode="${d.id}">${(d.modes || []).map((m) => `<option value="${esc(m)}" ${m === d.state ? "selected" : ""}>${label(m)}</option>`).join("")}</select>
 ${editable && targets.length ? `<div class="setpoints">${targets.map(([key, title, side]) => `<button class="${esc(side)}-target" data-thermo="targets"><span>${title} to</span><strong>${formatTemperature(d[key])}</strong></button>`).join("")}</div>` : ""}
 ${holdStatus(d)}
 ${editable && d.presets?.length ? `<button class="hold-options" data-thermo="hold">${d.timed ? "Set hold or comfort preset" : "Set hold"}</button>` : ""}`
     : ""
 }</section>`;
}
export function openRoomClimate(getThermostats, name, send) {
  const panel = document.createElement("dialog");
  panel.className = "arrange climate-panel room-climate";
  panel.setAttribute("aria-labelledby", "room-climate-title");
  panel.innerHTML = `<h2 id="room-climate-title">Climate settings</h2>
    <div class="climate-picker"></div>
    <div class="climate-settings"></div>
    <small role="status"></small>
    <button type="button" class="active" data-close>Done</button>`;
  const picker = panel.querySelector(".climate-picker");
  const settings = panel.querySelector(".climate-settings");
  const status = panel.querySelector("[role=status]");
  let selected;
  function render() {
    const thermostats = getThermostats();
    const current =
      thermostats.find((d) => d.id === selected) || thermostats[0];
    selected = current?.id;
    picker.innerHTML =
      thermostats.length > 1
        ? `<label>Thermostat<select>${thermostats.map((d) => `<option value="${esc(d.id)}" ${d.id === selected ? "selected" : ""}>${name(d)}</option>`).join("")}</select></label>`
        : "";
    settings.innerHTML = current
      ? climate(current, name(current))
      : "<p>No thermostats available.</p>";
  }
  async function apply(command) {
    const ok = await send(command);
    if (panel.open) {
      render();
      status.textContent = ok
        ? "Change sent"
        : "Could not change thermostat settings";
    }
    return ok;
  }
  panel.onchange = (event) => {
    event.stopPropagation();
    const input = event.target;
    if (input.dataset.mode) {
      input.disabled = true;
      apply({ action: "mode", id: selected, value: input.value });
    } else if (picker.contains(input)) {
      selected = input.value;
      status.textContent = "";
      render();
      picker.querySelector("select")?.focus();
    }
  };
  panel.onclick = (event) => {
    event.stopPropagation();
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-close")) return panel.close();
    const current = getThermostats().find((d) => d.id === selected);
    if (current && button.dataset.thermo)
      editClimate(current, name(current), button.dataset.thermo, apply);
  };
  panel.onclose = () => panel.remove();
  render();
  document.body.append(panel);
  panel.showModal();
}

export function editClimate(d, name, task, send) {
  const panel = document.createElement("dialog");
  panel.className = "arrange climate-panel";
  panel.setAttribute("aria-label", "Thermostat settings");
  const targets = sides(d);
  const resume = task === "resume";
  const temps = task === "targets" || (!resume && d.timed);
  const options = (list) =>
    list
      .map(([v, title]) => `<option value="${esc(v)}">${title}</option>`)
      .join("");
  const presets = (d.presets || [])
    .filter((p) => p !== "NoHold" && (p !== d.preset || p === "HoldUntil"))
    .map((p) => [p, label(p)]);
  const choice = task === "hold" && temps;
  panel.innerHTML = `<h2>${name}</h2>
 ${resume ? "<p>End this hold and return to the thermostat schedule?</p>" : ""}
 ${task === "hold" ? `<label>Hold type<select id="preset">${choice ? '<option value="">Custom temperature</option>' : ""}${options(presets)}</select></label><label hidden id="time-label">Until (thermostat time)<input type="time" id="until"></label>` : ""}
 <div id="targets" ${temps ? "" : "hidden"}>
 ${targets.map(([key, title, side]) => `<div class="adjust ${esc(side)}-target"><label>${title} to</label><div><button data-adjust="-1" aria-label="Lower ${title}">−</button><output data-key="${key}">${formatTemperature(d[key])}</output><button data-adjust="1" aria-label="Raise ${title}">+</button></div></div>`).join("")}
 ${d.range ? "<small>Raising heat can also raise the cool target to maintain the minimum separation.</small>" : ""}
 ${
   d.timed
     ? `<label>Hold for<select id="duration">${options([
         ["next", "Until next schedule change"],
         ["2h", "2 hours"],
         ["4h", "4 hours"],
         ["permanent", "Until I resume the schedule"],
       ])}</select></label>`
     : d.platform === "ecobee"
       ? "<small>Uses your thermostat’s hold preference.</small>"
       : ""
 }</div>
 <small id="feedback" role="status"></small>
 <div class="tabs"><button id="dismiss">Cancel</button><button class="active" id="apply">${resume ? "Resume" : temps && d.timed ? "Apply hold" : "Apply"}</button></div>`;
  document.body.append(panel);
  const get = (id) => panel.querySelector("#" + id);
  const value = {
    previous: d.state,
    before: JSON.stringify([d.temp, d.low, d.high, d.kind, d.end, d.preset]),
  };
  for (const [k] of targets) value[k] = d[k];
  function adjustment(key, side, direction) {
    const next = Math.round(value[key]) + direction;
    const min = d[side + "Min"] ?? d.min;
    const max = d[side + "Max"] ?? d.max;
    if (!(next >= min && next <= max)) return null;
    const gap = d.gap || d.step || 1;
    if (key === "high" && next < value.low + gap) return null;
    if (key === "low" && next + gap > value.high) {
      const high = coolTargetForHeat(d, next, value.high);
      if (direction < 0 || high > (d.coolMax ?? d.max)) return null;
      return { low: next, high };
    }
    return { [key]: next };
  }
  function update() {
    const preset = get("preset")?.value;
    get("targets").hidden = !temps || !!preset;
    if (get("time-label")) get("time-label").hidden = preset !== "HoldUntil";
    get("feedback").textContent =
      preset && d.platform === "ecobee"
        ? preset === "away_indefinitely"
          ? "Until you resume the schedule."
          : "Uses your thermostat’s hold preference."
        : "";
    for (const [key, , side] of targets) {
      const out = panel.querySelector('[data-key="' + key + '"]');
      out.textContent = formatTemperature(value[key]);
      out.previousElementSibling.disabled = !adjustment(key, side, -1);
      out.nextElementSibling.disabled = !adjustment(key, side, 1);
    }
  }
  panel.onchange = (e) => {
    e.stopPropagation();
    update();
  };
  panel.onclick = async (e) => {
    e.stopPropagation();
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "dismiss") return panel.close();
    if (b.dataset.adjust) {
      const key = b.parentElement.querySelector("output").dataset.key;
      const [, , side] = targets.find(([name]) => name === key);
      Object.assign(value, adjustment(key, side, Number(b.dataset.adjust)));
      update();
      return;
    }
    if (b.id !== "apply") return;
    const hold = resume
      ? d.platform === "ecobee"
        ? "resume"
        : "NoHold"
      : get("preset")?.value;
    const time = get("until")?.value;
    if (hold === "HoldUntil" && !time) {
      get("feedback").textContent = "Choose an end time.";
      return;
    }
    panel
      .querySelectorAll("button,select,input")
      .forEach((el) => (el.disabled = true));
    get("feedback").textContent = "Sending…";
    const ok = await send({
      id: d.id,
      action: hold ? "hold" : "targets",
      value: { ...value, hold, time, duration: get("duration")?.value },
    });
    if (ok) panel.close();
    else {
      get("feedback").textContent =
        "Change not confirmed. Close and check the latest thermostat settings.";
      get("dismiss").disabled = false;
    }
  };
  panel.onclose = () => panel.remove();
  update();
  panel.showModal();
}
