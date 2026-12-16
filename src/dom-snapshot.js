/**
 * Lightweight DOM-to-Canvas card snapshot engine for real optical WebGL2 warping.
 * Inspired by `uxpilot-effect` (`foreignObject` + XMLSerializer capture), optimized for
 * card-tight vertical crops, cached stylesheets, cached CORS image data-URIs, and
 * idle-warmed Google Sans font embedding.
 */

let cachedSheetCount = -1;
let cachedBaseCss = "";
let cachedFontCss = "";
let cachedStyleEncoded = "";
let cachedStyleKey = "";
let fontWarmPromise = null;
let imgScratchCanvas = null;
let captureCanvas = null;
const xmlSerializer = typeof XMLSerializer !== "undefined" ? new XMLSerializer() : null;
const imageDataCache = new Map();
const CAPTURE_PAD = 64;
const MAX_CAPTURE_DIM = 1440;
const DECODE_TIMEOUT_MS = 260;

function rewriteRuleCss(rule) {
  if (
    (typeof CSSFontFaceRule !== "undefined" && rule instanceof CSSFontFaceRule) ||
    (typeof CSSKeyframesRule !== "undefined" && rule instanceof CSSKeyframesRule)
  ) {
    return "";
  }
  return rule.cssText
    .replace(/:root/g, ".warp-snap-root")
    .replace(/(^|[\s,}>])html(?=[\s,{.[:>])/g, "$1.warp-snap-root")
    .replace(/(^|[\s,}>])body(?=[\s,{.[:>])/g, "$1.warp-snap-body")
    .replace(/(-?\d*\.?\d+)(?:d|s|l)?vh\b/gi, (_, n) => `calc(${n} * var(--snap-vh, 1vh))`);
}

function getBaseCss() {
  const sheets = document.styleSheets;
  if (cachedBaseCss && cachedSheetCount === sheets.length) {
    return cachedBaseCss;
  }
  const chunks = [];
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    if (sheet.ownerNode?.id === "gfonts-css") continue;
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    for (let j = 0; j < rules.length; j++) {
      const rewritten = rewriteRuleCss(rules[j]);
      if (rewritten) chunks.push(rewritten);
    }
  }
  chunks.push(
    "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
    ".warp-snap-root,.warp-snap-body{background:transparent!important;overflow:visible!important;}",
    ".warp-snap-root{--card-bg:rgba(255,224,237,0.84);--card-bg-grad:linear-gradient(145deg,rgba(255,227,239,0.85),rgba(252,212,230,0.85));--surface-tile:rgba(255,242,248,0.86);}",
    ".warp-snap-root .portfolio-main,.warp-snap-root .portfolio-view-inner{animation:none!important;}"
  );
  cachedSheetCount = sheets.length;
  cachedBaseCss = chunks.join("\n");
  return cachedBaseCss;
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const parts = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + step)));
  }
  return btoa(parts.join(""));
}

async function inlineGoogleSansFonts() {
  if (cachedFontCss) return cachedFontCss;
  const gfontEl = document.getElementById("gfonts-css");
  const sheet = gfontEl?.sheet;
  if (!sheet) return "";

  let rules;
  try {
    rules = sheet.cssRules;
  } catch {
    return "";
  }
  if (!rules) return "";

  const facePromises = [];
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (typeof CSSFontFaceRule === "undefined" || !(r instanceof CSSFontFaceRule)) continue;
    const srcText = r.style.getPropertyValue("src") || "";
    const urlMatch = srcText.match(/url\(["']?(https:\/\/fonts\.gstatic\.com\/[^"')]+\.woff2)["']?\)/i);
    if (!urlMatch) continue;
    const unicodeRange = r.style.getPropertyValue("unicode-range") || "";
    // Prioritize primary Latin face rules (or rules without range restrictions) so inline CSS stays small
    if (unicodeRange && !/U\+0000-00FF/i.test(unicodeRange)) continue;

    const fontUrl = urlMatch[1];
    const weight = r.style.getPropertyValue("font-weight") || "400";
    const family = r.style.getPropertyValue("font-family") || '"Google Sans"';
    facePromises.push(
      fetch(fontUrl, { cache: "force-cache", mode: "cors" })
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => {
          if (!buf) return "";
          const b64 = arrayBufferToBase64(buf);
          return `@font-face{font-family:${family};font-style:normal;font-weight:${weight};src:url("data:font/woff2;base64,${b64}") format("woff2");}`;
        })
        .catch(() => "")
    );
  }

  const resolved = (await Promise.all(facePromises)).filter(Boolean);
  if (resolved.length > 0) {
    cachedFontCss = resolved.join("\n");
    cachedStyleKey = "";
  } else {
    fontWarmPromise = null;
  }
  return cachedFontCss;
}

