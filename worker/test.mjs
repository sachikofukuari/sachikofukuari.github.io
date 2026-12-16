import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

// Transform Worker ES module into CommonJS-like evaluation with mocked `cloudflare:workers`
const srcPath = path.resolve(import.meta.dirname, "src/index.js");
const rawSrc = fs.readFileSync(srcPath, "utf8");
const adaptedSrc =
  "class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }\n" +
  rawSrc
    .replace('import { DurableObject } from "cloudflare:workers";', "")
    .replace(/export class PulseHub extends DurableObject/, "class PulseHub extends DurableObject")
    .replace(/export default \{/, "const workerDefault = {") +
  "\nmodule.exports = { PulseHub, workerDefault };";

class MockWebSocket {
  constructor() {
    this.sent = [];
    this.closed = false;
    this.peer = null;
  }
  send(msg) {
    if (!this.closed) this.sent.push(msg);
  }
  close(code = 1000, reason = "") {
    this.closed = true;
    this.closeInfo = { code, reason };
  }
}

class MockWebSocketPair {
  constructor() {
    const a = new MockWebSocket();
    const b = new MockWebSocket();
    a.peer = b;
    b.peer = a;
    this[0] = a;
    this[1] = b;
  }
}

// Node's Response doesn't accept status 101 directly in undici, so wrap Response for DO 101 tests
const NativeResponse = globalThis.Response;
class MockResponse {
  constructor(body, init = {}) {
    if (init.status === 101) {
      this.status = 101;
      this.webSocket = init.webSocket;
      this.headers = new Headers(init.headers || {});
      return;
    }
    return new NativeResponse(body, init);
  }
}

const storageMap = new Map();
const acceptedSockets = [];
const mockCtx = {
  storage: {
    async get(k) { return storageMap.get(k); },
    async put(k, v) { storageMap.set(k, v); },
  },
  acceptWebSocket(ws) {
    acceptedSockets.push(ws);
  },
  getWebSockets() {
    return acceptedSockets.filter((w) => !w.closed);
  },
};

const env = {
  PUSH_SECRET: "super-secret-relay-token",
  ALLOWED_ORIGINS: "https://sachikofukuari.github.io,http://127.0.0.1:8780",
  STALE_MS: "20000",
};

const moduleObj = { exports: {} };
const sandbox = {
  module: moduleObj,
  exports: moduleObj.exports,
  WebSocketPair: MockWebSocketPair,
  Response: MockResponse,
  Headers,
  URL,
  TextEncoder,
  Date,
  Math,
  Number,
  Boolean,
  JSON,
  console,
};

vm.runInNewContext(adaptedSrc, sandbox);
const { PulseHub, workerDefault } = moduleObj.exports;

const hub = new PulseHub(mockCtx, env);
const hubEnv = {
  ...env,
  PULSE_HUB: {
    idFromName(name) {
      assert.equal(name, "ari-primary");
      return "ari-primary-id";
    },
    get() {
      return hub;
    },
  },
};

async function req(url, init = {}) {
  return workerDefault.fetch(new Request(url, init), hubEnv);
}

// 1. Health check
{
  const res = await req("https://relay.example.workers.dev/health");
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.service, "mimipulse-relay");
}

// 2. Push rejects missing/bad auth with 401
{
  const r1 = await req("https://relay.example.workers.dev/push", {
    method: "POST",
    body: JSON.stringify({ bpm: 75 }),
  });
  assert.equal(r1.status, 401);

  const r2 = await req("https://relay.example.workers.dev/push", {
    method: "POST",
    headers: { Authorization: "Bearer wrong-token" },
    body: JSON.stringify({ bpm: 75 }),
  });
  assert.equal(r2.status, 401);
}

// 3. Open WebSocket & verify initial offline payload + ping/pong
let serverWs;
{
  const res = await req("https://relay.example.workers.dev/pulsoid", {
    headers: { Upgrade: "websocket" },
  });
  assert.equal(res.status, 101);
  assert.equal(acceptedSockets.length, 1);
  serverWs = acceptedSockets[0];
  assert.equal(serverWs.sent.length, 1);
  const initMsg = JSON.parse(serverWs.sent[0]);
  assert.equal(initMsg.data.offline, true);
  assert.equal(initMsg.data.heartRate, 0);

  hub.webSocketMessage(serverWs, "ping");
  assert.equal(serverWs.sent[serverWs.sent.length - 1], "pong");
}

// 4. Valid POST /push broadcasts live BPM and updates GET /hr + CORS headers
{
  const now = Date.now();
  const pushRes = await req("https://relay.example.workers.dev/push", {
    method: "POST",
    headers: {
      Authorization: "Bearer super-secret-relay-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ bpm: 84, offline: false, zone: "Light", updatedAt: now }),
  });
  assert.equal(pushRes.status, 200);
  const pushed = await pushRes.json();
  assert.equal(pushed.bpm, 84);
  assert.equal(pushed.offline, false);
  assert.equal(pushed.zone, "Light");

  const wsMsg = JSON.parse(serverWs.sent[serverWs.sent.length - 1]);
  assert.equal(wsMsg.data.heartRate, 84);
  assert.equal(wsMsg.data.offline, false);
  assert.equal(wsMsg.data.zone, "Light");

  const hrRes = await req("https://relay.example.workers.dev/hr", {
    headers: { Origin: "https://sachikofukuari.github.io" },
  });
  assert.equal(hrRes.status, 200);
  assert.equal(hrRes.headers.get("Access-Control-Allow-Origin"), "https://sachikofukuari.github.io");
  const hrJson = await hrRes.json();
  assert.equal(hrJson.bpm, 84);
  assert.equal(hrJson.offline, false);
}

// 5. Stale reading past STALE_MS automatically reports offline
{
  const staleTime = Date.now() - 35000;
  await req("https://relay.example.workers.dev/push", {
    method: "POST",
    headers: {
      Authorization: "Bearer super-secret-relay-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ bpm: 91, offline: false, updatedAt: staleTime }),
  });
  const hrRes = await req("https://relay.example.workers.dev/hr");
  const hrJson = await hrRes.json();
  assert.equal(hrJson.offline, true);
  assert.equal(hrJson.bpm, 0);
}

// 6. Explicit offline push clears BPM and broadcasts offline: true
{
  const res = await req("https://relay.example.workers.dev/api/push", {
    method: "POST",
    headers: {
      Authorization: "Bearer super-secret-relay-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ bpm: 0, offline: true }),
  });
  assert.equal(res.status, 200);
  const wsMsg = JSON.parse(serverWs.sent[serverWs.sent.length - 1]);
  assert.equal(wsMsg.data.offline, true);
  assert.equal(wsMsg.data.heartRate, 0);
}

console.log("ALL WORKER TESTS PASSED (6/6)");
