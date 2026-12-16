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
let preloadedBannerImg = null;

function preloadBannerAsset() {
  if (preloadedBannerImg) return preloadedBannerImg;
  const bannerPreloadUrl = profileCfg.bannerWebp || profileCfg.banner;
  if (!bannerPreloadUrl) return null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = bannerPreloadUrl;
  img.decode?.().catch(() => {});
  preloadedBannerImg = img;
  return preloadedBannerImg;
}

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
      preloadBannerAsset();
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

  preloadBannerAsset();
  loadInnerRuntime().catch(() => {});
  syncDiscordAvatar(true);
}

function schedulePrewarm() {
  preloadBannerAsset();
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

function discoverWarpTargets(scope = portfolioMain, { gridOnly = false, includeChrome = true } = {}) {
  if (!scope) return [];
  const matched = new Set();
  const isIgnored = (el) => !el || el.matches?.("[data-wave-ignore]") || Boolean(el.closest?.("[data-wave-ignore]"));

  const seedSelector = gridOnly
    ? '.use-card, .work-card, [data-wave-card], [data-wave-auto="true"]'
    : includeChrome
      ? '.section-head-centered, .filter-pills, .hero-card, .sakura-deco, .widget-card, .use-card, .work-card, .glass-panel, .link-row-card, [data-wave-card], [data-wave-auto="true"]'
      : '.hero-card, .widget-card, .use-card, .work-card, .glass-panel, .link-row-card, [data-wave-card], [data-wave-auto="true"]';

  scope.querySelectorAll(seedSelector).forEach((el) => {
    if (!isIgnored(el)) matched.add(el);
  });

  // Auto-discover any manually added card/widget elements in containers so future HTML additions work automatically
  const containers = [
    scope,
    ...scope.querySelectorAll(
      '.home-widgets-row, .uses-grid, .works-grid, .contact-grid, .contact-links, [data-wave-group], [class*="grid"], [class*="row"]'
    ),
  ];
  const matchedList = Array.from(matched);
  for (const parent of containers) {
    if (!parent?.children) continue;
    for (const el of parent.children) {
      if (matched.has(el) || isIgnored(el) || el.getAttribute?.("aria-hidden") === "true") continue;
      if (el.matches?.(".section-head-centered, .filter-pills, .sakura-deco, .hero-wrap")) continue;
      if (matchedList.some((m) => el.contains(m) || (!m.classList?.contains("sakura-deco") && m.contains(el)))) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 40 || rect.height <= 24) continue;
      const cs = getComputedStyle(el);
      const bg = cs.backgroundColor || "";
      const hasBgColor = Boolean(bg) && !/^transparent$/i.test(bg) && !/rgba?\([^)]*,\s*0(?:\.0+)?\s*\)$/i.test(bg);
      const hasSurface =
        hasBgColor ||
        (cs.backgroundImage && cs.backgroundImage !== "none") ||
        (cs.backdropFilter && cs.backdropFilter !== "none") ||
        (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none") ||
        parseFloat(cs.borderTopLeftRadius) > 2;
      if (hasSurface) {
        el.dataset.waveAuto = "true";
        matched.add(el);
        matchedList.push(el);
      }
    }
  }

  return Array.from(matched);
}

function getActiveCardElements(scope = portfolioMain) {
  return discoverWarpTargets(scope, { gridOnly: false, includeChrome: false });
}

function getDomWarpTargets(scope, { gridOnly = false } = {}) {
  return discoverWarpTargets(scope, { gridOnly, includeChrome: true });
}

