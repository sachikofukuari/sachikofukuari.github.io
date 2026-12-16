# MimiPulse Live Relay (Cloudflare Worker + Durable Object)

Free-plan compatible Cloudflare Worker using a SQLite-backed Durable Object (`PulseHub`) with WebSocket Hibernation to stream live heart-rate updates from **MimiPulse** to `https://sachikofukuari.github.io/`.

- **Live Endpoint**: `https://mimipulse-relay.imariuwu.workers.dev`
- **Config**: [wrangler.jsonc](wrangler.jsonc) (`compatibility_date = "2026-12-14"`, Workers Logs + Traces enabled)

## Manual Redeploy via Wrangler (Optional)

```sh
cd worker
npx wrangler login
npx wrangler secret put PUSH_SECRET
npx wrangler deploy
```

1. Ensure `backend.workerUrl` in `/data.js` points to `https://mimipulse-relay.imariuwu.workers.dev`.
2. In **MimiPulse → Settings → Live Website Relay (Cloudflare Worker)**, verify Enable is checked, Worker URL is `https://mimipulse-relay.imariuwu.workers.dev`, and hit **Send Test Pulse**.
