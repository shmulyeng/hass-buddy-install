FROM cloudflare/cloudflared:2026.12.2@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 AS connector
FROM alpine:3.23
RUN apk add --no-cache ca-certificates jq
COPY --from=connector /usr/local/bin/cloudflared /usr/local/bin/cloudflared
CMD ["sh","-ec","TUNNEL_TOKEN=$(jq -er '.token | select(length>0)' /data/options.json); export TUNNEL_TOKEN; exec cloudflared tunnel --no-autoupdate run"]
