# HassBuddy for Home Assistant OS

[Add this repository to Home Assistant](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fshmulyeng%2Fhass-buddy-install)

You can also add `https://github.com/shmulyeng/hass-buddy-install` under **Settings → Apps → Install app → ⋮ → Repositories**. Use this exact URL so Home Assistant assigns the same app IDs.

| App | Use |
| --- | --- |
| [HassBuddy](hassbuddy/DOCS.md) | Room, floor, and device controls, schedules, guest profiles, and Android access. |
| [HassBuddy Tunnel](hassbuddy_tunnel/DOCS.md) | Optional Cloudflare connector for an HTTPS address outside the Home Assistant sidebar. |

Install **HassBuddy** on Home Assistant OS (amd64 or aarch64). Start it and open its web UI to create your first HassBuddy administrator account. Its Supervisor connection works with your existing Home Assistant integrations.

Versions in this repository appear as updates for apps installed from this URL. If you already use a local HassBuddy installation, keep it running until you plan a migration. The repository installation has a different app ID and its own accounts, configuration, and schedules.

[Home Assistant app repository documentation](https://contributors.home-assistant.io/apps/guides/repository/)
