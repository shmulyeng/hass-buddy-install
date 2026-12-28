import { readFileSync, mkdirSync, symlinkSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const options = JSON.parse(readFileSync("/data/options.json", "utf8"));
if (
  !process.env.SUPERVISOR_TOKEN ||
  (options.public_origin &&
    (!options.setup_code || options.setup_code.length < 16))
)
  throw Error("Configure a private setup code of 16 or more characters");
const url = options.public_origin ? new URL(options.public_origin) : null;
if (url && (url.protocol !== "https:" || url.origin !== options.public_origin))
  throw Error("Enter an HTTPS origin without a trailing slash");
mkdirSync("/data/private", { recursive: true });
if (!existsSync(".private")) symlinkSync("/data/private", ".private");
Object.assign(process.env, {
  HA_URL: "http://supervisor/core",
  HA_WS: "ws://supervisor/core/websocket",
  HA_TOKEN: process.env.SUPERVISOR_TOKEN,
  PUBLIC_ORIGIN: url?.origin || "",
  HB_INGRESS: "yes",
  SETUP_CODE: options.setup_code,
  HB_PUBLISH: options.publish_schedules ? "yes" : "no",
  HB_BIND: "0.0.0.0",
});
if (options.publish_schedules) {
  try {
    await promisify(execFile)(process.env.HB_PYTHON || "python3",
      ["-B", "install_calendar.py", "/homeassistant"], { timeout: 15000 });
    const { query } = await import("./ha.mjs");
    const [services] = await query("get_services");
    if (!services.shell_command?.hassbuddy_hebrew_calendar) {
      if (services.shell_command?.reload) {
        await query({ type: "call_service", domain: "shell_command", service: "reload" });
      } else {
        console.log("Restart Home Assistant once to load the new Jewish Calendar command.");
      }
    }
  } catch (error) {
    console.error("Could not activate the Home Assistant Jewish Calendar command.", error.stderr?.trim() || error.message);
  }
}
await import("./server.mjs");
