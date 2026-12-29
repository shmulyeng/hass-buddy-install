# Set up HassBuddy

## Home Assistant sidebar

1. Set your location and time zone in Home Assistant. Assign devices and entities to areas, and then assign areas to floors if you want floor grouping.
2. Install **HassBuddy**, start it, and choose **Open Web UI**. Enable **Show in sidebar** if desired.
3. Create a HassBuddy administrator account. The app connects through Supervisor without a long-lived Home Assistant token.
4. Under **Devices**, choose which rooms and entities appear. Under **Account**, create guest profiles and share invitation links after setting their permissions.

## Android and remote browser access

1. Choose a dedicated HTTPS origin, for example `https://buddy.example.com`. In **HassBuddy → Configuration**, enter it as `public_origin` without a trailing slash. Set `setup_code` to a private random value of at least 16 characters, save, and restart HassBuddy.
2. Connect the HTTPS hostname to the app's HTTP port 4173 with [HassBuddy Tunnel](../hassbuddy_tunnel/DOCS.md) or a reverse proxy. Preserve the public Host header and keep the HTTP service reachable only from the connector.
3. Test the HTTPS address from a browser. If you create the first administrator with HTTPS configured, enter the setup code when prompted.
4. In HassBuddy, open **Account → Download Android APK**. The installer is also available at your HTTPS address with `/HassBuddy.apk` appended. On first launch, enter your HassBuddy address or paste a guest invitation link. Android remembers the server once connected.

After signing in on Android, long-press an empty spot on your home screen and open **Widgets → HassBuddy**. Expand floors and rooms in the picker, or search by name. Choose a control and tap **Save widget**.

| Widget | Default size | Controls |
| --- | --- | --- |
| **Quick toggle** | 1×1 | Tap to toggle a device, activate a visible scene, press a button, open or close a cover, or turn climate equipment on or off. An icon and compact labels identify the control. Lavender means on or open, pale blue means off or closed, and gray with a warning icon means unavailable. |
| **Device or group** | 2×1 | Gives the control and its room or floor more space, with a separate action icon and the same state colors as Quick toggle. Both sizes can display sensor and binary sensor readings. Tap a sensor widget to refresh it. |
| **Thermostat** | 3×1 | Shows the current temperature and a mode icon. Use power and the − and + buttons around each setpoint for quick changes. Tap settings for modes, setpoints, hold durations, and presets. |
| **Room controls** | 4×3 | Scroll through the room's controls and readings in a list. |
| **Room tiles** | 4×3 | See the room's controls and readings in a grid of tiles. |

Quick toggle and Device or group use lavender for on or open, pale blue for off or closed, and gray with a warning icon when unavailable. The launcher determines the exact dimensions and resize options. A lighting group is **On** when any member is on. Toggling it turns off the available members if any are on, and turns them on if all are off.

Tapping a moving cover stops it when the device supports Stop. Opening or closing a garage door, door, or gate requires confirmation. Guest widgets use their guest profile's cover permissions.

Use **Widget label (optional)** when adding or reconfiguring any widget. A custom label replaces the device and room names on that widget. Use **Icon** to pick a Material Design icon or choose **Use Home Assistant icon** to follow the icon assigned in Home Assistant.

Use **Choose entities** when adding or reconfiguring either room widget to select the controls and readings it shows.

## Button and select entities

Enable each Home Assistant button or button helper under **Devices → Buttons**. Use **Press** in the room view or in an Android widget. The **Selects** section shows Home Assistant select entities and dropdown helpers with their configured options. Controls without an assigned area appear under **Other → Unassigned controls**.

## Schedules and optional integrations

- Enable `publish_schedules` in the Home Assistant app configuration and restart HassBuddy when you are ready to run schedules.
- **Standard** schedules repeat by weekday. Choose **Hebrew calendar (Home Assistant)** for YidCal dates and zmanim, or **Kasa Jewish calendar** for compatible Kasa devices. [Kasa Native Schedules](https://github.com/shmulyeng/kasa-native-schedules)
- For a multi-event lighting schedule, select **Add event** in the schedule editor. Home Assistant can run weekly and dated templates independently of HassBuddy. On Home Assistant OS, HassBuddy also installs a calendar helper when schedule publishing is enabled. If Home Assistant just added the Shell Command integration, restart Home Assistant Core once to load it.
- The Roborock shortcuts currently look for `vacuum.cutie` and its Home Assistant area mappings.
- Include HassBuddy in Home Assistant backups to preserve application data, including settings, accounts, schedules, and invitation links.