function getEncodedStyleChunk() {
  const baseCss = getBaseCss();
  const key = `${cachedSheetCount}:${cachedFontCss.length}:${baseCss.length}`;
  if (cachedStyleEncoded && cachedStyleKey === key) {
    return cachedStyleEncoded;
  }
  const styleEl = document.createElement("style");
  styleEl.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  styleEl.textContent = cachedFontCss ? `${cachedFontCss}\n${baseCss}` : baseCss;
  const serialized = (xmlSerializer || new XMLSerializer()).serializeToString(styleEl);
  cachedStyleEncoded = encodeURIComponent(serialized);
  cachedStyleKey = key;
  return cachedStyleEncoded;
}

function encodeImgToDataUrl(imgEl) {
  const key = imgEl.currentSrc || imgEl.src;
  if (!key || key.startsWith("data:")) return key || "";
  if (imageDataCache.has(key)) return imageDataCache.get(key);
  if (!imgEl.complete || imgEl.naturalWidth <= 0 || imgEl.naturalHeight <= 0) return "";

  try {
    const maxDim = Math.max(imgEl.naturalWidth, imgEl.naturalHeight);
    const scale = maxDim > 768 ? 768 / maxDim : 1;
    const w = Math.max(1, Math.round(imgEl.naturalWidth * scale));
    const h = Math.max(1, Math.round(imgEl.naturalHeight * scale));
    const c = imgScratchCanvas || (imgScratchCanvas = document.createElement("canvas"));
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(imgEl, 0, 0, w, h);
    let dataUrl = c.toDataURL("image/webp", 0.84);
    if (!dataUrl.startsWith("data:image/webp")) {
      dataUrl = c.toDataURL("image/png");
    }
    c.width = 1;
    c.height = 1;
    if (imageDataCache.size >= 32) {
      imageDataCache.delete(imageDataCache.keys().next().value);
    }
    imageDataCache.set(key, dataUrl);
    return dataUrl;
  } catch {
    return "";
  }
}

const pendingWarmImgs = new WeakSet();
const idle = (fn) => {
  if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: 1200 });
  else setTimeout(fn, 200);
};

function warmImage(img) {
  if (pendingWarmImgs.has(img)) return;
  const key = img.currentSrc || img.src;
  if (!key || key.startsWith("data:") || imageDataCache.has(key)) return;
  pendingWarmImgs.add(img);
  const encodeLater = () => idle(() => {
    pendingWarmImgs.delete(img);
    if (img.isConnected && img.complete && img.naturalWidth > 0) encodeImgToDataUrl(img);
  });
  if (img.complete && img.naturalWidth > 0) {
    encodeLater();
  } else {
    img.addEventListener("load", encodeLater, { once: true });
    img.addEventListener("error", () => pendingWarmImgs.delete(img), { once: true });
  }
}

/**
 * Idle-warms stylesheet/font payloads and pre-encodes image data-URIs (optionally scoped
 * to `root`) so the first burn-out capture never pays the ~30–50ms image encode cost.
 */
export function warmSnapshotAssets(root = document) {
  if (!cachedStyleEncoded) {
    idle(() => {
      try {
        getEncodedStyleChunk();
      } catch {
        // Ignore stylesheet inspection issues
      }
    });
  }
  if (!fontWarmPromise) {
    fontWarmPromise = inlineGoogleSansFonts().catch(() => {
      fontWarmPromise = null;
      return "";
    });
    const gfontEl = document.getElementById("gfonts-css");
    if (gfontEl && !cachedFontCss) {
      gfontEl.addEventListener("load", () => {
        if (!cachedFontCss && !fontWarmPromise) {
          fontWarmPromise = inlineGoogleSansFonts().catch(() => "");
        }
      }, { once: true });
    }
  }
  const imgs = (root || document).getElementsByTagName("img");
  for (let i = 0; i < imgs.length; i++) {
    warmImage(imgs[i]);
  }
  return fontWarmPromise;
}

