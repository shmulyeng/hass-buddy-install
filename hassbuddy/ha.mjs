const { HA_URL, HA_TOKEN } = process.env;
export async function read(path) {
  const r = await fetch(HA_URL + path, {
    headers: { authorization: "Bearer " + HA_TOKEN },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("Home Assistant returned " + r.status);
  return r;
}
export function query(...commands) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      process.env.HA_WS || HA_URL.replace(/^http/, "ws") + "/api/websocket",
    );
    const results = [];
    let count = 0;
    const finish = (err) => {
      clearTimeout(timer);
      ws.close();
      err ? reject(Error(err)) : resolve(results);
    };
    const batch = commands.some(
      (c) =>
        c?.domain === "kasa_schedule" &&
        ["plan_save", "plan_delete", "calendar_sync"].includes(c.service),
    );
    const timer = setTimeout(
      () => finish("HA timeout"),
      batch ? 200000 : 20000,
    );
    ws.onerror = () => finish("HA unavailable");
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.type === "auth_required")
        ws.send(JSON.stringify({ type: "auth", access_token: HA_TOKEN }));
      if (m.type === "auth_invalid") finish("Invalid credentials");
      if (m.type === "auth_ok")
        commands.forEach((c, i) =>
          ws.send(
            JSON.stringify({
              id: i + 1,
              ...(typeof c === "string" ? { type: c } : c),
            }),
          ),
        );
      if (m.type === "result") {
        if (!m.success) return finish(m.error.code);
        results[m.id - 1] = m.result;
        if (++count === commands.length) finish();
      }
    };
  });
}
export const registry = [
  "config/floor_registry/list",
  "config/area_registry/list",
  "config/device_registry/list",
  "config/entity_registry/list",
  "get_states",
];
export async function writeAutomation(key, config) {
  if (!/^hassbuddy_[a-f0-9]{16}$/.test(key)) throw Error("Unexpected name");
  const response = await fetch(
    HA_URL + "/api/config/automation/config/" + key,
    {
      method: config ? "POST" : "DELETE",
      headers: {
        authorization: "Bearer " + HA_TOKEN,
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      body: config ? JSON.stringify(config) : undefined,
    },
  );
  if (!response.ok && !(response.status === 404 && !config))
    throw Error("Automation write failed " + response.status);
  // Core accepts the configuration before its runtime entity is loaded.
  // An immediate delete during that interval can leave an orphan automation.
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const [states] = await query("get_states");
    const matching = states.filter((s) =>
      s.entity_id.startsWith("automation.") && s.attributes.id === key,
    );
    if (matching.length > 1) throw Error("Unexpected duplicate automation ID");
    if (config ? matching[0]?.state === "on" : matching.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw Error("Automation runtime change not confirmed");
}
