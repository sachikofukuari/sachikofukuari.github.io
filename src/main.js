import "../data.js";

import { createLotusScene } from "./lotus-scene.js";
import { createPetalCursor } from "./petal-cursor.js";
import { createGreetingController } from "./greeting.js";
import { FLAG_EN_SVG, FLAG_VN_SVG } from "./flags.js";
import {
  buildDiscordCdnUrl,
  createLocaleHelpers,
  esc,
  isTouchDevice as detectTouchDevice,
  normalizeTab,
  safeUrl,
} from "./utils.js";

const DATA = window.PORTFOLIO_DATA || {};

const htmlEl = document.documentElement;
const bodyEl = document.body;

// CSP-safe non-blocking Google Fonts activation (avoids inline onload handlers)
const gfontLink = document.getElementById("gfonts-css");
if (gfontLink && gfontLink.media !== "all") {
  const promoteFonts = () => {
    if (gfontLink.media !== "all") gfontLink.media = "all";
  };
  gfontLink.addEventListener("load", promoteFonts, { once: true });
  if (gfontLink.sheet) promoteFonts();
  setTimeout(promoteFonts, 1200);
}

const introStage = document.getElementById("intro-stage");
const introTrigger = document.getElementById("intro-bloom-trigger");
const introGreeting = document.getElementById("intro-greeting");
const introCueEl = document.getElementById("intro-cue");
const btnBackIntro = document.getElementById("btn-back-intro");
const reducedMotionMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
const portfolioShell = document.getElementById("portfolio-shell");
const portfolioScroll = document.getElementById("portfolio-scroll");
const portfolioMain = document.getElementById("portfolio-view");
const bottomNav = document.getElementById("bottom-nav");
const navButtons = Array.from(document.querySelectorAll(".bottom-nav-btn[data-tab]"));

const btnLangToggle = document.getElementById("btn-lang-toggle");
const btnMotionToggle = document.getElementById("btn-motion-toggle");
const navLabelEls = Array.from(document.querySelectorAll("[data-nav-label]"));
const miniPlayerOpenHome = document.getElementById("mini-player-open-home");
const miniPlayerClose = document.getElementById("mini-player-close");

const itemDialog = document.getElementById("item-dialog");
const dialogEyebrow = document.getElementById("dialog-eyebrow");
const dialogBody = document.getElementById("dialog-body");
const dialogClose = document.getElementById("dialog-close");
const srLive = document.getElementById("sr-live");

let currentLang = (() => {
  try {
    return localStorage.getItem("portfolio-lang") === "vi" ? "vi" : "en";
  } catch {
    return "en";
  }
})();

let motionPaused = false;
const initialHashTab = normalizeTab(window.location.hash.replace(/^#/, ""));
let activeTab = initialHashTab || "home";
let activeUseFilter = "Software";
let activeWorkFilter = "All";
let stage = "intro";
let liveDiscordAvatarUrl = null;
let lastAvatarFetchMs = 0;

const { uiStr, loc } = createLocaleHelpers(DATA, () => currentLang);
const profileCfg = DATA.profile || {};
const WORKER_URL = String(DATA.backend?.workerUrl || "").trim().replace(/\/+$/, "");

function resolveWorkerHttp(path) {
  return WORKER_URL ? `${WORKER_URL}${path}` : null;
}

function resolveWorkerWs(path) {
  if (!WORKER_URL) return null;
  return `${WORKER_URL.replace(/^http/i, "ws")}${path}`;
}

function resolveAvatarSrc() {
  return liveDiscordAvatarUrl || profileCfg.avatarFallback || null;
}

let innerInst = null;
let innerPromise = null;
let waveFxInst = null;
let waveFxPromise = null;
let prewarmStarted = false;

function loadWaveFx() {
  if (waveFxInst) return Promise.resolve(waveFxInst);
  if (!waveFxPromise) {
    waveFxPromise = import("./wave-fx.js").then(({ createWaveFx }) => {
      const inst = createWaveFx(document.getElementById("wave-fx-canvas"), {
        paused: motionPaused,
      });
      inst.setPaused(motionPaused);
      waveFxInst = inst;
      return inst;
    });
  }
  return waveFxPromise;
}

function loadInnerRuntime() {
  if (innerInst) return Promise.resolve(innerInst);
  if (!innerPromise) {
    innerPromise = import("./inner-bundle.js").then((mod) => {
      const uiFx = mod.createUiFx({
        bottomNav,
        liquidPill: document.getElementById("nav-liquid-pill"),
        scrollContainer: portfolioScroll,
        reducedMotionMQ,
        isPaused: () => motionPaused,
      });
      const musicCtrl = mod.createMusicController({
        data: DATA,
        loc,
        uiStr,
        isOpenStage: () => stage === "open",
        isOpenHome: () => stage === "open" && activeTab === "home",
        isPageInactive: () => bodyEl.dataset.pageInactive === "true",
      });
      const vitalsCtrl = mod.createVitalsController({
        data: DATA,
        loc,
        isOpenHome: () => stage === "open" && activeTab === "home",
        isPageInactive: () => bodyEl.dataset.pageInactive === "true",
        resolveWorkerWs,
        resolveWorkerHttp,
      });
      const dialogCtrl = mod.createDialogController({
        itemDialog,
        dialogEyebrow,
        dialogBody,
        dialogClose,
        uiStr,
        onNavigate: (tab) => navigateTo(tab),
      });

      innerInst = { ...mod, uiFx, musicCtrl, vitalsCtrl, dialogCtrl };
      musicCtrl.syncMiniPlayerDom();
      return innerInst;
    });
  }
  return innerPromise;
}

function applyLiveAvatarToDom(url) {
  const validated = safeUrl(url);
  if (!validated || validated === "#" || validated === liveDiscordAvatarUrl) return;
  liveDiscordAvatarUrl = validated;
  document.querySelectorAll("[data-avatar-slot]").forEach((slot) => {
    const existingImg = slot.querySelector("img[data-live-avatar='true']");
    if (existingImg) {
      if (existingImg.getAttribute("src") !== validated) {
        existingImg.setAttribute("src", validated);
      }
    } else {
      const alt = DATA.profile?.name || "Profile avatar";
      slot.innerHTML = `<img src="${esc(validated)}" alt="${esc(alt)}" crossorigin="anonymous" data-fallback="true" data-kind="avatar" data-live-avatar="true">`;
      innerInst?.attachImageFallbacks(slot);
    }
  });
}

async function syncDiscordAvatar(force = false) {
  const rawId = String(DATA.profile?.discordUserId || "").trim();
  if (!/^\d{17,20}$/.test(rawId)) return;
  const now = Date.now();
  if (!force && now - lastAvatarFetchMs < 60000) return;
  lastAvatarFetchMs = now;

  // Only probe `/discord-avatar/:id` on the Worker when explicitly opted in (prevents spurious 404s)
  const workerAvatarEndpoint =
    DATA.backend?.avatarProxy === true ? resolveWorkerHttp(`/discord-avatar/${rawId}`) : null;
  if (workerAvatarEndpoint) {
    try {
      const res = await fetch(workerAvatarEndpoint, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        const avatarHash = json?.avatar ?? json?.data?.avatar;
        const directUrl = json?.avatarUrl || (avatarHash !== undefined ? buildDiscordCdnUrl(rawId, avatarHash) : null);
        if (directUrl) {
          applyLiveAvatarToDom(directUrl);
          return;
        }
      }
    } catch {
      // Fall back to static proxy endpoints below
    }
  }

  for (const [url, pick] of [
    [`https://japi.rest/discord/v1/user/${rawId}`, (j) => j?.data?.avatar],
    [`https://api.lanyard.rest/v1/users/${rawId}`, (j) => j?.data?.discord_user?.avatar],
  ]) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        const avatarHash = pick(await res.json());
        if (avatarHash !== undefined) {
          applyLiveAvatarToDom(buildDiscordCdnUrl(rawId, avatarHash));
          return;
        }
      }
    } catch {
      // Keep fallback avatar silently when offline or unreachable
    }
  }
}

const lotusScene = createLotusScene(document.getElementById("lotus-canvas"), {
  skyCanvas: document.getElementById("sky-canvas"),
  initialOpen: false,
  paused: motionPaused,
});

const petalCursor = createPetalCursor(document.getElementById("petal-cursor-canvas"), {
  paused: motionPaused,
  isOuterStage: () => stage === "intro",
});

const greetingCtrl = createGreetingController({
  introGreeting,
  introCue: introCueEl,
  reducedMotionMQ,
  isPaused: () => motionPaused,
  isIntroStage: () => stage === "intro",
  isPageInactive: () => bodyEl.dataset.pageInactive === "true",
});