function syncFormValues(sourceEl, cloneEl) {
  const srcInputs = sourceEl.getElementsByTagName("input");
  const clnInputs = cloneEl.getElementsByTagName("input");
  for (let i = 0; i < srcInputs.length && i < clnInputs.length; i++) {
    const s = srcInputs[i];
    const c = clnInputs[i];
    if (s.type === "checkbox" || s.type === "radio") {
      c.toggleAttribute("checked", s.checked);
    } else {
      c.setAttribute("value", s.value);
    }
  }
  const srcAreas = sourceEl.getElementsByTagName("textarea");
  const clnAreas = cloneEl.getElementsByTagName("textarea");
  for (let i = 0; i < srcAreas.length && i < clnAreas.length; i++) {
    clnAreas[i].textContent = srcAreas[i].value;
  }
}

function inlineCloneImages(sourceEl, cloneEl) {
  const srcLive = sourceEl.getElementsByTagName("img");
  if (srcLive.length === 0) return;
  const srcImgs = Array.from(srcLive);
  const clnImgs = Array.from(cloneEl.getElementsByTagName("img"));
  for (let i = 0; i < srcImgs.length && i < clnImgs.length; i++) {
    const srcImg = srcImgs[i];
    const clnImg = clnImgs[i];
    const dataUrl = encodeImgToDataUrl(srcImg);
    if (clnImg.parentElement?.tagName === "PICTURE") {
      const pic = clnImg.parentElement;
      if (dataUrl) {
        clnImg.setAttribute("src", dataUrl);
        clnImg.removeAttribute("crossorigin");
        clnImg.removeAttribute("loading");
        pic.replaceWith(clnImg);
      } else {
        pic.remove();
      }
      continue;
    }
    if (dataUrl) {
      clnImg.setAttribute("src", dataUrl);
      clnImg.removeAttribute("crossorigin");
      clnImg.removeAttribute("loading");
    } else {
      clnImg.removeAttribute("src");
    }
  }
}

function stripSnapshotIds(root) {
  if (!root) return;
  if (root.hasAttribute?.("id")) root.removeAttribute("id");
  root.querySelectorAll?.("[id]").forEach((el) => el.removeAttribute("id"));
}

/**
 * Captures `sourceEl` (a `.portfolio-view-inner` or `.uses-grid` / `.works-grid`)
 * into a crisp premultiplied offscreen Canvas2D cropped vertically around `unionBounds`
 * while preserving exact browser viewport width so responsive `@media` queries match 1:1.
 */
