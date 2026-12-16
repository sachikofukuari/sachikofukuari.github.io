/**
 * WebGL2 Botanical Lotus Blossom & Full-Depth Bokeh Meadow Scene Orchestrator.
 * Coordinates shader compilation, pre-baked WebP atlas loading, RGBA32F texture-fetch
 * instancing, VAOs, 3D frustum-culled radix sorting, cached starfield baking,
 * and C1-smooth flight animation across intro & inner tabs.
 */
import { isTouchDevice as detectTouchDevice } from "./utils.js";
import { loadBotanicalAtlas, makeSvgFallbackMarkup } from "./lotus/atlas.js";
import { SAKURA_X, SAKURA_Z, buildSakuraMeshData, buildStamenMeshData, buildViewMatrix } from "./lotus/geometry.js";
import { buildMeadowData } from "./lotus/meadow.js";
import {
  BG_FRAG,
  BG_VERT,
  GLOW_FRAG,
  GLOW_VERT,
  PV_FRAG,
  PV_VERT,
  SAKURA_FRAG,
  SAKURA_VERT,
  STAMEN_FRAG,
  STAMEN_VERT,
  STAR_BAKE_FRAG,
  HALO_FRAG,
  HALO_VERT,
  WIND_SIM_FRAG,
  WIND_SIM_VERT,
  compileProgram,
} from "./lotus/shaders.js";

const S = Math.sin;
const C = Math.cos;