function warmDeferredAssets() {
  if (prewarmStarted) return;
  prewarmStarted = true;

  loadWaveFx()
    .then((fx) => fx.warm())
    .catch(() => {});
  loadInnerRuntime()
    .then((inner) => inner.warmSnapshotAssets?.())
    .catch(() => {});
  syncDiscordAvatar(true);

  const bannerPreloadUrl = profileCfg.bannerWebp || profileCfg.banner;
  if (bannerPreloadUrl) {
    const img = new Image();
    img.src = bannerPreloadUrl;
    img.decode?.().catch(() => {});
  }
}

function schedulePrewarm() {
  if (initialHashTab) {
    loadWaveFx().then((fx) => fx.warm()).catch(() => {});
    loadInnerRuntime().catch(() => {});
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if ("requestIdleCallback" in window) {
        requestIdleCallback(warmDeferredAssets, { timeout: 1400 });
      } else {
        setTimeout(warmDeferredAssets, 700);
      }
    });
  });
}

const isTouchDevice = detectTouchDevice();
const appInitMs = performance.now();

function setPageInactive(inactive) {
  if (inactive) {
    bodyEl.dataset.pageInactive = "true";
    greetingCtrl.resetImmediate();
  } else if (!document.hidden) {
    delete bodyEl.dataset.pageInactive;
  }
  innerInst?.vitalsCtrl.syncLifecycle();
  innerInst?.musicCtrl.syncPolling();
}

document.addEventListener("visibilitychange", () => {
  setPageInactive(document.hidden);
  if (!document.hidden) syncDiscordAvatar(false);
});
document.addEventListener("prerenderingchange", () => setPageInactive(document.hidden));
window.addEventListener("blur", () => {
  if (!isTouchDevice && performance.now() - appInitMs >= 1500) {
    setPageInactive(true);
  }
});
window.addEventListener("focus", () => setPageInactive(false));
window.addEventListener("pagehide", () => setPageInactive(true));
window.addEventListener("pageshow", () => setPageInactive(false));

greetingCtrl.initInitialMaskAndEvents(DATA.intro, loc, () => {
  if (bodyEl.dataset.pageInactive === "true" && !document.hidden) {
    delete bodyEl.dataset.pageInactive;
  }
});

let bloomCardTimer = 0;
let bloomCleanupTimer = 0;

function clearBloomEntering() {
  clearTimeout(bloomCleanupTimer);
  bloomCleanupTimer = 0;
  portfolioMain?.querySelector(".portfolio-view-inner.is-bloom-entering")?.classList.remove("is-bloom-entering");
}

const NAV_REJECT_MS = 850;
let navRejectUntil = 0;
let navUnlockTimer = 0;

function isNavLocked() {
  if (reducedMotionMQ.matches || motionPaused) return false;
  return performance.now() < navRejectUntil;
}

function clearNavLock() {
  clearTimeout(navUnlockTimer);
  navUnlockTimer = 0;
  navRejectUntil = 0;
  if (bottomNav) {
    bottomNav.classList.remove("is-nav-locked");
    bottomNav.removeAttribute("aria-busy");
  }
  portfolioMain?.querySelector(".filter-pills")?.classList.remove("is-nav-locked");
}

function lockNavSwitching(durationMs = NAV_REJECT_MS) {
  if (reducedMotionMQ.matches || motionPaused) {
    clearNavLock();
    return;
  }
  const waitMs = Math.max(80, durationMs);
  navRejectUntil = Math.max(navRejectUntil, performance.now() + waitMs);
  if (bottomNav) {
    bottomNav.classList.add("is-nav-locked");
    bottomNav.setAttribute("aria-busy", "true");
  }
  portfolioMain?.querySelector(".filter-pills")?.classList.add("is-nav-locked");
  clearTimeout(navUnlockTimer);
  const remaining = Math.max(0, navRejectUntil - performance.now());
  navUnlockTimer = setTimeout(clearNavLock, remaining);
}

function syncMotionUi() {
  htmlEl.dataset.motion = motionPaused ? "paused" : "running";
  if (btnMotionToggle) {
    const label = motionPaused ? uiStr("playMotion") : uiStr("pauseMotion");
    btnMotionToggle.setAttribute("aria-label", label);
    btnMotionToggle.setAttribute("title", label);
  }
  lotusScene?.setPaused(motionPaused);
  petalCursor?.setPaused(motionPaused);
  waveFxInst?.setPaused(motionPaused);
  if (motionPaused) {
    clearTimeout(bloomCardTimer);
    bloomCardTimer = 0;
    clearBloomEntering();
    clearNavLock();
    cardWarpCtrl?.cleanup();
    greetingCtrl.resetMotion();
    innerInst?.uiFx.clearInteractiveHighlights();
  }
}

reducedMotionMQ.addEventListener("change", () => {
  if (reducedMotionMQ.matches) {
    clearTimeout(bloomCardTimer);
    bloomCardTimer = 0;
    clearBloomEntering();
    clearNavLock();
    cardWarpCtrl?.cleanup();
  }
});

function applyLanguageUi(rerenderOpen = false, { skipOpenRerender = false } = {}) {
  htmlEl.lang = currentLang;
  try {
    localStorage.setItem("portfolio-lang", currentLang);
  } catch {
    // Ignore storage failures
  }

  if (btnLangToggle) {
    btnLangToggle.innerHTML = currentLang === "en" ? FLAG_VN_SVG : FLAG_EN_SVG;
    const tip = uiStr("switchLangLabel");
    btnLangToggle.setAttribute("aria-label", tip);
    btnLangToggle.setAttribute("title", tip);
  }

  if (btnBackIntro) {
    const backLabel = uiStr("backToIntro");
    btnBackIntro.setAttribute("aria-label", backLabel);
    btnBackIntro.setAttribute("title", backLabel);
  }

  const navKeys = { home: "navHome", tools: "navTools", works: "navWorks", contact: "navContact" };
  navLabelEls.forEach((el) => {
    const key = navKeys[el.dataset.navLabel];
    if (key) el.textContent = uiStr(key);
  });

  if (dialogClose) dialogClose.setAttribute("aria-label", uiStr("closeDetails"));
  if (miniPlayerOpenHome) miniPlayerOpenHome.setAttribute("title", uiStr("jumpToHomePlayer"));
  if (miniPlayerClose) miniPlayerClose.setAttribute("aria-label", uiStr("stopMiniPlayer"));

  const greet = loc(DATA.intro, "greeting", "Hello, im Ari");
  if (introGreeting) {
    greetingCtrl.buildChars(greetingCtrl.getLines(DATA.intro, loc));
    if (rerenderOpen) {
      document.fonts?.load?.('700 48px "1FTV VIP Alpha Brights"', greet).catch(() => {});
      if (stage === "intro") {
        greetingCtrl.playWriteAnimation();
      } else {
        greetingCtrl.clearWriteMasks();
        requestAnimationFrame(greetingCtrl.measureChars);
      }
    }
  }
  if (introCueEl) introCueEl.textContent = loc(DATA.intro, "cue", "scroll or click");
  if (introTrigger) {
    const ariaAction = loc(DATA.intro, "lotusAriaLabel", "Bloom lotus to enter portfolio");
    introTrigger.setAttribute("aria-label", greet ? `${greet} — ${ariaAction}` : ariaAction);
  }

  syncMotionUi();
  innerInst?.musicCtrl.syncMiniPlayerDom();
  if (rerenderOpen && stage === "open" && !skipOpenRerender) {
    renderActiveView({ immediateFilterPill: true });
    requestAnimationFrame(() => innerInst?.uiFx.syncNavPill(false));
  } else {
    innerInst?.vitalsCtrl.updateDom();
    requestAnimationFrame(() => innerInst?.uiFx.syncNavPill(stage !== "open"));
  }
}

function stripDuplicateIds(root) {
  if (!root) return;
  if (root.hasAttribute?.("id")) root.removeAttribute("id");
  root.querySelectorAll?.("[id]").forEach((el) => el.removeAttribute("id"));
}

function measureRestingBox(el) {
  if (!el || !el.isConnected) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 8 || rect.height <= 8) return null;
  let { left, top, width, height } = rect;
  const style = getComputedStyle(el);
  if (!el.classList.contains("sakura-deco") && style.transform && style.transform !== "none") {
    const m = new DOMMatrix(style.transform);
    if (Math.abs(m.a) > 0.01 && Math.abs(m.d) > 0.01) {
      const cx = left + width * 0.5 - m.e;
      const cy = top + height * 0.5 - m.f;
      width /= m.a;
      height /= m.d;
      left = cx - width * 0.5;
      top = cy - height * 0.5;
    }
  }
  const radRaw = parseFloat(style.borderTopLeftRadius);
  const radius = Number.isFinite(radRaw) && radRaw > 0 ? radRaw : 18;
  return { left, top, width, height, radius };
}

function getActiveCardElements(scope = portfolioMain, tab = activeTab) {
  if (!scope) return [];
  if (tab === "home") return Array.from(scope.querySelectorAll(".hero-card, .widget-card"));
  if (tab === "contact") return Array.from(scope.querySelectorAll(".glass-panel, .link-row-card"));
  return Array.from(scope.querySelectorAll(".use-card, .work-card"));
}