function getSdfWarpTargets(scope, { gridOnly = false } = {}) {
  return discoverWarpTargets(scope, { gridOnly, includeChrome: !gridOnly }).filter(
    (el) => !el.classList?.contains("sakura-deco")
  );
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
  el.style.filter = "";
  if (!opacityOnly) el.style.transform = "";
  el.style.pointerEvents = "";
  el.classList.remove("is-warping-card");
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function evalCardWaveMaskGeom(box, cardP, kScale = 1) {
  const sq = 1.4;
  const hw = box.width * 0.5;
  const hh = box.height * 0.5;
  const aRad = Math.min(24 * kScale, Math.min(hw, hh) * 0.24);
  const baseSpine = Math.max(0, hw * 0.88 - aRad);
  const h = Math.max(0, Math.min(1, (cardP - 0.12) / 0.88));
  const moved = 1 - Math.pow(1 - h, 2.35);
  const B = smoothstep(0, 0.45, moved);
  const spine = baseSpine * (1 - B);
  const uIn = smoothstep(0, 0.12, cardP);
  const maxR = Math.hypot((hw + 84) * sq, box.height + 84) + 52 * kScale;
  const radius = cardP < 0.12
    ? aRad + 12 * kScale * (1 - uIn)
    : aRad + (maxR - aRad) * moved;
  return { radius, spine, h };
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
 * 100% Real Live DOM + WebGL2 Wave Overlay Controller:
 * - Animates the real Retina frosted-glass DOM cards directly using shadow-preserving
 *   radial feather masks, smooth outgoing blur melt, and spring reveal.
 * - Synchronizes 1:1 per frame with `wave-fx.js` Sakura-Aurora crests & sparkles
 *   (zero SVG screenshots, zero low-res blur, zero 0.5s handoff pop-in).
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

  function applyOutgoingLiveDom(target, cardP, kScale = 1) {
    if (target.cleared || !target.el.isConnected) return;
    const el = target.el;
    if (cardP <= 0.01) {
      el.style.opacity = "";
      el.style.filter = "";
      el.style.maskImage = "";
      el.style.webkitMaskImage = "";
      return;
    }
    if (cardP >= 0.78) {
      target.cleared = true;
      el.style.opacity = "0";
      el.style.visibility = "hidden";
      el.style.filter = "";
      el.style.maskImage = "";
      el.style.webkitMaskImage = "";
      return;
    }
    const outDissolve = smoothstep(0.06, 0.70, cardP);
    const outFade = 1 - smoothstep(0.14, 0.76, cardP);
    el.style.opacity = outFade.toFixed(3);
    if (!target.opacityOnly) {
      const blurPx = outDissolve * 10;
      el.style.filter = blurPx > 0.1 ? `blur(${blurPx.toFixed(2)}px)` : "";
      el.style.transform = `translate3d(0, ${(-7 * outDissolve).toFixed(2)}px, 0) scale(${(1 - 0.018 * outDissolve).toFixed(4)})`;
      if (cardP > 0.12) {
        const { radius, spine } = evalCardWaveMaskGeom(target.box, cardP, kScale);
        const feather = (40 + 52 * outDissolve) * kScale;
        const rxOuter = Math.max(2, (radius + spine) / 1.4 + feather / 1.4);
        const ryOuter = Math.max(2, radius + feather);
        const innerRatio = Math.max(0, Math.min(0.95, (radius - feather) / Math.max(1, radius + feather)));
        const grad = `radial-gradient(${rxOuter.toFixed(1)}px ${ryOuter.toFixed(1)}px at 50% calc(100% - 80px), transparent 0%, transparent ${(innerRatio * 100).toFixed(1)}%, #000 100%)`;
        el.style.maskImage = grad;
        el.style.webkitMaskImage = grad;
      }
    }
  }

  function applyIncomingLiveDom(target, cardP, kScale = 1, sakuraIncoming = [], isHero = false) {
    if (target.cleared || !target.el.isConnected) return;
    const el = target.el;
    if (cardP <= 0.11) {
      if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
      if (el.style.opacity !== "") el.style.opacity = "";
      return;
    }
    if (el.style.visibility !== "visible") el.style.visibility = "visible";
    if (el.style.opacity !== "") el.style.opacity = "";
    if (el.style.pointerEvents === "none" && cardP >= 0.65) {
      el.style.pointerEvents = "";
    }

    const { radius, spine, h } = evalCardWaveMaskGeom(target.box, cardP, kScale);
    const feather = 46 * kScale;
    const rxOuter = Math.max(2, (radius + spine) / 1.4 + feather / 1.4);
    const ryOuter = Math.max(2, radius + feather);
    const innerRatio = Math.max(0, Math.min(0.98, (radius - feather) / Math.max(1, radius + feather)));
    const liftEase = 1 - Math.pow(1 - Math.min(1, h / 0.72), 2.4);
    const rxIn = rxOuter * innerRatio;
    const ryIn = ryOuter * innerRatio;
    const coversWithShadow =
      rxIn > 1 &&
      ryIn > 1 &&
      Math.hypot((target.box.width * 0.5 + 76) / rxIn, (target.box.height + 76) / ryIn) <= 1.0;

    if (cardP >= 0.94 || (coversWithShadow && liftEase >= 0.995)) {
      target.cleared = true;
      resetTargetWarpStyles(el, target.opacityOnly);
      if (isHero) {
        for (const sDeco of sakuraIncoming) {
          if (!sDeco.cleared) {
            sDeco.cleared = true;
            resetTargetWarpStyles(sDeco.el, true);
          }
        }
      }
      return;
    }

    if (!target.opacityOnly) {
      const grad = `radial-gradient(${rxOuter.toFixed(1)}px ${ryOuter.toFixed(1)}px at 50% calc(100% - 80px), #000 0%, #000 ${(innerRatio * 100).toFixed(1)}%, transparent 100%)`;
      el.style.maskImage = grad;
      el.style.webkitMaskImage = grad;
      el.style.transform =
        liftEase >= 0.999
          ? ""
          : `translate3d(0, ${(10 * (1 - liftEase)).toFixed(2)}px, 0) scale(${(0.986 + 0.014 * liftEase).toFixed(4)})`;
    }
    if (isHero && cardP >= 0.42) {
      const sa = Math.min(1, (cardP - 0.42) / 0.4);
      for (const sDeco of sakuraIncoming) {
        if (sDeco.el.isConnected && !sDeco.cleared) {
          sDeco.el.style.visibility = "visible";
          sDeco.el.style.opacity = (sa * 0.92).toFixed(3);
        }
      }
    }
  }

  function cleanup() {
    lotusScene?.setCardTransitionActive?.(false);
    waveFxInst?.clearCardWaves(0);
    if (!active) return;
    const cur = active;
    active = null;
    cur.cancelled = true;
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
  }) {
    cleanup();
    const seq = ++warpSeq;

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
        return box ? { el, box, opacityOnly: el.classList.contains("sakura-deco"), cleared: false } : null;
      })
      .filter(Boolean);

    const sakuraIncoming = incomingTargets.filter((t) => t.opacityOnly);
    const state = {
      seq,
      cancelled: false,
      fallbackRaf: 0,
      outgoingRoot,
      incomingRoot,
      gridStage,
      incomingGrid,
      outgoingTargets,
      incomingTargets,
    };
    active = state;

    const cachedOutgoingEntries = sdfOutgoingEls
      .map((el) => {
        const twin = outgoingTargets.find((t) => t.el === el || t.el.contains(el));
        const box = twin?.box || measureRestingBox(el);
        if (!box) return null;
        return {
          el,
          twin,
          ...box,
          radius: measureWarpRadius(el, box),
          weightFn: () => (!state.cancelled && el.isConnected && !twin?.cleared ? 1 : 0),
          onProgress: (cardP, kScale) => {
            if (state.cancelled || active !== state) return;
            if (twin) applyOutgoingLiveDom(twin, cardP, kScale);
            for (const t of state.outgoingTargets) {
              if (t.opacityOnly && !t.cleared) applyOutgoingLiveDom(t, cardP, kScale);
            }
            if (state.outgoingRoot && state.outgoingTargets.every((t) => t.cleared || !t.el.isConnected)) {
              unwrapOutgoingDom(state);
            }
          },
        };
      })
      .filter(Boolean);

    if (cachedOutgoingEntries.length > 0) {
      const { rowCount: outRows } = assignBottomUpRows(cachedOutgoingEntries, (entry) => entry, (entry) => entry.el);
      const outRowStepMs = outRows > 1 ? Math.min(115, 320 / (outRows - 1)) : 0;
      for (const entry of cachedOutgoingEntries) {
        const delayMs = (entry.rowIndex || 0) * outRowStepMs;
        entry.waveDelayMs = delayMs;
        if (entry.twin) entry.twin.waveDelayMs = delayMs;
      }
      for (const t of outgoingTargets) {
        if (!Number.isFinite(t.waveDelayMs)) t.waveDelayMs = 0;
      }
    }

    const cachedIncomingBoxes = sdfIncomingEls
      .map((el) => {
        const twin = incomingTargets.find((t) => t.el === el);
        const box = twin?.box || measureRestingBox(el);
        if (!box) return null;
        const isHero = el.classList?.contains("hero-card");
        return {
          el,
          twin,
          ...box,
          radius: measureWarpRadius(el, box),
          onProgress: twin
            ? (cardP, kScale) => {
                if (state.cancelled || active !== state) return;
                applyIncomingLiveDom(twin, cardP, kScale, sakuraIncoming, isHero);
              }
            : null,
        };
      })
      .filter(Boolean);

    const baseLeadMs = cachedOutgoingEntries.length > 0 ? 140 : 0;
    if (cachedIncomingBoxes.length > 0) {
      const { rowCount: inRows } = assignBottomUpRows(cachedIncomingBoxes, (b) => b, (b) => b.el);
      const inRowStepMs = inRows > 1 ? Math.min(125, 360 / (inRows - 1)) : 0;
      for (const b of cachedIncomingBoxes) {
        const delayMs = baseLeadMs + (b.rowIndex || 0) * inRowStepMs;
        b.waveDelayMs = delayMs;
        if (b.twin) b.twin.waveDelayMs = delayMs;
      }
      if (incomingTargets.length > 0) {
        assignBottomUpRows(incomingTargets, (t) => t.box, (t) => t.el);
        for (const t of incomingTargets) {
          if (!Number.isFinite(t.waveDelayMs)) t.waveDelayMs = baseLeadMs + (t.rowIndex || 0) * inRowStepMs;
        }
      }
    }

    for (const t of outgoingTargets) t.el.classList.add("is-warping-card");
    for (const t of incomingTargets) {
      t.el.classList.add("is-warping-card");
      t.el.style.visibility = "hidden";
      t.el.style.pointerEvents = "none";
      if (t.opacityOnly) t.el.style.opacity = "0";
    }

    const startLiveDomFallback = () => {
      if (state.cancelled || active !== state || state.fallbackRaf) return;
      const startAt = performance.now();
      const kEst = Math.min(1.65, Math.max(0.68, Math.sqrt((window.innerWidth * window.innerHeight) / (393 * 852))));
      const tickFallback = (now) => {
        state.fallbackRaf = 0;
        if (state.cancelled || active !== state) return;
        if (document.hidden || motionPaused || reducedMotionMQ.matches) {
          cleanup();
          return;
        }
        const elapsed = now - startAt;
        let allDone = true;
        for (const t of state.outgoingTargets) {
          if (t.cleared || !t.el.isConnected) continue;
          const p = Math.max(0, (elapsed - (t.waveDelayMs || 0)) / 760);
          applyOutgoingLiveDom(t, p, kEst);
          if (!t.cleared) allDone = false;
        }
        if (state.outgoingRoot && state.outgoingTargets.every((t) => t.cleared || !t.el.isConnected)) {
          unwrapOutgoingDom(state);
        }
        for (const t of state.incomingTargets) {
          if (t.cleared || !t.el.isConnected) continue;
          if (t.opacityOnly) continue;
          const p = Math.max(0, (elapsed - (t.waveDelayMs || 0)) / 760);
          applyIncomingLiveDom(t, p, kEst, sakuraIncoming, t.el.classList?.contains("hero-card"));
          if (!t.cleared) allDone = false;
        }
        if (allDone) {
          cleanup();
        } else {
          state.fallbackRaf = requestAnimationFrame(tickFallback);
        }
      };
      state.fallbackRaf = requestAnimationFrame(tickFallback);
    };

    const launchWave = (fx) => {
      if (state.cancelled || active !== state || seq !== warpSeq) return;
      lotusScene?.setCardTransitionActive?.(true);
      fx.clearCardWaves(0);
      fx.trigger({
        mode,
        originX: origin.x,
        originY: origin.y,
        cachedIncomingBoxes,
        cachedOutgoingEntries,
        perCardWave: true,
        scrollEl: portfolioScroll,
        cardRadius,
        intensity,
        onFrame({ done }) {
          if (state.cancelled || active !== state) return;
          if (done) cleanup();
        },
      });
    };

    if (waveFxInst) {
      launchWave(waveFxInst);
    } else {
      loadWaveFx()
        .then(launchWave)
        .catch(startLiveDomFallback);
    }
  }

  return { cleanup, start };
})();