export async function captureWarpTarget(
  sourceEl,
  unionBounds,
  { dpr = Math.min(window.devicePixelRatio || 1, 1.35), isGridOnly = false, tabClass = "" } = {}
) {
  if (!sourceEl || !sourceEl.isConnected || !unionBounds || unionBounds.width <= 8 || unionBounds.height <= 8) {
    return null;
  }

  const viewW = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
  const srcRect = sourceEl.getBoundingClientRect();
  if (srcRect.width <= 8 || srcRect.height <= 8) return null;

  const capTop = Math.floor(unionBounds.top - CAPTURE_PAD);
  const capBottom = Math.ceil(unionBounds.top + unionBounds.height + CAPTURE_PAD);
  const capH = Math.max(64, capBottom - capTop);
  const scale = Math.min(dpr, MAX_CAPTURE_DIM / Math.max(viewW, capH, 1));
  const pxW = Math.max(2, Math.round(viewW * scale));
  const pxH = Math.max(2, Math.round(capH * scale));

  const root = document.createElement("div");
  root.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  root.className = "warp-snap-root";
  for (const attr of document.documentElement.attributes) {
    if (attr.name === "lang" || attr.name.startsWith("data-")) {
      root.setAttribute(attr.name, attr.value);
    }
  }
  root.setAttribute("style", `position:relative;width:${viewW}px;height:${capH}px;overflow:hidden;`);
  root.style.setProperty("--snap-vh", `${(window.innerHeight / 100).toFixed(4)}px`);
  for (const prop of document.documentElement.style) {
    if (prop.startsWith("--")) {
      root.style.setProperty(prop, document.documentElement.style.getPropertyValue(prop));
    }
  }

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "warp-snap-body";
  bodyWrap.setAttribute("data-stage", "open");
  bodyWrap.setAttribute("style", `position:relative;width:${viewW}px;height:${capH}px;margin:0;overflow:hidden;`);

  const cloneEl = sourceEl.cloneNode(true);
  stripSnapshotIds(cloneEl);
  syncFormValues(sourceEl, cloneEl);
  inlineCloneImages(sourceEl, cloneEl);

  cloneEl.classList.remove("portfolio-view-outgoing", "portfolio-view-incoming", "filter-grid-outgoing", "filter-grid-incoming", "is-bloom-entering", "is-warping-card");
  cloneEl.querySelectorAll(".is-warping-card").forEach((el) => {
    el.classList.remove("is-warping-card");
    el.style.opacity = "";
    el.style.clipPath = "";
    el.style.transform = "";
    el.style.visibility = "";
    el.style.pointerEvents = "";
  });
  cloneEl.style.position = "relative";
  cloneEl.style.top = "0px";
  cloneEl.style.left = "0px";
  cloneEl.style.right = "";
  cloneEl.style.visibility = "visible";
  cloneEl.style.opacity = "1";
  cloneEl.style.transform = "";
  cloneEl.style.pointerEvents = "none";

  const mainWrap = document.createElement("div");
  mainWrap.className = "portfolio-main";
  mainWrap.setAttribute(
    "style",
    `position:absolute;left:${srcRect.left.toFixed(2)}px;top:${(srcRect.top - capTop).toFixed(2)}px;width:${srcRect.width.toFixed(2)}px;height:${srcRect.height.toFixed(2)}px;max-width:none;margin:0;`
  );

  if (isGridOnly) {
    const viewWrap = document.createElement("div");
    viewWrap.className = `portfolio-view-inner portfolio-view-catalog ${tabClass}`.trim();
    viewWrap.setAttribute("style", "min-height:0;padding:0;display:block;animation:none;");
    viewWrap.appendChild(cloneEl);
    mainWrap.appendChild(viewWrap);
  } else {
    cloneEl.style.minHeight = `${srcRect.height.toFixed(2)}px`;
    cloneEl.style.height = `${srcRect.height.toFixed(2)}px`;
    mainWrap.appendChild(cloneEl);
  }
  bodyWrap.appendChild(mainWrap);

  const serializer = xmlSerializer || new XMLSerializer();
  const emptyRootXml = serializer.serializeToString(root);
  const closeIdx = emptyRootXml.lastIndexOf("</div>");
  const bodyXml = serializer.serializeToString(bodyWrap);
  const headEncoded = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${viewW}" height="${capH}"><foreignObject x="0" y="0" width="100%" height="100%">${emptyRootXml.slice(0, closeIdx)}`);
  const styleEncoded = getEncodedStyleChunk();
  const tailEncoded = encodeURIComponent(`${bodyXml}${emptyRootXml.slice(closeIdx)}</foreignObject></svg>`);

  const img = new Image();
  let timer = 0;
  try {
    img.src = `data:image/svg+xml;charset=utf-8,${headEncoded}${styleEncoded}${tailEncoded}`;
    await Promise.race([
      img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = rej; }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("Snapshot timeout")), DECODE_TIMEOUT_MS); }),
    ]);
    clearTimeout(timer);

    const outCanvas = captureCanvas || (captureCanvas = document.createElement("canvas"));
    outCanvas.width = pxW;
    outCanvas.height = pxH;
    const ctx = outCanvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, pxW, pxH);
    ctx.drawImage(img, 0, 0, pxW, pxH);
    return {
      canvas: outCanvas,
      rect: { left: 0, top: capTop, width: viewW, height: capH },
      scale,
    };
  } catch {
    clearTimeout(timer);
    return null;
  } finally {
    img.src = "";
  }
}