function getDomWarpTargets(scope, { tab = activeTab, gridOnly = false } = {}) {
  if (!scope) return [];
  if (gridOnly) return Array.from(scope.querySelectorAll(".use-card, .work-card"));
  if (tab === "home") return Array.from(scope.querySelectorAll(".hero-card, .sakura-deco, .widget-card"));
  if (tab === "contact") return Array.from(scope.querySelectorAll(".section-head-centered, .glass-panel, .link-row-card"));
  return Array.from(scope.querySelectorAll(".section-head-centered, .filter-pills, .use-card, .work-card"));
}

function getSdfWarpTargets(scope, { tab = activeTab, gridOnly = false } = {}) {
  if (!scope) return [];
  if (gridOnly) return Array.from(scope.querySelectorAll(".use-card, .work-card"));
  if (tab === "home") return Array.from(scope.querySelectorAll(".hero-card, .widget-card"));
  if (tab === "contact") return Array.from(scope.querySelectorAll(".section-head-centered, .glass-panel, .link-row-card"));
  return Array.from(scope.querySelectorAll(".section-head-centered, .filter-pills, .use-card, .work-card"));
}

function measureWarpRadius(el, box) {
  if (!box) return 18;
  if (el?.classList?.contains("section-head-centered") || el?.classList?.contains("filter-pills")) {
    return 0;
  }
  return box.radius ?? 18;
}

function resetTargetWarpStyles(el, opacityOnly = false) {
  if (!el || !el.style) return;
  el.style.visibility = "";
  el.style.opacity = "";
  el.style.clipPath = "";
  el.style.maskImage = "";
  el.style.webkitMaskImage = "";
  el.style.maskClip = "";
  el.style.webkitMaskClip = "";
  el.style.maskOrigin = "";
  el.style.webkitMaskOrigin = "";
  el.style.maskPosition = "";
  el.style.webkitMaskPosition = "";
  el.style.maskSize = "";
  el.style.webkitMaskSize = "";
  el.style.maskRepeat = "";
  el.style.webkitMaskRepeat = "";
  if (!opacityOnly) el.style.transform = "";
  el.style.pointerEvents = "";
  el.classList.remove("is-warping-card");
}

function getUnionBounds(boxes) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (!b || b.width <= 8 || b.height <= 8) continue;
    minX = Math.min(minX, b.left);
    minY = Math.min(minY, b.top);
    maxX = Math.max(maxX, b.left + b.width);
    maxY = Math.max(maxY, b.top + b.height);
  }
  if (!Number.isFinite(minX)) return null;
  return { left: minX, top: minY, width: Math.max(40, maxX - minX), height: Math.max(40, maxY - minY) };
}

function evalCardDistances(box, scrollDy, originX, originY, effSpine, sqX) {
  const left = box.left;
  const top = box.top - scrollDy;
  const right = left + box.width;
  const bottom = top + box.height;
  const cx = left + box.width * 0.5;
  const cy = top + box.height * 0.5;
  const nearX = Math.max(left, Math.min(originX, right));
  const nearY = Math.max(top, Math.min(originY, bottom));
  const minDx = Math.max(0, Math.abs(nearX - originX) - effSpine) * sqX;
  const minD = Math.hypot(minDx, nearY - originY);
  const maxAxX = Math.max(Math.abs(originX - left), Math.abs(originX - right));
  const farDx = Math.max(0, maxAxX - effSpine) * sqX;
  const farY = Math.max(Math.abs(originY - top), Math.abs(originY - bottom));
  return { cx, cy, minD, maxCornerD: Math.hypot(farDx, farY) };
}

/**
 * Clusters layout items into horizontal rows ordered strictly bottom-to-top
 * (row 0 = lowest visible row on screen). `.sakura-deco` accents inherit the
 * sibling `.hero-card` row so they never float in before the hero card itself.
 */
function assignBottomUpRows(items, getBox, getEl = null) {
  if (!items || items.length === 0) return { rowCount: 0 };
  const viewH = Math.max(1, window.innerHeight);
  const visible = [];
  const offscreen = [];
  const sakura = [];
  let heroItem = null;

  for (const item of items) {
    const el = getEl ? getEl(item) : item?.el;
    if (el?.classList?.contains("sakura-deco")) {
      sakura.push(item);
      continue;
    }
    if (el?.classList?.contains("hero-card")) heroItem = item;
    const box = getBox(item);
    if (!box) {
      offscreen.push(item);
      continue;
    }
    if (box.top < viewH + 40 && box.top + box.height > -40) {
      visible.push({ item, cy: box.top + box.height * 0.5 });
    } else {
      offscreen.push(item);
    }
  }

  for (const item of offscreen) item.rowIndex = 0;

  let rowCount = 0;
  if (visible.length > 0) {
    visible.sort((a, b) => b.cy - a.cy);
    let anchorCy = visible[0].cy;
    for (const entry of visible) {
      if (Math.abs(entry.cy - anchorCy) > 48) {
        rowCount++;
        anchorCy = entry.cy;
      }
      entry.item.rowIndex = rowCount;
    }
    rowCount++;
  }

  for (const item of sakura) {
    item.rowIndex = heroItem && Number.isFinite(heroItem.rowIndex)
      ? heroItem.rowIndex
      : Math.max(0, rowCount - 1);
  }
  return { rowCount: Math.max(rowCount, 1) };
}

/**
 * Real WebGL2 Optical Lens Warp Controller (ported from `uxpilot-effect`):
 * - Captures leaving & arriving card subtrees into offscreen Canvas2D textures.
 * - Physically warps, splits RGB channels, and blurs pixels along the traveling wave crest.
 * - Hands off cleanly to live 80%-frosted DOM cards with zero brightness dip or blur pop,
 *   falling back to compositor opacity+transform crossfade if snapshots are unavailable.
 */
