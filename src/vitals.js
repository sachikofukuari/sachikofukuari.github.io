import { createTimeFormatter, formatLocalTimeStr } from "./utils.js";

/**
 * Live MimiPulse / Pulsoid heart-rate WebSocket monitor (with HTTP `/hr` fallback)
 * + timezone clock controller.
 */
export function createVitalsController({
  data,
  loc,
  isOpenHome,
  isPageInactive,
  resolveWorkerWs,
  resolveWorkerHttp,
}) {
  const cfg = data.vitals || {};
  const offlineMs = Number(cfg.offlineTimeoutMs) || 20000;
  const timeFormatter = createTimeFormatter(cfg.timezone || "Asia/Ho_Chi_Minh");

  const state = {
    ws: null,
    tickTimer: 0,
    pingTimer: 0,
    httpPollTimer: 0,
    httpFallbackTimer: 0,
    httpAbort: null,
    reconnectTimer: 0,
    connectTimeoutTimer: 0,
    isConnecting: false,
    hadMessageInSession: false,
    bpm: null,
    lastHeartbeatMs: 0,
    lastSessionDataMs: 0,
  };

  function isNeeded() {
    return isOpenHome() && !document.hidden && !isPageInactive();
  }

  function formatTime() {
    return formatLocalTimeStr(timeFormatter);
  }

  function isLiveNow(now = Date.now()) {
    return (
      state.lastHeartbeatMs > 0 &&
      now - state.lastHeartbeatMs <= offlineMs &&
      typeof state.bpm === "number" &&
      state.bpm > 0
    );
  }

  function updateDom() {
    const widgetEl = document.getElementById("vitals-widget");
    const bpmEl = document.getElementById("vitals-bpm");
    const subEl = document.getElementById("vitals-hr-sub");
    const timeEl = document.getElementById("vitals-time");
    if (timeEl) timeEl.textContent = formatTime();
    if (!widgetEl || !bpmEl || !subEl) return;

    const live = isLiveNow();
    widgetEl.classList.toggle("is-live", live);
    if (live) {
      bpmEl.textContent = String(state.bpm);
      const beatSec = Math.max(0.38, Math.min(1.5, 60 / state.bpm)).toFixed(2);
      widgetEl.style.setProperty("--beat-dur", `${beatSec}s`);
      subEl.textContent = loc(cfg, "liveLabel", "live");
    } else {
      bpmEl.textContent = "--";
      widgetEl.style.removeProperty("--beat-dur");
      subEl.textContent = loc(cfg, "offlineNote", "monitor not on right now");
    }
  }

  /**
   * Parse WebSocket or HTTP `/hr` payload and update live/offline state safely.
   * Rejects stale `updatedAt` timestamps older than `offlineMs`.
   */
  function applyReadingPayload(parsed) {
    if (!parsed || typeof parsed !== "object") return false;
    const now = Date.now();
    const offlineFlag = parsed?.data?.offline === true || parsed?.offline === true;
    const rawTs = parsed?.data?.updatedAt ?? parsed?.updatedAt;
    const hasValidTs = typeof rawTs === "number" && Number.isFinite(rawTs) && rawTs > 0;
    const isStale = hasValidTs && now - rawTs > offlineMs;
    const rawHr =
      parsed?.data?.heartRate ??
      parsed?.data?.heart_rate ??
      parsed?.heartRate ??
      parsed?.heart_rate ??
      parsed?.bpm;

    if (offlineFlag || isStale || rawHr === 0) {
      state.hadMessageInSession = true;
      state.lastSessionDataMs = now;
      state.bpm = null;
      state.lastHeartbeatMs = 0;
      updateDom();
      return true;
    }

    if (typeof rawHr === "number" && Number.isFinite(rawHr)) {
      const bpm = Math.round(rawHr);
      state.hadMessageInSession = true;
      state.lastSessionDataMs = now;
      if (bpm > 0 && bpm < 260) {
        state.bpm = bpm;
        state.lastHeartbeatMs = hasValidTs ? Math.min(now, rawTs) : now;
      } else {
        state.bpm = null;
        state.lastHeartbeatMs = 0;
      }
      updateDom();
      return true;
    }
    return false;
  }

  function stopPing() {
    clearInterval(state.pingTimer);
    state.pingTimer = 0;
  }

  function startPing(ws) {
    stopPing();
    const workerWs = typeof resolveWorkerWs === "function" ? resolveWorkerWs("/pulsoid") : null;
    if (!workerWs) return;
    state.pingTimer = setInterval(() => {
      if (state.ws === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send("ping");
        } catch {
          // Ignore send errors
        }
      }
    }, 25000);
  }

  function stopHttpFallback() {
    clearTimeout(state.httpFallbackTimer);
    state.httpFallbackTimer = 0;
    clearInterval(state.httpPollTimer);
    state.httpPollTimer = 0;
    if (state.httpAbort) {
      try {
        state.httpAbort.abort();
      } catch {
        // Ignore
      }
      state.httpAbort = null;
    }
  }

  async function pollHttpOnce() {
    const httpUrl = typeof resolveWorkerHttp === "function" ? resolveWorkerHttp("/hr") : null;
    if (!httpUrl || !isNeeded()) return;
    if (state.httpAbort) {
      try {
        state.httpAbort.abort();
      } catch {
        // Ignore
      }
    }
    const ctrl = new AbortController();
    state.httpAbort = ctrl;
    const timeoutId = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(httpUrl, {
        cache: "no-store",
        signal: ctrl.signal,
      });
      if (!res.ok) return;
      const json = await res.json();
      if (isNeeded()) applyReadingPayload(json);
    } catch {
      // Ignore network/abort failures cleanly
    } finally {
      clearTimeout(timeoutId);
      if (state.httpAbort === ctrl) state.httpAbort = null;
    }
  }

  function startHttpFallback() {
    const httpUrl = typeof resolveWorkerHttp === "function" ? resolveWorkerHttp("/hr") : null;
    if (!httpUrl || !isNeeded() || state.httpPollTimer) return;
    pollHttpOnce();
    state.httpPollTimer = setInterval(() => {
      if (!isNeeded()) {
        stopHttpFallback();
        return;
      }
      pollHttpOnce();
    }, 6000);
  }

  function closeSocket() {
    stopPing();
    clearTimeout(state.httpFallbackTimer);
    state.httpFallbackTimer = 0;
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = 0;
    clearTimeout(state.connectTimeoutTimer);
    state.connectTimeoutTimer = 0;
    state.isConnecting = false;
    if (state.ws) {
      const sock = state.ws;
      state.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      try {
        sock.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  function scheduleReconnect(delayMs = 4000) {
    if (state.reconnectTimer || !isNeeded()) return;
    state.reconnectTimer = setTimeout(() => {
      state.reconnectTimer = 0;
      connectSocket();
    }, delayMs);
  }

  function connectSocket(force = false) {
    const workerWs = typeof resolveWorkerWs === "function" ? resolveWorkerWs("/pulsoid") : null;
    const wsUrl = workerWs || cfg.pulsoidWsUrl;
    if (!isNeeded()) return;
    if (!wsUrl) {
      startHttpFallback();
      return;
    }
    if (state.isConnecting && !force) return;
    if (
      !force &&
      state.ws &&
      (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    closeSocket();
    state.isConnecting = true;
    state.hadMessageInSession = false;
    state.lastSessionDataMs = Date.now();

    if (typeof resolveWorkerHttp === "function" && resolveWorkerHttp("/hr")) {
      state.httpFallbackTimer = setTimeout(() => {
        state.httpFallbackTimer = 0;
        if (!state.hadMessageInSession && isNeeded()) {
          startHttpFallback();
        }
      }, 5000);
    }

    let ws;
    try {
      ws = new WebSocket(wsUrl);
      state.ws = ws;
    } catch {
      state.isConnecting = false;
      updateDom();
      startHttpFallback();
      scheduleReconnect(4500);
      return;
    }

    state.connectTimeoutTimer = setTimeout(() => {
      if (state.ws === ws && ws.readyState !== WebSocket.OPEN) {
        closeSocket();
        updateDom();
        startHttpFallback();
        scheduleReconnect(3500);
      }
    }, 10000);

    ws.onopen = () => {
      if (state.ws !== ws) return;
      clearTimeout(state.connectTimeoutTimer);
      state.connectTimeoutTimer = 0;
      state.isConnecting = false;
      state.lastSessionDataMs = Date.now();
      startPing(ws);
    };

    ws.onmessage = (event) => {
      if (state.ws !== ws) return;
      const raw = String(event.data || "").trim();
      if (!raw || raw === "pong") return;
      try {
        const parsed = JSON.parse(raw);
        if (applyReadingPayload(parsed)) {
          stopHttpFallback();
        }
      } catch {
        // Ignore malformed WebSocket payloads
      }
    };

    ws.onclose = () => {
      if (state.ws !== ws) return;
      stopPing();
      state.ws = null;
      state.isConnecting = false;
      clearTimeout(state.connectTimeoutTimer);
      state.connectTimeoutTimer = 0;
      if (!isLiveNow()) {
        updateDom();
      }
      startHttpFallback();
      scheduleReconnect(4000);
    };

    ws.onerror = () => {
      if (state.ws !== ws) return;
      try {
        ws.close();
      } catch {
        // Ignore
      }
    };
  }

  function syncLifecycle() {
    if (!isNeeded()) {
      clearInterval(state.tickTimer);
      state.tickTimer = 0;
      stopHttpFallback();
      closeSocket();
      return;
    }

    updateDom();
    if (!state.tickTimer) {
      state.tickTimer = setInterval(() => {
        if (!isNeeded()) {
          syncLifecycle();
          return;
        }
        const now = Date.now();
        if (state.lastHeartbeatMs > 0 && now - state.lastHeartbeatMs > offlineMs) {
          state.bpm = null;
          state.lastHeartbeatMs = 0;
        }
        const staleLimit = state.hadMessageInSession ? 45000 : 180000;
        if (
          state.ws &&
          state.ws.readyState === WebSocket.OPEN &&
          !state.isConnecting &&
          !state.reconnectTimer &&
          now - state.lastSessionDataMs > staleLimit
        ) {
          connectSocket(true);
        }
        updateDom();
      }, 1000);
    }
    connectSocket();
  }

  return {
    cfg,
    state,
    formatTime,
    isLiveNow,
    updateDom,
    syncLifecycle,
    applyReadingPayload,
  };
}
