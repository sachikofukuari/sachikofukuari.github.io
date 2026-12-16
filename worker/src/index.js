import { DurableObject } from "cloudflare:workers";

const MAX_BPM = 260;
const DEFAULT_STALE_MS = 20000;
const PERSIST_INTERVAL_MS = 30000;

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a || ""));
  const bb = enc.encode(String(b || ""));
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function parseAllowedOrigins(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
  const headers = new Headers();
  if (!origin) return headers;

  if (allowed.includes("*")) {
    headers.set("Access-Control-Allow-Origin", "*");
  } else if (allowed.includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.append("Vary", "Origin");
  }
  if (headers.has("Access-Control-Allow-Origin")) {
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
  return headers;
}

function jsonResponse(body, status = 200, corsHeaders = null) {
  const headers = new Headers(corsHeaders || undefined);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}

function buildPublicSnapshot(rawLatest, staleMs) {
  if (!rawLatest || typeof rawLatest.updatedAt !== "number") {
    return {
      ok: true,
      bpm: 0,
      offline: true,
      updatedAt: 0,
      ageMs: null,
      source: "mimipulse",
      zone: null,
    };
  }

  const now = Date.now();
  const ageMs = Math.max(0, now - rawLatest.updatedAt);
  const isOffline =
    Boolean(rawLatest.offline) ||
    !(typeof rawLatest.bpm === "number" && rawLatest.bpm > 0) ||
    ageMs > staleMs;

  return {
    ok: true,
    bpm: isOffline ? 0 : Math.round(rawLatest.bpm),
    offline: isOffline,
    updatedAt: rawLatest.updatedAt,
    ageMs,
    source: "mimipulse",
    zone: isOffline ? null : rawLatest.zone || null,
  };
}

function buildWsPayload(snapshot) {
  return JSON.stringify({
    data: {
      heartRate: snapshot.offline ? 0 : snapshot.bpm,
      offline: snapshot.offline,
      updatedAt: snapshot.updatedAt,
      source: "mimipulse",
      zone: snapshot.zone,
    },
  });
}

export class PulseHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.latest = null;
    this.lastPersistMs = 0;
    this.lastPersistOffline = true;
  }

  staleMs() {
    const n = Number(this.env?.STALE_MS);
    return Number.isFinite(n) && n >= 3000 ? n : DEFAULT_STALE_MS;
  }

  async ensureLoaded() {
    if (!this.latest) {
      const saved = await this.ctx.storage.get("latest");
      if (saved && typeof saved === "object") {
        this.latest = saved;
      }
    }
    return this.latest;
  }

  async snapshot() {
    const latest = await this.ensureLoaded();
    return buildPublicSnapshot(latest, this.staleMs());
  }

  async fetch(request) {
    const url = new URL(request.url);
    const cors = resolveCorsHeaders(request, this.env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "mimipulse-relay" }, 200, cors);
    }

    if (request.method === "GET" && (url.pathname === "/hr" || url.pathname === "/api/hr")) {
      const snap = await this.snapshot();
      return jsonResponse(snap, 200, cors);
    }

    if (request.method === "GET" && (url.pathname === "/pulsoid" || url.pathname === "/ws")) {
      const upg = String(request.headers.get("Upgrade") || "").toLowerCase();
      if (upg !== "websocket") {
        return jsonResponse({ ok: false, error: "Expected WebSocket upgrade" }, 426, cors);
      }
      const pair = new globalThis.WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      const snap = await this.snapshot();
      try {
        server.send(buildWsPayload(snap));
      } catch {
        // Ignore send failure on newly opened socket
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST" && (url.pathname === "/push" || url.pathname === "/api/push")) {
      const expectedSecret = String(this.env?.PUSH_SECRET || "").trim();
      if (!expectedSecret) {
        return jsonResponse({ ok: false, error: "Relay PUSH_SECRET not configured" }, 503, cors);
      }

      const authHeader = String(request.headers.get("Authorization") || "");
      const provided = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : authHeader.startsWith("bearer ")
          ? authHeader.slice(7).trim()
          : "";

      if (!provided || !timingSafeEqualStr(provided, expectedSecret)) {
        console.error(JSON.stringify({ event: "relay_auth_rejected", path: url.pathname }));
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401, cors);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON payload" }, 400, cors);
      }
      if (!body || typeof body !== "object") {
        return jsonResponse({ ok: false, error: "JSON object required" }, 400, cors);
      }

      const rawBpm = body.bpm ?? body.heartRate ?? body.heart_rate ?? 0;
      const numericBpm = rawBpm === null ? 0 : Number(rawBpm);
      if (!Number.isFinite(numericBpm) || numericBpm < 0 || numericBpm > MAX_BPM) {
        return jsonResponse({ ok: false, error: "bpm must be a finite number between 0 and 260" }, 400, cors);
      }

      const roundedBpm = Math.round(numericBpm);
      const isOffline = Boolean(body.offline) || roundedBpm === 0;
      const updatedAt =
        typeof body.updatedAt === "number" && Number.isFinite(body.updatedAt) && body.updatedAt > 0
          ? Math.round(body.updatedAt)
          : Date.now();
      const zone =
        typeof body.zone === "string" && body.zone.trim()
          ? body.zone.trim().slice(0, 48)
          : null;

      this.latest = {
        bpm: isOffline ? 0 : roundedBpm,
        offline: isOffline,
        updatedAt,
        zone,
        simulated: Boolean(body.simulated),
      };

      const now = Date.now();
      const offlineChanged = this.lastPersistOffline !== isOffline;
      if (
        this.lastPersistMs === 0 ||
        offlineChanged ||
        now - this.lastPersistMs >= PERSIST_INTERVAL_MS
      ) {
        this.lastPersistMs = now;
        this.lastPersistOffline = isOffline;
        await this.ctx.storage.put("latest", this.latest);
      }

      const snap = buildPublicSnapshot(this.latest, this.staleMs());
      const wire = buildWsPayload(snap);
      const sockets = this.ctx.getWebSockets();
      for (const ws of sockets) {
        try {
          ws.send(wire);
        } catch {
          // Ignore broken peer sockets
        }
      }

      if (offlineChanged) {
        console.log(
          JSON.stringify({
            event: "relay_state_change",
            offline: snap.offline,
            bpm: snap.bpm,
            sockets: sockets.length,
          })
        );
      }

      return jsonResponse(snap, 200, cors);
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404, cors);
  }

  webSocketMessage(ws, message) {
    const raw = typeof message === "string" ? message.trim() : "";
    if (raw === "ping" || raw === '{"type":"ping"}') {
      try {
        ws.send("pong");
      } catch {
        // Ignore
      }
    }
  }

  webSocketClose(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      // Ignore close errors
    }
  }

  webSocketError(ws) {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // Ignore
    }
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: resolveCorsHeaders(request, env) });
    }
    const stub =
      typeof env.PULSE_HUB.getByName === "function"
        ? env.PULSE_HUB.getByName("ari-primary")
        : env.PULSE_HUB.get(env.PULSE_HUB.idFromName("ari-primary"));
    return stub.fetch(request);
  },
};