const cardWarpCtrl = (() => {
  let active = null;
  let warpSeq = 0;

  function unwrapOutgoingDom(cur) {
    cur.outgoingRoot?.remove();
    cur.outgoingRoot = null;
    if (cur.gridStage && cur.incomingGrid && cur.gridStage.parentNode) {
      cur.gridStage.parentNode.replaceChild(cur.incomingGrid, cur.gridStage);
      cur.gridStage = null;
    }
  }

  function cleanup() {
    lotusScene?.setCardTransitionActive?.(false);
    if (!active) return;
    const cur = active;
    active = null;
    cur.cancelled = true;
    if (cur.revealRaf) {
      cancelAnimationFrame(cur.revealRaf);
      cur.revealRaf = 0;
    }
    if (cur.fallbackRaf) {
      cancelAnimationFrame(cur.fallbackRaf);
      cur.fallbackRaf = 0;
    }
    unwrapOutgoingDom(cur);
    if (cur.incomingRoot?.style) {
      cur.incomingRoot.style.visibility = "";
    }
    cur.incomingTargets.forEach((t) => resetTargetWarpStyles(t.el, t.opacityOnly));
    cur.outgoingTargets.forEach((t) => resetTargetWarpStyles(t.el, t.opacityOnly));
  }

  function start({
    outgoingRoot = null,
    incomingRoot = null,
    gridStage = null,
    incomingGrid = null,
    outgoingEls = [],
    incomingEls = [],
    sdfOutgoingEls = [],
    sdfIncomingEls = [],
    origin,
    mode = "card-vertical",
    cardRadius = 18,
    intensity = 0.9,
    isGridOnly = false,
    singleScreen = false,
    burnMode = !singleScreen,
  }) {
    cleanup();
    const seq = ++warpSeq;
    const startScrollTop = getPortfolioScrollTop();
    const isBurn = Boolean(burnMode && !singleScreen);

    // Batch ALL resting DOM geometry reads ONCE before touching visibility or inline style
    const outgoingTargets = outgoingEls
      .map((el) => {
        const box = measureRestingBox(el);
        return box ? { el, box, opacityOnly: el.classList.contains("sakura-deco"), cleared: false } : null;
      })
      .filter(Boolean);

    const incomingTargets = incomingEls
      .map((el) => {
        const box = measureRestingBox(el);
        return box
          ? {
              el,
              box,
              opacityOnly: el.classList.contains("sakura-deco"),
              cleared: false,
              rank: 0,
              forgeProgress: 0,
              forgeDy: 0,
              forgeScale: 1,
            }
          : null;
      })
      .filter(Boolean);

    if (isBurn && incomingTargets.length > 0) {
      const { rowCount: inRows } = assignBottomUpRows(incomingTargets, (t) => t.box, (t) => t.el);
      const inRowStepMs = inRows > 1 ? Math.min(165, 450 / (inRows - 1)) : 0;
      for (const t of incomingTargets) {
        t.revealDelayMs = (t.rowIndex || 0) * inRowStepMs;
      }
    }

    const cachedOutgoingEntries = sdfOutgoingEls
      .map((el) => {
        const twin = outgoingTargets.find((t) => t.el === el || t.el.contains(el));
        const box = twin?.box || measureRestingBox(el);
        if (!box) return null;
        return {
          el,
          ...box,
          radius: measureWarpRadius(el, box),
          weightFn: () => {
            if (state.cancelled) return 0;
            if (state.hasOpticalWarp) return 1;
            if (!el.isConnected) return 0;
            return twin?.cleared ? 0 : 1;
          },
        };
      })
      .filter(Boolean);

    if (isBurn && cachedOutgoingEntries.length > 0) {
      const { rowCount: outRows } = assignBottomUpRows(cachedOutgoingEntries, (entry) => entry, (entry) => entry.el);
      const outRowStepMs = outRows > 1 ? Math.min(160, 420 / (outRows - 1)) : 0;
      for (const entry of cachedOutgoingEntries) {
        entry.burnDelayMs = (entry.rowIndex || 0) * outRowStepMs;
      }
    }

    const cachedIncomingBoxes = sdfIncomingEls
      .map((el) => {
        const twin = incomingTargets.find((t) => t.el === el);
        const box = twin?.box || measureRestingBox(el);
        if (!box) return null;
        return {
          el,
          ...box,
          radius: measureWarpRadius(el, box),
          stateFn: isBurn
            ? () => {
                if (state.cancelled || !state.hasOpticalWarp || !twin) return null;
                return { p: twin.forgeProgress, dy: twin.forgeDy, scale: twin.forgeScale };
              }
            : null,
        };
      })
      .filter(Boolean);

    const state = {
      seq,
      cancelled: false,
      hasOpticalWarp: false,
      swappedOutDom: false,
      waveDone: false,
      revealDone: incomingTargets.length === 0,
      revealStartMs: null,
      revealRaf: 0,
      fallbackRaf: 0,
      startScrollTop,
      outgoingRoot,
      incomingRoot,
      gridStage,
      incomingGrid,
      outgoingTargets,
      incomingTargets,
    };
    active = state;

    const viewH = Math.max(1, window.innerHeight);
    const outBoxesAll = [...outgoingTargets.map((t) => t.box), ...cachedOutgoingEntries];
    const outBoxesVisible = outBoxesAll.filter((b) => b.top + b.height >= -40 && b.top <= viewH + 40);
    const outgoingUnionBox = getUnionBounds(outBoxesVisible.length > 0 ? outBoxesVisible : outBoxesAll);
    const unionBox = isBurn
      ? outgoingUnionBox
      : getUnionBounds([
          ...outBoxesAll,
          ...incomingTargets.map((t) => t.box),
          ...cachedIncomingBoxes,
        ]);
    const capFn = innerInst?.captureWarpTarget;
    const tabClass = activeTab === "tools" || activeTab === "works" ? "portfolio-view-catalog" : "";
    // A burning/heat-warped outgoing card only needs 0.9x CSS pixels
    const snapDpr = isBurn ? Math.min(window.devicePixelRatio || 1, 0.9) : Math.min(window.devicePixelRatio || 1, 1.25);

    const prepIncomingFrostedTargets = () => {
      for (const t of state.incomingTargets) {
        const hw = t.box.width * 0.5;
        const hh = t.box.height * 0.5;
        t.fromBottom = true;
        t.igLocalX = hw;
        t.igLocalY = hh;
        t.maxSpan = Math.max(40, Math.hypot(hw, hh));
        t.forgeProgress = 0;
        t.forgeDy = t.opacityOnly ? 0 : 10;
        t.forgeScale = t.opacityOnly ? 1 : 0.975;
        t.el.classList.add("is-warping-card");
        t.el.style.opacity = "0";
        t.el.style.pointerEvents = "none";
      }
    };

    const startBurnReveal = () => {
      if (state.cancelled || active !== state || state.revealStartMs !== null) return;
      if (state.incomingTargets.length === 0) {
        state.revealDone = true;
        if (state.waveDone) cleanup();
        return;
      }
      state.revealStartMs = performance.now();
      const tickReveal = (now) => {
        state.revealRaf = 0;
        if (state.cancelled || active !== state) return;
        if (document.hidden || motionPaused || reducedMotionMQ.matches) {
          cleanup();
          return;
        }
        const elapsed = now - state.revealStartMs;
        let allDone = true;
        for (const t of state.incomingTargets) {
          if (t.cleared || !t.el.isConnected) continue;
          const cardElapsed = elapsed - (t.revealDelayMs || 0);
          if (cardElapsed <= 0) {
            allDone = false;
            continue;
          }
          if (cardElapsed >= 460) {
            const tailP = (cardElapsed - 460) / 120;
            t.forgeProgress = 1 + Math.min(0.24, Math.max(0, tailP) * 0.24);
            t.forgeDy = 0;
            t.forgeScale = 1;
            if (!t.domSettled) {
              t.domSettled = true;
              resetTargetWarpStyles(t.el, t.opacityOnly);
            }
            if (tailP >= 1) {
              t.cleared = true;
            } else {
              allDone = false;
            }
            continue;
          }
          allDone = false;
          const u = Math.min(1, Math.max(0, cardElapsed / 460));
          const ease = 1 - Math.pow(1 - u, 1.9);
          t.forgeProgress = ease;
          t.forgeDy = t.opacityOnly ? 0 : (t.fromBottom ? 10 : -8) * (1 - ease);
          t.forgeScale = t.opacityOnly ? 1 : 0.975 + 0.025 * ease;
          t.el.style.opacity = t.opacityOnly ? ease.toFixed(3) : "1";
          if (!t.opacityOnly) {
            const M_PAD = 64;
            const crestR = -20 + ease * (t.maxSpan + 108);
            const r0 = Math.max(0, crestR - 34).toFixed(1);
            const r1 = Math.max(1, crestR + 18).toFixed(1);
            const cx = (t.igLocalX + M_PAD).toFixed(1);
            const cy = (t.igLocalY + M_PAD).toFixed(1);
            const maskStr = `radial-gradient(circle at ${cx}px ${cy}px, #000 ${r0}px, transparent ${r1}px)`;
            if (!t.maskBoxInit) {
              t.maskBoxInit = true;
              const maskW = `${(t.box.width + M_PAD * 2).toFixed(1)}px ${(t.box.height + M_PAD * 2).toFixed(1)}px`;
              const maskPos = `-${M_PAD}px -${M_PAD}px`;
              t.el.style.maskClip = "no-clip";
              t.el.style.webkitMaskClip = "no-clip";
              t.el.style.maskOrigin = "border-box";
              t.el.style.webkitMaskOrigin = "border-box";
              t.el.style.maskPosition = maskPos;
              t.el.style.webkitMaskPosition = maskPos;
              t.el.style.maskSize = maskW;
              t.el.style.webkitMaskSize = maskW;
              t.el.style.maskRepeat = "no-repeat";
              t.el.style.webkitMaskRepeat = "no-repeat";
            }
            t.el.style.maskImage = maskStr;
            t.el.style.webkitMaskImage = maskStr;
            t.el.style.transform = `translate3d(0, ${t.forgeDy.toFixed(2)}px, 0) scale(${t.forgeScale.toFixed(4)})`;
          }
          if (u >= 0.55 && t.el.style.pointerEvents === "none") {
            t.el.style.pointerEvents = "";
          }
        }
        if (allDone) {
          state.revealDone = true;
          if (state.waveDone) cleanup();
        } else {
          state.revealRaf = requestAnimationFrame(tickReveal);
        }
      };
      state.revealRaf = requestAnimationFrame(tickReveal);
    };

    const startTwoBeatFallback = () => {
      if (state.cancelled || active !== state || state.fallbackRaf) return;
      for (const t of state.outgoingTargets) {
        t.el.classList.add("is-warping-card");
      }
      const startAt = performance.now();
      const tickFallback = (now) => {
        state.fallbackRaf = 0;
        if (state.cancelled || active !== state) return;
        if (document.hidden || motionPaused || reducedMotionMQ.matches) {
          cleanup();
          return;
        }
        const p = Math.min(1, (now - startAt) / 220);
        const s = p * p * (3 - 2 * p);
        for (const t of state.outgoingTargets) {
          if (t.cleared || !t.el.isConnected) continue;
          t.el.style.opacity = (1 - s).toFixed(3);
          if (!t.opacityOnly) {
            t.el.style.transform = `translate3d(0, ${(-8 * s).toFixed(2)}px, 0) scale(${(1 - 0.024 * s).toFixed(4)})`;
          }
        }
        if (p >= 1) {
          unwrapOutgoingDom(state);
          startBurnReveal();
        } else {
          state.fallbackRaf = requestAnimationFrame(tickFallback);
        }
      };
      state.fallbackRaf = requestAnimationFrame(tickFallback);
    };

    if (isBurn) {
      // Keep incomingRoot laid out (no visibility: hidden) so live backdrop-filter blur stays active from frame 1
      prepIncomingFrostedTargets();
    } else {
      if (!singleScreen && state.incomingRoot?.style) {
        state.incomingRoot.style.visibility = "hidden";
      }
      if (!capFn || !unionBox) {
        for (const t of state.incomingTargets) {
          t.el.classList.add("is-warping-card");
          t.el.style.opacity = "0";
          if (!t.opacityOnly) t.el.style.transform = "translate3d(0, 8px, 0) scale(0.976)";
        }
        for (const t of state.outgoingTargets) {
          t.el.classList.add("is-warping-card");
        }
      }
    }

    const launchWave = (fx, leavingSnap) => {
      if (state.cancelled || active !== state || seq !== warpSeq) return;
      lotusScene?.setCardTransitionActive?.(true);
      const opticalReady = Boolean(leavingSnap?.canvas && (singleScreen || isBurn));
      state.hasOpticalWarp = opticalReady;

      if (!opticalReady && !isBurn && state.incomingRoot?.style) {
        state.incomingRoot.style.visibility = "";
        for (const t of state.incomingTargets) {
          t.el.classList.add("is-warping-card");
          t.el.style.opacity = "0";
          if (!t.opacityOnly) t.el.style.transform = "translate3d(0, 8px, 0) scale(0.976)";
        }
        for (const t of state.outgoingTargets) {
          t.el.classList.add("is-warping-card");
        }
      }

      if (isBurn && !opticalReady) {
        startTwoBeatFallback();
      }

      fx.clearCardWaves(opticalReady ? 0 : 90);
      fx.trigger({
        mode,
        originX: origin.x,
        originY: origin.y,
        cachedIncomingBoxes,
        cachedOutgoingEntries,
        leavingSnap: opticalReady ? leavingSnap : null,
        singleScreen: opticalReady && singleScreen,
        burnMode: opticalReady && isBurn,
        scrollEl: portfolioScroll,
        cardRadius,
        intensity,
        onFrame({ phase, burnProgress = 0, screenAlpha = 0, radius, spine = 0, originX, originY, squash, gravity, done }) {
          if (state.cancelled || active !== state) return;
          if (done || phase === "done") {
            state.waveDone = true;
            if (isBurn) {
              if (!state.hasOpticalWarp) {
                if (state.revealStartMs !== null && !state.revealDone) return;
                if (state.fallbackRaf) return;
              } else if (state.revealStartMs !== null && !state.revealDone && !document.hidden && !motionPaused && !reducedMotionMQ.matches) {
                return;
              }
            }
            cleanup();
            return;
          }

          if (isBurn && state.hasOpticalWarp) {
            if (!state.swappedOutDom) {
              state.swappedOutDom = true;
              unwrapOutgoingDom(state);
            }
            if (burnProgress >= 0.44 && state.revealStartMs === null) {
              startBurnReveal();
            }
            return;
          }

          if (isBurn) {
            // 2-beat DOM fallback is already driven cleanly by startTwoBeatFallback()
            return;
          }

          if (state.hasOpticalWarp) {
            if (!state.swappedOutDom) {
              state.swappedOutDom = true;
              unwrapOutgoingDom(state);
              if (singleScreen && state.incomingRoot?.style) {
                state.incomingRoot.style.visibility = "hidden";
              }
            }

            if (phase === "settle") {
              if (state.incomingRoot?.style) {
                state.incomingRoot.style.visibility = "";
              }
              // Keep composite over 80%-opaque frosted glass locked at exact 0.80 alpha
              const s = Math.max(0, Math.min(1, screenAlpha));
              const liveOp = ((1 - s) / Math.max(0.2, 1 - 0.8 * s)).toFixed(3);
              for (const t of state.incomingTargets) {
                if (t.el.isConnected) t.el.style.opacity = liveOp;
              }
            }
            return;
          }

          // Fallback path for non-burn transitions (compositor opacity + transform crossfade)
          const scrollDy = getPortfolioScrollTop() - state.startScrollTop;

          if (phase === "anticipation") {
            const pullMag = Math.min(7, Math.max(0, gravity * 0.28));
            for (const t of state.outgoingTargets) {
              if (t.opacityOnly || !t.el.isConnected) continue;
              const cx = t.box.left + t.box.width * 0.5;
              const cy = t.box.top - scrollDy + t.box.height * 0.5;
              const dx = originX - cx;
              const dy = originY - cy;
              const dist = Math.max(1, Math.hypot(dx, dy));
              const px = (dx / dist) * pullMag;
              const py = (dy / dist) * pullMag;
              t.el.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(2)}px, 0) scale(0.992)`;
            }
            return;
          }

          const band = 56;
          const sqX = Math.max(0.6, squash || 1);
          const effSpine = (spine || 0) * 0.85;
          let anyOutgoingAlive = false;

          for (const t of state.outgoingTargets) {
            if (t.cleared || !t.el.isConnected) continue;
            const { minD, maxCornerD } = evalCardDistances(t.box, scrollDy, originX, originY, effSpine, sqX);
            const span = Math.max(24, maxCornerD - minD + band * 2);
            const rawP = (radius - (minD - band)) / span;

            if (rawP >= 1) {
              t.cleared = true;
              t.el.style.opacity = "0";
              if (!t.opacityOnly) t.el.style.transform = "";
              continue;
            }
            anyOutgoingAlive = true;
            if (rawP <= 0) continue;

            const s = rawP * rawP * (3 - 2 * rawP);
            t.el.style.opacity = (1 - s).toFixed(3);
            if (!t.opacityOnly) {
              t.el.style.transform = `translate3d(0, ${(-6 * s).toFixed(2)}px, 0) scale(${(1 - 0.024 * s).toFixed(4)})`;
            }
          }

          if (!anyOutgoingAlive && state.outgoingRoot) {
            unwrapOutgoingDom(state);
          }

          for (const t of state.incomingTargets) {
            if (t.cleared || !t.el.isConnected) continue;
            const { minD, maxCornerD } = evalCardDistances(t.box, scrollDy, originX, originY, effSpine, sqX);
            const span = Math.max(24, maxCornerD - minD + band * 2);
            const rawP = (radius - (minD - band)) / span;

            if (rawP >= 1) {
              t.cleared = true;
              resetTargetWarpStyles(t.el, t.opacityOnly);
              continue;
            }
            if (rawP <= 0) {
              t.el.style.opacity = "0";
              continue;
            }

            const s = rawP * rawP * (3 - 2 * rawP);
            t.el.style.opacity = s.toFixed(3);
            if (!t.opacityOnly) {
              t.el.style.transform = `translate3d(0, ${(8 * (1 - s)).toFixed(2)}px, 0) scale(${(0.976 + 0.024 * s).toFixed(4)})`;
            }
          }
        },
      });
    };

    const fxPromise = waveFxInst ? Promise.resolve(waveFxInst) : loadWaveFx();
    const snapPromise = capFn && unionBox && (singleScreen || isBurn)
      ? capFn(singleScreen ? incomingRoot : outgoingRoot, unionBox, { dpr: snapDpr, isGridOnly, tabClass })
      : Promise.resolve(null);

    Promise.all([fxPromise, snapPromise])
      .then(([fx, leavingSnap]) => {
        launchWave(fx, leavingSnap);
      })
      .catch(() => cleanup());
  }

  return { cleanup, start };
})();

btnLangToggle?.addEventListener("click", (e) => {
  const canWarp = stage === "open" && innerInst && !reducedMotionMQ.matches && !motionPaused;
  const oldView = canWarp ? portfolioMain?.querySelector(".portfolio-view-inner") : null;
  let outgoingClone = null;
  let outgoingEls = [];
  let sdfOutgoingEls = [];

  if (oldView) {
    clearBloomEntering();
    cardWarpCtrl.cleanup();
    const oldScroll = getPortfolioScrollTop();
    outgoingClone = oldView.cloneNode(true);
    stripDuplicateIds(outgoingClone);
    outgoingClone.inert = true;
    outgoingClone.setAttribute("aria-hidden", "true");
    outgoingClone.classList.remove("portfolio-view-incoming");
    outgoingClone.classList.add("portfolio-view-outgoing");
    if (oldScroll > 0) outgoingClone.style.top = `${-oldScroll}px`;
    outgoingEls = getDomWarpTargets(outgoingClone, { tab: activeTab });
    sdfOutgoingEls = getSdfWarpTargets(outgoingClone, { tab: activeTab });
  }

  currentLang = currentLang === "en" ? "vi" : "en";
  applyLanguageUi(true, { skipOpenRerender: Boolean(outgoingClone) });

  if (stage === "open" && innerInst) {
    if (outgoingClone) {
      renderActiveView({ immediateFilterPill: true });
      const incomingView = portfolioMain?.querySelector(".portfolio-view-inner");
      incomingView?.classList.add("portfolio-view-incoming");
      portfolioMain?.appendChild(outgoingClone);
      const sdfIn = getSdfWarpTargets(incomingView, { tab: activeTab });
      const firstBox = sdfIn[0]?.getBoundingClientRect();
      const ox = e.clientX || (firstBox ? firstBox.right - 28 : window.innerWidth * 0.5);
      const oy = e.clientY || (firstBox ? firstBox.top + 28 : window.innerHeight * 0.35);
      cardWarpCtrl.start({
        outgoingRoot: outgoingClone,
        incomingRoot: incomingView,
        outgoingEls,
        incomingEls: getDomWarpTargets(incomingView, { tab: activeTab }),
        sdfOutgoingEls,
        sdfIncomingEls: sdfIn,
        origin: { x: ox, y: oy },
        mode: "card-center",
        intensity: 0.78,
      });
      requestAnimationFrame(() => innerInst?.uiFx.syncNavPill(false));
    } else {
      const cardEls = getActiveCardElements(portfolioMain, activeTab);
      if (cardEls.length > 0 && !reducedMotionMQ.matches && !motionPaused) {
        const firstBox = cardEls[0].getBoundingClientRect();
        loadWaveFx().then((fx) => {
          fx.clearCardWaves(90);
          fx.trigger({
            mode: "card-center",
            originX: e.clientX || firstBox.right - 24,
            originY: e.clientY || firstBox.top + 24,
            cardEls,
            scrollEl: portfolioScroll,
            intensity: 0.72,
          });
        }).catch(() => {});
      }
    }
  }
});

btnMotionToggle?.addEventListener("click", () => {
  motionPaused = !motionPaused;
  syncMotionUi();
});

async function copyText(text, message) {
  const fb = document.getElementById("copy-feedback");
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const tmp = document.createElement("textarea");
      tmp.value = text;
      tmp.setAttribute("readonly", "");
      tmp.style.position = "fixed";
      tmp.style.opacity = "0";
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand("copy");
      tmp.remove();
    }
    if (fb) fb.textContent = message;
    if (srLive) srLive.textContent = message;
  } catch {
    if (fb) fb.textContent = `${uiStr("copiedFallback") || "Copied value:"} ${text}`;
  }
}

function wireRenderedViewInteractions(inner) {
  portfolioMain.querySelectorAll("[data-nav-tab]").forEach((el) => {
    el.addEventListener("click", (e) => {
      const target = normalizeTab(el.dataset.navTab);
      if (target) {
        e.preventDefault();
        navigateTo(target, true, e);
      }
    });
  });

  function triggerFilterCrossWarp(filterType, nextFilter, btn, e) {
    if (isNavLocked()) return;
    const isUse = filterType === "use";
    if (isUse && nextFilter === activeUseFilter) return;
    if (!isUse && nextFilter === activeWorkFilter) return;

    const r = btn.getBoundingClientRect();
    const ox = e.clientX || r.left + r.width * 0.5;
    const oy = e.clientY || r.top + r.height * 0.5;
    const canWarp = stage === "open" && !reducedMotionMQ.matches && !motionPaused;
    const oldGrid = canWarp ? portfolioMain.querySelector(".uses-grid, .works-grid") : null;
    let outgoingGrid = null;
    let oldGridTop = 0;
    let outgoingEls = [];

    if (oldGrid) {
      clearBloomEntering();
      cardWarpCtrl.cleanup();
      oldGridTop = oldGrid.getBoundingClientRect().top;
      outgoingGrid = oldGrid.cloneNode(true);
      stripDuplicateIds(outgoingGrid);
      outgoingGrid.inert = true;
      outgoingGrid.setAttribute("aria-hidden", "true");
      outgoingGrid.classList.remove("filter-grid-incoming");
      outgoingGrid.classList.add("filter-grid-outgoing");
      outgoingEls = getDomWarpTargets(outgoingGrid, { tab: activeTab, gridOnly: true });
    }

    if (isUse) activeUseFilter = nextFilter;
    else activeWorkFilter = nextFilter;

    renderActiveView({ immediateFilterPill: false });

    const newGrid = portfolioMain.querySelector(".uses-grid, .works-grid");
    if (outgoingGrid && newGrid && newGrid.parentNode) {
      const stageEl = document.createElement("div");
      stageEl.className = "filter-grid-stage";
      newGrid.parentNode.replaceChild(stageEl, newGrid);
      stageEl.appendChild(outgoingGrid);
      stageEl.appendChild(newGrid);
      newGrid.classList.add("filter-grid-incoming");
      const stageTop = stageEl.getBoundingClientRect().top;
      outgoingGrid.style.top = `${(oldGridTop - stageTop).toFixed(1)}px`;

      const incomingEls = getDomWarpTargets(newGrid, { tab: activeTab, gridOnly: true });
      cardWarpCtrl.start({
        outgoingRoot: outgoingGrid,
        incomingRoot: newGrid,
        gridStage: stageEl,
        incomingGrid: newGrid,
        outgoingEls,
        incomingEls,
        sdfOutgoingEls: outgoingEls,
        sdfIncomingEls: incomingEls,
        origin: { x: ox, y: oy },
        mode: "card-vertical",
        cardRadius: isUse ? 16 : 18,
        intensity: 0.86,
        isGridOnly: true,
      });
      lockNavSwitching(NAV_REJECT_MS);
    }
  }

  portfolioMain.querySelectorAll("[data-use-filter]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      triggerFilterCrossWarp("use", btn.dataset.useFilter || "Software", btn, e);
    });
  });

  portfolioMain.querySelectorAll("[data-work-filter]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      triggerFilterCrossWarp("work", btn.dataset.workFilter || "All", btn, e);
    });
  });

  // Only Peripherals cards carry data-use-id and open a detail modal; Software cards stay static.
  portfolioMain.querySelectorAll("[data-use-id]").forEach((card) => {
    card.addEventListener("click", () => {
      const peripherals = inner.getToolsGroupItems(DATA, "Peripherals");
      const item = peripherals.find((u) => u.id === card.dataset.useId);
      if (!item) return;
      const title = loc(item, "title", "");
      const subtitle = loc(item, "subtitle", "");
      const tag = loc(item, "tag", "");
      const status = loc(item, "status", "in use");
      const desc = loc(item, "description", "");
      const imgSrc = item.image ? safeUrl(item.image) : "";
      const visualHtml =
        imgSrc && imgSrc !== "#"
          ? `<img src="${esc(imgSrc)}" alt="${esc(title)}" data-fallback="true" data-kind="gear" data-icon-type="${esc(item.iconType || "palette")}">`
          : item.badge
            ? inner.getToolMonogramHtml(item.badge, item.accent)
            : inner.getGearIllustrationSvg(item.iconType);
      inner.dialogCtrl.open(
        card,
        `${subtitle || "tool"}${status ? ` · ${status}` : ""}`,
        visualHtml,
        title,
        tag,
        desc,
        item.url
      );
    });
  });

  portfolioMain.querySelectorAll("[data-work-id]").forEach((card) => {
    card.addEventListener("click", () => {
      const work = inner.getWorksList(DATA).find((w) => w.id === card.dataset.workId);
      if (!work) return;
      const title = loc(work, "title", "");
      const category = loc(work, "category", "work");
      const status = loc(work, "status", "");
      const desc = loc(work, "description", "");
      const media = inner.dialogCtrl.renderWorkMedia(work);
      inner.dialogCtrl.open(
        card,
        `${category}${work.year ? ` · ${work.year}` : ""}`,
        media.visualHtml,
        title,
        `${status}${work.tags?.length ? ` · ${work.tags.join(" · ")}` : ""}`,
        desc,
        work.url,
        media
      );
    });
  });

  function triggerCopyWave(e) {
    const viewInner = portfolioMain?.querySelector(".portfolio-view-inner");
    const cardEls = getActiveCardElements(viewInner, activeTab);
    const firstBox = cardEls[0]?.getBoundingClientRect();
    const ox = e?.clientX || (firstBox ? firstBox.left + firstBox.width * 0.5 : window.innerWidth * 0.5);
    const oy = e?.clientY || (firstBox ? firstBox.bottom - 36 : window.innerHeight * 0.6);
    if (viewInner && cardEls.length > 0 && !reducedMotionMQ.matches && !motionPaused) {
      cardWarpCtrl.start({
        incomingRoot: viewInner,
        outgoingEls: [],
        incomingEls: getDomWarpTargets(viewInner, { tab: activeTab }),
        sdfOutgoingEls: [],
        sdfIncomingEls: cardEls,
        origin: { x: ox, y: oy },
        mode: "card-center",
        cardRadius: 18,
        intensity: 0.78,
        singleScreen: true,
      });
    }
  }

  document.getElementById("btn-copy-handle")?.addEventListener("click", (e) => {
    const tag = DATA.profile?.tag || "@sachikofukuari";
    copyText(tag, `${uiStr("copiedPrefix")} ${tag}`);
    triggerCopyWave(e);
  });

  document.getElementById("btn-copy-url")?.addEventListener("click", (e) => {
    copyText(window.location.href, uiStr("copiedLink"));
    triggerCopyWave(e);
  });

  inner.musicCtrl.wireHomeWidgetControls();
}

function renderActiveView({ immediateFilterPill = true, bloomEnter = false } = {}) {
  const inner = innerInst;
  if (!portfolioMain || !inner) return;
  clearTimeout(bloomCleanupTimer);
  bloomCleanupTimer = 0;

  const ctx = {
    data: DATA,
    currentLang,
    activeUseFilter,
    activeWorkFilter,
    avatarSrc: resolveAvatarSrc(),
    musicCtrl: inner.musicCtrl,
    vitalsCtrl: inner.vitalsCtrl,
    loc,
    uiStr,
  };

  let html = "";
  if (activeTab === "tools") html = inner.renderToolsView(ctx);
  else if (activeTab === "works") html = inner.renderWorksView(ctx);
  else if (activeTab === "contact") html = inner.renderContactView(ctx);
  else html = inner.renderHomeView(ctx);

  if (bloomEnter && !reducedMotionMQ.matches && !motionPaused) {
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const preInner = tpl.content.querySelector(".portfolio-view-inner");
    if (preInner) preInner.classList.add("is-bloom-entering");
    portfolioMain.replaceChildren(tpl.content);

    const viewInner = portfolioMain.querySelector(".portfolio-view-inner");
    if (viewInner) {
      const targets = Array.from(
        viewInner.querySelectorAll(
          ".hero-card, .sakura-deco, .widget-card, .section-head-centered, .filter-pills, .use-card, .work-card, .glass-panel, .link-row-card"
        )
      );
      const measured = targets
        .map((el) => {
          const box = measureRestingBox(el);
          return box ? { el, box } : null;
        })
        .filter(Boolean);
      const { rowCount } = assignBottomUpRows(measured, (m) => m.box, (m) => m.el);
      for (const m of measured) {
        m.el.style.setProperty("--bloom-i", String(Math.min(m.rowIndex || 0, 8)));
      }
      const maxRow = Math.max(0, rowCount - 1);
      const totalBloomMs = 760 + Math.min(maxRow, 8) * 120 + 780;
      bloomCleanupTimer = setTimeout(() => {
        bloomCleanupTimer = 0;
        viewInner.classList.remove("is-bloom-entering");
      }, totalBloomMs);
    }
  } else {
    portfolioMain.innerHTML = html;
  }

  inner.attachImageFallbacks(portfolioMain);
  inner.warmSnapshotAssets?.(portfolioMain);
  wireRenderedViewInteractions(inner);
  inner.uiFx.syncFilterPills(portfolioMain, immediateFilterPill);
  inner.vitalsCtrl.syncLifecycle();
  inner.musicCtrl.syncControlsDom();
  inner.musicCtrl.syncPolling();
}

function updateNavState(immediatePill = false) {
  navButtons.forEach((btn) => {
    if (btn.dataset.tab === activeTab) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });
  innerInst?.uiFx.syncNavPill(immediatePill);
}

function focusViewHeading() {
  const heading = document.getElementById("view-heading");
  if (heading) {
    heading.focus({ preventScroll: true });
  } else {
    portfolioMain?.focus({ preventScroll: true });
  }
}

function getPortfolioScrollTop() {
  return portfolioScroll ? portfolioScroll.scrollTop : window.scrollY;
}

function resetPortfolioScroll() {
  if (portfolioScroll) portfolioScroll.scrollTop = 0;
}

const TAB_INDEX = { home: 0, tools: 1, works: 2, contact: 3 };

function resolveTabWaveOrigin(targetTab, triggerEvent) {
  if (triggerEvent && Number.isFinite(triggerEvent.clientX) && triggerEvent.clientX > 0) {
    return { x: triggerEvent.clientX, y: triggerEvent.clientY };
  }
  const btn = navButtons.find((b) => b.dataset.tab === targetTab);
  if (btn) {
    const r = btn.getBoundingClientRect();
    if (r.width > 0) return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
  }
  return { x: window.innerWidth * 0.5, y: window.innerHeight - 40 };
}

let navSeq = 0;

async function navigateTo(nextTab, updateHash = true, triggerEvent = null) {
  const targetTab = normalizeTab(nextTab);
  if (!targetTab) return;
  if (targetTab === activeTab && portfolioMain.innerHTML.trim() !== "") return;
  if (updateHash && stage === "open" && portfolioMain.innerHTML.trim() !== "" && isNavLocked()) return;

  const myNavSeq = ++navSeq;
  if (!innerInst) {
    await loadInnerRuntime();
    if (myNavSeq !== navSeq || stage === "intro") return;
    if (targetTab === activeTab && portfolioMain.innerHTML.trim() !== "") return;
    if (updateHash && stage === "open" && portfolioMain.innerHTML.trim() !== "" && isNavLocked()) return;
  }

  clearTimeout(bloomCardTimer);
  bloomCardTimer = 0;
  clearBloomEntering();

  const prevTab = activeTab;
  const canAnimateWave = stage === "open" && !reducedMotionMQ.matches && !motionPaused;
  const existingView = canAnimateWave ? portfolioMain.querySelector(".portfolio-view-inner") : null;
  let outgoingClone = null;
  let outgoingEls = [];
  let sdfOutgoingEls = [];

  if (existingView) {
    cardWarpCtrl.cleanup();
    const prevScroll = getPortfolioScrollTop();
    outgoingClone = existingView.cloneNode(true);
    stripDuplicateIds(outgoingClone);
    outgoingClone.inert = true;
    outgoingClone.setAttribute("aria-hidden", "true");
    outgoingClone.classList.remove("portfolio-view-incoming");
    outgoingClone.classList.add("portfolio-view-outgoing");
    if (prevScroll > 0) outgoingClone.style.top = `${-prevScroll}px`;
    outgoingEls = getDomWarpTargets(outgoingClone, { tab: prevTab });
    sdfOutgoingEls = getSdfWarpTargets(outgoingClone, { tab: prevTab });
  }

  if (targetTab === "tools" && activeTab !== "tools") {
    activeUseFilter = "Software";
  }
  activeTab = targetTab;
  lotusScene?.setTabIndex(TAB_INDEX[targetTab] || 0);
  if (updateHash && window.location.hash !== `#${targetTab}`) {
    history.pushState(null, "", `#${targetTab}`);
  }

  updateNavState(false);

  const origin = resolveTabWaveOrigin(targetTab, triggerEvent);
  resetPortfolioScroll();
  renderActiveView({ immediateFilterPill: true });
  focusViewHeading();

  const incomingView = portfolioMain.querySelector(".portfolio-view-inner");
  if (outgoingClone && incomingView) {
    incomingView.classList.add("portfolio-view-incoming");
    portfolioMain.appendChild(outgoingClone);
    cardWarpCtrl.start({
      outgoingRoot: outgoingClone,
      incomingRoot: incomingView,
      outgoingEls,
      incomingEls: getDomWarpTargets(incomingView, { tab: targetTab }),
      sdfOutgoingEls,
      sdfIncomingEls: getSdfWarpTargets(incomingView, { tab: targetTab }),
      origin,
      mode: "card-vertical",
      intensity: 0.92,
    });
    lockNavSwitching(NAV_REJECT_MS);
  }
}

navButtons.forEach((btn) => {
  btn.addEventListener("click", (e) => {
    navigateTo(btn.dataset.tab, true, e);
  });
});

window.addEventListener("hashchange", () => {
  const rawHash = window.location.hash.replace(/^#/, "");
  if (!rawHash) {
    if (stage === "open") closeToIntro(false, false);
    return;
  }
  const tab = normalizeTab(rawHash);
  if (tab) {
    if (stage === "intro") {
      activeTab = tab;
      openPortfolio(false);
    } else {
      navigateTo(tab, false);
    }
  }
});

let introWheelAccum = 0;
let returnWheelAccum = 0;
let wheelResetTimer = 0;
let touchStartY = null;
let touchStartScrollY = 0;
let transitionLocked = false;
let transitionUnlockTimer = 0;
let exitCleanupTimer = 0;
let focusHeadingTimer = 0;
let restoreFocusTimer = 0;
let openSeq = 0;

function lockTransition(durationMs) {
  transitionLocked = true;
  bodyEl.dataset.transitioning = "true";
  introWheelAccum = 0;
  returnWheelAccum = 0;
  clearTimeout(transitionUnlockTimer);
  transitionUnlockTimer = setTimeout(() => {
    transitionLocked = false;
    delete bodyEl.dataset.transitioning;
    introWheelAccum = 0;
    returnWheelAccum = 0;
  }, durationMs);
}

function openPortfolio(updateHash = true) {
  if (stage === "open" || transitionLocked) return;
  openSeq++;
  const seq = openSeq;

  clearTimeout(exitCleanupTimer);
  exitCleanupTimer = 0;
  clearTimeout(focusHeadingTimer);
  focusHeadingTimer = 0;
  clearTimeout(restoreFocusTimer);
  restoreFocusTimer = 0;
  clearTimeout(bloomCardTimer);
  bloomCardTimer = 0;
  clearBloomEntering();
  clearNavLock();
  cardWarpCtrl.cleanup();
  lotusScene?.setCardTransitionActive?.(false);
  waveFxInst?.clearCardWaves(0);
  if (portfolioMain) portfolioMain.textContent = "";

  lotusScene?.setTabIndex(TAB_INDEX[activeTab] || 0);
  lotusScene?.setBloom(true);
  greetingCtrl.clearWriteMasks();
  lockTransition(1780);
  lockNavSwitching(900);
  stage = "open";
  bodyEl.dataset.stage = "open";
  portfolioShell.inert = false;
  portfolioShell.removeAttribute("aria-hidden");
  bottomNav?.removeAttribute("aria-hidden");
  if (bottomNav) bottomNav.inert = false;
  introStage.setAttribute("aria-hidden", "true");
  btnBackIntro?.removeAttribute("aria-hidden");
  btnBackIntro?.removeAttribute("tabindex");

  if (updateHash && normalizeTab(window.location.hash.replace(/^#/, "")) !== activeTab) {
    history.pushState(null, "", `#${activeTab}`);
  }

  const heartX = window.innerWidth * 0.5;
  const heartY = window.innerHeight * 0.56;
  updateNavState(true);
  greetingCtrl.resetMotion();

  petalCursor.emitWavePuff(heartX, heartY, "radial");

  // Defer DOM build off bloom frame 0 so lotus unfold + radial burst begin cleanly
  requestAnimationFrame(() => {
    if (seq !== openSeq || stage !== "open") return;
    requestAnimationFrame(async () => {
      if (seq !== openSeq || stage !== "open") return;
      await loadInnerRuntime();
      if (seq !== openSeq || stage !== "open") return;
      resetPortfolioScroll();
      renderActiveView({ immediateFilterPill: true, bloomEnter: true });
      updateNavState(true);
    });
  });

  bloomCardTimer = setTimeout(async () => {
    bloomCardTimer = 0;
    if (seq !== openSeq || stage !== "open" || reducedMotionMQ.matches || motionPaused) return;
    await loadInnerRuntime();
    if (seq !== openSeq || stage !== "open") return;
    const cardEls = getActiveCardElements(portfolioMain, activeTab);
    if (cardEls.length > 0) {
      const fx = waveFxInst || await loadWaveFx();
      if (seq !== openSeq || stage !== "open") return;
      fx.trigger({
        mode: "card-center",
        originX: heartX,
        originY: heartY,
        cardEls,
        scrollEl: portfolioScroll,
        intensity: 0.78,
      });
    }
  }, 830);

  focusHeadingTimer = setTimeout(() => {
    focusHeadingTimer = 0;
    if (seq === openSeq && stage === "open") focusViewHeading();
  }, 1050);
}

function closeToIntro(restoreFocus = false, updateHash = true) {
  if (stage === "intro" || transitionLocked) return;
  openSeq++;
  const seq = openSeq;

  clearTimeout(bloomCardTimer);
  bloomCardTimer = 0;
  clearBloomEntering();
  clearNavLock();
  cardWarpCtrl.cleanup();
  lotusScene?.setCardTransitionActive?.(false);
  waveFxInst?.clearCardWaves(0);
  innerInst?.dialogCtrl.close();
  clearTimeout(focusHeadingTimer);
  focusHeadingTimer = 0;
  clearTimeout(restoreFocusTimer);
  restoreFocusTimer = 0;
  lockTransition(2300);
  stage = "intro";
  innerInst?.vitalsCtrl.syncLifecycle();
  innerInst?.musicCtrl.syncPolling();
  innerInst?.musicCtrl.syncMiniPlayerDom();
  bodyEl.dataset.stage = "intro";
  portfolioShell.inert = true;
  portfolioShell.setAttribute("aria-hidden", "true");
  if (bottomNav) bottomNav.inert = true;
  bottomNav?.setAttribute("aria-hidden", "true");
  introStage.removeAttribute("aria-hidden");
  btnBackIntro?.setAttribute("aria-hidden", "true");
  btnBackIntro?.setAttribute("tabindex", "-1");

  if (updateHash && window.location.hash) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  clearTimeout(exitCleanupTimer);
  exitCleanupTimer = setTimeout(() => {
    exitCleanupTimer = 0;
    if (stage === "intro") {
      resetPortfolioScroll();
      if (portfolioMain) portfolioMain.textContent = "";
    }
  }, 420);

  lotusScene?.setBloom(false);
  const heartX = window.innerWidth * 0.5;
  const heartY = window.innerHeight * 0.56;

  petalCursor.emitWavePuff(heartX, heartY, "inward");
  greetingCtrl.playWriteAnimation(200);

  if (restoreFocus) {
    restoreFocusTimer = setTimeout(() => {
      restoreFocusTimer = 0;
      if (stage === "intro") introTrigger?.focus({ preventScroll: true });
    }, 280);
  } else if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

introTrigger?.addEventListener("click", () => openPortfolio());
btnBackIntro?.addEventListener("click", (e) => closeToIntro(e.detail === 0));

window.addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey || innerInst?.dialogCtrl.isOpen() || transitionLocked) return;
    clearTimeout(wheelResetTimer);
    wheelResetTimer = setTimeout(() => {
      introWheelAccum = 0;
      returnWheelAccum = 0;
    }, 360);

    if (stage === "intro") {
      if (e.deltaY > 0) {
        introWheelAccum += e.deltaY;
        if (introWheelAccum > 26) openPortfolio();
      }
    } else if (stage === "open" && getPortfolioScrollTop() <= 1 && e.deltaY < 0) {
      returnWheelAccum += Math.abs(e.deltaY);
      if (returnWheelAccum > 165) closeToIntro();
    }
  },
  { passive: true }
);

window.addEventListener(
  "touchstart",
  (e) => {
    if (e.target?.closest?.(".bottom-nav, .utility-dock, .back-intro-btn")) {
      touchStartY = null;
      return;
    }
    touchStartY = e.touches[0]?.clientY ?? null;
    touchStartScrollY = getPortfolioScrollTop();
  },
  { passive: true }
);

window.addEventListener(
  "touchmove",
  (e) => {
    if (touchStartY == null || innerInst?.dialogCtrl.isOpen() || transitionLocked) return;
    const currentY = e.touches[0]?.clientY;
    if (currentY == null) return;
    const dy = touchStartY - currentY;

    if (stage === "intro") {
      e.preventDefault();
      if (dy > 32) {
        touchStartY = null;
        openPortfolio();
      }
    } else if (stage === "open" && touchStartScrollY <= 1 && getPortfolioScrollTop() <= 1 && dy < -6) {
      e.preventDefault();
      if (dy < -62) {
        touchStartY = null;
        closeToIntro();
      }
    }
  },
  { passive: false }
);

window.addEventListener("touchend", () => { touchStartY = null; }, { passive: true });
window.addEventListener("touchcancel", () => { touchStartY = null; }, { passive: true });

window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tagName = document.activeElement?.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || document.activeElement?.isContentEditable) {
    return;
  }

  if (stage === "intro" && !transitionLocked && (e.key === "ArrowDown" || e.key === "PageDown")) {
    e.preventDefault();
    openPortfolio();
    return;
  }

  if (stage === "open") {
    if (e.key === "Escape" && !innerInst?.dialogCtrl.isOpen()) {
      closeToIntro(true);
      return;
    }
    if (!innerInst?.dialogCtrl.isOpen()) {
      const keyMap = { 1: "home", 2: "tools", 3: "works", 4: "contact" };
      if (keyMap[e.key]) {
        e.preventDefault();
        navigateTo(keyMap[e.key]);
        return;
      }
      if (e.code === "Space" && !document.activeElement?.closest?.("button, a, [role='button']")) {
        e.preventDefault();
        innerInst?.musicCtrl.togglePlayback();
      }
    }
  }
});

document.getElementById("mini-player-toggle")?.addEventListener("click", () => {
  innerInst?.musicCtrl.togglePlayback();
});
document.getElementById("mini-player-open-home")?.addEventListener("click", () => {
  if (stage === "open") navigateTo("home");
});
document.getElementById("mini-player-close")?.addEventListener("click", () => {
  innerInst?.musicCtrl.dismissMiniPlayer();
});

applyLanguageUi(false);
updateNavState();
schedulePrewarm();