btnLangToggle?.addEventListener("click", (e) => {
  if (stage === "open" && isNavLocked()) return;
  const canWarp = stage === "open" && innerInst && !reducedMotionMQ.matches && !motionPaused;
  const oldView = canWarp ? portfolioMain?.querySelector(".portfolio-view-inner") : null;
  let outgoingClone = null;
  let outgoingEls = [];
  let sdfOutgoingEls = [];

  if (oldView) {
    clearBloomEntering();
    cardWarpCtrl.cleanup();
    discoverWarpTargets(oldView, { includeChrome: true });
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
        mode: "card-vertical",
        intensity: 0.78,
      });
      lockNavSwitching(NAV_REJECT_MS);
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
      discoverWarpTargets(oldGrid, { gridOnly: true });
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
      const fire = (fx) => {
        if (stage !== "open" || motionPaused || reducedMotionMQ.matches) return;
        fx.clearCardWaves(90);
        fx.trigger({
          mode: "card-center",
          originX: ox,
          originY: oy,
          cardEls,
          scrollEl: portfolioScroll,
          intensity: 0.78,
        });
      };
      if (waveFxInst) fire(waveFxInst);
      else loadWaveFx().then(fire).catch(() => {});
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
      const targets = discoverWarpTargets(viewInner, { gridOnly: false, includeChrome: true });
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
  if (stage === "open") openSeq++;

  const prevTab = activeTab;
  const canAnimateWave = stage === "open" && !reducedMotionMQ.matches && !motionPaused;
  const existingView = canAnimateWave ? portfolioMain.querySelector(".portfolio-view-inner") : null;
  let outgoingClone = null;
  let outgoingEls = [];
  let sdfOutgoingEls = [];

  if (existingView) {
    cardWarpCtrl.cleanup();
    discoverWarpTargets(existingView, { includeChrome: true });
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
  if (stage === "open") openSeq++;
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
  if (stage === "open") openSeq++;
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