export function createLotusScene(canvas, options) {
  const opts = options || {};
  const onFallback = typeof opts.onFallback === "function" ? opts.onFallback : function () {};
  const skyCanvas = opts.skyCanvas || document.getElementById("sky-canvas");

  let disposed = false;
  let paused = !!opts.paused;
  let bloomTarget = opts.initialOpen ? 1 : 0;
  let bloomMix = bloomTarget;
  let settleTarget = opts.initialOpen ? 1 : 0;
  let settleMix = settleTarget;
  let flyTarget = opts.initialOpen ? 0.22 : 0;
  let flyStage0 = flyTarget;
  let flyStage1 = flyTarget;
  let flyMix = flyTarget;
  let fallElapsed = opts.initialOpen ? 10 : 0;
  let exitElapsed = 0;
  let closeTossAmp = 0;
  let closeTossTime = 0;
  let waveActive = false;
  let waveElapsed = 0;
  let waveDuration = 1.35;
  let waveMaxR = 40;
  let wavePeakAmp = 0;
  let waveWidth = 3.8;
  let waveRadius = 0;
  let waveAmp = 0;
  let waveDirection = 1;

  const reducedMotionMQ = window.matchMedia("(prefers-reduced-motion: reduce)");

  function createNoopApi() {
    return {
      setBloom() {},
      setTabIndex() {},
      setCardTransitionActive() {},
      triggerRipple() {},
      setPaused() {},
      destroy() {},
    };
  }

  function triggerFallback() {
    document.body.classList.add("webgl-fallback");
    const fb = document.getElementById("lotus-svg-fallback");
    if (fb) {
      fb.innerHTML = makeSvgFallbackMarkup();
      fb.hidden = false;
    }
    onFallback();
  }

  if (!canvas) {
    triggerFallback();
    return createNoopApi();
  }

  const isSmallScreen =
    window.innerWidth <= 820 ||
    (window.matchMedia("(pointer: coarse)").matches &&
      Math.min(window.innerWidth, window.innerHeight) <= 900);
  const lowEnd = isSmallScreen;
  const isTouchDevice = detectTouchDevice();
  const sceneInitMs = performance.now();

  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    depth: true,
    stencil: true,
    antialias: true,
    preserveDrawingBuffer: false,
    powerPreference: "default",
  });

  if (!gl) {
    triggerFallback();
    return createNoopApi();
  }

  const atlasUrl =
    document.querySelector('link[rel="preload"][type="image/webp"]')?.href ||
    "./assets/images/botanical-atlas.webp";
  const prefetchedAtlasBlob = fetch(atlasUrl)
    .then((res) => (res.ok ? res.blob() : null))
    .catch(() => null);

  const skyGl =
    skyCanvas && skyCanvas !== canvas
      ? skyCanvas.getContext("webgl2", {
          alpha: false,
          depth: false,
          stencil: false,
          antialias: false,
          preserveDrawingBuffer: false,
          powerPreference: "default",
        })
      : null;
  let skyContextLost = false;
  const bgGl = skyGl || gl;
  let cachedLeft = 0;
  let cachedTop = 0;
  let cachedCw = Math.max(1, canvas.clientWidth || window.innerWidth);
  let cachedCh = Math.max(1, canvas.clientHeight || window.innerHeight);

  function updateCanvasRect() {
    const rect = canvas.getBoundingClientRect();
    cachedLeft = rect.left;
    cachedTop = rect.top;
    cachedCw = Math.max(1, rect.width || canvas.clientWidth || window.innerWidth);
    cachedCh = Math.max(1, rect.height || canvas.clientHeight || window.innerHeight);
  }
  updateCanvasRect();

  let seed = 4827193;
  const R = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };

  let sliceTick = performance.now();
  async function yieldSlice() {
    if (performance.now() - sliceTick < 14) return;
    if (self.scheduler && typeof self.scheduler.yield === "function") {
      await self.scheduler.yield();
    } else {
      await new Promise((r) => setTimeout(r, 0));
    }
    sliceTick = performance.now();
    if (disposed) throw new Error("Scene disposed");
  }

  const bgProg = compileProgram(bgGl, BG_VERT, BG_FRAG);
  const sakuraMeshProg = compileProgram(gl, SAKURA_VERT, SAKURA_FRAG);
  const stamenProg = compileProgram(gl, STAMEN_VERT, STAMEN_FRAG);
  const glowProg = compileProgram(gl, GLOW_VERT, GLOW_FRAG);
  const pvProg = compileProgram(gl, PV_VERT, PV_FRAG);
  const windSimProg = compileProgram(gl, WIND_SIM_VERT, WIND_SIM_FRAG, ["vNextState"]);
  const haloProg = compileProgram(gl, HALO_VERT, HALO_FRAG);

  function makeBufferOn(targetGl, data, target = targetGl.ARRAY_BUFFER) {
    const b = targetGl.createBuffer();
    targetGl.bindBuffer(target, b);
    targetGl.bufferData(target, data, targetGl.STATIC_DRAW);
    return b;
  }

  function makeElementBuffer(data) {
    return makeBufferOn(gl, data, gl.ELEMENT_ARRAY_BUFFER);
  }

  const bgQuadBuf = makeBufferOn(bgGl, new Float32Array([-1, -1, 3, -1, -1, 3]));
  const bgPosLoc = bgGl.getAttribLocation(bgProg, "pos");
  const bgVao = bgGl.createVertexArray();
  bgGl.bindVertexArray(bgVao);
  bgGl.bindBuffer(bgGl.ARRAY_BUFFER, bgQuadBuf);
  bgGl.enableVertexAttribArray(bgPosLoc);
  bgGl.vertexAttribPointer(bgPosLoc, 2, bgGl.FLOAT, false, 0, 0);
  bgGl.bindVertexArray(null);

  const starW = 2048;
  const starH = lowEnd ? 512 : 1024;
  const starTex = bgGl.createTexture();
  bgGl.bindTexture(bgGl.TEXTURE_2D, starTex);
  bgGl.texImage2D(bgGl.TEXTURE_2D, 0, bgGl.RGBA, starW, starH, 0, bgGl.RGBA, bgGl.UNSIGNED_BYTE, null);
  bgGl.texParameteri(bgGl.TEXTURE_2D, bgGl.TEXTURE_WRAP_S, bgGl.REPEAT);
  bgGl.texParameteri(bgGl.TEXTURE_2D, bgGl.TEXTURE_WRAP_T, bgGl.CLAMP_TO_EDGE);
  bgGl.texParameteri(bgGl.TEXTURE_2D, bgGl.TEXTURE_MIN_FILTER, bgGl.LINEAR);
  bgGl.texParameteri(bgGl.TEXTURE_2D, bgGl.TEXTURE_MAG_FILTER, bgGl.LINEAR);
  {
    const starBakeProg = compileProgram(bgGl, BG_VERT, STAR_BAKE_FRAG);
    const bakeFbo = bgGl.createFramebuffer();
    bgGl.bindFramebuffer(bgGl.FRAMEBUFFER, bakeFbo);
    bgGl.framebufferTexture2D(bgGl.FRAMEBUFFER, bgGl.COLOR_ATTACHMENT0, bgGl.TEXTURE_2D, starTex, 0);
    bgGl.viewport(0, 0, starW, starH);
    bgGl.disable(bgGl.DEPTH_TEST);
    bgGl.disable(bgGl.CULL_FACE);
    bgGl.disable(bgGl.BLEND);
    bgGl.useProgram(starBakeProg);
    bgGl.bindVertexArray(bgVao);
    bgGl.drawArrays(bgGl.TRIANGLES, 0, 3);
    bgGl.bindVertexArray(null);
    bgGl.bindFramebuffer(bgGl.FRAMEBUFFER, null);
    bgGl.deleteFramebuffer(bakeFbo);
    bgGl.deleteProgram(starBakeProg);
  }

  const glowAttrs = {
    aQuad: gl.getAttribLocation(glowProg, "aQuad"),
  };
  const glowQuadBuf = makeBufferOn(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const glowVao = gl.createVertexArray();
  gl.bindVertexArray(glowVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, glowQuadBuf);
  gl.enableVertexAttribArray(glowAttrs.aQuad);
  gl.vertexAttribPointer(glowAttrs.aQuad, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const haloQuadBuf = makeBufferOn(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));
  const haloPosLoc = gl.getAttribLocation(haloProg, "pos");
  const haloVao = gl.createVertexArray();
  gl.bindVertexArray(haloVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, haloQuadBuf);
  gl.enableVertexAttribArray(haloPosLoc);
  gl.vertexAttribPointer(haloPosLoc, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const quadCornerBuf = makeBufferOn(gl, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]));

  let atlasTex = null;
  let atlasTileSize = 256;
  let particleTex = null;
  let meadowIdBufs = [null, null];
  let overlayIdBufs = [null, null];
  let meadowVaos = [null, null];
  let overlayVaos = [null, null];
  let coreIdBuf = null;
  let coreVao = null;
  let idBufSlot = 0;
  let visibleMeadowCount = 0;
  let overlayCount = 0;
  let meadow = null;
  let sakuraMesh = null;
  let sakuraVao = null;
  let stamenMesh = null;
  let stamenVao = null;
  const viewMatScratch = new Float32Array(9);
  const baseViewMatScratch = new Float32Array(9);

  const bucketCounts = new Int32Array(256);
  const hiBucketCounts = new Int32Array(256);
  const bucketOffsets = new Int32Array(256);
  const ovBucketCounts = new Int32Array(256);
  const ovBucketOffsets = new Int32Array(256);
  let hasSortedOnce = false;
  let wasAnimating = false;
  let wasAnimatingFrame = false;
  let lastSortNow = 0;
  let lastSortedYaw = 0;
  let lastSortedElev = 0;
  let lastSortedDist = 0;
  let lastSortedElevated = false;
  let lastSortedAspect = 0;
  let diveTarget = opts.initialOpen ? 1 : 0;
  let diveMix = diveTarget;
  let tabYawTarget = 0;
  let tabYawMix = 0;

  function sortMeadowByCamera(
    camX,
    camY,
    camZ,
    viewMat,
    aspect,
    focal,
    maxOverlayDep,
    lotusRadius,
    sortDist,
    isAnim,
    isElevated
  ) {
    if (!meadowIdBufs[0] || !meadow || meadow.meadowCount === 0) return;
    const {
      meadowCount,
      meadowPosX,
      meadowPosY,
      meadowPosZ,
      meadowLayerBias,
      meadowOrigIdx,
      meadowFlags,
      visKeys,
      visIdx,
      visOv,
      tempKeys,
      tempIdx,
      tempOv,
      sortedMeadowIds,
      overlayIds,
    } = meadow;
    const rx = viewMat[0];
    const rz = viewMat[6];
    const ux = viewMat[1];
    const uy = viewMat[4];
    const uz = viewMat[7];
    const fx = viewMat[2];
    const fy = viewMat[5];
    const fz = viewMat[8];
    const depthScale16 = 65535 / 84.0;

    const minDep = isAnim ? -2.2 : -0.4;
    const invFocal = (1.0 / Math.max(0.2, focal)) * 1.08 + 0.04;
    const invFocalAspect = (aspect / Math.max(0.2, focal)) * 1.08 + 0.05;
    const padX = isAnim ? 3.6 : 1.6;
    const padYBottom = isElevated ? 8.2 : 1.8;
    const padYTop = 2.4;

    bucketCounts.fill(0);
    hiBucketCounts.fill(0);
    ovBucketCounts.fill(0);
    let visCount = 0;

    for (let k = 0; k < meadowCount; k++) {
      const dx = meadowPosX[k] - camX;
      const dy = meadowPosY[k] - camY;
      const dz = meadowPosZ[k] - camZ;
      const depRaw = dx * fx + dy * fy + dz * fz;
      const vx = dx * rx + dz * rz;
      const flags = meadowFlags[k];
      const isLander = (flags & 2) !== 0;

      if (isLander) {
        if (depRaw <= -6.0) continue;
      } else {
        const safeDep = depRaw > 0.5 ? depRaw : 0.5;
        const maxX = safeDep * invFocalAspect + padX;
        const halfY = safeDep * invFocal;
        const vy = dx * ux + dy * uy + dz * uz;
        if (
          depRaw < minDep ||
          depRaw > 79.0 ||
          vx < -maxX ||
          vx > maxX ||
          vy < -halfY - padYBottom ||
          vy > halfY + padYTop
        ) {
          continue;
        }
      }

      const dep = depRaw - meadowLayerBias[k];
      let k16 = 65535 - (((dep + 4.0) * depthScale16) | 0);
      if (k16 < 0) k16 = 0;
      else if (k16 > 65535) k16 = 65535;
      visKeys[visCount] = k16;
      visIdx[visCount] = meadowOrigIdx[k];
      const hi = k16 >>> 8;
      bucketCounts[k16 & 255]++;
      hiBucketCounts[hi]++;

      const depRatio = dep / Math.max(4.0, sortDist);
      const coneScale = depRatio < 0.35 ? 0.35 : depRatio > 1.25 ? 1.25 : depRatio;
      const maxViewX = lotusRadius * coneScale + 2.6;
      const inOv =
        !(flags & 1) &&
        (isLander || (dep >= -2.5 && dep <= maxOverlayDep && Math.abs(vx) <= maxViewX));
      if (inOv) {
        visOv[visCount] = 1;
        ovBucketCounts[hi]++;
      } else {
        visOv[visCount] = 0;
      }
      visCount++;
    }

    let acc = 0;
    for (let b = 0; b < 256; b++) {
      bucketOffsets[b] = acc;
      acc += bucketCounts[b];
    }
    for (let k = 0; k < visCount; k++) {
      const k16 = visKeys[k];
      const dst = bucketOffsets[k16 & 255]++;
      tempIdx[dst] = visIdx[k];
      tempKeys[dst] = k16;
      tempOv[dst] = visOv[k];
    }

    acc = 0;
    let ovAcc = 0;
    for (let b = 0; b < 256; b++) {
      bucketOffsets[b] = acc;
      acc += hiBucketCounts[b];
      ovBucketOffsets[b] = ovAcc;
      ovAcc += ovBucketCounts[b];
    }
    visibleMeadowCount = visCount;
    overlayCount = ovAcc;
    for (let k = 0; k < visCount; k++) {
      const hi = tempKeys[k] >>> 8;
      const dst = bucketOffsets[hi]++;
      const pid = tempIdx[k];
      sortedMeadowIds[dst] = pid;
      if (tempOv[k]) {
        overlayIds[ovBucketOffsets[hi]++] = pid;
      }
    }

    idBufSlot ^= 1;
    gl.bindBuffer(gl.ARRAY_BUFFER, meadowIdBufs[idBufSlot]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sortedMeadowIds.subarray(0, visCount));
    if (overlayCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, overlayIdBufs[idBufSlot]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, overlayIds.subarray(0, overlayCount));
    }
    hasSortedOnce = true;
  }

  let raf = 0;
  let lastNow = 0;
  let widthPx = 0;
  let heightPx = 0;
  let skyWidthPx = 0;
  let skyHeightPx = 0;
  let skyOpenSkip = 0;
  let cardTransitionActive = false;
  let avgGap = 16;
  let hasFreshPerfSample = false;
  let budgetAt = 0;
  let budget = lowEnd ? 1300000 : 1650000;

  let tClock = 0;
  let mx = 0;
  let my = 0;
  let ax = 0;
  let ay = 0;
  let mouseTarget = 0;
  let mouseSmooth = 0;
  let lastPointerMoveMs = 0;
  let windHasHead = false;
  let windHeadX = 0;
  let windHeadY = 0;
  let windPrevHeadX = 0;
  let windPrevHeadY = 0;
  let windVx = 0;
  let windVy = 0;
  let windWakeTimer = 0;
  let windNeedsDrain = false;
  let windSimActive = false;
  let windSegValid = false;
  let windSpeedNorm = 0;
  let windPing = 0;
  let windTexHeight = 0;
  let windSlotCount = 0;
  let windStateTex = null;
  let windTf = null;
  const windStateBufs = [null, null];
  const windSimVaos = [null, null];

  // Below-flowerbed corner vignette halo state (0=off, 1=entering/corner vignette, 2=exiting inward)
  let haloMode = opts.initialOpen ? 1 : 0;
  let haloElapsed = opts.initialOpen ? 2.0 : 0;
  let haloTravel = opts.initialOpen ? 1 : 0;
  let haloVignette = opts.initialOpen ? 1 : 0;
  let haloStrength = opts.initialOpen ? 1 : 0;
  let windowBlurred = false;
  let pendingFlyDown = false;
  let flyDownTimer = 0;
  let hasPaintedOnce = false;
  let frameTicks = 0;
  let smoothDt = 1 / 60;
  let startupWatchTimer = 0;

  function makeInstancedVao(idBuf) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadCornerBuf);
    gl.enableVertexAttribArray(pvAttrs.aCorner);
    gl.vertexAttribPointer(pvAttrs.aCorner, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(pvAttrs.aCorner, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, idBuf);
    gl.enableVertexAttribArray(pvAttrs.aParticleId);
    gl.vertexAttribIPointer(pvAttrs.aParticleId, 1, gl.UNSIGNED_SHORT, 0, 0);
    gl.vertexAttribDivisor(pvAttrs.aParticleId, 1);
    gl.bindVertexArray(null);
    return vao;
  }

  async function buildScene() {
    const sakuraData = buildSakuraMeshData(R);
    sakuraMesh = {
      buffer: makeBufferOn(gl, sakuraData.meshData),
      indexBuffer: makeElementBuffer(sakuraData.indexData),
      indexCount: sakuraData.indexCount,
    };
    sakuraVao = gl.createVertexArray();
    gl.bindVertexArray(sakuraVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, sakuraMesh.buffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sakuraMesh.indexBuffer);
    gl.enableVertexAttribArray(smAttrs.aPetalUV);
    gl.vertexAttribPointer(smAttrs.aPetalUV, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(smAttrs.aPetalDim);
    gl.vertexAttribPointer(smAttrs.aPetalDim, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(null);

    const stamenData = buildStamenMeshData(R);
    stamenMesh = {
      buffer: makeBufferOn(gl, stamenData.data),
      indexBuffer: makeElementBuffer(stamenData.indices),
      indexCount: stamenData.indexCount,
    };
    stamenVao = gl.createVertexArray();
    gl.bindVertexArray(stamenVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, stamenMesh.buffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, stamenMesh.indexBuffer);
    gl.enableVertexAttribArray(stAttrs.aPart);
    gl.vertexAttribPointer(stAttrs.aPart, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(stAttrs.aGeom);
    gl.vertexAttribPointer(stAttrs.aGeom, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(null);

    meadow = await buildMeadowData({ lowEnd, R, yieldSlice });
    particleTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, particleTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      meadow.texWidth,
      meadow.texHeight,
      0,
      gl.RGBA,
      gl.FLOAT,
      meadow.particleTexData
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    meadow.particleTexData = null;

    const emptyIdBytes = meadow.meadowCount * 2;
    for (let s = 0; s < 2; s++) {
      meadowIdBufs[s] = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, meadowIdBufs[s]);
      gl.bufferData(gl.ARRAY_BUFFER, emptyIdBytes, gl.DYNAMIC_DRAW);
      meadowVaos[s] = makeInstancedVao(meadowIdBufs[s]);

      overlayIdBufs[s] = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, overlayIdBufs[s]);
      gl.bufferData(gl.ARRAY_BUFFER, emptyIdBytes, gl.DYNAMIC_DRAW);
      overlayVaos[s] = makeInstancedVao(overlayIdBufs[s]);
    }
    coreIdBuf = makeBufferOn(gl, meadow.coreIds);
    coreVao = makeInstancedVao(coreIdBuf);
    hasSortedOnce = false;

    windTexHeight = meadow.texHeight;
    windSlotCount = windTexHeight * 256;
    const zeroWind = new Float32Array(windSlotCount * 4);
    for (let s = 0; s < 2; s++) {
      windStateBufs[s] = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, windStateBufs[s]);
      gl.bufferData(gl.ARRAY_BUFFER, zeroWind, gl.DYNAMIC_COPY);
      windSimVaos[s] = gl.createVertexArray();
      gl.bindVertexArray(windSimVaos[s]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    windTf = gl.createTransformFeedback();
    windStateTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, windStateTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 256, windTexHeight, 0, gl.RGBA, gl.FLOAT, zeroWind);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);

    const atlasData = await loadBotanicalAtlas(gl, yieldSlice, atlasUrl, prefetchedAtlasBlob);
    atlasTex = atlasData.texture;
    atlasTileSize = atlasData.tileSize;

    gl.useProgram(pvProg);
    gl.uniform1i(pvUniforms.uImage, 0);
    gl.uniform1i(pvUniforms.uParticleTex, 1);
    gl.uniform1i(pvUniforms.uWindStateTex, 2);
    gl.uniform1f(pvUniforms.uTilePx, atlasTileSize);

    // Pre-compile Metal/ANGLE pipeline states for bloom-only programs during async boot
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.colorMask(false, false, false, false);
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(haloProg);
    gl.bindVertexArray(haloVao);
    gl.uniform2f(haloUniforms.uSize, cachedCw, cachedCh);
    gl.uniform1f(haloUniforms.uTime, 0);
    gl.uniform4f(haloUniforms.uHalo, 0.25, 0.25, 1.0, 0);
    gl.uniform2f(haloUniforms.uOrigin, 0.5, 0.44);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(stamenProg);
    gl.bindVertexArray(stamenVao);
    gl.uniform3f(stUniforms.uCamPos, 0, 2.58, -8.85);
    gl.uniformMatrix3fv(stUniforms.uViewMat, false, viewMatScratch);
    gl.uniform4f(stUniforms.uLens, 1.72, Math.max(0.5, cachedCw / cachedCh), Math.max(2, cachedCh), 64);
    gl.uniform4f(stUniforms.uAction, 0, 0.5, 0, 0);
    gl.uniform2f(stUniforms.uState, 0, Math.max(0.5, cachedCw / cachedCh));
    gl.uniform2f(stUniforms.uAim, 0, 0);
    gl.drawElements(gl.TRIANGLES, Math.min(3, stamenMesh.indexCount), gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(null);

    if (!document.hidden) windowBlurred = false;
    document.body.classList.add("webgl-ready");
    wake();
    clearTimeout(startupWatchTimer);
    startupWatchTimer = setTimeout(() => {
      startupWatchTimer = 0;
      if (!disposed && !document.hidden && !paused && frameTicks < 5) {
        windowBlurred = false;
        resumeScene();
      }
    }, 600);
  }

  const bgUniforms = {
    uTime: bgGl.getUniformLocation(bgProg, "uTime"),
    uAspect: bgGl.getUniformLocation(bgProg, "uAspect"),
    uFocal: bgGl.getUniformLocation(bgProg, "uFocal"),
    uViewMat: bgGl.getUniformLocation(bgProg, "uViewMat"),
    uAim: bgGl.getUniformLocation(bgProg, "uAim"),
    uSettle: bgGl.getUniformLocation(bgProg, "uSettle"),
    uSkyFade: bgGl.getUniformLocation(bgProg, "uSkyFade"),
    uStarTex: bgGl.getUniformLocation(bgProg, "uStarTex"),
  };
  bgGl.useProgram(bgProg);
  bgGl.uniform1i(bgUniforms.uStarTex, 0);
  bgGl.useProgram(null);

  const smAttrs = {
    aPetalUV: gl.getAttribLocation(sakuraMeshProg, "aPetalUV"),
    aPetalDim: gl.getAttribLocation(sakuraMeshProg, "aPetalDim"),
  };
  const smUniforms = {
    uCamPos: gl.getUniformLocation(sakuraMeshProg, "uCamPos"),
    uViewMat: gl.getUniformLocation(sakuraMeshProg, "uViewMat"),
    uLens: gl.getUniformLocation(sakuraMeshProg, "uLens"),
    uAction: gl.getUniformLocation(sakuraMeshProg, "uAction"),
    uState: gl.getUniformLocation(sakuraMeshProg, "uState"),
    uAim: gl.getUniformLocation(sakuraMeshProg, "uAim"),
  };

  const stAttrs = {
    aPart: gl.getAttribLocation(stamenProg, "aPart"),
    aGeom: gl.getAttribLocation(stamenProg, "aGeom"),
  };
  const stUniforms = {
    uCamPos: gl.getUniformLocation(stamenProg, "uCamPos"),
    uViewMat: gl.getUniformLocation(stamenProg, "uViewMat"),
    uLens: gl.getUniformLocation(stamenProg, "uLens"),
    uAction: gl.getUniformLocation(stamenProg, "uAction"),
    uState: gl.getUniformLocation(stamenProg, "uState"),
    uAim: gl.getUniformLocation(stamenProg, "uAim"),
  };

  const glowUniforms = {
    uCamPos: gl.getUniformLocation(glowProg, "uCamPos"),
    uViewMat: gl.getUniformLocation(glowProg, "uViewMat"),
    uLens: gl.getUniformLocation(glowProg, "uLens"),
    uAim: gl.getUniformLocation(glowProg, "uAim"),
    uSettle: gl.getUniformLocation(glowProg, "uSettle"),
    uGlowCenter: gl.getUniformLocation(glowProg, "uGlowCenter"),
    uGlowColorA: gl.getUniformLocation(glowProg, "uGlowColorA"),
    uGlowColorB: gl.getUniformLocation(glowProg, "uGlowColorB"),
    uGlowRay: gl.getUniformLocation(glowProg, "uGlowRay"),
  };

  const pvAttrs = {
    aCorner: gl.getAttribLocation(pvProg, "aCorner"),
    aParticleId: gl.getAttribLocation(pvProg, "aParticleId"),
  };
  const pvUniforms = {
    uParticleTex: gl.getUniformLocation(pvProg, "uParticleTex"),
    uCamPos: gl.getUniformLocation(pvProg, "uCamPos"),
    uViewMat: gl.getUniformLocation(pvProg, "uViewMat"),
    uLens: gl.getUniformLocation(pvProg, "uLens"),
    uAction: gl.getUniformLocation(pvProg, "uAction"),
    uState: gl.getUniformLocation(pvProg, "uState"),
    uClose: gl.getUniformLocation(pvProg, "uClose"),
    uWave: gl.getUniformLocation(pvProg, "uWave"),
    uAim: gl.getUniformLocation(pvProg, "uAim"),
    uOverlay: gl.getUniformLocation(pvProg, "uOverlay"),
    uTilePx: gl.getUniformLocation(pvProg, "uTilePx"),
    uImage: gl.getUniformLocation(pvProg, "uImage"),
    uWindStateTex: gl.getUniformLocation(pvProg, "uWindStateTex"),
  };

  const windSimUniforms = {
    uParticleTex: gl.getUniformLocation(windSimProg, "uParticleTex"),
    uCamPos: gl.getUniformLocation(windSimProg, "uCamPos"),
    uViewMat: gl.getUniformLocation(windSimProg, "uViewMat"),
    uLens: gl.getUniformLocation(windSimProg, "uLens"),
    uAim: gl.getUniformLocation(windSimProg, "uAim"),
    uSimTime: gl.getUniformLocation(windSimProg, "uSimTime"),
    uCursorSeg: gl.getUniformLocation(windSimProg, "uCursorSeg"),
    uCursorVel: gl.getUniformLocation(windSimProg, "uCursorVel"),
  };

  const haloUniforms = {
    uSize: gl.getUniformLocation(haloProg, "uSize"),
    uTime: gl.getUniformLocation(haloProg, "uTime"),
    uHalo: gl.getUniformLocation(haloProg, "uHalo"),
    uOrigin: gl.getUniformLocation(haloProg, "uOrigin"),
  };

  function isBackgrounded() {
    return document.hidden || windowBlurred;
  }

  function wake() {
    if (!raf && !disposed && !isBackgrounded()) {
      if (!paused || !hasPaintedOnce) {
        raf = requestAnimationFrame(renderFrame);
      }
    }
  }

  function suspendScene() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    lastNow = 0;
    smoothDt = 1 / 60;
    if (flyDownTimer) {
      clearTimeout(flyDownTimer);
      flyDownTimer = 0;
      pendingFlyDown = true;
    }
  }

  function resumeScene() {
    if (disposed || paused || isBackgrounded()) return;
    if (pendingFlyDown && bloomTarget === 1) {
      pendingFlyDown = false;
      fallElapsed = 0;
      exitElapsed = 0;
      flyTarget = 0.22;
      settleTarget = 1;
    }
    lastNow = 0;
    smoothDt = 1 / 60;
    wake();
  }

  const frame = {
    camX: 0,
    camY: 0,
    camZ: 0,
    viewMat: viewMatScratch,
    focal: 1.72,
    aspect: 1,
    heightPx: 2,
    maxPointSize: 96,
    ax: 0,
    ay: 0,
    settleMix: 0,
    tClock: 0,
    bloomMix: 0,
    flyMix: 0,
    mouseActive: 0,
    dCurve: 0,
    closeTossTime: 0,
    closeTossAmp: 0,
    waveRadius: 0,
    waveAmp: 0,
    waveWidth: 3.8,
    glowReady: false,
    pvReady: false,
  };

  function beginGlowGroup() {
    gl.useProgram(glowProg);
    gl.bindVertexArray(glowVao);
    if (!frame.glowReady) {
      gl.uniform3f(glowUniforms.uCamPos, frame.camX, frame.camY, frame.camZ);
      gl.uniformMatrix3fv(glowUniforms.uViewMat, false, frame.viewMat);
      gl.uniform4f(glowUniforms.uLens, frame.focal, frame.aspect, frame.heightPx, frame.maxPointSize);
      gl.uniform2f(glowUniforms.uAim, frame.ax, frame.ay);
      gl.uniform1f(glowUniforms.uSettle, frame.settleMix);
      frame.glowReady = true;
    }
  }

  function drawGlowBillboard(cx, cy, cz, radius, rA, gA, bA, opA, rB, gB, bB, sharpB, rayMix = 0) {
    gl.uniform4f(glowUniforms.uGlowCenter, cx, cy, cz, radius);
    gl.uniform4f(glowUniforms.uGlowColorA, rA, gA, bA, opA);
    gl.uniform4f(glowUniforms.uGlowColorB, rB, gB, bB, sharpB);
    gl.uniform2f(glowUniforms.uGlowRay, rayMix, frame.tClock);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function endGlowGroup() {
    gl.bindVertexArray(null);
  }

  function drawPvRange(vao, count, overlayAlpha = 1.0, overlayMode = 0.0) {
    if (!vao || count <= 0) return;
    gl.useProgram(pvProg);
    if (!frame.pvReady) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, particleTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, windStateTex);
      gl.uniform3f(pvUniforms.uCamPos, frame.camX, frame.camY, frame.camZ);
      gl.uniformMatrix3fv(pvUniforms.uViewMat, false, frame.viewMat);
      gl.uniform4f(pvUniforms.uLens, frame.focal, frame.aspect, frame.heightPx, frame.maxPointSize);
      gl.uniform4f(pvUniforms.uAction, frame.tClock, frame.bloomMix, frame.flyMix, frame.mouseActive);
      gl.uniform2f(pvUniforms.uState, frame.settleMix, frame.dCurve);
      gl.uniform2f(pvUniforms.uClose, frame.closeTossTime, frame.closeTossAmp);
      gl.uniform3f(pvUniforms.uWave, frame.waveRadius, frame.waveAmp, frame.waveWidth);
      gl.uniform2f(pvUniforms.uAim, frame.ax, frame.ay);
      frame.pvReady = true;
    }
    gl.bindVertexArray(vao);
    gl.uniform2f(pvUniforms.uOverlay, overlayAlpha, overlayMode);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
  }

  function renderFrame(now) {
    raf = 0;
    if (disposed || !canvas.isConnected || !particleTex || !atlasTex || !sakuraMesh || !stamenMesh || !meadow) return;
    if (isBackgrounded() && hasPaintedOnce) return;

    const isReduced = reducedMotionMQ.matches;
    const haloAnimating = (haloMode === 1 && haloElapsed < 1.5) || (haloMode === 2 && haloStrength > 0.002);
    const animating =
      Boolean(flyDownTimer) ||
      Math.abs(bloomTarget - bloomMix) > 0.003 ||
      Math.abs(flyTarget - flyStage0) > 0.0025 ||
      Math.abs(flyTarget - flyStage1) > 0.0025 ||
      Math.abs(flyTarget - flyMix) > 0.0025 ||
      Math.abs(diveTarget - diveMix) > 0.003 ||
      Math.abs(settleTarget - settleMix) > 0.003 ||
      Math.abs(tabYawTarget - tabYawMix) > 0.003 ||
      closeTossAmp > 0.002 ||
      haloAnimating ||
      waveActive;

    const windCursorMoving = bloomTarget === 0 && diveMix < 0.35 && mouseTarget > 0.5 && (now - lastPointerMoveMs) < 240;
    const windActive = bloomTarget === 0 && diveMix < 0.35 && !isReduced && (windWakeTimer > 0 || windCursorMoving);
    const pointerActive = now - lastPointerMoveMs < 550;
    const settledOpen = settleMix > 0.96 && diveMix > 0.96 && bloomTarget === 1 && !animating;
    const minGap =
      cardTransitionActive && !animating
        ? 33
        : animating || windActive
          ? 0
          : settledOpen
            ? (pointerActive ? 33 : 40)
            : pointerActive
              ? 14
              : 33;

    const gap = now - (lastNow || now - 16);
    if (hasPaintedOnce && !paused && !isReduced && minGap > 0 && gap < minGap) {
      wake();
      return;
    }

    const startingAnim = animating && !wasAnimatingFrame;
    wasAnimatingFrame = animating;
    const rawDt = startingAnim
      ? Math.min(1 / 60, Math.max(0.004, gap * 0.001))
      : Math.min(0.034, Math.max(0.004, gap * 0.001));
    smoothDt = startingAnim ? rawDt : animating ? smoothDt * 0.72 + rawDt * 0.28 : rawDt;
    const dt = Math.min(0.028, smoothDt);
    lastNow = now;
    hasPaintedOnce = true;
    if (frameTicks < 6) {
      frameTicks++;
    }

    if (!paused && !isReduced && bloomTarget === 0 && (bloomMix > 0.003 || settleMix > 0.003 || flyMix > 0.0025)) {
      exitElapsed += dt;
    }
    const eT = Math.max(0, Math.min(1, exitElapsed / 1.85));
    const exitRamp = eT * eT * (3 - 2 * eT);
    const bloomRate = bloomTarget > bloomMix ? 2.15 : 0.65 + 0.65 * exitRamp;
    const bloomEase = isReduced ? 1 : 1 - Math.exp(-dt * bloomRate);
    const diveRate = diveTarget > diveMix ? 1.55 : 1.25;
    const diveEase = isReduced ? 1 : 1 - Math.exp(-dt * diveRate);
    const fastEase = isReduced ? 1 : 1 - Math.exp(-dt * 5.0);
    const tabEase = isReduced ? 1 : 1 - Math.exp(-dt * 3.4);
    if (!paused && !isReduced && bloomTarget === 1 && !flyDownTimer && flyTarget < 0.5) {
      fallElapsed += dt;
    }
    const fT = Math.max(0, Math.min(1, fallElapsed / 2.10));
    const fallRamp = fT * fT * (3 - 2 * fT);
    const nearGround = Math.max(0, Math.min(1, (flyMix - flyTarget) / 0.34));
    const groundCushion = 0.61 + 0.53 * nearGround;
    const fallRate = 0.28 + (groundCushion - 0.28) * fallRamp;
    const exitFlyRate = 0.68 + 1.25 * exitRamp;
    const flyRate = flyTarget > flyStage0 ? 4.4 : flyTarget > 0.05 ? fallRate : exitFlyRate;
    const flyEase = isReduced ? 1 : 1 - Math.exp(-dt * flyRate);
    const settleRate = settleTarget > settleMix ? 0.10 + 0.61 * fallRamp : 0.55 + 0.75 * exitRamp;

    if (!paused) {
      if (!isReduced) tClock += dt;
      bloomMix += (bloomTarget - bloomMix) * bloomEase;
      if (!isReduced && bloomTarget < bloomMix) {
        bloomMix = Math.max(bloomTarget, bloomMix - dt * (0.04 + 0.08 * exitRamp));
      }
      diveMix += (diveTarget - diveMix) * diveEase;
      settleMix += (settleTarget - settleMix) * (isReduced ? 1 : 1 - Math.exp(-dt * settleRate));
      tabYawMix += (tabYawTarget - tabYawMix) * tabEase;

      flyStage0 += (flyTarget - flyStage0) * flyEase;
      flyStage1 += (flyStage0 - flyStage1) * flyEase;
      flyMix += (flyStage1 - flyMix) * flyEase;

      if (isReduced) {
        closeTossAmp = 0;
        closeTossTime = 0;
        waveActive = false;
        waveAmp = 0;
        haloMode = bloomTarget === 1 ? 1 : 0;
        haloElapsed = haloMode === 1 ? 2.0 : 0;
        haloTravel = haloMode === 1 ? 1 : 0;
        haloVignette = haloMode === 1 ? 1 : 0;
        haloStrength = haloMode === 1 ? 0.85 : 0;
      } else {
        if (haloMode === 1) {
          haloElapsed += dt;
          const tEnter = Math.min(1, haloElapsed / 1.25);
          haloTravel = 1 - Math.pow(1 - tEnter, 2.25);
          const vRaw = Math.min(1, Math.max(0, (haloElapsed - 0.50) / 0.88));
          haloVignette = vRaw * vRaw * (3 - 2 * vRaw);
          haloStrength = Math.min(1, haloElapsed / 0.14);
        } else if (haloMode === 2) {
          haloElapsed += dt;
          const tExit = Math.min(1, haloElapsed / 1.05);
          const eIn = 1 - Math.pow(1 - tExit, 1.9);
          haloTravel = Math.max(0, 1 - eIn);
          haloVignette = Math.max(0, 1 - Math.min(1, haloElapsed / 0.42));
          haloStrength = Math.max(0, 1 - Math.pow(Math.max(0, (tExit - 0.55) / 0.45), 1.4));
          if (tExit >= 1) {
            haloMode = 0;
            haloStrength = 0;
          }
        }
        if (bloomTarget === 0 && closeTossAmp > 0.002) {
          closeTossTime += dt;
          if (closeTossTime >= 4.6) {
            closeTossAmp = 0;
          }
        } else if (bloomTarget === 1 && closeTossAmp > 0.0005) {
          closeTossAmp *= Math.exp(-dt * 4.5);
          closeTossTime += dt;
          if (closeTossAmp < 0.001) {
            closeTossAmp = 0;
            closeTossTime = 0;
          }
        }
        if (waveActive) {
          waveElapsed += dt;
          const wt = waveElapsed / Math.max(0.05, waveDuration);
          if (wt >= 1) {
            waveActive = false;
            waveAmp = 0;
          } else {
            const easeR = 1 - Math.pow(1 - wt, 2.05);
            waveRadius = waveDirection < 0 ? (1 - easeR) * waveMaxR : easeR * waveMaxR;
            const envIn = Math.min(1, wt / 0.12);
            const envOut = Math.pow(1 - wt, 1.35);
            waveAmp = wavePeakAmp * envIn * envOut;
          }
        }
      }

      ax += (mx - ax) * fastEase;
      ay += (my - ay) * fastEase;
      mouseSmooth += (mouseTarget - mouseSmooth) * fastEase;

      if (isReduced) {
        windVx = 0;
        windVy = 0;
        windSpeedNorm = 0;
        windHasHead = false;
        windSegValid = false;
        windSimActive = windNeedsDrain;
        windWakeTimer = 0;
      } else {
        const windAllowed = bloomTarget === 0 && diveMix < 0.35;
        if (!windAllowed) {
          windVx = 0;
          windVy = 0;
          windSpeedNorm = 0;
          windHasHead = false;
          windSegValid = false;
          if (windWakeTimer > 0) windWakeTimer = Math.max(0, windWakeTimer - dt * 2.4);
          windSimActive = windNeedsDrain;
          if (windWakeTimer <= 0) windNeedsDrain = false;
        } else {
          const windAspect = Math.max(0.35, cachedCw / cachedCh);
          const cursorLive = mouseTarget > 0.5 && (now - lastPointerMoveMs) < 220;
          windSegValid = false;
          if (cursorLive) {
            if (!windHasHead) {
              windHeadX = mx;
              windHeadY = my;
              windPrevHeadX = mx;
              windPrevHeadY = my;
              windVx = 0;
              windVy = 0;
              windSpeedNorm = 0;
              windHasHead = true;
            } else {
              const followA = 1 - Math.exp(-dt * 24.0);
              windPrevHeadX = windHeadX;
              windPrevHeadY = windHeadY;
              windHeadX += (mx - windHeadX) * followA;
              windHeadY += (my - windHeadY) * followA;
              const sdx = (windHeadX - windPrevHeadX) * windAspect;
              const sdy = windHeadY - windPrevHeadY;
              const invDt = 1 / Math.max(0.004, dt);
              const velA = 1 - Math.exp(-dt * 18.0);
              windVx += (sdx * invDt - windVx) * velA;
              windVy += (sdy * invDt - windVy) * velA;
              let speed = Math.hypot(windVx, windVy);
              if (speed > 11.5) {
                const cap = 11.5 / speed;
                windVx *= cap;
                windVy *= cap;
                speed = 11.5;
              }
              windSpeedNorm = Math.min(2.1, speed / 4.6);
              windSegValid = windSpeedNorm > 0.015;
              if (speed > 0.08) {
                windWakeTimer = 4.2;
                windNeedsDrain = true;
              }
            }
          } else {
            windHasHead = false;
            const damp0 = Math.exp(-dt * 6.0);
            windVx *= damp0;
            windVy *= damp0;
            windSpeedNorm = 0;
          }
          if (!windSegValid && windWakeTimer > 0) {
            windWakeTimer = Math.max(0, windWakeTimer - dt);
            if (windWakeTimer <= 0) windNeedsDrain = false;
          }
          windSimActive = windWakeTimer > 0 || windSegValid;
        }
      }
    }

    if (!settledOpen && minGap <= 16) {
      avgGap = avgGap * 0.88 + Math.min(200, Math.max(4, gap)) * 0.12;
      hasFreshPerfSample = true;
    }

    const cw = cachedCw;
    const ch = cachedCh;
    const deviceDpr = window.devicePixelRatio || 1;
    const maxDpr = lowEnd ? 1.75 : 1.25;
    const targetDpr = Math.min(deviceDpr, maxDpr);
    const nativePixels = Math.round(cw * ch * targetDpr * targetDpr);
    const hi = Math.min(nativePixels, lowEnd ? 1300000 : 1650000);
    const minDprFloor = Math.min(targetDpr, lowEnd ? 1.25 : 1.0);
    const minBudget = Math.min(hi, Math.round(cw * ch * minDprFloor * minDprFloor));

    if (animating) {
      budgetAt = now;
    } else if (hasFreshPerfSample && now - budgetAt > 1500) {
      if (avgGap > 22 && budget > minBudget) {
        budget = Math.max(minBudget, Math.round(budget * 0.85));
        avgGap = 20;
      } else if (avgGap < 17 && budget < hi) {
        budget = Math.min(hi, Math.round(budget * 1.12));
        avgGap = 20;
      }
      hasFreshPerfSample = false;
      budgetAt = now;
    }

    const effectiveBudget = Math.min(budget, hi);
    const dpr = Math.min(targetDpr, Math.sqrt(effectiveBudget / (cw * ch)));
    const maxPointSize = Math.round((lowEnd ? 84 : 96) * dpr);
    const W = Math.max(2, Math.round(cw * dpr));
    const H = Math.max(2, Math.round(ch * dpr));
    const aspect = W / H;
    const focal = aspect < 0.85 ? 1.18 : 1.72;

    if (widthPx !== W || heightPx !== H) {
      canvas.width = widthPx = W;
      canvas.height = heightPx = H;
      gl.viewport(0, 0, widthPx, heightPx);
    }

    const dCurve = diveMix * diveMix * (3 - 2 * diveMix);
    const orbitYaw =
      dCurve * 1.62 +
      tabYawMix * dCurve +
      (isReduced ? 0 : S(tClock * 0.22) * (0.014 + 0.018 * dCurve)) +
      ax * (0.02 + 0.06 * dCurve);
    const introTargetY = 2.683;
    const introElev = Math.atan2(2.58 - introTargetY, 8.85);
    const openElev = 0.42 + ay * 0.045 * dCurve;
    const elev = introElev + (openElev - introElev) * Math.pow(dCurve, 0.92);
    const openDist = aspect < 0.85 ? 12.8 : 11.4;
    const dist = 8.85 + (openDist - 8.85) * dCurve + S(dCurve * Math.PI) * 1.15;

    const targetX = 0.0;
    const openTargetY = aspect < 0.85 ? 9.40 : 7.40;
    const targetY = introTargetY + (openTargetY - introTargetY) * dCurve;
    const targetZ = SAKURA_Z;

    const horiz = dist * C(elev);
    const camX = targetX + S(orbitYaw) * horiz + (1 - dCurve) * (ax * 0.18 + (isReduced ? 0 : 0.14 * S(tClock * 0.25)));
    const camZ = targetZ - C(orbitYaw) * horiz;
    const camY = targetY + dist * S(elev) + (1 - dCurve) * (isReduced ? 0 : 0.05 * S(tClock * 0.34));
    const viewMat = buildViewMatrix(camX, camY, camZ, targetX, targetY, targetZ, viewMatScratch);
    const skyFade = Math.max(0.0, 1.0 - dCurve * 1.0);

    // 1. Camera-Synced 360-Degree Spherical Starry Sky + Periodic Aurora
    if (skyGl && !skyContextLost && skyCanvas && skyCanvas.isConnected) {
      const skyDpr = Math.min(deviceDpr, lowEnd ? 1.0 : 0.85);
      const sW = Math.max(2, Math.round(cw * skyDpr));
      const sH = Math.max(2, Math.round(ch * skyDpr));
      const skyResized = skyWidthPx !== sW || skyHeightPx !== sH;
      if (skyResized) {
        skyCanvas.width = skyWidthPx = sW;
        skyCanvas.height = skyHeightPx = sH;
        skyGl.viewport(0, 0, skyWidthPx, skyHeightPx);
      }
      if (!settledOpen) skyOpenSkip = 0;
      if (skyResized || !settledOpen || (++skyOpenSkip & 1) === 0) {
        skyGl.disable(skyGl.DEPTH_TEST);
        skyGl.disable(skyGl.CULL_FACE);
        skyGl.disable(skyGl.BLEND);
        skyGl.useProgram(bgProg);
        skyGl.activeTexture(skyGl.TEXTURE0);
        skyGl.bindTexture(skyGl.TEXTURE_2D, starTex);
        skyGl.bindVertexArray(bgVao);
        skyGl.uniform1f(bgUniforms.uTime, tClock);
        skyGl.uniform1f(bgUniforms.uAspect, skyWidthPx / skyHeightPx);
        skyGl.uniform1f(bgUniforms.uFocal, focal);
        skyGl.uniformMatrix3fv(bgUniforms.uViewMat, false, viewMat);
        skyGl.uniform2f(bgUniforms.uAim, ax, ay);
        skyGl.uniform1f(bgUniforms.uSettle, settleMix);
        skyGl.uniform1f(bgUniforms.uSkyFade, skyFade);
        skyGl.drawArrays(skyGl.TRIANGLES, 0, 3);
        skyGl.bindVertexArray(null);
      }

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else if (!skyGl) {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.useProgram(bgProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, starTex);
      gl.bindVertexArray(bgVao);
      gl.uniform1f(bgUniforms.uTime, tClock);
      gl.uniform1f(bgUniforms.uAspect, aspect);
      gl.uniform1f(bgUniforms.uFocal, focal);
      gl.uniformMatrix3fv(bgUniforms.uViewMat, false, viewMat);
      gl.uniform2f(bgUniforms.uAim, ax, ay);
      gl.uniform1f(bgUniforms.uSettle, settleMix);
      gl.uniform1f(bgUniforms.uSkyFade, skyFade);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    } else {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    const bloomS = bloomMix * bloomMix * (3 - 2 * bloomMix);
    const bloomLift = bloomS * 2.10;
    const anchorY = 0.42 + bloomLift;
    const sharedScale = 1.0 + Math.min(1, Math.max(0, bloomMix / 0.92)) * 0.40 + settleMix * 0.08;

    const isElevated = animating || bloomMix > 0.05 || bloomTarget === 1;
    const sortYaw = animating ? orbitYaw : dCurve * 1.62 + tabYawMix * dCurve;
    const sortElev = animating ? elev : introElev + (0.42 - introElev) * Math.pow(dCurve, 0.92);
    const sortDist = animating ? dist : 8.85 + (openDist - 8.85) * dCurve + S(dCurve * Math.PI) * 1.15;
    const sortThreshold = animating ? 0.022 : 0.002;
    const distThreshold = animating ? 0.18 : 0.06;
    const camMoved =
      Math.abs(sortYaw - lastSortedYaw) > sortThreshold ||
      Math.abs(sortElev - lastSortedElev) > sortThreshold ||
      Math.abs(sortDist - lastSortedDist) > distThreshold ||
      Math.abs(aspect - lastSortedAspect) > 0.01 ||
      isElevated !== lastSortedElevated;
    if (
      !hasSortedOnce ||
      wasAnimating !== animating ||
      (camMoved && (!animating || now - lastSortNow >= 75))
    ) {
      const lotusRadius = 2.1 + 4.5 * Math.max(bloomMix, bloomTarget);
      const maxOverlayDep = Math.min(19.2, sortDist + lotusRadius + 2.2);
      if (animating) {
        sortMeadowByCamera(camX, camY, camZ, viewMat, aspect, focal, maxOverlayDep, lotusRadius, sortDist, animating, isElevated);
      } else {
        const baseHoriz = sortDist * C(sortElev);
        const baseCamX = targetX + S(sortYaw) * baseHoriz;
        const baseCamZ = targetZ - C(sortYaw) * baseHoriz;
        const baseCamY = targetY + sortDist * S(sortElev);
        const baseViewMat = buildViewMatrix(baseCamX, baseCamY, baseCamZ, targetX, targetY, targetZ, baseViewMatScratch);
        sortMeadowByCamera(baseCamX, baseCamY, baseCamZ, baseViewMat, aspect, focal, maxOverlayDep, lotusRadius, sortDist, animating, isElevated);
      }
      lastSortNow = now;
      wasAnimating = animating;
      lastSortedYaw = sortYaw;
      lastSortedElev = sortElev;
      lastSortedDist = sortDist;
      lastSortedElevated = isElevated;
      lastSortedAspect = aspect;
    }

    frame.camX = camX;
    frame.camY = camY;
    frame.camZ = camZ;
    frame.focal = focal;
    frame.aspect = aspect;
    frame.heightPx = heightPx;
    frame.maxPointSize = maxPointSize;
    frame.ax = ax;
    frame.ay = ay;
    frame.settleMix = settleMix;
    frame.tClock = tClock;
    frame.bloomMix = bloomMix;
    frame.flyMix = flyMix;
    frame.mouseActive = isReduced ? 0 : mouseSmooth;
    frame.dCurve = dCurve;
    frame.closeTossTime = closeTossTime;
    frame.closeTossAmp = closeTossAmp;
    frame.waveRadius = waveRadius;
    frame.waveAmp = waveAmp;
    frame.waveWidth = waveWidth;
    frame.glowReady = false;
    frame.pvReady = false;

    if (windSimActive && windSlotCount > 0 && windStateTex && windTf) {
      const src = windPing;
      const dst = 1 - windPing;
      const allowSim = !isReduced && bloomTarget === 0 && diveMix < 0.35;
      gl.useProgram(windSimProg);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, particleTex);
      gl.uniform1i(windSimUniforms.uParticleTex, 1);
      gl.uniform3f(windSimUniforms.uCamPos, camX, camY, camZ);
      gl.uniformMatrix3fv(windSimUniforms.uViewMat, false, viewMat);
      gl.uniform4f(windSimUniforms.uLens, focal, aspect, heightPx, maxPointSize);
      gl.uniform2f(windSimUniforms.uAim, ax, ay);
      gl.uniform4f(windSimUniforms.uSimTime, tClock, dt, allowSim ? 1 : 0, isReduced ? 1 : 0);
      gl.uniform4f(windSimUniforms.uCursorSeg, windPrevHeadX, windPrevHeadY, windHeadX, windHeadY);
      gl.uniform4f(windSimUniforms.uCursorVel, windVx, windVy, windSpeedNorm, windSegValid ? 1 : 0);
      gl.bindVertexArray(windSimVaos[src]);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, windTf);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, windStateBufs[dst]);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, windSlotCount);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(null);

      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, windStateBufs[dst]);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, windStateTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, windTexHeight, gl.RGBA, gl.FLOAT, 0);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      windPing = dst;
      if (isReduced) windNeedsDrain = false;
    }

    const { meadowCount, coreCount } = meadow;
    const useFrontDepth = meadowCount > 0;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 1.5 Below-Flowerbed Luminous Halo / Corner Vignette (renders strictly beneath meadow & lotus)
    if (haloStrength > 0.002) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.useProgram(haloProg);
      gl.bindVertexArray(haloVao);
      gl.uniform2f(haloUniforms.uSize, cw, ch);
      gl.uniform1f(haloUniforms.uTime, tClock);
      gl.uniform4f(haloUniforms.uHalo, haloTravel, haloVignette, haloStrength, haloMode === 2 ? 1 : 0);
      gl.uniform2f(haloUniforms.uOrigin, 0.5, 0.44);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    // 2. Full Meadow Layer (Frustum-Culled Instanced Draw)
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    if (visibleMeadowCount > 0) {
      drawPvRange(meadowVaos[idBufSlot], visibleMeadowCount);
    }

    // 2.5 Screen-Blend Optical Pastel Sakura Pink Back Halo Behind Lotus Blossom
    const closedAmt = Math.max(0, 1 - bloomMix * 2.2);
    gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
    beginGlowGroup();
    drawGlowBillboard(
      SAKURA_X,
      anchorY + (2.35 - 0.90 * bloomMix) * sharedScale,
      SAKURA_Z,
      (3.8 + 5.2 * bloomMix) * sharedScale,
      1.0,
      0.62,
      0.76,
      0.34 + 0.52 * bloomMix,
      1.0,
      0.48,
      0.66,
      5.2,
      isReduced ? 0 : 0.20 + 0.32 * bloomMix
    );
    if (closedAmt > 0.004) {
      drawGlowBillboard(
        SAKURA_X,
        anchorY + 1.95 * sharedScale,
        SAKURA_Z,
        3.25 * sharedScale,
        1.0,
        0.66,
        0.82,
        0.44 * closedAmt,
        1.0,
        0.50,
        0.74,
        3.8
      );
    }
    endGlowGroup();
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 3. Central 3D Curved Luminous Lotus Blossom + Sculpted 3D Stamen Heart & Filaments
    gl.depthMask(true);
    gl.clearDepth(1.0);
    if (useFrontDepth) {
      gl.stencilMask(0xff);
      gl.clearStencil(0);
      gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    } else {
      gl.disable(gl.STENCIL_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(sakuraMeshProg);
    gl.bindVertexArray(sakuraVao);

    gl.uniform3f(smUniforms.uCamPos, camX, camY, camZ);
    gl.uniformMatrix3fv(smUniforms.uViewMat, false, viewMat);
    gl.uniform4f(smUniforms.uLens, focal, aspect, heightPx, maxPointSize);
    gl.uniform4f(smUniforms.uAction, tClock, bloomMix, dCurve, frame.mouseActive);
    gl.uniform2f(smUniforms.uState, settleMix, aspect);
    gl.uniform2f(smUniforms.uAim, ax, ay);

    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.drawElements(gl.TRIANGLES, sakuraMesh.indexCount, gl.UNSIGNED_SHORT, 0);
    gl.enable(gl.BLEND);
    gl.bindVertexArray(null);

    if (bloomMix > 0.08) {
      gl.useProgram(stamenProg);
      gl.bindVertexArray(stamenVao);

      gl.uniform3f(stUniforms.uCamPos, camX, camY, camZ);
      gl.uniformMatrix3fv(stUniforms.uViewMat, false, viewMat);
      gl.uniform4f(stUniforms.uLens, focal, aspect, heightPx, maxPointSize);
      gl.uniform4f(stUniforms.uAction, tClock, bloomMix, dCurve, frame.mouseActive);
      gl.uniform2f(stUniforms.uState, settleMix, aspect);
      gl.uniform2f(stUniforms.uAim, ax, ay);

      gl.depthMask(true);
      gl.depthFunc(gl.LEQUAL);
      gl.drawElements(gl.TRIANGLES, stamenMesh.indexCount, gl.UNSIGNED_SHORT, 0);
      gl.depthFunc(gl.LESS);
      gl.bindVertexArray(null);
    }

    if (useFrontDepth) {
      gl.disable(gl.STENCIL_TEST);
    }

    // 3.8 Screen-Blend Pastel Sakura Pink Optical Petal Bloom + Radiant Golden Stamen Glow
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    const closedSheenOp = closedAmt * 0.14;
    const pinkBloomOp = Math.min(1, Math.max(0, (bloomMix - 0.15) / 0.80)) * 0.11;
    const stamenGlowOp = Math.min(1, Math.max(0, (bloomMix - 0.20) / 0.70)) * 0.36;
    const mistOp = Math.min(1, Math.max(0, (bloomMix - 0.28) / 0.67)) * 0.11;
    if (closedSheenOp > 0.004 || pinkBloomOp > 0.004 || stamenGlowOp > 0.004 || mistOp > 0.004) {
      gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
      beginGlowGroup();
      if (closedSheenOp > 0.004) {
        drawGlowBillboard(SAKURA_X, anchorY + 1.85 * sharedScale, SAKURA_Z, 2.50 * sharedScale, 1.0, 0.62, 0.80, closedSheenOp, 1.0, 0.52, 0.76, 5.8);
      }
      if (pinkBloomOp > 0.004) {
        drawGlowBillboard(SAKURA_X, anchorY + 1.35 * sharedScale, SAKURA_Z, 3.2 * sharedScale, 1.0, 0.48, 0.66, pinkBloomOp, 1.0, 0.40, 0.60, 7.2);
      }
      if (stamenGlowOp > 0.004) {
        drawGlowBillboard(SAKURA_X, anchorY + 1.35 * sharedScale, SAKURA_Z, 1.80 * sharedScale, 1.0, 0.84, 0.28, stamenGlowOp, 1.0, 0.64, 0.14, 9.0);
      }
      if (mistOp > 0.004) {
        drawGlowBillboard(SAKURA_X, anchorY + 2.0 * sharedScale, SAKURA_Z, 2.4 * sharedScale, 1.0, 0.80, 0.36, mistOp, 1.0, 0.56, 0.70, 9.5);
      }
      endGlowGroup();
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    // 4. Stamen Pollen Glints Only
    if (coreCount > 0 && bloomMix > 0.2) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.depthFunc(gl.LESS);
      drawPvRange(coreVao, coreCount);
    }

    // 4.5 True 3D Stencil-Masked Foreground Flowerbed + Petal-Landing Wildflowers
    if (useFrontDepth && overlayCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.EQUAL, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.stencilMask(0x00);
      drawPvRange(overlayVaos[idBufSlot], overlayCount, 1.0, 1.0);
      gl.disable(gl.STENCIL_TEST);
    }

    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);

    if (!paused && !isBackgrounded() && (!isReduced || animating)) {
      wake();
    }
  }

  function onPointerMove(e) {
    if (e.pointerType === "touch") return;
    if (windowBlurred && !document.hidden) {
      windowBlurred = false;
      resumeScene();
    }
    mx = ((e.clientX - cachedLeft) / cachedCw) * 2 - 1;
    my = 1 - ((e.clientY - cachedTop) / cachedCh) * 2;
    mouseTarget = 1;
    lastPointerMoveMs = performance.now();
    wake();
  }

  function onPointerLeave() {
    mx = 0;
    my = 0;
    mouseTarget = 0;
    windHasHead = false;
    windSegValid = false;
  }

  function onVisibilityChange() {
    if (document.hidden) suspendScene();
    else {
      windowBlurred = false;
      resumeScene();
    }
  }

  function onWindowBlur() {
    if (isTouchDevice || performance.now() - sceneInitMs < 1500) return;
    windowBlurred = true;
    suspendScene();
  }

  function onInteractionWake() {
    if (windowBlurred && !document.hidden) {
      windowBlurred = false;
      resumeScene();
    }
  }

  function onWindowFocus() {
    windowBlurred = false;
    if (!document.hidden) resumeScene();
  }

  function onPageHide() {
    suspendScene();
  }

  function onPageShow() {
    windowBlurred = false;
    if (!document.hidden) resumeScene();
  }

  function onContextLost() {
    paused = true;
    suspendScene();
    triggerFallback();
  }

  function onSkyContextLost() {
    skyContextLost = true;
    if (skyCanvas) skyCanvas.style.display = "none";
  }

  function onResize() {
    updateCanvasRect();
    wake();
  }

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerdown", onInteractionWake, { passive: true });
  window.addEventListener("touchstart", onInteractionWake, { passive: true });
  window.addEventListener("scroll", onInteractionWake, { passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  document.documentElement.addEventListener("pointerleave", onPointerLeave, { passive: true });
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  document.addEventListener("visibilitychange", onVisibilityChange);
  document.addEventListener("prerenderingchange", onVisibilityChange);
  canvas.addEventListener("webglcontextlost", onContextLost);
  if (skyGl && skyCanvas) skyCanvas.addEventListener("webglcontextlost", onSkyContextLost);
  reducedMotionMQ.addEventListener("change", wake);

  const ro = new ResizeObserver(onResize);
  ro.observe(canvas);

  buildScene().catch(() => {
    if (!disposed) triggerFallback();
  });

  function deleteGlResources() {
    if (!gl.isContextLost()) {
      for (const b of [
        glowQuadBuf,
        haloQuadBuf,
        quadCornerBuf,
        coreIdBuf,
        meadowIdBufs[0],
        meadowIdBufs[1],
        overlayIdBufs[0],
        overlayIdBufs[1],
        windStateBufs[0],
        windStateBufs[1],
        sakuraMesh?.buffer,
        sakuraMesh?.indexBuffer,
        stamenMesh?.buffer,
        stamenMesh?.indexBuffer,
      ]) {
        if (b) gl.deleteBuffer(b);
      }
      for (const tex of [atlasTex, particleTex, windStateTex]) {
        if (tex) gl.deleteTexture(tex);
      }
      if (windTf) gl.deleteTransformFeedback(windTf);
      for (const vao of [
        glowVao,
        haloVao,
        coreVao,
        sakuraVao,
        stamenVao,
        meadowVaos[0],
        meadowVaos[1],
        overlayVaos[0],
        overlayVaos[1],
        windSimVaos[0],
        windSimVaos[1],
      ]) {
        if (vao) gl.deleteVertexArray(vao);
      }
      for (const prog of [sakuraMeshProg, stamenProg, glowProg, pvProg, windSimProg, haloProg]) {
        if (prog) gl.deleteProgram(prog);
      }
    }
    if (!bgGl.isContextLost()) {
      if (bgQuadBuf) bgGl.deleteBuffer(bgQuadBuf);
      if (starTex) bgGl.deleteTexture(starTex);
      if (bgVao) bgGl.deleteVertexArray(bgVao);
      if (bgProg) bgGl.deleteProgram(bgProg);
    }
  }

  function triggerRipple({ maxR = 34, duration = 0.9, amp = 0.45, width = 4.0, direction = "outward" } = {}) {
    if (disposed || paused || reducedMotionMQ.matches) return;
    waveActive = true;
    waveElapsed = 0;
    waveDuration = duration;
    waveMaxR = maxR;
    wavePeakAmp = amp;
    waveWidth = width;
    waveDirection = direction === "inward" ? -1 : 1;
    waveRadius = waveDirection < 0 ? maxR : 0;
    waveAmp = 0;
    wake();
  }

  return {
    setBloom(open) {
      smoothDt = Math.min(smoothDt, 1 / 60);
      clearTimeout(flyDownTimer);
      flyDownTimer = 0;
      pendingFlyDown = false;
      fallElapsed = 0;
      exitElapsed = 0;
      if (open) {
        triggerRipple({ maxR: 40, duration: 1.35, amp: 1.0, width: 3.8, direction: "outward" });
        haloMode = 1;
        haloElapsed = 0;
        haloTravel = 0;
        haloVignette = 0;
        haloStrength = 0.02;
        bloomTarget = 1;
        diveTarget = 1;
        flyTarget = 0.76;
        flyDownTimer = setTimeout(() => {
          flyDownTimer = 0;
          if (!disposed && bloomTarget === 1) {
            fallElapsed = 0;
            flyTarget = 0.22;
            settleTarget = 1;
            wake();
          }
        }, 2300);
      } else {
        triggerRipple({ maxR: 28, duration: 1.15, amp: 0.58, width: 3.6, direction: "inward" });
        if (haloStrength > 0.02) {
          haloMode = 2;
          haloElapsed = 0;
        } else {
          haloMode = 0;
          haloStrength = 0;
        }
        const sClamp = Math.max(0, Math.min(1, (settleMix - 0.65) / 0.30));
        const tossStart = sClamp * sClamp * (3 - 2 * sClamp);
        if (tossStart > 0.01) {
          closeTossAmp = tossStart;
          closeTossTime = 0;
        }
        bloomTarget = 0;
        diveTarget = 0;
        settleTarget = 0;
        flyTarget = 0.0;
        flyStage0 = Math.min(flyStage0, flyMix);
        flyStage1 = Math.min(flyStage1, flyMix);
      }
      wake();
    },
    setTabIndex(idx) {
      smoothDt = Math.min(smoothDt, 1 / 60);
      tabYawTarget = (Number.isFinite(idx) ? idx : 0) * 0.22;
      wake();
    },
    setCardTransitionActive(active) {
      cardTransitionActive = Boolean(active);
    },
    triggerRipple,
    setPaused(nextPaused) {
      paused = !!nextPaused;
      if (paused) suspendScene();
      else resumeScene();
    },
    destroy() {
      disposed = true;
      clearTimeout(flyDownTimer);
      clearTimeout(startupWatchTimer);
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onInteractionWake);
      window.removeEventListener("touchstart", onInteractionWake);
      window.removeEventListener("scroll", onInteractionWake);
      window.removeEventListener("resize", onResize);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("prerenderingchange", onVisibilityChange);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      if (skyGl && skyCanvas) skyCanvas.removeEventListener("webglcontextlost", onSkyContextLost);
      reducedMotionMQ.removeEventListener("change", wake);
      deleteGlResources();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      skyGl?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
