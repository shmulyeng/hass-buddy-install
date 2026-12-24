# HassBuddy Tunnel

Use this optional app to connect a dedicated Cloudflare HTTPS hostname to HassBuddy.

1. Install and start **HassBuddy** from the same app repository. Configure its `public_origin` and `setup_code` for the hostname you intend to use.
2. In Cloudflare, create a Tunnel and a **Published application** route for that hostname. Set the service URL to `http://1bba811c-hassbuddy:4173`. This is the HassBuddy app's private network address when it is installed from `https://github.com/shmulyeng/hass-buddy-install`. For a local HassBuddy app installation, use `http://local-hassbuddy:4173`.
3. Preserve the public Host header. If a Host header override is needed, use the same hostname configured in `public_origin`. Port 4173 can stay unpublished on the Home Assistant host.
4. In **HassBuddy Tunnel → Configuration**, enter the Cloudflare tunnel token. Save, start the connector, and verify your HTTPS hostname in a browser.
5. Bypass caching for the HassBuddy hostname. For public APK downloads and guest links to work without a separate Cloudflare login, leave Cloudflare Access disabled for that hostname.

[Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/#publish-an-application)
