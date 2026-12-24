import { readFileSync, mkdirSync, symlinkSync, existsSync } from "node:fs";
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
await import("./server.mjs");
