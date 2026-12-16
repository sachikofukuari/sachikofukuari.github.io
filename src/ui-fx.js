/**
 * Interactive UI Motion & Surface Craft Controller:
 * - Sidebar V11-inspired two-edge spring-stretching liquid indicator on #bottom-nav & .filter-pills
 * - Dock-style Gaussian proximity magnification wave & radial spotlight on #bottom-nav
 * - Moonlit frosted glass cursor-tracked specular surface & iridescent rim lighting on cards
 * - Subtle magnetic pull on top utility buttons & sakura-pearl click ripples
 */
export function createUiFx({
  bottomNav,
  liquidPill,
  scrollContainer = null,
  reducedMotionMQ,
  isPaused,
}) {
  const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const navButtons = bottomNav ? Array.from(bottomNav.querySelectorAll(".bottom-nav-btn[data-tab]")) : [];

  // 1. Two-Edge Elastic GPU-Only Liquid Indicator for #bottom-nav
  const pillState = {
    initialized: false,
    isReady: false,
    isSliding: false,
    left: 0,
    right: 0,
    vLeft: 0,
    vRight: 0,
    targetLeft: 0,
    targetRight: 0,
    targetWidth: 8,
    height: 40,
    top: 6,
    lastCssW: -1,
    lastCssH: -1,
    lastInvSx: -1,
    movingRight: true,
    raf: 0,
    lastTs: 0,
  };

  let navMetrics = null;
  function measureNavMetrics() {
    if (!bottomNav) {
      navMetrics = null;
      return null;
    }
    const navRect = bottomNav.getBoundingClientRect();
    const centers = new Float64Array(navButtons.length);
    for (let i = 0; i < navButtons.length; i++) {
      const r = navButtons[i].getBoundingClientRect();
      centers[i] = r.left + r.width * 0.5;
    }
    navMetrics = { navLeft: navRect.left, navTop: navRect.top, centers };
    return navMetrics;
  }

  function setPillSliding(sliding) {
    if (!liquidPill || pillState.isSliding === sliding) return;
    pillState.isSliding = sliding;
    liquidPill.classList.toggle("is-sliding", sliding);
  }

  function applyPillStyle() {
    if (!liquidPill) return;
    const width = Math.max(8, pillState.right - pillState.left);
    const targetW = Math.max(8, pillState.targetWidth);
    const sx = width / targetW;
    const invSx = 1 / Math.max(0.2, sx);
    liquidPill.style.transform = `translate3d(${pillState.left.toFixed(2)}px, ${pillState.top.toFixed(2)}px, 0) scaleX(${sx.toFixed(4)})`;
    if (Math.abs(invSx - pillState.lastInvSx) > 0.002) {
      pillState.lastInvSx = invSx;
      liquidPill.style.setProperty("--pill-inv-sx", invSx.toFixed(4));
    }
    if (!pillState.isReady) {
      pillState.isReady = true;
      liquidPill.classList.add("is-ready");
    }
  }

  function stepNavPill(now) {
    pillState.raf = 0;
    if (!liquidPill) return;
    const dt = pillState.lastTs ? Math.min(0.032, Math.max(0.004, (now - pillState.lastTs) * 0.001)) : 0.016;
    pillState.lastTs = now;

    // Leading edge races ahead while trailing edge follows slightly softer for liquid stretch
    const kLead = 330;
    const dLead = 24;
    const kTrail = 175;
    const dTrail = 20.5;

    const kL = pillState.movingRight ? kTrail : kLead;
    const dL = pillState.movingRight ? dTrail : dLead;
    const kR = pillState.movingRight ? kLead : kTrail;
    const dR = pillState.movingRight ? dLead : dTrail;

    const aL = (pillState.targetLeft - pillState.left) * kL - pillState.vLeft * dL;
    const aR = (pillState.targetRight - pillState.right) * kR - pillState.vRight * dR;

    pillState.vLeft += aL * dt;
    pillState.vRight += aR * dt;
    pillState.left += pillState.vLeft * dt;
    pillState.right += pillState.vRight * dt;

    if (pillState.right < pillState.left + 14) {
      const mid = (pillState.left + pillState.right) * 0.5;
      pillState.left = mid - 7;
      pillState.right = mid + 7;
    }

    const done =
      Math.abs(pillState.targetLeft - pillState.left) < 0.2 &&
      Math.abs(pillState.targetRight - pillState.right) < 0.2 &&
      Math.abs(pillState.vLeft) < 0.8 &&
      Math.abs(pillState.vRight) < 0.8;

    if (done) {
      pillState.left = pillState.targetLeft;
      pillState.right = pillState.targetRight;
      pillState.vLeft = 0;
      pillState.vRight = 0;
      pillState.lastTs = 0;
      applyPillStyle();
      setPillSliding(false);
      return;
    }

    applyPillStyle();
    pillState.raf = requestAnimationFrame(stepNavPill);
  }

  function syncNavPill(immediate = false) {
    if (!bottomNav || !liquidPill) return;
    const activeBtn = bottomNav.querySelector('.bottom-nav-btn[aria-current="page"]') || navButtons[0];
    if (!activeBtn) return;

    // Read all layout metrics together before any style mutations
    const nextLeft = activeBtn.offsetLeft;
    const nextRight = nextLeft + activeBtn.offsetWidth;
    const nextTop = activeBtn.offsetTop;
    const nextHeight = activeBtn.offsetHeight;
    const nextWidth = Math.max(8, nextRight - nextLeft);
    if (nextWidth < 4) return;

    pillState.top = nextTop;
    pillState.height = nextHeight;
    pillState.targetWidth = nextWidth;

    if (
      Math.abs(pillState.lastCssW - nextWidth) > 0.25 ||
      Math.abs(pillState.lastCssH - nextHeight) > 0.25
    ) {
      pillState.lastCssW = nextWidth;
      pillState.lastCssH = nextHeight;
      liquidPill.style.width = `${nextWidth.toFixed(2)}px`;
      liquidPill.style.height = `${nextHeight.toFixed(2)}px`;
    }

    navMetrics = null;

    const snap = immediate || !pillState.initialized || reducedMotionMQ.matches || isPaused();
    if (snap) {
      if (pillState.raf) {
        cancelAnimationFrame(pillState.raf);
        pillState.raf = 0;
      }
      pillState.lastTs = 0;
      pillState.initialized = true;
      pillState.left = pillState.targetLeft = nextLeft;
      pillState.right = pillState.targetRight = nextRight;
      pillState.vLeft = 0;
      pillState.vRight = 0;
      setPillSliding(false);
      applyPillStyle();
      return;
    }

    if (
      Math.abs(nextLeft - pillState.targetLeft) < 0.25 &&
      Math.abs(nextRight - pillState.targetRight) < 0.25 &&
      !pillState.raf
    ) {
      applyPillStyle();
      return;
    }

    const movingRight = nextLeft >= pillState.targetLeft;
    const tabChanged = Math.abs(nextLeft - pillState.targetLeft) >= 1 || Math.abs(nextRight - pillState.targetRight) >= 1;
    pillState.movingRight = movingRight;
    pillState.targetLeft = nextLeft;
    pillState.targetRight = nextRight;
    setPillSliding(true);
    if (tabChanged) pulseNavWave(activeBtn, movingRight);
    if (!pillState.raf) {
      pillState.lastTs = 0;
      pillState.raf = requestAnimationFrame(stepNavPill);
    }
  }

  let navWaveAnim = null;
  function pulseNavWave(activeBtn, movingRight) {
    const band = bottomNav?.querySelector(".nav-wave-sheen-band");
    if (!band || !bottomNav || reducedMotionMQ.matches || isPaused()) return;
    const navW = Math.max(120, bottomNav.offsetWidth);
    const prevMidX = (pillState.left + pillState.right) * 0.5;
    const targetMidX = activeBtn.offsetLeft + activeBtn.offsetWidth * 0.5;
    const bandHalf = 70;
    const startX = (Number.isFinite(prevMidX) ? prevMidX : targetMidX) - bandHalf;
    const overshot = (movingRight ? 28 : -28);
    const endX = Math.max(-bandHalf, Math.min(navW - bandHalf, targetMidX - bandHalf + overshot));
    if (navWaveAnim) {
      navWaveAnim.cancel();
      navWaveAnim = null;
    }
    navWaveAnim = band.animate(
      [
        { transform: `translate3d(${startX.toFixed(1)}px, 0, 0) scaleX(0.75)`, opacity: 0 },
        { transform: `translate3d(${((startX + endX) * 0.5).toFixed(1)}px, 0, 0) scaleX(1.35)`, opacity: 0.92, offset: 0.36 },
        { transform: `translate3d(${endX.toFixed(1)}px, 0, 0) scaleX(1.0)`, opacity: 0 },
      ],
      { duration: 480, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "none" }
    );
    navWaveAnim.onfinish = () => { navWaveAnim = null; };
    navWaveAnim.oncancel = () => { navWaveAnim = null; };
  }

  let lastObservedNavW = bottomNav ? bottomNav.offsetWidth : 0;
  const navRo = bottomNav
    ? new ResizeObserver(() => {
        const w = bottomNav.offsetWidth;
        if (Math.abs(w - lastObservedNavW) < 2) return;
        lastObservedNavW = w;
        navMetrics = null;
        if (!pillState.raf) syncNavPill(true);
      })
    : null;
  if (navRo && bottomNav) {
    navRo.observe(bottomNav);
    bottomNav.addEventListener(
      "transitionend",
      (e) => {
        if (e.target === bottomNav) navMetrics = null;
      },
      { passive: true }
    );
  }

  // 2. Sliding GPU-Only Liquid Indicator for .filter-pills (strict read-then-write, transient will-change)
  let lastFilterMetrics = null;
  let filterRo = null;
  let observedFilterBar = null;
  let lastFilterContainer = null;
  let filterAnim = null;
  let filterAnimPill = null;

  function cancelFilterAnim() {
    if (filterAnim) {
      filterAnim.onfinish = null;
      filterAnim.oncancel = null;
      filterAnim.cancel();
      filterAnim = null;
    }
    if (filterAnimPill) {
      filterAnimPill.classList.remove("is-sliding");
      filterAnimPill = null;
    }
  }

  function disconnectFilterObserver() {
    if (filterRo) {
      filterRo.disconnect();
      filterRo = null;
    }
    observedFilterBar = null;
  }

  function hasFilterMetricsChanged(bar) {
    const activeBtn = bar?.querySelector('.filter-pill[aria-pressed="true"]');
    if (!activeBtn || !lastFilterMetrics) return true;
    return (
      Math.abs(activeBtn.offsetLeft - lastFilterMetrics.left) > 0.5 ||
      Math.abs(activeBtn.offsetTop - lastFilterMetrics.top) > 0.5 ||
      Math.abs(activeBtn.offsetWidth - lastFilterMetrics.width) > 0.5 ||
      Math.abs(activeBtn.offsetHeight - lastFilterMetrics.height) > 0.5
    );
  }

  document.fonts?.ready?.then(() => {
    navMetrics = null;
    syncNavPill(true);
    if (lastFilterContainer && observedFilterBar?.isConnected && hasFilterMetricsChanged(observedFilterBar)) {
      syncFilterPills(lastFilterContainer, true);
    }
  });

  function syncFilterPills(container, immediate = false) {
    if (!container) {
      disconnectFilterObserver();
      lastFilterContainer = null;
      lastFilterMetrics = null;
      cancelFilterAnim();
      return;
    }
    const bar = container.querySelector(".filter-pills");
    if (!bar) {
      disconnectFilterObserver();
      lastFilterContainer = null;
      lastFilterMetrics = null;
      cancelFilterAnim();
      return;
    }
    const activeBtn = bar.querySelector('.filter-pill[aria-pressed="true"]');
    if (!activeBtn) return;

    // Read resting layout geometry FIRST before inserting or mutating .filter-liquid-pill
    const nextLeft = activeBtn.offsetLeft;
    const nextTop = activeBtn.offsetTop;
    const nextWidth = activeBtn.offsetWidth;
    const nextHeight = activeBtn.offsetHeight;
    if (nextWidth < 4) return;

    if (observedFilterBar && observedFilterBar !== bar) {
      disconnectFilterObserver();
    }
    lastFilterContainer = container;

    let pill = bar.querySelector(".filter-liquid-pill");
    if (!pill) {
      pill = document.createElement("span");
      pill.className = "filter-liquid-pill";
      pill.setAttribute("aria-hidden", "true");
      bar.prepend(pill);
    }

    const shouldAnimate =
      !immediate &&
      lastFilterMetrics &&
      (Math.abs(lastFilterMetrics.left - nextLeft) > 0.5 ||
        Math.abs(lastFilterMetrics.top - nextTop) > 0.5 ||
        Math.abs(lastFilterMetrics.width - nextWidth) > 0.5) &&
      !reducedMotionMQ.matches &&
      !isPaused();

    cancelFilterAnim();
    pill.style.width = `${nextWidth}px`;
    pill.style.height = `${nextHeight}px`;
    pill.style.transform = `translate3d(${nextLeft}px, ${nextTop}px, 0) scaleX(1)`;

    if (shouldAnimate && typeof pill.animate === "function") {
      const fromSx = Math.max(0.25, lastFilterMetrics.width / Math.max(8, nextWidth));
      pill.classList.add("is-sliding");
      filterAnimPill = pill;
      const anim = pill.animate(
        [
          { transform: `translate3d(${lastFilterMetrics.left}px, ${lastFilterMetrics.top}px, 0) scaleX(${fromSx.toFixed(4)})` },
          { transform: `translate3d(${nextLeft}px, ${nextTop}px, 0) scaleX(1)` },
        ],
        { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
      filterAnim = anim;
      const finishSlide = () => {
        if (filterAnim === anim) {
          filterAnim = null;
          filterAnimPill = null;
        }
        pill.classList.remove("is-sliding");
      };
      anim.onfinish = finishSlide;
      anim.oncancel = finishSlide;
    }

    lastFilterMetrics = { left: nextLeft, top: nextTop, width: nextWidth, height: nextHeight };

    if (observedFilterBar !== bar && typeof ResizeObserver === "function") {
      observedFilterBar = bar;
      filterRo = new ResizeObserver(() => {
        if (!bar.isConnected) {
          disconnectFilterObserver();
          return;
        }
        if (hasFilterMetricsChanged(bar)) {
          syncFilterPills(container, true);
        }
      });
      filterRo.observe(bar);
    }
  }

  // 3. rAF-Coalesced Dock Proximity Wave & Spotlight on #bottom-nav (fine-pointer desktop only)
  let navPtrRaf = 0;
  let hasNavEvt = false;
  let navPtrX = 0;
  let navPtrY = 0;
  let isNavLit = false;
  const lastDockScale = new Float64Array(navButtons.length).fill(1);
  const lastDockLift = new Float64Array(navButtons.length);

  function resetNavDock() {
    if (navPtrRaf) {
      cancelAnimationFrame(navPtrRaf);
      navPtrRaf = 0;
    }
    hasNavEvt = false;
    if (!bottomNav) return;
    if (isNavLit) {
      isNavLit = false;
      bottomNav.classList.remove("is-nav-lit");
    }
    for (let i = 0; i < navButtons.length; i++) {
      if (lastDockScale[i] !== 1) {
        lastDockScale[i] = 1;
        navButtons[i].style.removeProperty("--dock-scale");
      }
      if (lastDockLift[i] !== 0) {
        lastDockLift[i] = 0;
        navButtons[i].style.removeProperty("--dock-lift");
      }
    }
  }

  function flushNavPointer() {
    navPtrRaf = 0;
    if (!hasNavEvt || !bottomNav) return;
    hasNavEvt = false;
    const x = navPtrX;
    const y = navPtrY;
    const m = navMetrics || measureNavMetrics();
    if (!m) return;

    bottomNav.style.setProperty("--nav-mx", `${(x - m.navLeft).toFixed(1)}px`);
    bottomNav.style.setProperty("--nav-my", `${(y - m.navTop).toFixed(1)}px`);
    if (!isNavLit) {
      isNavLit = true;
      bottomNav.classList.add("is-nav-lit");
    }

    const invSigmaSq = 1 / (76 * 76);
    for (let i = 0; i < navButtons.length; i++) {
      const dist = x - m.centers[i];
      const prox = Math.exp(-(dist * dist) * invSigmaSq);
      const nextScale = prox > 0.003 ? 1 + prox * 0.075 : 1;
      const nextLift = prox > 0.003 ? -prox * 2.4 : 0;
      const btn = navButtons[i];
      if (Math.abs(nextScale - lastDockScale[i]) > 0.0015) {
        lastDockScale[i] = nextScale;
        if (nextScale === 1) btn.style.removeProperty("--dock-scale");
        else btn.style.setProperty("--dock-scale", nextScale.toFixed(3));
      }
      if (Math.abs(nextLift - lastDockLift[i]) > 0.03) {
        lastDockLift[i] = nextLift;
        if (nextLift === 0) btn.style.removeProperty("--dock-lift");
        else btn.style.setProperty("--dock-lift", `${nextLift.toFixed(2)}px`);
      }
    }
  }

  if (canHover && bottomNav) {
    bottomNav.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType === "touch" || reducedMotionMQ.matches || isPaused()) return;
        navPtrX = e.clientX;
        navPtrY = e.clientY;
        hasNavEvt = true;
        if (!navPtrRaf) navPtrRaf = requestAnimationFrame(flushNavPointer);
      },
      { passive: true }
    );
    bottomNav.addEventListener("pointerleave", resetNavDock, { passive: true });
  }

  // 4. rAF-Coalesced Specular Rim + Magnetic Utility Pull (fine-pointer desktop only)
  const CARD_SELECTOR = ".hero-card, .widget-card, .use-card, .work-card, .glass-panel, .link-row-card, [data-wave-card], [data-wave-auto=\"true\"]";
  const MAG_SELECTOR = ".back-intro-btn, .util-icon-btn";
  let activeLitCard = null;
  let activeLitCardRect = null;
  let activeMagBtn = null;
  let activeMagRect = null;
  let docPtrRaf = 0;
  let hasDocEvt = false;
  let docPtrX = 0;
  let docPtrY = 0;
  let docPtrTarget = null;

  function invalidateCachedHoverRects() {
    activeLitCardRect = null;
    activeMagRect = null;
    navMetrics = null;
  }

  function clearCardAndMagHighlights() {
    if (activeLitCard) {
      activeLitCard.classList.remove("is-card-lit");
      activeLitCard = null;
    }
    activeLitCardRect = null;
    if (activeMagBtn) {
      activeMagBtn.style.removeProperty("--mag-x");
      activeMagBtn.style.removeProperty("--mag-y");
      activeMagBtn = null;
    }
    activeMagRect = null;
  }

  function clearInteractiveHighlights() {
    if (docPtrRaf) {
      cancelAnimationFrame(docPtrRaf);
      docPtrRaf = 0;
    }
    hasDocEvt = false;
    docPtrTarget = null;
    clearCardAndMagHighlights();
    resetNavDock();
  }

  function flushDocPointer() {
    docPtrRaf = 0;
    if (!hasDocEvt) return;
    hasDocEvt = false;
    const x = docPtrX;
    const y = docPtrY;
    const rawTarget = docPtrTarget;
    docPtrTarget = null;

    if (reducedMotionMQ.matches || isPaused()) {
      if (activeLitCard || activeMagBtn) clearInteractiveHighlights();
      return;
    }

    const targetEl = rawTarget instanceof Element ? rawTarget : null;
    if (targetEl && bottomNav && bottomNav.contains(targetEl)) {
      if (activeLitCard || activeMagBtn) clearCardAndMagHighlights();
      return;
    }

    // Resolve DOM targets & read any uncached rects BEFORE mutating styles
    const card = targetEl?.closest(CARD_SELECTOR) || null;
    const mag = targetEl?.closest(MAG_SELECTOR) || null;

    let cardRect = card === activeLitCard ? activeLitCardRect : null;
    if (card && card.isConnected && !cardRect) {
      cardRect = card.getBoundingClientRect();
    }
    let magRect = mag === activeMagBtn ? activeMagRect : null;
    if (mag && mag.isConnected && !magRect) {
      magRect = mag.getBoundingClientRect();
    }

    // Batch writes after reads
    if (card !== activeLitCard) {
      activeLitCard?.classList.remove("is-card-lit");
      activeLitCard = card;
    }
    activeLitCardRect = cardRect;
    if (card && cardRect) {
      card.style.setProperty("--card-mx", `${(x - cardRect.left).toFixed(1)}px`);
      card.style.setProperty("--card-my", `${(y - cardRect.top).toFixed(1)}px`);
      if (!card.classList.contains("is-card-lit")) {
        card.classList.add("is-card-lit");
      }
    }

    if (mag !== activeMagBtn) {
      if (activeMagBtn) {
        activeMagBtn.style.removeProperty("--mag-x");
        activeMagBtn.style.removeProperty("--mag-y");
      }
      activeMagBtn = mag;
    }
    activeMagRect = magRect;
    if (mag && magRect) {
      const dx = Math.max(-1, Math.min(1, (x - (magRect.left + magRect.width * 0.5)) / Math.max(1, magRect.width * 0.6)));
      const dy = Math.max(-1, Math.min(1, (y - (magRect.top + magRect.height * 0.5)) / Math.max(1, magRect.height * 0.6)));
      mag.style.setProperty("--mag-x", `${(dx * 3.5).toFixed(2)}px`);
      mag.style.setProperty("--mag-y", `${(dy * 3.5).toFixed(2)}px`);
    }
  }

  if (canHover) {
    document.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType === "touch" || reducedMotionMQ.matches || isPaused()) {
          if (activeLitCard || activeMagBtn) clearInteractiveHighlights();
          return;
        }
        docPtrX = e.clientX;
        docPtrY = e.clientY;
        docPtrTarget = e.target;
        hasDocEvt = true;
        if (!docPtrRaf) docPtrRaf = requestAnimationFrame(flushDocPointer);
      },
      { passive: true }
    );

    scrollContainer?.addEventListener("scroll", () => { activeLitCardRect = null; }, { passive: true });
    window.addEventListener("resize", invalidateCachedHoverRects, { passive: true });
    document.documentElement.addEventListener("pointerleave", clearInteractiveHighlights, { passive: true });
    window.addEventListener("blur", clearInteractiveHighlights, { passive: true });
  }

  // 5. Delicate Sakura-Pearl Click Ripples on Interactive Chips & Buttons
  const RIPPLE_SELECTOR = ".action-chip-btn, .hero-primary-btn, .filter-pill, .yt-play-btn, .bottom-nav-btn";
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (reducedMotionMQ.matches || isPaused()) return;
      const el = e.target instanceof Element ? e.target.closest(RIPPLE_SELECTOR) : null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      const size = Math.max(r.width, r.height) * 1.45;
      const ripple = document.createElement("span");
      ripple.className = "ui-click-ripple";
      ripple.setAttribute("aria-hidden", "true");
      ripple.style.width = `${size.toFixed(1)}px`;
      ripple.style.height = `${size.toFixed(1)}px`;
      ripple.style.left = `${(e.clientX - r.left - size * 0.5).toFixed(1)}px`;
      ripple.style.top = `${(e.clientY - r.top - size * 0.5).toFixed(1)}px`;
      el.appendChild(ripple);
      let fallbackTimer = 0;
      const cleanup = () => {
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = 0;
        }
        ripple.remove();
      };
      ripple.addEventListener("animationend", cleanup, { once: true });
      fallbackTimer = setTimeout(cleanup, 650);
    },
    { passive: true }
  );

  return {
    syncNavPill,
    syncFilterPills,
    clearInteractiveHighlights,
  };
}
