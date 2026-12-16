/**
 * Interactive "Hello, im Ari" write-on sweep, localized cursor glow (`--cg`),
 * and spring-damped per-character float physics.
 */
export function createGreetingController({
  introGreeting,
  introCue,
  reducedMotionMQ,
  isPaused,
  isIntroStage,
  isPageInactive,
}) {
  const greetingChars = [];
  const activeWriteAnims = [];
  let cueTimer = 0;
  let writeDoneTimer = 0;
  let preMeasureRaf = 0;
  let charsMeasured = false;
  const writeState = {
    startedOnce: false,
  };
  const hoverState = {
    active: false,
    atRest: true,
    isInteractingClass: false,
    px: 0,
    py: 0,
    curGx: 0,
    curGy: 0,
    curRx: 0,
    curRy: 0,
    viewW: Math.max(1, window.innerWidth),
    viewH: Math.max(1, window.innerHeight),
    rafId: 0,
    lastTs: 0,
  };

  function getLines(introObj, loc) {
    const rawLines = loc(introObj, "greetingLines", null);
    if (Array.isArray(rawLines) && rawLines.length > 0) {
      return rawLines.map((l) => String(l));
    }
    const text = String(loc(introObj, "greeting", "Hello, im Ari"));
    const commaIdx = text.indexOf(",");
    if (commaIdx !== -1 && commaIdx < text.length - 2) {
      return [text.slice(0, commaIdx + 1).trim(), text.slice(commaIdx + 1).trim()];
    }
    return [text];
  }

  function buildChars(lines) {
    if (!introGreeting) return;
    if (preMeasureRaf) {
      cancelAnimationFrame(preMeasureRaf);
      preMeasureRaf = 0;
    }
    introGreeting.setAttribute("aria-label", lines.join(" "));
    introGreeting.textContent = "";
    greetingChars.length = 0;
    charsMeasured = false;

    const frag = document.createDocumentFragment();
    for (const lineStr of lines) {
      const lineEl = document.createElement("span");
      lineEl.className = "greeting-line";
      lineEl.setAttribute("aria-hidden", "true");

      for (const ch of lineStr) {
        if (/\s/.test(ch)) {
          const sp = document.createElement("span");
          sp.className = "greeting-space";
          sp.setAttribute("aria-hidden", "true");
          sp.textContent = "\u00A0";
          lineEl.appendChild(sp);
        } else {
          const span = document.createElement("span");
          span.className = "greeting-char";
          span.setAttribute("aria-hidden", "true");
          span.textContent = ch;
          lineEl.appendChild(span);
          greetingChars.push({
            el: span,
            cx: 0,
            cy: 0,
            curX: 0,
            curY: 0,
            curS: 1,
            curR: 0,
            curG: 0,
            appliedG: 0,
            isLit: false,
            atRest: true,
          });
        }
      }
      frag.appendChild(lineEl);
    }
    introGreeting.appendChild(frag);
  }

  function revealCue() {
    introCue?.classList.add("is-cue-ready");
  }

  function hideCue() {
    introCue?.classList.remove("is-cue-ready");
  }

  function schedulePreMeasure() {
    if (preMeasureRaf || charsMeasured || document.hidden || isPageInactive() || !isIntroStage()) return;
    preMeasureRaf = requestAnimationFrame(() => {
      preMeasureRaf = 0;
      if (!charsMeasured && !document.hidden && !isPageInactive() && isIntroStage()) {
        measureChars();
      }
    });
  }

  function clearWriteMasks(shouldRevealCue = true) {
    clearTimeout(cueTimer);
    cueTimer = 0;
    clearTimeout(writeDoneTimer);
    writeDoneTimer = 0;
    for (let i = 0; i < activeWriteAnims.length; i++) {
      try {
        activeWriteAnims[i].cancel();
      } catch {
        // Ignore cancelled WAAPI animations
      }
    }
    activeWriteAnims.length = 0;
    if (shouldRevealCue && writeState.startedOnce) {
      revealCue();
    }
    if (!introGreeting) return;
    introGreeting.classList.remove("is-writing");
  }

  function measureChars() {
    hoverState.viewW = Math.max(1, window.innerWidth);
    hoverState.viewH = Math.max(1, window.innerHeight);
    if (!introGreeting || greetingChars.length === 0) return;
    for (let i = 0; i < greetingChars.length; i++) {
      const item = greetingChars[i];
      const rect = item.el.getBoundingClientRect();
      item.cx = rect.left + rect.width * 0.5 - hoverState.curGx - item.curX;
      item.cy = rect.top + rect.height * 0.5 - hoverState.curGy - item.curY;
    }
    charsMeasured = true;
  }

  function playWriteAnimation(delayMs = 0) {
    if (!introGreeting) return;
    clearWriteMasks(false);
    hideCue();
    charsMeasured = false;

    if (isPaused() || reducedMotionMQ.matches || document.hidden || isPageInactive() || !isIntroStage()) {
      introGreeting.classList.add("is-ready");
      revealCue();
      schedulePreMeasure();
      return;
    }

    const baseDelay = Math.max(0, Number(delayMs) || 0);
    const count = greetingChars.length;
    introGreeting.classList.add("is-writing", "is-ready");

    for (let i = 0; i < count; i++) {
      const el = greetingChars[i].el;
      if (typeof el.animate !== "function") continue;
      const charDelay = Math.round(baseDelay + (i / Math.max(1, count - 1)) * 520);
      const anim = el.animate(
        [
          { opacity: 0, transform: "translate3d(-8px, 6px, 0) scale(0.92)" },
          { opacity: 1, transform: "translate3d(0px, 0px, 0) scale(1)" },
        ],
        {
          duration: 360,
          delay: charDelay,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "backwards",
        }
      );
      activeWriteAnims.push(anim);
    }

    cueTimer = setTimeout(() => {
      cueTimer = 0;
      if (isIntroStage()) revealCue();
    }, baseDelay + 640);

    writeDoneTimer = setTimeout(() => {
      writeDoneTimer = 0;
      clearWriteMasks(true);
      schedulePreMeasure();
    }, baseDelay + 950);
  }

  function setInteractingClass(flag) {
    if (!introGreeting || hoverState.isInteractingClass === flag) return;
    hoverState.isInteractingClass = flag;
    introGreeting.classList.toggle("is-interacting", flag);
  }

  function clearCharInlineStyles(item) {
    if (!item.atRest) {
      item.atRest = true;
      item.el.style.transform = "";
    }
    if (item.appliedG !== 0) {
      item.appliedG = 0;
      item.el.style.removeProperty("--cg");
    }
    if (item.isLit) {
      item.isLit = false;
      item.el.classList.remove("is-lit");
    }
  }

  function stepHoverFrame(now) {
    hoverState.rafId = 0;
    if (!introGreeting) return;
    if (document.hidden || isPageInactive() || !isIntroStage()) {
      resetImmediate();
      return;
    }

    const dt = hoverState.lastTs ? Math.min(0.05, Math.max(0.001, (now - hoverState.lastTs) * 0.001)) : 0.016;
    hoverState.lastTs = now;
    const ease = 1 - Math.exp(-dt * 12);
    const interactive = hoverState.active && !isPaused() && !reducedMotionMQ.matches;

    let tgtGx = 0;
    let tgtGy = 0;
    let tgtRx = 0;
    let tgtRy = 0;

    if (interactive) {
      const halfW = Math.max(1, hoverState.viewW * 0.5);
      const halfH = Math.max(1, hoverState.viewH * 0.5);
      const normX = Math.max(-1, Math.min(1, (hoverState.px - halfW) / halfW));
      const normY = Math.max(-1, Math.min(1, (hoverState.py - halfH) / halfH));
      tgtGx = normX * 14;
      tgtGy = normY * 8;
      tgtRx = -normY * 7;
      tgtRy = normX * 9;
    }

    hoverState.curGx += (tgtGx - hoverState.curGx) * ease;
    hoverState.curGy += (tgtGy - hoverState.curGy) * ease;
    hoverState.curRx += (tgtRx - hoverState.curRx) * ease;
    hoverState.curRy += (tgtRy - hoverState.curRy) * ease;

    let maxDelta = Math.max(
      Math.abs(tgtGx - hoverState.curGx),
      Math.abs(tgtGy - hoverState.curGy),
      Math.abs(tgtRx - hoverState.curRx),
      Math.abs(tgtRy - hoverState.curRy)
    );

    const groupIdle =
      !interactive &&
      Math.abs(hoverState.curGx) < 0.015 &&
      Math.abs(hoverState.curGy) < 0.015 &&
      Math.abs(hoverState.curRx) < 0.015 &&
      Math.abs(hoverState.curRy) < 0.015;

    if (groupIdle) {
      hoverState.curGx = 0;
      hoverState.curGy = 0;
      hoverState.curRx = 0;
      hoverState.curRy = 0;
      introGreeting.style.transform = "";
    } else {
      introGreeting.style.transform = `translate3d(${hoverState.curGx.toFixed(2)}px, ${hoverState.curGy.toFixed(2)}px, 0) rotateX(${hoverState.curRx.toFixed(2)}deg) rotateY(${hoverState.curRy.toFixed(2)}deg)`;
    }

    const radius = 175;
    const radiusSq = radius * radius;
    const px = hoverState.px;
    const py = hoverState.py;
    const gx = hoverState.curGx;
    const gy = hoverState.curGy;

    for (let i = 0; i < greetingChars.length; i++) {
      const item = greetingChars[i];
      let tgtCx = 0;
      let tgtCy = 0;
      let tgtCs = 1;
      let tgtCr = 0;
      let tgtCg = 0;

      if (interactive) {
        const dx = item.cx + gx - px;
        const dy = item.cy + gy - py;
        const distSq = dx * dx + dy * dy;
        if (distSq < radiusSq) {
          const dist = Math.sqrt(distSq);
          const prox = Math.pow(1 - dist / radius, 1.55);
          tgtCx = dist > 1 ? (dx / dist) * prox * 6 : 0;
          tgtCy = -prox * 11;
          tgtCs = 1 + prox * 0.22;
          tgtCr = Math.max(-7, Math.min(7, (dx / radius) * -10 * prox));
          tgtCg = prox;
        }
      }

      // Skip all math & DOM mutations on characters already resting outside interaction radius
      if (item.atRest && !item.isLit && tgtCg === 0) {
        continue;
      }

      item.curX += (tgtCx - item.curX) * ease;
      item.curY += (tgtCy - item.curY) * ease;
      item.curS += (tgtCs - item.curS) * ease;
      item.curR += (tgtCr - item.curR) * ease;
      item.curG += (tgtCg - item.curG) * ease;

      const charDelta = Math.max(
        Math.abs(tgtCx - item.curX),
        Math.abs(tgtCy - item.curY),
        Math.abs(tgtCs - item.curS) * 40,
        Math.abs(tgtCr - item.curR),
        Math.abs(tgtCg - item.curG) * 30
      );
      if (charDelta > maxDelta) maxDelta = charDelta;

      const settledToRest =
        tgtCg === 0 &&
        Math.abs(item.curX) < 0.02 &&
        Math.abs(item.curY) < 0.02 &&
        Math.abs(1 - item.curS) < 0.0008 &&
        Math.abs(item.curR) < 0.02 &&
        item.curG < 0.006;

      if (settledToRest) {
        item.curX = 0;
        item.curY = 0;
        item.curS = 1;
        item.curR = 0;
        item.curG = 0;
        clearCharInlineStyles(item);
        continue;
      }

      item.atRest = false;
      item.el.style.transform = `translate3d(${item.curX.toFixed(2)}px, ${item.curY.toFixed(2)}px, 0) scale(${item.curS.toFixed(3)}) rotate(${item.curR.toFixed(2)}deg)`;

      const nextLit = item.curG > 0.008;
      if (nextLit !== item.isLit) {
        item.isLit = nextLit;
        item.el.classList.toggle("is-lit", nextLit);
      }
      if (nextLit) {
        if (Math.abs(item.curG - item.appliedG) >= 0.012 || Math.abs(tgtCg - item.curG) < 0.012) {
          item.appliedG = item.curG;
          item.el.style.setProperty("--cg", item.curG.toFixed(3));
        }
      } else if (item.appliedG !== 0) {
        item.appliedG = 0;
        item.el.style.removeProperty("--cg");
      }
    }

    if (maxDelta > 0.015) {
      hoverState.atRest = false;
      setInteractingClass(true);
      hoverState.rafId = requestAnimationFrame(stepHoverFrame);
    } else {
      hoverState.atRest = !interactive && groupIdle;
      setInteractingClass(false);
      hoverState.lastTs = 0;
    }
  }

  function wakeHoverFrame() {
    if (!hoverState.rafId && !document.hidden && !isPageInactive() && isIntroStage()) {
      hoverState.rafId = requestAnimationFrame(stepHoverFrame);
    }
  }

  function resetImmediate() {
    if (hoverState.rafId) {
      cancelAnimationFrame(hoverState.rafId);
      hoverState.rafId = 0;
    }
    hoverState.lastTs = 0;
    hoverState.active = false;
    hoverState.atRest = true;
    hoverState.curGx = 0;
    hoverState.curGy = 0;
    hoverState.curRx = 0;
    hoverState.curRy = 0;
    if (!introGreeting) return;
    setInteractingClass(false);
    introGreeting.style.transform = "";
    for (let i = 0; i < greetingChars.length; i++) {
      const item = greetingChars[i];
      item.curX = 0;
      item.curY = 0;
      item.curS = 1;
      item.curR = 0;
      item.curG = 0;
      clearCharInlineStyles(item);
    }
  }

  function resetMotion() {
    hoverState.active = false;
    if (hoverState.atRest) return;
    if (document.hidden || isPageInactive() || !isIntroStage() || isPaused() || reducedMotionMQ.matches) {
      resetImmediate();
    } else {
      wakeHoverFrame();
    }
  }

  function initInitialMaskAndEvents(introCfg, loc, onPointerResume) {
    if (!introGreeting) return;
    const lines = getLines(introCfg, loc);
    buildChars(lines);
    const sampleText = lines.join(" ");

    let fallbackTimerId = 0;
    const runInitialWrite = () => {
      if (fallbackTimerId) {
        clearTimeout(fallbackTimerId);
        fallbackTimerId = 0;
      }
      if (writeState.startedOnce) return;
      writeState.startedOnce = true;
      playWriteAnimation();
    };

    if (document.fonts && typeof document.fonts.load === "function") {
      const fontReady = Promise.all([
        document.fonts.load('700 48px "1FTV VIP Alpha Brights"', sampleText),
        document.fonts.ready,
      ]).catch(() => {});
      const fallbackTimer = new Promise((resolve) => {
        fallbackTimerId = setTimeout(resolve, 2500);
      });
      Promise.race([fontReady, fallbackTimer]).then(runInitialWrite);
    } else if (document.fonts?.ready) {
      const fallbackTimer = new Promise((resolve) => {
        fallbackTimerId = setTimeout(resolve, 2500);
      });
      Promise.race([document.fonts.ready, fallbackTimer]).then(runInitialWrite);
    } else {
      runInitialWrite();
    }

    window.addEventListener(
      "resize",
      () => {
        hoverState.viewW = Math.max(1, window.innerWidth);
        hoverState.viewH = Math.max(1, window.innerHeight);
        charsMeasured = false;
        if (!isIntroStage()) {
          clearWriteMasks();
        }
      },
      { passive: true }
    );
    window.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType === "touch" || !isIntroStage() || isPaused() || reducedMotionMQ.matches) return;
        onPointerResume();
        if (document.hidden) return;
        if (!charsMeasured) measureChars();
        hoverState.px = e.clientX;
        hoverState.py = e.clientY;
        hoverState.active = true;
        hoverState.atRest = false;
        wakeHoverFrame();
      },
      { passive: true }
    );
    document.documentElement.addEventListener("pointerleave", resetMotion, { passive: true });
    window.addEventListener("blur", resetMotion, { passive: true });
    reducedMotionMQ.addEventListener("change", resetMotion);
  }

  return {
    getLines,
    buildChars,
    clearWriteMasks,
    playWriteAnimation,
    measureChars,
    resetImmediate,
    resetMotion,
    initInitialMaskAndEvents,
  };
}
