import { esc } from "./account.js";

export const titles = {
  lights: "Lights",
  ovens: "Ovens",
  scenes: "Scenes",
  scripts: "Scripts",
  buttons: "Buttons",
  selects: "Selects",
  climate: "Climate",
  status: "Room status",
  covers: "Doors",
  locks: "Locks",
  switches: "Switches",
  vacuum: "Vacuum",
};
export function groupFor(device, prefs) {
  const type = device.id.split(".")[0];
  if (type === "scene" || type === "script") return type + "s";
  if (type === "button" || type === "input_button") return "buttons";
  if (type === "select" || type === "input_select") return "selects";
  if (type === "light" || prefs[device.id]?.light) return "lights";
  if (type === "water_heater") return "ovens";
  if (type === "climate") return "climate";
  if (type === "cover") return "covers";
  if (type === "lock") return "locks";
  return ["fan", "switch"].includes(type) ? "switches" : "status";
}

export function arrange({ data, room, screen, base, visible, done, scope, initialGroup = "" }) {
  const dialog = document.createElement("dialog");
  dialog.className = "arrange";
  dialog.setAttribute("aria-labelledby", "arrange-title");
  document.body.append(dialog);
  const levels = ["Floors", "Rooms", "Sections", "Devices"];
  const fixed = ["floors", "rooms", "groups", "devices"].indexOf(scope);
  let level = Math.max(0, fixed),
    group = initialGroup,
    pending = Promise.resolve(),
    revision = 0;
  const lists = new Map();
  const floors = Array.from(
    new Map(
      data.rooms.map((r) => [r.floorId, { id: r.floorId, name: r.floor }]),
    ).values(),
  );
  const rooms = (f) => data.rooms.filter((r) => r.floorId === f);
  const classified = (r) =>
    r.devices.filter(visible).map((d) => ({
      ...d,
      name: data.prefs[d.id]?.name || d.name,
      group: groupFor(d, data.prefs),
    }));
  const getList = (scope, items) => {
    if (!lists.has(scope)) lists.set(scope, items);
    return lists.get(scope);
  };
  const options = (label, items, selected) =>
    `<label>${label}<select aria-label="${label}">${items.map((item) => `<option value="${esc(item.id)}" ${item.id === selected ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select></label>`;
  function render() {
    const floor = room.floorId;
    const devices = classified(room);
    const sections = room.groups
      .filter((g) => g === "vacuum" || devices.some((d) => d.group === g))
      .map((id) => ({ id, name: titles[id] }));
    const groups = getList("groups:" + room.id, sections);
    const types = groups;
    if (!types.some((x) => x.id === group)) group = types[0]?.id || "";
    const scope = [
      "floors",
      "rooms:" + floor,
      "groups:" + room.id,
      "devices:" + room.id + ":" + group,
    ][level];
    const items = getList(
      scope,
      [floors, rooms(floor), groups, devices.filter((d) => d.group === group)][
        level
      ],
    );
    const orderedRooms = getList("floors", floors).flatMap((f) =>
      getList("rooms:" + f.id, rooms(f.id)),
    );
    dialog.innerHTML = `<div class="order-top"><div><small>${esc(screen)}${fixed === 1 ? " · " + esc(room.floor) : fixed >= 2 ? " · " + esc(room.name) : ""}</small><h2 id="arrange-title">Reorder${fixed < 0 ? "" : " " + levels[level].toLowerCase()}</h2></div><button class="active" id="done">Done</button></div>
 ${fixed < 0 ? `<div class="tabs profiles">${levels.map((label, index) => `<button data-level="${index}" aria-pressed="${level === index}" class="${level === index ? "active" : ""}">${label}</button>`).join("")}</div>` : ""}
 ${fixed < 0 && level === 1 ? options("Floor", getList("floors", floors), floor) : ""}
 ${fixed < 0 && level >= 2 ? options("Room", orderedRooms, room.id) : ""}
 ${fixed < 0 && level === 3 && types.length ? options("Device group", types, group) : ""}
 <small>${items.length > 1 ? "Drag the handle or use the arrows. Changes save automatically." : items.length ? "Only one item in this list." : "Show devices in this room to arrange them."}</small>
 <div class="order-list" data-scope="${esc(scope)}"></div><div class="order-top"><small role="status"></small><button id="reset" ${items.length < 2 ? "disabled" : ""}>Reset this list</button></div>`;
    const list = dialog.querySelector(".order-list");
    const status = dialog.querySelector("[role=status]");
    function draw() {
      list.innerHTML = items
        .map(
          (item, i) =>
            `<div class="order-item" data-index="${i}"><span class="grip" aria-hidden="true">⠿</span><div>${esc(item.name)}${level === 3 ? `<small>${esc(item.id)}</small>` : ""}</div><button data-step="-1" aria-label="Move ${esc(item.name)} up" ${i === 0 ? "disabled" : ""}>↑</button><button data-step="1" aria-label="Move ${esc(item.name)} down" ${i === items.length - 1 ? "disabled" : ""}>↓</button></div>`,
        )
        .join("");
    }
    draw();
    function save(reset = false) {
      const ids = reset ? [] : items.map((x) => x.id);
      const n = ++revision;
      status.textContent = "Saving…";
      pending = pending
        .then(async () => {
          const res = await fetch(base + "/order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ scope, ids }),
            keepalive: true,
          });
          if (!res.ok) throw Error();
          if (n === revision) status.textContent = "✓ Saved";
        })
        .catch(() => {
          alert(
            "Could not save this order. Reopen Reorder to check your changes.",
          );
          dialog.close();
        });
    }
    function move(from, to, focus) {
      if (from === to || to < 0 || to >= items.length) return;
      items.splice(to, 0, items.splice(from, 1)[0]);
      draw();
      if (focus) {
        const buttons = list.children[to].querySelectorAll("button");
        const next = buttons[focus === 1 ? 1 : 0];
        (next.disabled ? buttons[focus === 1 ? 0 : 1] : next).focus();
      }
      save();
    }
    list.onclick = (e) => {
      const step = Number(e.target.dataset.step);
      if (!step) return;
      const from = Number(e.target.closest(".order-item").dataset.index);
      move(from, from + step, step);
    };
    let drag;
    list.onpointerdown = (e) => {
      if (!e.target.matches(".grip") || !e.isPrimary || e.button !== 0) return;
      const el = e.target.closest(".order-item");
      drag = { id: e.pointerId, from: Number(el.dataset.index), el };
      list.setPointerCapture(e.pointerId);
      el.classList.add("dragging");
    };
    list.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const bounds = list.getBoundingClientRect();
      if (e.clientY < bounds.top + 28) list.scrollTop -= 15;
      if (e.clientY > bounds.bottom - 28) list.scrollTop += 15;
      const before = [...list.children].find(
        (row) =>
          row !== drag.el &&
          e.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2,
      );
      list.insertBefore(drag.el, before || null);
    };
    list.onpointerup = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const to = [...list.children].indexOf(drag.el);
      const from = drag.from;
      drag.el.classList.remove("dragging");
      drag = null;
      move(from, to);
    };
    list.onlostpointercapture = () => {
      if (drag) {
        drag = null;
        draw();
      }
    };
    dialog.querySelectorAll("[data-level]").forEach(
      (b) =>
        (b.onclick = () => {
          level = Number(b.dataset.level);
          render();
        }),
    );
    dialog.querySelector("#done").onclick = () => dialog.close();
    dialog.querySelector("#reset").onclick = () => {
      save(true);
      dialog.close();
    };
    dialog.onchange = (e) => {
      const value = e.target.value;
      switch (e.target.getAttribute("aria-label")) {
        case "Room":
          room = data.rooms.find((r) => r.id === value);
          break;
        case "Floor":
          room = rooms(value)[0];
          break;
        case "Device group":
          group = value;
          break;
      }
      render();
    };
  }
  dialog.addEventListener("click", (e) => e.stopPropagation());
  dialog.addEventListener("change", (e) => e.stopPropagation());
  dialog.onclose = async () => {
    dialog.remove();
    await pending;
    done(room.id);
  };
  render();
  dialog.showModal();
}
export function copyLayoutDialog(base, selection, profiles, done) {
  if (!profiles.length) return;
  const dialog = document.createElement("dialog");
  dialog.className = "arrange copy-panel";
  dialog.setAttribute("aria-labelledby", "copy-layout-title");
  dialog.innerHTML = `<h2 id="copy-layout-title">Copy to another user</h2>
    <form><label>Destination<select name="destination" required><option value="">Choose a user or guest profile</option>
    ${profiles.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select></label>
    <small role="status"></small><div class="tabs"><button type="button">Cancel</button><button class="active" type="submit">Copy</button></div></form>`;
  const form = dialog.querySelector("form");
  const submit = form.querySelector('[type="submit"]');
  form.querySelector('[type="button"]').onclick = () => dialog.close();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    const destination = form.elements.destination.value;
    try {
      const reply = await fetch(base + "/copy-layout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...selection, destination }),
      });
      if (!reply.ok) throw Error();
      dialog.close();
      done(profiles.find(p => p.id === destination).name);
    } catch {
      form.querySelector("[role=status]").textContent = "Could not copy these settings.";
      submit.disabled = false;
    }
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
