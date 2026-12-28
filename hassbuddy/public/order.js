import { esc } from "./account.js";

const titles = {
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

export function arrange({ data, room, screen, base, visible, done }) {
  const dialog = document.createElement("dialog");
  dialog.className = "arrange";
  dialog.setAttribute("aria-labelledby", "arrange-title");
  document.body.append(dialog);
  const levels = ["Floors", "Rooms", "Groups", "Devices"];
  let level = 0,
    group = "",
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
      .filter((g) => devices.some((d) => d.group === g))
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
    dialog.innerHTML = `<div class="order-top"><div><small>${screen === "guest" ? "Guest" : "Family"} screen</small><h2 id="arrange-title">Reorder</h2></div><button class="active" id="done">Done</button></div>
 <div class="tabs profiles">${levels.map((label, index) => `<button data-level="${index}" aria-pressed="${level === index}" class="${level === index ? "active" : ""}">${label}</button>`).join("")}</div>
 ${level === 1 ? options("Floor", getList("floors", floors), floor) : ""}
 ${level >= 2 ? options("Room", orderedRooms, room.id) : ""}
 ${level === 3 && types.length ? options("Device group", types, group) : ""}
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

export function copyDialog(
  { rooms, robots, prefs },
  initial,
  profiles,
  initialProfile,
  done,
) {
  const dialog = document.createElement("dialog");
  dialog.className = "arrange copy-panel";
  dialog.setAttribute("aria-label", "Copy Family to Guest");
  document.body.append(dialog);
  dialog.onclick = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  const floors = new Map(rooms.map((r) => [r.floorId, r.floor]));
  let scope = "room",
    room = rooms.find((r) => r.id === initial) || rooms[0],
    group = "",
    device = "",
    destination = initialProfile;
  const select = (key, label, values, current) =>
    `<label>${label}<select aria-label="${label}" name="${key}">${values.map(([id, text]) => `<option value="${esc(id)}" ${id === current ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
  function render() {
    const floor = room.floorId;
    const local = rooms.filter((r) => r.floorId === floor);
    const groups = room.groups.filter((g) =>
      room.devices.some((d) => groupFor(d, prefs) === g),
    );
    if (!groups.includes(group)) group = groups[0];
    if (!room.devices.some((item) => item.id === device))
      device = room.devices[0]?.id;
    const one = ["room", "group", "device"].includes(scope);
    const selected = one
      ? [room]
      : scope === "floor"
        ? local
        : scope === "all"
          ? rooms
          : [];
    const devices = selected.flatMap((r) =>
      r.devices
        .filter((d) =>
          scope === "device"
            ? d.id === device
            : scope !== "group" || groupFor(d, prefs) === group,
        )
        .map((d) => ({ ...d, area: r.name })),
    );
    if (["all", "clean"].includes(scope)) devices.push(...robots);
    const shown = devices.filter(
      (d) =>
        scope === "device" ||
        !(
          prefs[d.id]?.hidden ??
          /^(scene|script|sensor|binary_sensor|button|input_button)\./.test(d.id)
        ),
    );
    dialog.innerHTML = `<h2>Copy Family to Guest</h2>
      ${select(
        "destination",
        "Destination profile",
        profiles.map((profile) => [profile.id, profile.name]),
        destination,
      )}
      ${select("scope", "What to copy", [["device", "Device"], ["group", "Device group"], ["room", "Room"], ["floor", "Floor"], ...(robots.length ? [["clean", "Cleaning · whole home"]] : []), ["all", "Everything"]], scope)}
      ${one || scope === "floor" ? select("floor", "Floor", [...floors], floor) : ""}
      ${
        one
          ? select(
              "room",
              "Room",
              local.map((r) => [r.id, r.name]),
              room.id,
            )
          : ""
      }
      ${
        scope === "group"
          ? select(
              "group",
              "Device group",
              groups.map((g) => [g, titles[g]]),
              group,
            )
          : ""
      }
      ${
        scope === "device"
          ? select(
              "device",
              "Device",
              room.devices.map((item) => [
                item.id,
                (prefs[item.id]?.name || item.name) +
                  " · " +
                  (item.entity || item.id),
              ]),
              device,
            )
          : ""
      }
      <details><summary>Devices marked shown · ${shown.length}</summary>
      ${shown.map((d) => `<small>${d.area ? esc(d.area) + " · " : ""}${esc(prefs[d.id]?.name || d.name)}</small>`).join("")}</details>
      <small>${!devices.length ? "No devices here. Choose another selection." : scope === "device" ? "This shows the selected device and its room and floor." : scope === "all" ? "This replaces the entire Guest device layout, including vacuum access." : "This replaces Guest visibility, names, light grouping and order within this selection."} ${devices.some((d) => d.id.startsWith("vacuum.")) ? "Vacuum access applies across rooms." : ""}</small>
      ${shown.some((d) => d.entity) ? "<small>Guests can run copied scenes and scripts, including changes to hidden devices.</small>" : ""}
      ${["all", "floor", "room"].includes(scope) ? "<small>This also copies visibility for the selected rooms. Copying a visible room shows its floor.</small>" : ""}
      <div class="tabs"><button id="cancelCopy">Cancel</button><button id="applyCopy" ${devices.length ? "" : "disabled"}>Copy to Guest</button></div>`;
    dialog.querySelector("#cancelCopy").onclick = () => dialog.close();
    dialog.querySelector("#applyCopy").onclick = async () => {
      dialog
        .querySelectorAll("button,select")
        .forEach((el) => (el.disabled = true));
      dialog.oncancel = (e) => e.preventDefault();
      try {
        const response = await fetch("./copy-to-guest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope,
            destination,
            floor,
            room: room.id,
            group,
            device,
            visible: shown.map((d) => d.id),
          }),
        });
        if (!response.ok) throw Error();
        dialog.close();
        done(one || scope === "floor" ? room.id : null, destination);
      } catch {
        dialog.close();
        alert(
          "Could not verify the copy. Reopen Devices and check Guest preview.",
        );
      }
    };
  }
  dialog.onchange = (e) => {
    e.stopPropagation();
    const { name, value } = e.target;
    if (name === "destination") destination = value;
    if (name === "scope") scope = value;
    if (name === "floor") room = rooms.find((r) => r.floorId === value);
    if (name === "room") room = rooms.find((r) => r.id === value);
    if (name === "group") group = value;
    if (name === "device") device = value;
    render();
    dialog.querySelector(`[name="${name}"]`).focus();
  };
  render();
  dialog.showModal();
}
