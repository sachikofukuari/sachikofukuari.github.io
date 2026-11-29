/**
 * Botanical sprite atlas loader (pre-baked WebP with lazy procedural Canvas2D fallback)
 * and static SVG fallback markup.
 */

export function makeSvgFallbackMarkup() {
  return `
    <svg viewBox="0 0 420 360" width="min(78vw, 440px)" height="auto" aria-hidden="true">
      <defs>
        <radialGradient id="lotusFallbackGlow" cx="50%" cy="56%" r="54%">
          <stop offset="0%" stop-color="#ffd5e8" stop-opacity="0.52"/>
          <stop offset="100%" stop-color="#ffd5e8" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="lotusFallbackOuter" x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stop-color="#cc3b73"/>
          <stop offset="55%" stop-color="#ff99c2"/>
          <stop offset="100%" stop-color="#fff2f8"/>
        </linearGradient>
        <linearGradient id="lotusFallbackInner" x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stop-color="#e3568b"/>
          <stop offset="58%" stop-color="#ffb4d3"/>
          <stop offset="100%" stop-color="#fff7fb"/>
        </linearGradient>
      </defs>
      <ellipse cx="210" cy="236" rx="170" ry="58" fill="url(#lotusFallbackGlow)"/>
      <g transform="translate(210,206)">
        <g transform="rotate(-60)"><path d="M0,0 C-30,-42 -26,-116 0,-142 C26,-116 30,-42 0,0Z" fill="url(#lotusFallbackOuter)" opacity="0.86"/></g>
        <g transform="rotate(60)"><path d="M0,0 C-30,-42 -26,-116 0,-142 C26,-116 30,-42 0,0Z" fill="url(#lotusFallbackOuter)" opacity="0.86"/></g>
        <g transform="rotate(-34)"><path d="M0,0 C-32,-48 -28,-126 0,-154 C28,-126 32,-48 0,0Z" fill="url(#lotusFallbackOuter)" opacity="0.94"/></g>
        <g transform="rotate(34)"><path d="M0,0 C-32,-48 -28,-126 0,-154 C28,-126 32,-48 0,0Z" fill="url(#lotusFallbackOuter)" opacity="0.94"/></g>
        <g transform="rotate(-14)"><path d="M0,0 C-28,-50 -24,-132 0,-160 C24,-132 28,-50 0,0Z" fill="url(#lotusFallbackInner)" opacity="0.97"/></g>
        <g transform="rotate(14)"><path d="M0,0 C-28,-50 -24,-132 0,-160 C24,-132 28,-50 0,0Z" fill="url(#lotusFallbackInner)" opacity="0.97"/></g>
        <path d="M0,6 C-30,-52 -24,-136 0,-168 C24,-136 30,-52 0,6Z" fill="url(#lotusFallbackInner)"/>
      </g>
    </svg>
  `;
}

function uploadAtlasTexture(gl, source, tileSize, useMipmaps = true, premultiply = false) {
  const atlasTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, Boolean(premultiply));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (useMipmaps) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  return { texture: atlasTex, tileSize };
}

export async function loadBotanicalAtlas(
  gl,
  yieldSlice,
  atlasUrl = "./assets/images/botanical-atlas.webp",
  prefetchedBlobPromise = null
) {
  try {
    const blob = prefetchedBlobPromise
      ? await prefetchedBlobPromise
      : await fetch(atlasUrl).then((res) => (res.ok ? res.blob() : null));
    if (blob) {
      if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(blob, {
          premultiplyAlpha: "premultiply",
          colorSpaceConversion: "none",
        });
        try {
          return uploadAtlasTexture(gl, bitmap, Math.round(bitmap.width / 8), true, false);
        } finally {
          bitmap.close();
        }
      }
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = objectUrl;
        });
        return uploadAtlasTexture(gl, img, Math.round(img.naturalWidth / 8), true, true);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }
  } catch {
    // Fall back to deterministic procedural atlas if WebP fetch or decode fails.
  }
  const { renderBotanicalAtlasCanvas } = await import("./atlas-procedural.js");
  const { atlas, tileSize } = await renderBotanicalAtlasCanvas(1024, yieldSlice);
  return uploadAtlasTexture(gl, atlas, tileSize, true, true);
}
