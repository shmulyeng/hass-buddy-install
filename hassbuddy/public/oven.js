import { esc, post } from "./account.js";
import { formatTemperature } from "./climate.js";
const bakeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 8h18M8 5.5h.01m4 0h.01m4 0h.01"/><path d="M7 17h10v-1a5 5 0 0 0-10 0z" stroke-width="1.6"/></svg>';
const timerIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="14" r="7"/><path d="M10 2h4m-2 0v2m5 4 2-2m-7 4v4l2 2"/></svg>';
function title(d, prefs) {
  const alias = prefs[d.id]?.name;
  return esc(alias && alias !== d.name ? alias + " · " + d.name : d.name);
}
export function ovenCard(d, prefs, guest) {
  const active = d.mode && d.mode !== "off";
  const display = active && d.display
    ? String(d.display).replace(/(-?\d+(?:\.\d+)?)\s*(?:°\s*[CF]?|[℃℉])/gi,
        (_, value) => formatTemperature(Number(value)))
    : "";
  const heatLabel = active ? "Adjust temperature" : "Set oven";
  const runningTimer = d.timer > 0;
  const timerLabel = runningTimer ? "Clear timer" : "Set timer";
  const controls = guest
    ? "<small>Guest view · Status only</small>"
    : `
 ${d.reason ? `<p class="oven-note">${esc(d.reason)}</p>` : ""}
 <div class="oven-actions">
 ${!d.reason && d.mode !== "Warm" ? `<button class="heat icon-only" data-oven="${d.id}" data-task="heat" aria-label="${heatLabel}" title="${heatLabel}">${bakeIcon}</button>` : ""}
 ${!d.reason && d.timer !== null ? `<button class="icon-only" data-oven="${d.id}" data-task="${runningTimer ? "clear" : "timer"}" aria-label="${timerLabel}" title="${timerLabel}">${timerIcon}</button>` : ""}
 ${active && d.canStop ? `<button class="stop" data-oven="${d.id}" data-task="stop">Turn off</button>` : ""}
 </div>`;
  return `<article class="oven" data-entity="${d.id}">
 <div class="oven-title"><strong>${title(d, prefs)}</strong><b>${esc(d.mode === "off" ? "Off" : d.mode || "Unavailable")}</b></div>
 <div class="oven-stats"><div><small>Oven reading</small>${formatTemperature(d.current)}</div>
 ${active ? `<div><small>Set to</small>${formatTemperature(d.target)}</div>` : ""}
 ${d.cooktop ? `<div><small>Cooktop</small>${d.cooktop === "on" ? "On" : d.cooktop === "off" ? "Off" : "Unknown"}</div>` : ""}
 ${d.timer > 0 ? `<div><small>Timer</small>${Math.ceil(d.timer / 60)} min</div>` : ""}
 </div>${display ? `<small>${esc(display)}</small>` : ""}${controls}</article>`;
}
export function openOven(d, action, prefs, refresh) {
  const dialog = document.createElement("dialog");
  dialog.className = "oven-dialog";
  dialog.setAttribute("aria-labelledby", "oven-name");
  const modes =
    d.mode === "off"
      ? [...d.modes].sort((a, b) => Number(b === "Bake") - Number(a === "Bake"))
      : [d.mode];
  const heat = action === "heat";
  const min = Math.ceil(d.min);
  const max = Math.floor(d.max);
  const target = Number.isFinite(d.target) ? Math.round(d.target) : "";
  dialog.innerHTML = `<form><h2 id="oven-name">${title(d, prefs)}</h2>
 ${
   heat
     ? `<label>Mode<select name="operation">${modes.map((m) => `<option>${esc(m)}</option>`).join("")}</select></label>
 <label>Temperature (°)<input required type="number" name="temp" min="${min}" max="${max}" step="1" value="${d.mode === "off" ? 350 : target}"></label>
 <small id="explain"></small><label><input type="checkbox" required name="ready"> I’m home and have checked the oven is ready to heat.</label>`
     : action === "timer"
       ? '<label>Kitchen timer (minutes)<input type="number" min="1" max="360" name="minutes" value="15" required></label><p>This timer does not turn the oven off.</p>'
       : action === "clear"
         ? "<p>Clear this kitchen timer? The cooking mode will stay the same.</p>"
         : "<p>Turn off this oven? This does not turn off cooktop burners.</p>"
 }
 <div class="oven-actions"><button type="button" class="cancel">Cancel</button><button class="heat" type="submit"></button></div>
 <small role="alert"></small></form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form"),
    submit = form.querySelector("[type=submit]"),
    el = form.elements;
  function update() {
    if (!heat) {
      submit.textContent = {
        timer: "Set timer",
        clear: "Clear timer",
        stop: "Turn off",
      }[action];
      return;
    }
    const mode = el.operation.value;
    const fixed = mode === "Warm" || (d.mode === "off" && mode !== "Bake");
    el.temp.readOnly = fixed;
    if (fixed) el.temp.value = mode === "Warm" ? 170 : target || 350;
    else el.temp.value = d.mode === "off" ? 350 : target;
    el.ready.checked = false;
    form.querySelector("#explain").textContent =
      mode === "Warm"
        ? "GE sets Warm to 170°."
        : fixed
          ? "GE starts this mode at its stored temperature. Adjust it after the oven reports the mode."
          : "Choose a temperature from " + formatTemperature(min) + " to " + formatTemperature(max) + ".";
    label();
  }
  function label() {
    el.ready.checked = false;
    submit.textContent =
      (d.mode === "off" ? "Start " : "Set ") +
      el.operation.value +
      " · " +
      formatTemperature(el.temp.valueAsNumber);
  }
  if (heat) {
    el.operation.onchange = update;
    el.temp.oninput = label;
  }
  update();
  form.querySelector(".cancel").onclick = () => dialog.close();
  dialog.onclick = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  let sending = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    sending = true;
    submit.disabled = true;
    const request = {
      id: d.id,
      action,
      confirmed: true,
      previous: d.mode,
      mode: el.operation?.value,
      temp: el.temp?.valueAsNumber,
      minutes: el.minutes?.valueAsNumber,
    };
    try {
      await post("./oven", request);
      dialog.close();
      const confirmed = await refresh(request);
      if (!confirmed)
        alert(
          d.name +
            ": command sent, but the new state is unconfirmed. Check the oven panel.",
        );
    } catch {
      const msg =
        "Command not confirmed. Check the oven panel and refresh before trying again.";
      if (dialog.open) form.querySelector("[role=alert]").textContent = msg;
      else alert(msg);
    }
  };
  dialog.showModal();
}
