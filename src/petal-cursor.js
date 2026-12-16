import { isTouchDevice as detectTouchDevice } from "./utils.js";

/**
 * Smooth Falling-Petal Cursor Trail
 * Runs continuously over the intro scene and every portfolio view.
 *
 * - Keeps native OS cursor while spawning distance-interpolated falling petals.
 * - Pre-renders multi-tone pink petal sprites to offscreen canvases for 60/120fps draw calls.
 * - Automatically pauses on touch input, hidden tab, manual motion pause, or reduced motion.
 */
export function createPetalCursor(canvas, options) {
    let disposed = false;
    let paused = !!(options && options.paused);
    const isOuterStage = typeof options?.isOuterStage === "function" ? options.isOuterStage : () => false;

    if (!canvas) {
      return {
        emitWavePuff() {},
        setPaused() {},
        destroy() {},
      };
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return {
        emitWavePuff() {},
        setPaused() {},
        destroy() {},
      };
    }

    const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
    const isTouchOnly = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
    const isTouchDevice = detectTouchDevice();
    const cursorInitMs = performance.now();

    // Pre-rendered glowing sakura petal sprites for Darker Rose theme
    const darkPalette = [
      ["#ff9ac6", "#ffd5e7", "#fff5fa"],
      ["#f27eb0", "#ffc1dd", "#fff0f7"],
      ["#e888c2", "#f9caea", "#fff5fb"],
      ["#ffadc9", "#ffe0ec", "#ffffff"],
      ["#de6e9e", "#f7accb", "#ffeaf3"],
    ];

    const SPRITE_SIZE = 40;
    let sprites = [];

    function buildPetalSprite(colors) {
      const off = document.createElement("canvas");
      off.width = SPRITE_SIZE;
      off.height = SPRITE_SIZE;
      const g = off.getContext("2d");
      g.translate(SPRITE_SIZE / 2, SPRITE_SIZE / 2);

      const grad = g.createLinearGradient(0, 14, 0, -14);
      grad.addColorStop(0, colors[0]);
      grad.addColorStop(0.55, colors[1]);
      grad.addColorStop(1, colors[2]);

      g.shadowColor = colors[1];
      g.shadowBlur = 4;
      g.fillStyle = grad;

      // Delicate notched sakura / lotus petal silhouette
      g.beginPath();
      g.moveTo(0, 13);
      g.bezierCurveTo(-9, 8, -12, -4, -6.5, -12);
      g.quadraticCurveTo(-2.5, -14.5, 0, -10.5);
      g.quadraticCurveTo(2.5, -14.5, 6.5, -12);
      g.bezierCurveTo(12, -4, 9, 8, 0, 13);
      g.closePath();
      g.fill();

      // Fine central petal vein
      g.shadowBlur = 0;
      g.strokeStyle = "rgba(255, 255, 255, 0.42)";
      g.lineWidth = 0.85;
      g.beginPath();
      g.moveTo(0, 11);
      g.quadraticCurveTo(0.8, 0, 0, -8);
      g.stroke();

      return off;
    }

    sprites = darkPalette.map(buildPetalSprite);

    const AMBIENT_SPRITE_SIZE = 52;
    function buildBacklitPetalSprite(colors) {
      const off = document.createElement("canvas");
      off.width = AMBIENT_SPRITE_SIZE;
      off.height = AMBIENT_SPRITE_SIZE;
      const g = off.getContext("2d");
      g.translate(AMBIENT_SPRITE_SIZE / 2, AMBIENT_SPRITE_SIZE / 2);

      // Soft celestial backlit sakura aura
      const aura = g.createRadialGradient(0, 0, 2, 0, 0, 24);
      aura.addColorStop(0, "rgba(255, 224, 242, 0.34)");
      aura.addColorStop(0.55, "rgba(248, 152, 206, 0.12)");
      aura.addColorStop(1, "rgba(248, 152, 206, 0)");
      g.fillStyle = aura;
      g.beginPath();
      g.arc(0, 0, 24, 0, Math.PI * 2);
      g.fill();

      const grad = g.createLinearGradient(0, 15, 0, -15);
      grad.addColorStop(0, colors[0]);
      grad.addColorStop(0.5, colors[1]);
      grad.addColorStop(1, "#ffffff");
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, 14);
      g.bezierCurveTo(-10, 8.5, -13, -4, -7, -13);
      g.quadraticCurveTo(-2.5, -15.5, 0, -11);
      g.quadraticCurveTo(2.5, -15.5, 7, -13);
      g.bezierCurveTo(13, -4, 10, 8.5, 0, 14);
      g.closePath();
      g.fill();
      return off;
    }
    const backlitSprites = darkPalette.slice(0, 3).map(buildBacklitPetalSprite);

    const isSmall =
      window.innerWidth <= 820 ||
      (window.matchMedia("(pointer: coarse)").matches &&
        Math.min(window.innerWidth, window.innerHeight) <= 900);
    const maxDpr = 1.0;

    let dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    let viewW = window.innerWidth;
    let viewH = window.innerHeight;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      viewW = Math.max(1, window.innerWidth);
      viewH = Math.max(1, window.innerHeight);
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
    }
    resize();

    const MAX_PETALS = isSmall ? 45 : 70;
    const AMBIENT_COUNT = isTouchOnly ? 3 : 5;
    const petals = [];
    const ambientPetals = [];
    let raf = 0;
    let lastTime = 0;
    let windowBlurred = false;
    let hasDirty = false;
    const prevDirty = { x: 0, y: 0, w: 0, h: 0 };

    function makeAmbientPetal(randomY = false) {
      const startTop = !randomY && Math.random() < 0.72;
      return {
        x: randomY ? Math.random() * viewW : startTop ? Math.random() * viewW * 1.15 - viewW * 0.15 : -28,
        y: randomY ? Math.random() * viewH : startTop ? -26 - Math.random() * 60 : Math.random() * viewH * 0.6,
        vx: 11 + Math.random() * 14,
        vy: 14 + Math.random() * 13,
        size: 0.46 + Math.random() * 0.36,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.85,
        swayPhase: Math.random() * Math.PI * 2,
        swayFreq: 0.55 + Math.random() * 0.55,
        swayAmp: 12 + Math.random() * 14,
        tumblePhase: Math.random() * Math.PI * 2,
        tumbleSpeed: 0.85 + Math.random() * 0.95,
        breathPhase: Math.random() * Math.PI * 2,
        baseAlpha: 0.26 + Math.random() * 0.18,
        spriteIdx: Math.floor(Math.random() * backlitSprites.length),
      };
    }

    for (let i = 0; i < AMBIENT_COUNT; i++) {
      ambientPetals.push(makeAmbientPetal(true));
    }

    let hasPointer = false;
    let lastSpawnX = 0;
    let lastSpawnY = 0;
    let smoothX = 0;
    let smoothY = 0;
    let prevMoveX = 0;
    let prevMoveY = 0;
    let lastMoveTime = 0;
    let gustEma = 0;

    function isBackgrounded() {
      return document.hidden || windowBlurred;
    }

    function spawnPetal(x, y, vx, vy, burst, whip = 0) {
      if (petals.length >= MAX_PETALS) {
        petals.shift();
      }
      petals.push({
        x,
        y,
        vx,
        vy,
        size: (burst ? 0.56 : 0.48) + Math.random() * 0.44 + Math.min(0.18, whip * 0.08),
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * (3.1 + whip * 3.0),
        swayPhase: Math.random() * Math.PI * 2,
        swayFreq: 2.2 + Math.random() * 2.1,
        swayAmp: 22 + Math.random() * 28,
        tumblePhase: Math.random() * Math.PI * 2,
        tumbleSpeed: 2.6 + Math.random() * 3.0 + whip * 2.6,
        terminalVy: 46 + Math.random() * 44,
        whip,
        age: 0,
        life: (burst ? 1.55 : 1.35) + Math.random() * 0.85 + Math.min(0.35, whip * 0.16),
        spriteIdx: Math.floor(Math.random() * 5),
      });
    }

    function wake() {
      if (!raf && !disposed && !paused && !reducedMQ.matches && !isBackgrounded() && (petals.length > 0 || ambientPetals.length > 0)) {
        lastTime = 0;
        raf = requestAnimationFrame(tick);
      }
    }

    function clearCanvas() {
      hasDirty = false;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    function tick(now) {
      raf = 0;
      if (disposed || paused || reducedMQ.matches || isBackgrounded()) {
        if (reducedMQ.matches || paused) {
          petals.length = 0;
          clearCanvas();
        }
        return;
      }

      // Pace ambient-only idle frames to ~25fps; run full refresh during cursor/wave bursts
      if (petals.length === 0 && lastTime && now - lastTime < 40) {
        raf = requestAnimationFrame(tick);
        return;
      }

      const dt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001)) : 0.016;
      lastTime = now;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (hasDirty) {
        ctx.clearRect(prevDirty.x, prevDirty.y, prevDirty.w, prevDirty.h);
      } else {
        ctx.clearRect(0, 0, viewW, viewH);
      }

      const dampVxCalm = Math.exp(-dt * 2.4);
      const dampVxWhip = Math.exp(-dt * 1.95);
      const dampVy = 1 - Math.exp(-dt * 2.2);
      let minX = viewW;
      let minY = viewH;
      let maxX = 0;
      let maxY = 0;
      let drewAny = false;

      // 1. Slow dreamy backlit ambient drifters
      for (let i = 0; i < ambientPetals.length; i++) {
        const a = ambientPetals[i];
        a.swayPhase += dt * a.swayFreq;
        a.tumblePhase += dt * a.tumbleSpeed;
        a.breathPhase += dt * 0.9;
        a.angle += a.spin * dt;
        a.x += (a.vx + Math.sin(a.swayPhase) * a.swayAmp) * dt;
        a.y += a.vy * dt;

        if (a.y > viewH + 40 || a.x > viewW + 44) {
          ambientPetals[i] = makeAmbientPetal(false);
          continue;
        }

        const edgeX = Math.min(1, Math.min(a.x + 24, viewW + 24 - a.x) / 64);
        const edgeY = Math.min(1, Math.min(a.y + 24, viewH + 24 - a.y) / 64);
        const alpha = a.baseAlpha * (0.76 + 0.24 * Math.sin(a.breathPhase)) * Math.max(0, Math.min(edgeX, edgeY));
        if (alpha <= 0.006) continue;

        const flipScale = 0.34 + 0.66 * Math.abs(Math.cos(a.tumblePhase));
        const cosA = Math.cos(a.angle);
        const sinA = Math.sin(a.angle);
        const spr = backlitSprites[a.spriteIdx];
        const drawSize = AMBIENT_SPRITE_SIZE * a.size;
        const halfExtent = drawSize * 0.72 + 2;

        if (a.x - halfExtent < minX) minX = a.x - halfExtent;
        if (a.y - halfExtent < minY) minY = a.y - halfExtent;
        if (a.x + halfExtent > maxX) maxX = a.x + halfExtent;
        if (a.y + halfExtent > maxY) maxY = a.y + halfExtent;
        drewAny = true;

        ctx.globalAlpha = alpha;
        ctx.setTransform(
          cosA * dpr,
          sinA * dpr,
          -sinA * flipScale * dpr,
          cosA * flipScale * dpr,
          a.x * dpr,
          a.y * dpr
        );
        ctx.drawImage(spr, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
      }

      // 2. Interactive cursor-trail & wave wind-puff petals
      for (let i = petals.length - 1; i >= 0; i--) {
        const p = petals[i];
        p.age += dt;
        if (p.age >= p.life || p.y > viewH + 48) {
          petals.splice(i, 1);
          continue;
        }

        const progress = p.age / p.life;
        // Ease velocity smoothly toward terminal gravity drift + gentle sinusoidal breeze
        p.vx *= p.whip > 0.35 ? dampVxWhip : dampVxCalm;
        p.vy += (p.terminalVy - p.vy) * dampVy;
        const breeze = Math.cos(p.age * p.swayFreq + p.swayPhase) * p.swayAmp;

        p.x += (p.vx + breeze) * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
        p.tumblePhase += p.tumbleSpeed * dt;

        // Smooth fade-in (0..0.12) & cubic fade-out (0.62..1.0)
        const fadeIn = Math.min(1, progress / 0.12);
        const fadeOut = progress > 0.62 ? Math.pow(1 - (progress - 0.62) / 0.38, 1.5) : 1;
        const alpha = fadeIn * fadeOut * 0.9;
        if (alpha <= 0.005) continue;

        const flipScale = 0.28 + 0.72 * Math.abs(Math.cos(p.tumblePhase));
        const cosA = Math.cos(p.angle);
        const sinA = Math.sin(p.angle);
        const spr = sprites[p.spriteIdx];
        const drawSize = SPRITE_SIZE * p.size;
        const halfExtent = drawSize * 0.75 + 2;

        if (p.x - halfExtent < minX) minX = p.x - halfExtent;
        if (p.y - halfExtent < minY) minY = p.y - halfExtent;
        if (p.x + halfExtent > maxX) maxX = p.x + halfExtent;
        if (p.y + halfExtent > maxY) maxY = p.y + halfExtent;
        drewAny = true;

        ctx.globalAlpha = alpha;
        ctx.setTransform(
          cosA * dpr,
          sinA * dpr,
          -sinA * flipScale * dpr,
          cosA * flipScale * dpr,
          p.x * dpr,
          p.y * dpr
        );
        ctx.drawImage(spr, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
      }
      ctx.globalAlpha = 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (drewAny) {
        const cx = Math.max(0, Math.floor(minX) - 1);
        const cy = Math.max(0, Math.floor(minY) - 1);
        const cw = Math.min(viewW - cx, Math.ceil(maxX) + 1 - cx);
        const ch = Math.min(viewH - cy, Math.ceil(maxY) + 1 - cy);
        if (cw > 0 && ch > 0) {
          prevDirty.x = cx;
          prevDirty.y = cy;
          prevDirty.w = cw;
          prevDirty.h = ch;
          hasDirty = true;
        } else {
          hasDirty = false;
        }
      } else {
        hasDirty = false;
      }

      if (petals.length > 0 || ambientPetals.length > 0) {
        raf = requestAnimationFrame(tick);
      } else {
        clearCanvas();
      }
    }

    function onPointerMove(e) {
      if (e.pointerType === "touch" || paused || reducedMQ.matches) return;
      if (windowBlurred && !document.hidden) {
        windowBlurred = false;
        wake();
      }
      if (document.hidden) return;
      const now = performance.now();
      const x = e.clientX;
      const y = e.clientY;

      if (!hasPointer || now - lastMoveTime > 180) {
        hasPointer = true;
        smoothX = x;
        smoothY = y;
        prevMoveX = x;
        prevMoveY = y;
        lastSpawnX = x;
        lastSpawnY = y;
        lastMoveTime = now;
        gustEma = 0;
        spawnPetal(x, y, (Math.random() - 0.5) * 18, 12 + Math.random() * 14, false);
        wake();
        return;
      }

      const dtMove = Math.max(0.005, (now - lastMoveTime) * 0.001);
      const stepPx = Math.hypot(x - prevMoveX, y - prevMoveY);
      prevMoveX = x;
      prevMoveY = y;
      // Low-pass filter for buttery-smooth interpolated anchor
      smoothX += (x - smoothX) * 0.65;
      smoothY += (y - smoothY) * 0.65;

      const dx = smoothX - lastSpawnX;
      const dy = smoothY - lastSpawnY;
      const dist = Math.hypot(dx, dy);
      const outer = isOuterStage();
      const rawGust = Math.min(2.0, (stepPx / dtMove) / 1450);
      gustEma += (rawGust - gustEma) * (1 - Math.exp(-dtMove * 26.0));
      const gust = gustEma;
      const outerBoost = outer ? 1.15 : 0.60;
      const spacing = Math.max(12, 20 - gust * 4.5 * (outer ? 1 : 0.35));

      if (dist >= spacing) {
        const steps = Math.min(8, Math.floor(dist / spacing));
        const invDist = 1 / Math.max(1e-4, dist);
        const dirX = dx * invDist;
        const dirY = dy * invDist;
        const perpX = -dirY;
        const perpY = dirX;
        const whipSpd = gust * 115 * outerBoost;
        const baseVx = dirX * whipSpd;
        const baseVy = dirY * whipSpd;
        const upLift = -(8 + gust * 26) * (outer ? 1.15 : 0.35);
        const whipAmt = gust * (outer ? 1 : 0.35);

        for (let s = 1; s <= steps; s++) {
          const frac = s / (steps + 0.15);
          const px = lastSpawnX + dx * frac + (Math.random() - 0.5) * 8;
          const py = lastSpawnY + dy * frac + (Math.random() - 0.5) * 8;
          const swirlSign = s & 1 ? 1 : -1;
          const swirlMag = swirlSign * (14 + Math.random() * 22) * gust * outerBoost;
          const vx = Math.max(-360, Math.min(360, baseVx + perpX * swirlMag + (Math.random() - 0.5) * (20 + gust * 20)));
          const vy = Math.max(-360, Math.min(360, baseVy + perpY * swirlMag + upLift + 6 + Math.random() * 14));
          spawnPetal(px, py, vx, vy, false, whipAmt);
        }
        lastSpawnX = smoothX;
        lastSpawnY = smoothY;
        wake();
      }
      lastMoveTime = now;
    }

    function onPointerDown(e) {
      if (e.pointerType === "touch" || paused || reducedMQ.matches) return;
      if (e.target?.closest?.(".bottom-nav-btn, .filter-pill, .action-chip-btn, .util-icon-btn, .back-intro-btn")) {
        return;
      }
      const count = 7;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
        const spd = 34 + Math.random() * 52;
        spawnPetal(
          e.clientX + (Math.random() - 0.5) * 8,
          e.clientY + (Math.random() - 0.5) * 8,
          Math.cos(a) * spd,
          Math.sin(a) * spd * 0.65 - 24,
          true
        );
      }
      wake();
    }

    function suspendCursor() {
      cancelAnimationFrame(raf);
      raf = 0;
      lastTime = 0;
    }

    function onVisibilityChange() {
      if (document.hidden) {
        suspendCursor();
      } else {
        windowBlurred = false;
        wake();
      }
    }

    function onWindowBlur() {
      if (isTouchDevice || performance.now() - cursorInitMs < 1500) return;
      windowBlurred = true;
      suspendCursor();
    }

    function onWindowFocus() {
      windowBlurred = false;
      if (!document.hidden) wake();
    }

    function onPageHide() {
      suspendCursor();
    }

    function onPageShow() {
      windowBlurred = false;
      if (!document.hidden) wake();
    }

    function onResize() {
      hasDirty = false;
      resize();
      for (let i = 0; i < ambientPetals.length; i++) {
        const a = ambientPetals[i];
        if (a.x > viewW + 44) a.x = ((a.x + 28) % (viewW + 72)) - 28;
        else if (a.x < -44) a.x = viewW + 44 - ((-a.x) % (viewW + 72));
        if (a.y > viewH + 40) a.y = ((a.y + 28) % (viewH + 68)) - 28;
        else if (a.y < -60) a.y = viewH + 40 - ((-a.y) % (viewH + 68));
      }
      if (paused || reducedMQ.matches) {
        clearCanvas();
      }
    }

    function onMotionChange() {
      if (reducedMQ.matches) {
        suspendCursor();
        petals.length = 0;
        clearCanvas();
      } else {
        wake();
      }
    }

    function emitWavePuff(originX, originY, mode = "vertical") {
      if (disposed || paused || reducedMQ.matches || isBackgrounded()) return;
      const ox = Number.isFinite(originX) ? originX : viewW * 0.5;
      const oy = Number.isFinite(originY) ? originY : viewH * 0.85;
      if (mode === "inward") {
        const count = isTouchOnly ? 6 : 10;
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.42;
          const rx = 210 + Math.random() * 120;
          const ry = 140 + Math.random() * 100;
          const spd = 95 + Math.random() * 65;
          spawnPetal(
            ox + Math.cos(a) * rx,
            oy + Math.sin(a) * ry,
            -Math.cos(a) * spd,
            -Math.sin(a) * spd * 0.72 - 14,
            true
          );
        }
      } else if (mode === "radial") {
        const count = isTouchOnly ? 6 : 9;
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
          const spd = 65 + Math.random() * 85;
          spawnPetal(
            ox + Math.cos(a) * (18 + Math.random() * 28),
            oy + Math.sin(a) * (18 + Math.random() * 28),
            Math.cos(a) * spd,
            Math.sin(a) * spd * 0.72 - 36,
            true
          );
        }
      } else if (mode === "card") {
        const count = 3;
        for (let i = 0; i < count; i++) {
          spawnPetal(
            ox + (Math.random() - 0.5) * 56,
            oy - 14 + (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 42,
            -36 - Math.random() * 34,
            false
          );
        }
      } else {
        const count = isTouchOnly ? 3 : 4;
        for (let i = 0; i < count; i++) {
          const spread = (i / Math.max(1, count - 1) - 0.5) * 1.35 + (Math.random() - 0.5) * 0.2;
          const spd = 76 + Math.random() * 68;
          spawnPetal(
            ox + (Math.random() - 0.5) * 32,
            oy - 18 + (Math.random() - 0.5) * 10,
            Math.sin(spread) * spd,
            -Math.cos(spread) * spd * 0.96 - 28,
            false
          );
        }
      }
      wake();
    }

    if (!isTouchOnly) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerdown", onPointerDown, { passive: true });
    }
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    reducedMQ.addEventListener("change", onMotionChange);

    wake();

    return {
      emitWavePuff,
      setPaused(nextPaused) {
        paused = !!nextPaused;
        if (paused) {
          suspendCursor();
          petals.length = 0;
          clearCanvas();
        } else {
          wake();
        }
      },
      destroy() {
        disposed = true;
        cancelAnimationFrame(raf);
        if (!isTouchOnly) {
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerdown", onPointerDown);
        }
        window.removeEventListener("resize", onResize);
        window.removeEventListener("blur", onWindowBlur);
        window.removeEventListener("focus", onWindowFocus);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("pageshow", onPageShow);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        reducedMQ.removeEventListener("change", onMotionChange);
      },
    };
  }

