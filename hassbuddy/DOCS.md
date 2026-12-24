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

## Schedules and optional integrations

- Enable `publish_schedules` in the Home Assistant app configuration and restart HassBuddy when you are ready to run schedules.
- **Standard** schedules repeat by weekday. Choose **Hebrew calendar (Home Assistant)** for YidCal dates and zmanim, or **Kasa Jewish calendar** for compatible Kasa devices. [Kasa Native Schedules](https://github.com/shmulyeng/kasa-native-schedules)
- The Roborock shortcuts currently look for `vacuum.cutie` and its Home Assistant area mappings.
- Include HassBuddy in Home Assistant backups to preserve application data, including settings, accounts, schedules, and invitation links.
