/**
 * Native WebGL2 Card-Confined Optical Distortion Wave Engine (`libraries.dev/waves` port).
 *
 * Renders per-card vertical refractive Distortion Waves rising from each card's own
 * bottom edge with row-by-row bottom-up stagger, Oklab Sakura-Aurora iridescent
 * wave bands, 7-lump organic perimeter rims, RGB chromatic aberration, dual-slot
 * leaving/arriving DOM texture morphing, and rising golden-ratio starlight sparkles.
 *
 * Adapted wave field, Oklab color conversion, arc-length perimeter lumps, and
 * particle kinematics from `distortion-waves` (MIT License, Copyright (c) 2026
 * Jakub Antalik, https://github.com/Jakubantalik/Libraries.dev).
 */
import { compileProgram } from "./lotus/shaders.js";

const WAVE_VERT = `#version 300 es
in vec2 pos;
out vec2 vUv;
void main() {
  gl_Position = vec4(pos, 0.0, 1.0);
  vUv = vec2(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
}`;

const WAVE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

const float PI = 3.14159265;
const int MAX_CARDS = 48;
const int LUMP_COUNT = 7;

uniform vec2 uSize;        // viewport CSS size
uniform float uTime;
uniform vec4 uOrigin;      // xy: normalized origin (0..1), z: mode (1=vertical, 2=center), w: intensity
uniform vec4 uFlags;       // x: direction (0=out, 1=in), y: radial travel, z: crestFade, w: pointScale k
uniform float uF[19];      // MIT wave state: ox, oy, spine, radius, squash, time, energy, swell, w, h, gravity, glow, clearR, rim, tilt, isRing, hold, launched, hairClearR
uniform vec4 uCardRects[MAX_CARDS]; // cx, cy, hw, hh in CSS px
uniform vec4 uCardMeta[MAX_CARDS];  // x: radiusPx, y: weight (0..1), z: role (0=outgoing, 1=incoming/steady), w: perCardP
uniform int uCardCount;
uniform vec3 uPal[7];
uniform vec3 uAhead;
uniform vec3 uBehind;
uniform vec4 uWaveKnobs;   // x: lead, y: tail, z: strength, w: rimWidth
uniform vec4 uRimKnobs;    // x: rimSoftness, y: uneven, z: pulse, w: hairWidth
uniform vec2 uHairKnobs;   // x: hairOpacity, y: hairWhite
uniform vec3 uLumps[LUMP_COUNT];
uniform float uPerCardMode; // 0.0 = shared card wave, 1.0 = per-card vertical wave overlay

float sdRoundedBox(vec2 p, vec2 b, float r) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + vec2(rr);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr;
}

struct Field { float d; vec2 n; vec2 q; vec2 raw; float g; };

Field fieldAt(vec2 p) {
  vec2 raw = p - vec2(uF[0], uF[1]);
  float cs = cos(uF[14]), sn = sin(uF[14]);
  vec2 q = vec2(cs * raw.x + sn * raw.y, -sn * raw.x + cs * raw.y);
  float spine = uF[2], radius = uF[3], squash = uF[4], time = uF[5], swell = uF[7];
  float mx = q.x * squash;
  vec2 v = vec2(max(abs(mx) - spine, 0.0), q.y);
  float l = max(length(v), 1e-3);
  vec2 grad = vec2(v.x * sign(q.x) * squash, v.y) / l;
  float g = max(length(grad), 1e-3);
  float bend;
  if (uF[15] > 0.5) {
    float a = atan(q.y, q.x);
    bend = 0.62 * sin(2.0 * a + time * 1.1) + 0.38 * sin(3.0 * a - time * 1.5 + 1.7);
  } else {
    float s = mx * 0.0058;
    bend = 0.62 * sin(s + time * 1.1) + 0.38 * sin(s * 2.1 - time * 1.5 + 1.7);
  }
  vec2 n = grad / g;
  Field o;
  o.d = (l - radius) / g + swell * bend;
  o.n = vec2(cs * n.x - sn * n.y, sn * n.x + cs * n.y);
  o.q = q;
  o.raw = raw;
  o.g = g;
  return o;
}

float heldAt(vec2 p) {
  if (uF[16] <= 0.0) return 1.0;
  return smoothstep(uF[16] * 0.85, uF[16] * 1.65, length(p - vec2(uF[0], uF[1])));
}

vec2 perimeterAt(vec2 p, vec2 halfSize, float rad) {
  float r = min(rad, min(halfSize.x, halfSize.y));
  float ex = max(halfSize.x - r, 0.0);
  float ey = max(halfSize.y - r, 0.0);
  float arc = 0.5 * PI * r;
  float P = max(4.0 * (ex + ey + arc), 1.0);
  float ax = abs(p.x), ay = abs(p.y);
  if (ax > ex && ay > ey) {
    vec2 v = p - vec2(sign(p.x) * ex, sign(p.y) * ey);
    float a, base;
    if (p.x >= 0.0 && p.y < 0.0) { a = atan(v.x, -v.y); base = ex; }
    else if (p.x >= 0.0) { a = atan(v.y, v.x); base = ex + arc + 2.0 * ey; }
    else if (p.y >= 0.0) { a = atan(-v.x, v.y); base = 3.0 * ex + 2.0 * arc + 2.0 * ey; }
    else { a = atan(-v.y, -v.x); base = 3.0 * ex + 3.0 * arc + 4.0 * ey; }
    return vec2(base + r * clamp(a, 0.0, 0.5 * PI), P);
  }
  bool sideHit = ax > ex ? true : (ay > ey ? false : (halfSize.x - ax) < (halfSize.y - ay));
  if (sideHit) return vec2(p.x >= 0.0 ? ex + arc + (p.y + ey) : 3.0 * ex + 3.0 * arc + 2.0 * ey + (ey - p.y), P);
  return vec2(p.y < 0.0 ? (p.x >= 0.0 ? p.x : P + p.x) : ex + 2.0 * arc + 2.0 * ey + (ex - p.x), P);
}

float rimThickness(float s, float P) {
  float uS = s / max(P, 1.0);
  float t = 0.08;
  for (int i = 0; i < LUMP_COUNT; i++) {
    float ds = uS - uLumps[i].x;
    ds -= floor(ds + 0.5);
    float k = ds / max(uLumps[i].y, 0.02);
    t += uLumps[i].z * exp(-k * k);
  }
  return t / 1.0498;
}

float dither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5;
}

vec3 paletteAt(float u) {
  float x = fract(u) * 7.0;
  int i = min(int(x), 6);
  int j = i + 1 == 7 ? 0 : i + 1;
  float m = fract(x);
  m = m * m * (3.0 - 2.0 * m);
  return mix(uPal[i], uPal[j], m);
}

vec3 oklabToSRGB(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 lin = clamp(vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), 0.0, 1.0);
  return mix(12.92 * lin, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), lin));
}

vec4 evalCardVerticalWave(
  vec2 p,
  vec2 cCenter,
  vec2 cHalf,
  float cRad,
  float boxD,
  float cardWgt,
  float cardP,
  bool isIncoming,
  float intensity,
  float kScale
) {
  float outDissolve = isIncoming ? 0.0 : smoothstep(0.06, 0.68, cardP);
  if (!isIncoming && cardP >= 0.82) return vec4(0.0);

  float cardMask = (1.0 - smoothstep(-0.75, 0.75, boxD)) * cardWgt;
  float waveCardMask = isIncoming
    ? cardMask
    : (1.0 - smoothstep(-mix(0.75, 16.0 * kScale, outDissolve), mix(0.75, 18.0 * kScale, outDissolve), boxD)) * cardWgt;
  if (waveCardMask <= 0.002 || cRad < 2.0) return vec4(0.0);

  vec2 cOrig = vec2(cCenter.x, cCenter.y + cHalf.y);
  float sq = 1.4;
  float aRad = min(24.0 * kScale, min(cHalf.x, cHalf.y) * 0.24);
  float baseSpine = max(0.0, cHalf.x * 0.88 - aRad);
  float h = clamp((cardP - 0.12) / 0.88, 0.0, 1.0);
  float moved = 1.0 - pow(1.0 - h, 2.35);
  float B = smoothstep(0.0, 0.45, moved);
  float spine = baseSpine * (1.0 - B);
  float uIn = smoothstep(0.0, 0.12, cardP);
  float maxR = length(vec2(max(0.0, cHalf.x - spine) * sq, cHalf.y * 2.0)) + 140.0 * kScale;
  float radius = cardP < 0.12
    ? aRad + 12.0 * kScale * (1.0 - uIn)
    : aRad + (maxR - aRad) * moved;

  vec2 raw = p - cOrig;
  float mx = raw.x * sq;
  vec2 v = vec2(max(abs(mx) - spine, 0.0), raw.y);
  float l = max(length(v), 1e-3);
  vec2 grad = vec2(v.x * sign(raw.x) * sq, v.y) / l;
  float g = max(length(grad), 1e-3);
  float swell = 14.0 * kScale * smoothstep(0.0, 0.28, moved) * (1.0 - smoothstep(0.62, 1.0, h));
  float bend = 0.62 * sin(mx * 0.0085 + uTime * 1.45) + 0.38 * sin(mx * 0.0175 - uTime * 1.9 + 1.7);
  float d = (l - radius) / g + swell * bend;

  if (!isIncoming && cardP > 0.22 && d < -140.0 * kScale) {
    return vec4(0.0);
  }

  float lead = uWaveKnobs.x;
  float tail = uWaveKnobs.y;
  float strength = uWaveKnobs.z;
  float rimWidth = min(uWaveKnobs.w, min(cHalf.x, cHalf.y) * 0.42);
  float rimSoftness = uRimKnobs.x;
  float uneven = uRimKnobs.y;
  float pulse = uRimKnobs.z;
  float hairW = uRimKnobs.w;
  float hairO = uHairKnobs.x;
  float hairWhite = uHairKnobs.y;

  float glow = (cardP < 0.12 ? 0.34 * uIn : 0.34 + 0.66 * smoothstep(0.0, 0.08, h))
    * (1.0 - smoothstep(isIncoming ? 0.42 : 0.36, isIncoming ? 0.96 : 0.72, h));
  float rawFade = isIncoming
    ? (1.0 - smoothstep(0.46, 1.28, cardP))
    : (1.0 - smoothstep(0.24, 0.68, cardP));
  float endFade = rawFade * rawFade;
  float rim = (isIncoming ? 0.86 : 0.32) * smoothstep(0.05, 0.20, cardP) * endFade;
  float inset = max(-boxD, 0.0);
  bool nearEdge = rim > 0.001 && inset < max(rimWidth * 2.2 * (1.0 + 1.9 * uneven), hairW * 0.5 + 1.2);

  float along = raw.x * sq * 0.0068;
  float lobes = 0.5 + 0.5 * sin(along * 1.3 + cardP * 3.0) * cos(along * 0.6 - cardP * 1.5 + 1.2);
  float bandA = 0.0;
  if (glow > 0.001 && d < lead) {
    if (d >= 0.0) {
      float kb = 1.0 - d / max(lead, 1.0);
      bandA = kb * kb * kb * (kb * (kb * 6.0 - 15.0) + 10.0);
    } else {
      bandA = pow(1.0 - clamp(-d / max(tail * mix(0.6, 1.3, lobes), 1.0), 0.0, 1.0), 2.3);
    }
    bandA *= glow * strength * mix(0.62, 1.0, exp(-inset / 140.0)) * (isIncoming ? 1.0 : 0.78);
  }

  vec2 c = p - cCenter;
  float aroundA = atan(c.y / max(cHalf.y * 2.0, 1.0), c.x / max(cHalf.x * 2.0, 1.0));
  float rimA = 0.0;
  float hairA = 0.0;
  float shimmer = 0.5;
  if (nearEdge) {
    vec2 edge = perimeterAt(c, cHalf, cRad);
    float thickness = uneven > 0.0 ? max(1.0 + (rimThickness(edge.x, edge.y) - 1.0) * uneven, 0.04) : 1.0;
    float hk = inset / max(rimWidth * thickness, 0.5);
    float hug = exp(-hk * hk);
    float reached = 1.0 - smoothstep(-lead * 0.7, lead * 0.5, d);
    float clearAmt = mix(aRad - rimSoftness, maxR + rimSoftness, smoothstep(0.58, 1.26, cardP));
    float hairClearAmt = mix(aRad - rimSoftness, maxR + rimSoftness, smoothstep(0.64, 1.28, cardP));
    float kept = smoothstep(-rimSoftness, rimSoftness, d + (radius - clearAmt) / g);
    shimmer = 0.5 + 0.5 * sin(uTime * 3.4 - edge.x / edge.y * 4.0 * PI);
    rimA = hug * reached * kept * rim * mix(1.0, 0.7 + 0.3 * shimmer, pulse);
    if (hairW > 0.0) {
      float line = 1.0 - smoothstep(hairW * 0.5, hairW * 0.5 + 0.75, inset);
      float hairKept = smoothstep(-rimSoftness, rimSoftness, d + (radius - hairClearAmt) / g);
      hairA = line * reached * hairKept * rim * hairO
        * mix(0.5, 1.0, smoothstep(0.1, 1.5, thickness))
        * mix(1.0, 0.55 + 0.45 * shimmer, pulse)
        * (isIncoming ? 1.0 : 0.24 * endFade);
    }
  }

  float a = 1.0 - (1.0 - bandA) * (1.0 - rimA);
  float total = 1.0 - (1.0 - a) * (1.0 - hairA);
  if (total <= 0.001) return vec4(0.0);

  float crestWhiteAmt = 0.22 * exp(-pow((d + 7.0) / 22.0, 2.0));
  float flow = 0.62 + along * 0.2 + uTime * 0.14 + d * 0.0015 + 0.05 * sin(raw.y * 0.009 + uTime);
  vec3 lab = paletteAt(flow);
  lab = mix(lab, uAhead, 0.50 * exp(-pow((d - 28.0) / 48.0, 2.0)));
  lab = mix(lab, uBehind, 0.50 * exp(-pow((d + 78.0) / 68.0, 2.0)));
  lab.x = mix(lab.x, lab.x * 0.76, 0.68);
  lab.yz *= 1.38;
  lab = mix(lab, vec3(0.99, 0.0, 0.0), crestWhiteAmt);

  vec3 rimLab = paletteAt(aroundA / (2.0 * PI) + uTime * (0.12 + 0.25 * pulse) + inset * 0.0012);
  rimLab.x = mix(rimLab.x, rimLab.x * 0.80, 0.62);
  rimLab.yz *= 1.24;
  lab = mix(lab, rimLab, rimA / (rimA + bandA + 1e-4));

  vec3 rgb = oklabToSRGB(lab);
  if (hairA > 0.0) {
    vec3 hair = mix(oklabToSRGB(rimLab), vec3(1.0), hairWhite * (0.5 + 0.5 * shimmer));
    rgb = (rgb * a * (1.0 - hairA) + hair * hairA) / total;
  }

  float noise = dither(gl_FragCoord.xy) * 2.0 / 255.0;
  float waveA = clamp((total * intensity + noise) * waveCardMask, 0.0, isIncoming ? 0.78 : 0.50);
  vec3 waveRgb = clamp(rgb + noise, 0.0, 1.0) * waveA;
  return vec4(waveRgb, waveA);
}

void main() {
  float intensity = uOrigin.w;
  if (uCardCount <= 0) discard;
  vec2 p = vUv * uSize;

  float time = uF[5];
  float glow = uF[11];
  bool isPerCard = uPerCardMode > 0.5;
  float kScale = max(uFlags.w, 0.5);

  if (isPerCard) {
    float outBoxD = 1e6;
    vec2 outCenter = vec2(0.0);
    vec2 outHalf = vec2(100.0);
    float outRad = 18.0;
    float outWgt = 0.0;
    float outP = 0.0;

    float inBoxD = 1e6;
    vec2 inCenter = vec2(0.0);
    vec2 inHalf = vec2(100.0);
    float inRad = 18.0;
    float inWgt = 0.0;
    float inP = 0.0;

    for (int i = 0; i < MAX_CARDS; i++) {
      if (i >= uCardCount) break;
      float wgt = uCardMeta[i].y;
      if (wgt <= 0.004) continue;
      float dCard = sdRoundedBox(p - uCardRects[i].xy, uCardRects[i].zw, uCardMeta[i].x);
      if (uCardMeta[i].z < 0.5) {
        if (dCard < outBoxD) {
          outBoxD = dCard;
          outCenter = uCardRects[i].xy;
          outHalf = uCardRects[i].zw;
          outRad = uCardMeta[i].x;
          outWgt = wgt;
          outP = uCardMeta[i].w;
        }
      } else {
        if (dCard < inBoxD) {
          inBoxD = dCard;
          inCenter = uCardRects[i].xy;
          inHalf = uCardRects[i].zw;
          inRad = uCardMeta[i].x;
          inWgt = wgt;
          inP = uCardMeta[i].w;
        }
      }
    }

    vec4 outCol = (outWgt > 0.004 && outBoxD < 64.0 * kScale)
      ? evalCardVerticalWave(p, outCenter, outHalf, outRad, outBoxD, outWgt, outP, false, intensity, kScale)
      : vec4(0.0);
    vec4 inCol = (inWgt > 0.004 && inBoxD < 64.0 * kScale)
      ? evalCardVerticalWave(p, inCenter, inHalf, inRad, inBoxD, inWgt, inP, true, intensity, kScale)
      : vec4(0.0);

    vec3 finRgb = clamp(inCol.rgb + outCol.rgb * (1.0 - inCol.a), 0.0, 1.0);
    float finA = clamp(inCol.a + outCol.a * (1.0 - inCol.a), 0.0, 1.0);
    if (finA < 0.002) discard;
    fragColor = vec4(finRgb, finA);
    return;
  }

  Field w = fieldAt(p);
  float d = w.d;
  float boxD = 1e6;
  vec2 nearC = vec2(0.0);
  vec2 nearH = vec2(100.0);
  float nearR = 18.0;
  float nearW = 0.0;
  float nearRole = 1.0;

  for (int i = 0; i < MAX_CARDS; i++) {
    if (i >= uCardCount) break;
    float wgt = uCardMeta[i].y;
    if (wgt <= 0.004) continue;
    vec2 cCenter = uCardRects[i].xy;
    vec2 cHalf = uCardRects[i].zw;
    float cRad = uCardMeta[i].x;
    float dCard = sdRoundedBox(p - cCenter, cHalf, cRad);
    if (dCard < boxD) {
      boxD = dCard;
      nearC = cCenter;
      nearH = cHalf;
      nearR = cRad;
      nearW = wgt;
      nearRole = uCardMeta[i].z;
    }
  }

  float cardMask = (1.0 - smoothstep(-0.75, 0.75, boxD)) * nearW;
  if (cardMask <= 0.002) discard;

  float rim = nearRole > 0.5 ? uF[13] : 0.0;
  float lead = uWaveKnobs.x;
  float tail = uWaveKnobs.y;
  float strength = uWaveKnobs.z;
  float rimWidth = min(uWaveKnobs.w, min(nearH.x, nearH.y) * 0.42);
  float rimSoftness = uRimKnobs.x;
  float uneven = uRimKnobs.y;
  float pulse = uRimKnobs.z;
  float hairW = uRimKnobs.w;
  float hairO = uHairKnobs.x;
  float hairWhite = uHairKnobs.y;

  float inset = max(-boxD, 0.0);
  bool nearEdge = rim > 0.001 && inset < max(rimWidth * 2.2 * (1.0 + 1.9 * uneven), hairW * 0.5 + 1.2);
  float waveA = 0.0;
  vec3 waveRgb = vec3(0.0);

  if (glow > 0.001 || nearEdge) {
    bool ring = uF[15] > 0.5;
    float turn = atan(w.q.y, w.q.x);
    float along = w.q.x * 0.0068;
    float lobes = ring
      ? 0.5 + 0.5 * sin(2.0 * turn + time * 1.4) * cos(turn - time * 0.7 + 1.2)
      : 0.5 + 0.5 * sin(along * 1.3 + time * 1.4) * cos(along * 0.6 - time * 0.7 + 1.2);

    float bandA = 0.0;
    if (glow > 0.0 && d < lead) {
      float held = heldAt(p);
      if (d >= 0.0) {
        float k = 1.0 - d / max(lead, 1.0);
        bandA = k * k * k * (k * (k * 6.0 - 15.0) + 10.0);
      } else {
        bandA = pow(1.0 - clamp(-d / max(tail * mix(0.6, 1.3, lobes), 1.0), 0.0, 1.0), 2.3);
      }
      bandA *= glow * strength * mix(0.62, 1.0, exp(-inset / 140.0)) * held;
    }

    vec2 c = p - nearC;
    float aroundA = atan(c.y / max(nearH.y * 2.0, 1.0), c.x / max(nearH.x * 2.0, 1.0));
    float rimA = 0.0;
    float hairA = 0.0;
    float shimmer = 0.5;
    if (nearEdge) {
      vec2 edge = perimeterAt(c, nearH, nearR);
      float thickness = uneven > 0.0 ? max(1.0 + (rimThickness(edge.x, edge.y) - 1.0) * uneven, 0.04) : 1.0;
      float hk = inset / max(rimWidth * thickness, 0.5);
      float hug = exp(-hk * hk);
      float reached = 1.0 - smoothstep(-lead * 0.7, lead * 0.5, d);
      float kept = smoothstep(-rimSoftness, rimSoftness, d + (uF[3] - uF[12]) / w.g);
      shimmer = 0.5 + 0.5 * sin(time * 3.4 - edge.x / edge.y * 4.0 * PI);
      rimA = hug * reached * kept * rim * mix(1.0, 0.7 + 0.3 * shimmer, pulse);
      if (hairW > 0.0) {
        float line = 1.0 - smoothstep(hairW * 0.5, hairW * 0.5 + 0.75, inset);
        float hairKept = smoothstep(-rimSoftness, rimSoftness, d + (uF[3] - uF[18]) / w.g);
        hairA = line * reached * hairKept * rim * hairO
          * mix(0.5, 1.0, smoothstep(0.1, 1.5, thickness))
          * mix(1.0, 0.55 + 0.45 * shimmer, pulse);
      }
    }

    float a = 1.0 - (1.0 - bandA) * (1.0 - rimA);
    float total = 1.0 - (1.0 - a) * (1.0 - hairA);
    if (total > 0.001) {
      float crestWhiteAmt = 0.22 * exp(-pow((d + 7.0) / 22.0, 2.0));
      float flow = 0.62 + (ring ? turn / (2.0 * PI) : along * 0.2) + time * 0.14 + d * 0.0015 + (ring ? 0.0 : 0.05 * sin(w.q.y * 0.009 + time));
      vec3 lab = paletteAt(flow);
      lab = mix(lab, uAhead, 0.50 * exp(-pow((d - 28.0) / 48.0, 2.0)));
      lab = mix(lab, uBehind, 0.50 * exp(-pow((d + 78.0) / 68.0, 2.0)));
      lab.x = mix(lab.x, lab.x * 0.76, 0.68);
      lab.yz *= 1.38;
      lab = mix(lab, vec3(0.99, 0.0, 0.0), crestWhiteAmt);

      vec3 rimLab = paletteAt(aroundA / (2.0 * PI) + time * (0.12 + 0.25 * pulse) + inset * 0.0012);
      rimLab.x = mix(rimLab.x, rimLab.x * 0.80, 0.62);
      rimLab.yz *= 1.24;
      lab = mix(lab, rimLab, rimA / (rimA + bandA + 1e-4));

      vec3 rgb = oklabToSRGB(lab);
      if (hairA > 0.0) {
        vec3 hair = mix(oklabToSRGB(rimLab), vec3(1.0), hairWhite * (0.5 + 0.5 * shimmer));
        rgb = (rgb * a * (1.0 - hairA) + hair * hairA) / total;
      }

      float noise = dither(gl_FragCoord.xy) * 2.0 / 255.0;
      waveA = clamp((total * intensity + noise) * cardMask, 0.0, 0.76);
      vec3 safeRgb = clamp(rgb + noise, 0.0, 1.0);
      waveRgb = safeRgb * waveA;
    }
  }

  if (waveA < 0.002) discard;
  fragColor = vec4(waveRgb, waveA);
}`;

const DOT_VERT = `#version 300 es
in vec3 aDot;
uniform vec2 uSize;
uniform float uPoint;
out float vA;
void main() {
  vec2 clip = vec2(aDot.x / uSize.x * 2.0 - 1.0, 1.0 - aDot.y / uSize.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  gl_PointSize = uPoint;
  vA = aDot.z;
}`;

const DOT_FRAG = `#version 300 es
precision highp float;
const int MAX_CARDS = 48;

in float vA;
uniform float uScale;
uniform float uPoint;
uniform vec2 uSize;
uniform vec2 uPx;
uniform float uAlphaGain;
uniform float uBurnMode;
uniform vec4 uCardRects[MAX_CARDS];
uniform vec4 uCardMeta[MAX_CARDS];
uniform int uCardCount;
out vec4 fragColor;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + vec2(rr);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr;
}

void main() {
  if (uCardCount <= 0) discard;
  vec2 p = vec2(gl_FragCoord.x, uPx.y - gl_FragCoord.y) * (uSize.x / max(1.0, uPx.x));

  float boxD = 1e6;
  float nearW = 0.0;
  float nearRole = 1.0;
  for (int i = 0; i < MAX_CARDS; i++) {
    if (i >= uCardCount) break;
    float wgt = uCardMeta[i].y;
    if (wgt <= 0.004) continue;
    float dCard = sdRoundedBox(p - uCardRects[i].xy, uCardRects[i].zw, uCardMeta[i].x);
    if (dCard < boxD) {
      boxD = dCard;
      nearW = wgt;
      nearRole = uCardMeta[i].z;
    }
  }
  float feather = uBurnMode > 0.5 ? 2.5 : 0.75;
  float mask = (1.0 - smoothstep(-0.75, feather, boxD)) * nearW;
  if (mask <= 0.002) discard;

  float a = fract(vA) * uAlphaGain * mask;
  float size = floor(vA) / 10.0;
  float r = length(gl_PointCoord - 0.5) * uPoint;
  float edge = size * uScale * 0.5;
  float cov = clamp(edge - r + 0.5, 0.0, 1.0);
  float alpha = clamp(a * cov, 0.0, 1.0);
  if (alpha < 0.003) discard;
  vec3 tint = uBurnMode > 0.5
    ? (nearRole < 0.5
        ? mix(vec3(0.98, 0.52, 0.78), vec3(1.00, 0.94, 0.98), smoothstep(0.16, 0.80, a))
        : mix(vec3(0.74, 0.86, 1.00), vec3(1.00, 0.96, 0.98), smoothstep(0.20, 0.82, a)))
    : vec3(0.96, 0.46, 0.72);
  fragColor = vec4(tint * alpha, alpha);
} `;

// 7-stop Sakura Silk palette + ahead/behind in Oklab
function rgbToOklab(rgb) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const r = lin(rgb[0]);
  const g = lin(rgb[1]);
  const b = lin(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

const SAKURA_AURORA_STOPS = [
  [255, 226, 182], // Champagne pearl
  [255, 178, 216], // Soft blossom pink
  [234, 98, 162],  // Deep sakura rose
  [255, 214, 232], // Pale petal blush
  [255, 194, 212], // Warm peach-rose
  [196, 226, 255], // Soft sky frost
  [255, 238, 246], // Luminous pink-white
].flatMap(rgbToOklab);

const AHEAD_LAB = rgbToOklab([255, 182, 216]);
const BEHIND_LAB = rgbToOklab([246, 128, 182]);

function cubicSolve(x1, y1, x2, y2) {
  const sample = (t, a, b) => {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  };
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) * 0.5;
      if (sample(mid, x1, x2) < x) lo = mid;
      else hi = mid;
    }
    return sample((lo + hi) * 0.5, y1, y2);
  };
}

const EASE_OUT_EXPOISH = cubicSolve(0.22, 1, 0.36, 1);
const EASE_IN_OUT = cubicSolve(0.42, 0, 0.58, 1);

function smoothstep(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / Math.max(edge1 - edge0, 1e-5), 0), 1);
  return t * t * (3 - 2 * t);
}

const LUMP_COUNT = 7;
function computeRimLumps(tSec, glow, out = new Float32Array(LUMP_COUNT * 3)) {
  const frac = (i, mul, add) => {
    const v = Math.sin(i * mul + add) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let i = 0; i < LUMP_COUNT; i++) {
    const u1 = frac(i, 12.9898, 1.3);
    const u2 = frac(i, 78.233, 4.1);
    const u3 = frac(i, 39.425, 2.7);
    out[i * 3] = (i + 0.35 * u1) / LUMP_COUNT + tSec * (-0.015 + 0.030 * u2) * (1 + 1.8 * glow);
    out[i * 3 + 1] = (1 / LUMP_COUNT) * (0.20 + 0.25 * u3);
    const amp = (0.25 + 0.3 * glow) * Math.sin(tSec * (1.1 + 1.2 * u1) * (1 + glow) + i * 2.4);
    out[i * 3 + 2] = (0.2 + 2.6 * u2) * (1 + amp);
  }
  return out;
}

function buildParticles(count, size, life) {
  const out = [];
  const frac = (i, phi) => (i * phi) % 1;
  for (let i = 1; i <= count; i++) {
    const o = frac(i, 0.5497004779);
    out.push({
      index: i,
      column: (frac(i, 0.7548776662) * 2 - 1) * 0.92,
      heading: frac(i, 0.7548776662) * 2 * Math.PI,
      pace: 0.38 + 0.68 * Math.sqrt(frac(i, 0.8191725134)),
      drift: 16 + 44 * frac(i, 0.6710436067),
      sway: 3 + 10 * frac(i, 0.4142135624),
      swayRate: 2.5 + 3.5 * frac(i, 0.7320508076),
      twinkleRate: 8 + 12 * frac(i, 0.2360679775),
      phase: frac(i, 0.6180339887) * 2 * Math.PI,
      life: life * (0.42 + 0.58 * frac(i, 0.6457513111)),
      size: size * (0.58 + 0.42 * o * o),
      brightness: 0.34 + 0.66 * frac(i, 0.6055512755),
      hop: 0.14 + 0.12 * frac(i, 0.1231056256),
      hopOffset: frac(i, 0.472135955),
    });
  }
  return out;
}

const MODE_MAP = {
  vertical: 1,
  "card-vertical": 1,
  card: 2,
  "card-center": 2,
};

function makeCardPreset(isCenter, k, perCardMode = false) {
  const s = (n) => n * k;
  if (perCardMode) {
    return {
      isRing: false,
      anticipation: 0.09,
      travel: 0.67,
      linger: -0.04,
      rimFade: 0.44,
      hairlineLinger: 0.06,
      hairlineFade: 0.36,
      pull: s(15),
      inhale: s(20),
      gatherGlow: 0.34,
      gatherDots: 0.92,
      amplitude: s(24),
      lensWidth: s(112),
      swell: s(16),
      lead: s(82),
      tail: s(165),
      strength: 0.72,
      rimWidth: s(10.5),
      rimUnevenness: 0.92,
      rimStrength: 0.82,
      rimSoftness: s(185),
      rimPulse: 0.60,
      hairlineWidth: 1.45 / Math.sqrt(k),
      hairlineOpacity: 0.90,
      hairlineWhite: 0.96,
      orientation: 0.45,
      particleCount: 84,
      particleSize: 1.9 / Math.sqrt(k),
      particleReach: s(110),
      particleFlight: s(20),
      particleGap: s(12),
      particleLife: 0.86,
      particleSpread: 0.94,
    };
  }
  if (isCenter) {
    return {
      isRing: true,
      anticipation: 0.04,
      travel: 0.48,
      linger: -0.06,
      rimFade: 0.42,
      hairlineLinger: 0.06,
      hairlineFade: 0.36,
      pull: s(14),
      inhale: s(24),
      gatherGlow: 0.34,
      gatherDots: 0.85,
      amplitude: s(20),
      lensWidth: s(96),
      swell: s(15),
      lead: s(74),
      tail: s(145),
      strength: 0.66,
      rimWidth: s(10),
      rimUnevenness: 0.9,
      rimStrength: 0.76,
      rimSoftness: s(165),
      rimPulse: 0.58,
      hairlineWidth: 1.4 / Math.sqrt(k),
      hairlineOpacity: 0.88,
      hairlineWhite: 0.95,
      orientation: 0.35,
      particleCount: 54,
      particleSize: 1.75 / Math.sqrt(k),
      particleReach: s(86),
      particleFlight: s(16),
      particleGap: s(10),
      particleLife: 0.62,
      particleSpread: 0.72,
    };
  }
  return {
    isRing: false,
    anticipation: 0.10,
    travel: 0.86,
    linger: -0.08,
    rimFade: 0.58,
    hairlineLinger: 0.08,
    hairlineFade: 0.50,
    pull: s(20),
    inhale: s(42),
    gatherGlow: 0.36,
    gatherDots: 1.0,
    amplitude: s(30),
    lensWidth: s(134),
    swell: s(22),
    lead: s(92),
    tail: s(185),
    strength: 0.74,
    rimWidth: s(12),
    rimUnevenness: 0.95,
    rimStrength: 0.84,
    rimSoftness: s(215),
    rimPulse: 0.60,
    hairlineWidth: 1.5 / Math.sqrt(k),
    hairlineOpacity: 0.92,
    hairlineWhite: 0.96,
    orientation: 0.52,
    particleCount: 64,
    particleSize: 1.85 / Math.sqrt(k),
    particleReach: s(125),
    particleFlight: s(22),
    particleGap: s(14),
    particleLife: 0.86,
    particleSpread: 0.96,
  };
}

function getElementRestingBox(el) {
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 8 || r.height <= 8) return null;
  let left = r.left;
  let top = r.top;
  let width = r.width;
  let height = r.height;
  const tf = getComputedStyle(el).transform;
  if (tf && tf !== "none") {
    const m = new DOMMatrix(tf);
    if (Math.abs(m.a) > 0.01 && Math.abs(m.d) > 0.01) {
      const cx = left + width * 0.5 - m.e;
      const cy = top + height * 0.5 - m.f;
      width /= m.a;
      height /= m.d;
      left = cx - width * 0.5;
      top = cy - height * 0.5;
    }
  }
  const radRaw = parseFloat(getComputedStyle(el).borderTopLeftRadius);
  const radius = Number.isFinite(radRaw) && radRaw > 0 ? radRaw : 18;
  return { left, top, width, height, radius };
}

export function createWaveFx(canvas, options = {}) {
  let disposed = false;
  let paused = !!options.paused;

  const noop = {
    warm() {},
    trigger() { return null; },
    clearCardWaves() {},
    clear() {},
    setPaused() {},
    destroy() {},
  };

  if (!canvas) return noop;

  const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
  const isSmall =
    window.innerWidth <= 820 ||
    (window.matchMedia("(pointer: coarse)").matches &&
      Math.min(window.innerWidth, window.innerHeight) <= 900);

  let gl = null;
  let glInitAttempted = false;
  let glUnavailable = false;
  let prog = null;
  let dotProg = null;
  let quadBuf = null;
  let dotBuf = null;
  let vao = null;
  let dotVao = null;
  let u = null;
  let du = null;

  let widthPx = 0;
  let heightPx = 0;
  let dpr = 1;
  let viewW = Math.max(1, window.innerWidth);
  let viewH = Math.max(1, window.innerHeight);
  let raf = 0;
  let hasDrawnFrame = false;
  const activeWaves = [];
  const fArray = new Float32Array(19);
  const MAX_CARDS = 48;
  const MAX_DOTS = 140;
  const packedRects = new Float32Array(MAX_CARDS * 4);
  const packedMeta = new Float32Array(MAX_CARDS * 4);
  const lumpScratch = new Float32Array(LUMP_COUNT * 3);

  function syncSize() {
    viewW = Math.max(1, window.innerWidth);
    viewH = Math.max(1, window.innerHeight);
    if (!gl || gl.isContextLost()) return;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = Math.max(2, Math.round(viewW * dpr));
    const H = Math.max(2, Math.round(viewH * dpr));
    if (W !== widthPx || H !== heightPx) {
      canvas.width = widthPx = W;
      canvas.height = heightPx = H;
      gl.viewport(0, 0, widthPx, heightPx);
    }
  }

  function ensureGl() {
    if (disposed || glUnavailable) return false;
    if (gl && !gl.isContextLost()) return true;
    if (glInitAttempted) return false;
    glInitAttempted = true;

    const ctx = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      depth: false,
      stencil: false,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: "default",
    });
    if (!ctx) {
      glUnavailable = true;
      return false;
    }

    try {
      prog = compileProgram(ctx, WAVE_VERT, WAVE_FRAG);
      dotProg = compileProgram(ctx, DOT_VERT, DOT_FRAG);
    } catch {
      glUnavailable = true;
      return false;
    }

    gl = ctx;

    quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(prog, "pos");
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    dotBuf = gl.createBuffer();
    const dotLoc = gl.getAttribLocation(dotProg, "aDot");
    dotVao = gl.createVertexArray();
    gl.bindVertexArray(dotVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_DOTS * 3 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(dotLoc);
    gl.vertexAttribPointer(dotLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const loc = (p, name) => gl.getUniformLocation(p, name) ?? gl.getUniformLocation(p, `${name}[0]`);
    u = {
      uSize: loc(prog, "uSize"),
      uTime: loc(prog, "uTime"),
      uOrigin: loc(prog, "uOrigin"),
      uFlags: loc(prog, "uFlags"),
      uF: loc(prog, "uF"),
      uCardRects: loc(prog, "uCardRects"),
      uCardMeta: loc(prog, "uCardMeta"),
      uCardCount: loc(prog, "uCardCount"),
      uPal: loc(prog, "uPal"),
      uAhead: loc(prog, "uAhead"),
      uBehind: loc(prog, "uBehind"),
      uWaveKnobs: loc(prog, "uWaveKnobs"),
      uRimKnobs: loc(prog, "uRimKnobs"),
      uHairKnobs: loc(prog, "uHairKnobs"),
      uLumps: loc(prog, "uLumps"),
      uPerCardMode: loc(prog, "uPerCardMode"),
    };

    du = {
      uSize: loc(dotProg, "uSize"),
      uPoint: loc(dotProg, "uPoint"),
      uScale: loc(dotProg, "uScale"),
      uPx: loc(dotProg, "uPx"),
      uAlphaGain: loc(dotProg, "uAlphaGain"),
      uBurnMode: loc(dotProg, "uBurnMode"),
      uCardRects: loc(dotProg, "uCardRects"),
      uCardMeta: loc(dotProg, "uCardMeta"),
      uCardCount: loc(dotProg, "uCardCount"),
    };

    gl.useProgram(prog);
    gl.uniform3fv(u.uPal, new Float32Array(SAKURA_AURORA_STOPS));
    gl.uniform3fv(u.uAhead, new Float32Array(AHEAD_LAB));
    gl.uniform3fv(u.uBehind, new Float32Array(BEHIND_LAB));
    syncSize();

    // Pre-compile ANGLE/Metal pipeline states during warm-up instead of first-tab-click stall
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.colorMask(false, false, false, false);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(vao);
    gl.uniform2f(u.uSize, viewW, viewH);
    gl.uniform1i(u.uCardCount, 1);
    packedRects[0] = 0;
    packedRects[1] = 0;
    packedRects[2] = 10;
    packedRects[3] = 10;
    packedMeta[0] = 8;
    packedMeta[1] = 1;
    packedMeta[2] = 0;
    packedMeta[3] = 0.2;
    gl.uniform4fv(u.uCardRects, packedRects);
    gl.uniform4fv(u.uCardMeta, packedMeta);
    gl.uniform1f(u.uPerCardMode, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(dotProg);
    gl.bindVertexArray(dotVao);
    gl.uniform2f(du.uSize, viewW, viewH);
    gl.uniform1f(du.uPoint, 4);
    gl.uniform1f(du.uScale, dpr);
    gl.uniform2f(du.uPx, widthPx, heightPx);
    gl.uniform1f(du.uAlphaGain, 0);
    gl.uniform1f(du.uBurnMode, 1);
    gl.uniform1i(du.uCardCount, 1);
    gl.uniform4fv(du.uCardRects, packedRects);
    gl.uniform4fv(du.uCardMeta, packedMeta);
    gl.drawArrays(gl.POINTS, 0, 1);
    gl.bindVertexArray(null);
    gl.colorMask(true, true, true, true);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(null);
    return true;
  }

  function clearCanvas() {
    if (!gl || gl.isContextLost()) return;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    hasDrawnFrame = false;
  }

  function stopLoop() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function finishWaveCallbacks(w) {
    if (typeof w.onFrame === "function" && !w.notifiedDone) {
      w.notifiedDone = true;
      w.onFrame({
        phase: "done",
        progress: 1,
        burnProgress: 1,
        elapsedMs: w.totalSec ? w.totalSec * 1000 : 0,
        radius: 1e6,
        spine: 0,
        originX: w.rawOriginX,
        originY: w.rawOriginY,
        tilt: 0,
        squash: 1,
        energy: 0,
        gravity: 0,
        done: true,
      });
    }
  }

  function measureWaveEntries(w) {
    const scrollTop = w.scrollEl ? w.scrollEl.scrollTop : 0;
    w.startScrollTop = scrollTop;
    if (Array.isArray(w.outgoingEntries)) {
      for (const entry of w.outgoingEntries) {
        if (!entry.el) continue;
        const box = getElementRestingBox(entry.el);
        if (box) {
          entry.left = box.left;
          entry.top = box.top;
          entry.width = box.width;
          entry.height = box.height;
          entry.radius = box.radius;
        }
      }
    }
    if (Array.isArray(w.incomingEntries)) {
      for (const entry of w.incomingEntries) {
        if (!entry.el) continue;
        const box = getElementRestingBox(entry.el);
        if (box) {
          entry.left = box.left;
          entry.top = box.top;
          entry.width = box.width;
          entry.height = box.height;
          entry.radius = box.radius;
        }
      }
    }
    w.layoutDirty = false;
  }

  function packWaveCards(w, elapsedMs, outGain = 1) {
    if (w.layoutDirty) measureWaveEntries(w);
    const scrollDy = w.scrollEl ? w.scrollEl.scrollTop - w.startScrollTop : 0;

    let count = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const addEntry = (left, top, width, height, radius, role, weight, progress = 0) => {
      if (count >= MAX_CARDS) return;
      if (weight <= 0.004) return;
      if (width <= 8 || height <= 8) return;
      const cx = left + width * 0.5;
      const cy = top + height * 0.5;
      const hw = width * 0.5;
      const hh = height * 0.5;
      if (cy + hh < -72 || cy - hh > viewH + 72) return;

      const idx = count * 4;
      packedRects[idx] = cx;
      packedRects[idx + 1] = cy;
      packedRects[idx + 2] = hw;
      packedRects[idx + 3] = hh;
      packedMeta[idx] = radius ?? w.defaultRadius;
      packedMeta[idx + 1] = weight;
      packedMeta[idx + 2] = role;
      packedMeta[idx + 3] = progress;
      count++;

      if (left < minX) minX = left;
      if (top < minY) minY = top;
      if (left + width > maxX) maxX = left + width;
      if (top + height > maxY) maxY = top + height;
    };

    const outFadeWeight = outGain;

    if (w.outgoingEntries.length > 0 && outFadeWeight > 0.004) {
      for (const entry of w.outgoingEntries) {
        const itemWeight = entry.weightFn ? entry.weightFn() : 1;
        let cardP = 0;
        let cardWeight = itemWeight * outFadeWeight;
        const eTop = entry.top - scrollDy;
        entry._cx = entry.left + entry.width * 0.5;
        entry._cy = eTop + entry.height * 0.5;
        entry._hw = entry.width * 0.5;
        entry._hh = entry.height * 0.5;
        if (w.perCardWave) {
          const cardDelayMs = Number.isFinite(entry.waveDelayMs) ? entry.waveDelayMs : 0;
          const cardElapsedMs = elapsedMs - cardDelayMs;
          cardP = cardElapsedMs <= 0 ? 0 : Math.min(1.42, cardElapsedMs / 760);
          entry._waveP = cardP;
          if (typeof entry.onProgress === "function") entry.onProgress(cardP, w.k);
          if (cardP >= 0.82) continue;
          cardWeight *= 1 - smoothstep(0.54, 0.82, cardP);
        }
        addEntry(entry.left, eTop, entry.width, entry.height, entry.radius, 0, cardWeight, cardP);
      }
    }

    if (w.incomingEntries.length > 0 && outFadeWeight > 0.004) {
      for (const entry of w.incomingEntries) {
        const itemWeight = entry.weightFn ? entry.weightFn() : 1;
        if (w.perCardWave) {
          const cardDelayMs = Number.isFinite(entry.waveDelayMs) ? entry.waveDelayMs : 0;
          const cardElapsedMs = elapsedMs - cardDelayMs;
          const cardP = cardElapsedMs <= 0 ? 0 : Math.min(1.46, cardElapsedMs / 760);
          entry._waveP = cardP;
          if (typeof entry.onProgress === "function") entry.onProgress(cardP, w.k);
          if (cardP <= 0.002 || cardP >= 1.36) continue;
          const eTop = entry.top - scrollDy;
          entry._cx = entry.left + entry.width * 0.5;
          entry._cy = eTop + entry.height * 0.5;
          entry._hw = entry.width * 0.5;
          entry._hh = entry.height * 0.5;
          const inWeight = itemWeight * outFadeWeight * (1 - smoothstep(1.18, 1.36, cardP));
          addEntry(entry.left, eTop, entry.width, entry.height, entry.radius, 1, inWeight, cardP);
        } else {
          addEntry(entry.left, entry.top - scrollDy, entry.width, entry.height, entry.radius, 1, itemWeight * outFadeWeight, 0);
        }
      }
    } else if (Array.isArray(w.staticRects) && w.staticRects.length > 0 && outFadeWeight > 0.004) {
      for (const r of w.staticRects) {
        addEntry(
          r.left,
          r.top - scrollDy,
          r.width,
          r.height,
          Number.isFinite(r.radius) ? r.radius : w.defaultRadius,
          1,
          outFadeWeight,
          0
        );
      }
    }

    if (count > 0 && Number.isFinite(minX)) {
      w.lastBounds = { x: minX, y: minY, w: Math.max(40, maxX - minX), h: Math.max(40, maxY - minY) };
    }
    return { count, rectsData: packedRects, metaData: packedMeta, bounds: w.lastBounds, scrollDy };
  }

  function stepCardParticles(w, state, bounds, dotArray) {
    const P = w.preset;
    const ox = state.ox;
    const oy = state.oy;
    const bCx = bounds.x + bounds.w * 0.5;
    const bCy = bounds.y + bounds.h * 0.5;
    const halfMin = Math.min(bounds.w, bounds.h) * 0.5;
    let outCount = 0;

    if (w.perCardWave) {
      const candidates = [];
      for (const e of w.outgoingEntries) {
        if ((e._waveP || 0) > 0.01 && (e._waveP || 0) < 0.82 && e._hw > 4 && e._hh > 4) candidates.push(e);
      }
      for (const e of w.incomingEntries) {
        if ((e._waveP || 0) > 0.01 && (e._waveP || 0) < 1.18 && e._hw > 4 && e._hh > 4) candidates.push(e);
      }
      const nCand = candidates.length;
      if (nCand === 0) return 0;

      for (let i = 0; i < w.particles.length; i++) {
        const pt = w.particles[i];
        const entry = candidates[i % nCand];
        const waveP = entry._waveP || 0;
        const cx = entry._cx;
        const cy = entry._cy;
        const hw = entry._hw;
        const hh = entry._hh;
        const twinkle = 0.5 + 0.5 * Math.sin(state.time * pt.twinkleRate + pt.phase);
        const bright = pt.brightness * (0.7 + 0.3 * twinkle);
        let px = 0;
        let py = 0;
        let alpha = 0;

        if (waveP < 0.12) {
          const hop = smoothstep(0, 0.06, waveP) * (1 - smoothstep(0.08, 0.12, waveP));
          px = cx + pt.column * hw * 0.88 + pt.sway * Math.sin(state.time * pt.swayRate + pt.phase);
          py = cy + hh - 6 - (waveP / 0.12) * 14 * pt.pace;
          alpha = bright * hop * 0.72;
        } else {
          const h = Math.min(1, (waveP - 0.12) / 0.88);
          const moved = 1 - Math.pow(1 - h, 2.35);
          const rise = moved * (hh * 2 + 44 * w.k) * pt.pace + pt.drift * h * 0.35;
          const arch = 1 - 0.24 * pt.column * pt.column;
          px = cx + pt.column * hw * 0.92 + pt.sway * Math.sin(pt.swayRate * state.time + pt.phase);
          py = cy + hh - rise * arch;
          const fadeIn = smoothstep(0.12, 0.22, waveP);
          const fadeOut = 1 - smoothstep(0.62, 1.18, waveP);
          alpha = bright * fadeIn * fadeOut * (0.65 + 0.35 * (1 - pt.pace * 0.3));
        }

        if (alpha > 0.01) {
          const clampedA = Math.min(Math.max(alpha, 0.001), 0.99);
          dotArray[outCount * 3] = px;
          dotArray[outCount * 3 + 1] = py;
          dotArray[outCount * 3 + 2] = Math.round(pt.size * 10) + clampedA;
          outCount++;
        }
      }
      return outCount;
    }

    for (let i = 0; i < w.particles.length; i++) {
      const pt = w.particles[i];
      const twinkle = 0.5 + 0.5 * Math.sin(state.time * pt.twinkleRate + pt.phase);
      const bright = pt.brightness * (0.7 + 0.3 * twinkle);
      const spread = Math.min(Math.max(P.particleSpread, 0), 1);
      let px = 0;
      let py = 0;
      let alpha = 0;

      if (!state.launched) {
        const b = state.time / pt.hop + pt.hopOffset;
        const m = Math.floor(b);
        const y = b - m;
        const hopEnv = smoothstep(0, 0.25, y) * (1 - smoothstep(0.55, 1, y));
        const endFade = 1 - smoothstep(P.anticipation * 0.75, P.anticipation, state.time);
        alpha = state.sparkle * hopEnv * endFade * bright * P.gatherDots;
        const rnd = (slot) => {
          const v = Math.sin(pt.index * 12.9898 + m * 78.233 + slot * 37.719) * 43758.5453;
          return v - Math.floor(v);
        };
        if (state.ring) {
          const a = rnd(1) * 2 * Math.PI;
          const maxR = Math.max(18, halfMin * 0.85);
          const minR = Math.min(18, maxR * 0.35);
          const rad = minR + Math.max(maxR - minR, 0) * rnd(2) - P.particleFlight * 0.45 * y * y;
          px = bCx + Math.cos(a) * rad;
          py = bCy + Math.sin(a) * rad;
        } else {
          const kSpan = bounds.w * 0.5;
          const hSpan = bounds.h * 0.5;
          const z = (rnd(1) * 2 - 1) * Math.max(12, kSpan - 18);
          const fromBottom = oy >= bCy;
          const insetMax = Math.min(hSpan * 0.72, P.particleReach * 0.72);
          const insetMin = Math.min(insetMax * 0.4, 14);
          const reachIn = insetMin + Math.max(insetMax - insetMin, 0) * rnd(2);
          const tgtY = fromBottom ? bCy + hSpan - 6 : bCy - hSpan + 6;
          const edgeY = fromBottom ? tgtY - reachIn : tgtY + reachIn;
          const edgeX = bCx + z;
          const tgtX = bCx + Math.min(Math.max(z, -kSpan + 22), kSpan - 22);
          const dx = tgtX - edgeX;
          const dy = tgtY - edgeY;
          const len = Math.max(Math.hypot(dx, dy), 1);
          const stepD = Math.min(reachIn, P.particleFlight * y * y);
          px = edgeX + (dx / len) * stepD;
          py = edgeY + (dy / len) * stepD;
        }
      } else {
        const lifeA = (1 - smoothstep(pt.life * 0.55, pt.life, state.flying)) * bright;
        alpha = lifeA;
        const sway = pt.sway * Math.sin(pt.swayRate * state.flying + pt.phase) * Math.min(state.flying / 0.25, 1);
        if (state.ring) {
          const rStart = 18;
          const r = rStart + ((state.radius - rStart) * pt.pace + pt.drift * state.flying) * spread;
          const cs = Math.cos(pt.heading);
          const sn = Math.sin(pt.heading);
          px = ox + cs * r - sn * sway;
          py = oy + sn * r + cs * sway;
        } else {
          const wStretch = 1 + 0.22 * state.moved * pt.pace * spread;
          const dAlong = pt.column * (bounds.w * 0.5) * wStretch + sway;
          const dirSign = oy >= bCy ? -1 : 1;
          const vDist = (18 + (state.radius - 18) * pt.pace * spread) * (1 - 0.3 * pt.column * pt.column) + pt.drift * state.flying * spread;
          const cs = Math.cos(state.tilt);
          const sn = Math.sin(state.tilt);
          px = ox + cs * dAlong - sn * (vDist * dirSign);
          py = oy + sn * dAlong + cs * (vDist * dirSign);
        }
      }

      if (alpha > 0.01) {
        const clampedA = Math.min(Math.max(alpha, 0.001), 0.99);
        const packedZ = Math.round(pt.size * 10) + clampedA;
        dotArray[outCount * 3] = px;
        dotArray[outCount * 3 + 1] = py;
        dotArray[outCount * 3 + 2] = packedZ;
        outCount++;
      }
    }
    return outCount;
  }

  function evaluateCardWave(w, elapsedSec, bounds) {
    const P = w.preset;
    const ring = P.isRing;
    const squash = ring ? 1 : 1.4;
    const cSec = elapsedSec - P.anticipation;
    const uIn = smoothstep(0, Math.max(P.anticipation, 1e-3), elapsedSec);
    const h = Math.min(Math.max(cSec / Math.max(P.travel, 0.05), 0), 1);
    // Burn front sweeps near-linearly so the flame stays visible mid-transition
    // (expo ease-out raced ~80% across in ~110ms, leaving an empty grid before Beat 2)
    const moved = w.burnMode ? 1 - Math.pow(1 - h, 1.35) : EASE_OUT_EXPOISH(h);

    // Clamp source anchor onto nearest card union region so vertical/center waves start directly on cards
    const bCx = bounds.x + bounds.w * 0.5;
    const bCy = bounds.y + bounds.h * 0.5;
    const rawOx = w.rawOriginX;
    const rawOy = ring
      ? w.rawOriginY
      : w.rawOriginY >= bCy
        ? Math.min(w.rawOriginY, bounds.y + bounds.h + 12)
        : Math.max(w.rawOriginY, bounds.y - 12);

    const spanW = bounds.w;
    const A = Math.min(28, Math.min(bounds.w, bounds.h) * 0.12);
    const spine = ring ? 0 : Math.max(0, spanW * 0.46 - A);

    let focNorm = 0;
    if (!ring) {
      focNorm = Math.min(Math.max((rawOx - bCx) / Math.max(spanW * 0.5, 1), -1), 1);
    }
    const leanX = focNorm * spanW * 0.42 * P.orientation;
    const tiltShift = focNorm * P.orientation * 0.38;
    const B = smoothstep(0, 0.45, moved);
    const jMove = smoothstep(0, 0.1, moved);
    const ox = (ring ? rawOx : bCx + (rawOx - bCx) * 0.35) + leanX * jMove;
    const oy = rawOy;
    const tilt = tiltShift * jMove;
    const cs = Math.cos(tilt);
    const sn = Math.sin(tilt);

    // Maximum elliptical distance across the active card bounding box
    let maxD = 0;
    for (let c = 0; c < 4; c++) {
      const qx = (c & 1 ? bounds.x + bounds.w : bounds.x) - ox;
      const qy = (c & 2 ? bounds.y + bounds.h : bounds.y) - oy;
      maxD = Math.max(maxD, Math.hypot((cs * qx + sn * qy) * squash, -sn * qx + cs * qy));
    }

    const N = maxD + (P.swell + 48) * squash;
    const energyEnv = 1 - smoothstep(0.24, 0.72, h);
    const R0 = A;
    const radius = cSec < 0 ? R0 + P.inhale * (1 - uIn) : R0 + (N + 72 - R0) * moved;
    const gGather = Math.min(0.5 * Math.max(P.gatherGlow, 0), 1);
    const clearStart = A - P.rimSoftness;
    const clearEnd = N + (P.rimSoftness + P.swell) * squash;
    const clearT = Math.min(Math.max((cSec - P.linger) / Math.max(P.rimFade, 0.01), 0), 1);
    const hairT = Math.min(Math.max((cSec - P.linger - P.hairlineLinger) / Math.max(P.hairlineFade, 0.01), 0), 1);
    const clearRadius = clearStart + (clearEnd - clearStart) * EASE_IN_OUT(clearT);
    const hairClearRadius = clearStart + (clearEnd - clearStart) * EASE_IN_OUT(hairT);
    const tailT = 1 - smoothstep(0.46, 1.0, elapsedSec / Math.max(w.totalSec, 0.1));
    const tailEndFade = tailT * tailT;

    return {
      ox,
      oy,
      spine: spine * (1 - B),
      radius,
      squash,
      time: elapsedSec,
      energy: smoothstep(0, 0.06, h) * energyEnv,
      swell: P.swell * smoothstep(0, 0.28, moved),
      gravity: P.pull * uIn * (1 - smoothstep(0, 0.22, cSec)),
      glow: cSec < 0 ? gGather * uIn : (gGather + (1 - gGather) * smoothstep(0, 0.07, h)) * energyEnv,
      clearRadius,
      hairClearRadius,
      rim: P.rimStrength * smoothstep(0, 0.1, h) * tailEndFade,
      tilt,
      ring,
      hold: 0,
      sparkle: smoothstep(0, Math.max(P.anticipation * 0.35, 0.01), elapsedSec),
      flying: Math.max(cSec, 0),
      launched: cSec > 0,
      moved,
    };
  }

  function render(now) {
    raf = 0;
    if (disposed || !gl || gl.isContextLost()) return;
    if (paused || reducedMQ.matches || document.hidden) {
      for (const w of activeWaves) finishWaveCallbacks(w);
      activeWaves.length = 0;
      if (hasDrawnFrame) clearCanvas();
      return;
    }

    syncSize();
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (activeWaves.length === 0) {
      hasDrawnFrame = false;
      return;
    }

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let drewAny = false;
    for (let i = activeWaves.length - 1; i >= 0; i--) {
      const w = activeWaves[i];
      const elapsedMs = now - w.startMs;

      // ---------------------------------------------------------------------
      // Card-Confined Wave (MIT Oklab Wave Field + Burn / Ripple + Dots)
      // ---------------------------------------------------------------------
      const totalMs = w.fadeOutMs > 0
        ? Math.min(w.totalSec * 1000, w.fadeOutStartMs + w.fadeOutMs)
        : w.totalSec * 1000;
      if (elapsedMs >= totalMs) {
        finishWaveCallbacks(w);
        activeWaves.splice(i, 1);
        continue;
      }

      const P = w.preset;
      const elapsedSec = elapsedMs * 0.001;
      const outGain = w.fadeOutMs > 0
        ? Math.max(0, 1 - (elapsedMs - w.fadeOutStartMs) / w.fadeOutMs)
        : 1;

      const cards = packWaveCards(w, elapsedMs, outGain);
      if (cards.count === 0) {
        finishWaveCallbacks(w);
        activeWaves.splice(i, 1);
        continue;
      }

      const state = evaluateCardWave(w, elapsedSec, cards.bounds);
      const wavePhase = !state.launched ? "anticipation" : "travel";

      if (typeof w.onFrame === "function") {
        w.onFrame({
          phase: wavePhase,
          progress: Math.min(1, elapsedMs / totalMs),
          elapsedMs,
          radius: state.radius,
          spine: state.spine,
          originX: state.ox,
          originY: state.oy,
          tilt: state.tilt,
          squash: state.squash,
          energy: state.energy,
          gravity: state.gravity,
          done: false,
        });
      }

      fArray[0] = state.ox;
      fArray[1] = state.oy;
      fArray[2] = state.spine;
      fArray[3] = state.radius;
      fArray[4] = state.squash;
      fArray[5] = state.time;
      fArray[6] = state.energy;
      fArray[7] = state.swell;
      fArray[8] = cards.bounds.w;
      fArray[9] = cards.bounds.h;
      fArray[10] = state.gravity;
      fArray[11] = state.glow;
      fArray[12] = state.clearRadius;
      fArray[13] = state.rim;
      fArray[14] = state.tilt;
      fArray[15] = state.ring ? 1 : 0;
      fArray[16] = state.hold;
      fArray[17] = state.launched ? 1 : 0;
      fArray[18] = state.hairClearRadius;

      const lumps = computeRimLumps(state.time, state.glow, lumpScratch);

      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.uniform2f(u.uSize, viewW, viewH);
      gl.uniform1f(u.uTime, now * 0.001);
      gl.uniform4f(u.uOrigin, w.originX, w.originY, w.modeId, w.intensity * outGain);
      gl.uniform4f(u.uFlags, 0, 0, 1, w.k);
      gl.uniform1fv(u.uF, fArray);
      gl.uniform1i(u.uCardCount, cards.count);
      gl.uniform4fv(u.uCardRects, cards.rectsData);
      gl.uniform4fv(u.uCardMeta, cards.metaData);
      gl.uniform4f(u.uWaveKnobs, P.lead, P.tail, P.strength, P.rimWidth);
      gl.uniform4f(u.uRimKnobs, P.rimSoftness, P.rimUnevenness, P.rimPulse, P.hairlineWidth);
      gl.uniform2f(u.uHairKnobs, P.hairlineOpacity, P.hairlineWhite);
      gl.uniform3fv(u.uLumps, lumps);
      gl.uniform1f(u.uPerCardMode, w.perCardWave ? 1 : 0);

      const pad = 72;
      const sx = Math.max(0, Math.floor((cards.bounds.x - pad) * dpr));
      const syTop = Math.max(0, Math.floor((cards.bounds.y - pad) * dpr));
      const sx2 = Math.min(widthPx, Math.ceil((cards.bounds.x + cards.bounds.w + pad) * dpr));
      const sy2 = Math.min(heightPx, Math.ceil((cards.bounds.y + cards.bounds.h + pad) * dpr));
      const sy = Math.max(0, heightPx - sy2);
      const sw = Math.max(0, sx2 - sx);
      const sh = Math.max(0, sy2 - syTop);
      if (sw > 0 && sh > 0) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(sx, sy, sw, sh);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
      }
      gl.bindVertexArray(null);

      // Render sparkling card-clipped starlight dots
      const dotCount = Math.min(MAX_DOTS, stepCardParticles(w, state, cards.bounds, w.dotArray));
      if (dotCount > 0) {
        const pointPx = Math.max(4, Math.ceil(P.particleSize * dpr + 2));
        gl.useProgram(dotProg);
        gl.bindVertexArray(dotVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, w.dotArray.subarray(0, dotCount * 3));
        gl.uniform2f(du.uSize, viewW, viewH);
        gl.uniform1f(du.uPoint, pointPx);
        gl.uniform1f(du.uScale, dpr);
        gl.uniform2f(du.uPx, widthPx, heightPx);
        gl.uniform1f(du.uAlphaGain, Math.min(1, w.intensity * outGain));
        gl.uniform1f(du.uBurnMode, w.perCardWave ? 1 : 0);
        gl.uniform1i(du.uCardCount, cards.count);
        gl.uniform4fv(du.uCardRects, cards.rectsData);
        gl.uniform4fv(du.uCardMeta, cards.metaData);
        gl.drawArrays(gl.POINTS, 0, dotCount);
        gl.bindVertexArray(null);
      }

      drewAny = true;
    }

    hasDrawnFrame = drewAny;
    if (activeWaves.length > 0) {
      raf = requestAnimationFrame(render);
    } else if (hasDrawnFrame) {
      clearCanvas();
    }
  }

  function wake() {
    if (!raf && !disposed && !paused && !reducedMQ.matches && !document.hidden && activeWaves.length > 0 && ensureGl()) {
      raf = requestAnimationFrame(render);
    }
  }

  function clearCardWaves(fastFadeMs = 120) {
    const now = performance.now();
    for (let i = activeWaves.length - 1; i >= 0; i--) {
      const w = activeWaves[i];
      finishWaveCallbacks(w);
      if (fastFadeMs <= 0) {
        activeWaves.splice(i, 1);
      } else if (w.fadeOutMs === 0) {
        w.fadeOutStartMs = now - w.startMs;
        w.fadeOutMs = fastFadeMs;
      }
    }
    if (activeWaves.length === 0 && hasDrawnFrame) clearCanvas();
  }

  function warm() {
    if (!disposed && !paused && !reducedMQ.matches) {
      ensureGl();
    }
  }

  function trigger({
    mode = "card-vertical",
    originX = window.innerWidth * 0.5,
    originY = window.innerHeight * 0.88,
    cardEls = null,
    outgoingCardEls = null,
    cachedIncomingBoxes = null,
    cachedOutgoingEntries = null,
    perCardWave = false,
    scrollEl = null,
    cardRects = null,
    cardRadius = 18,
    intensity = 0.92,
    onFrame = null,
  } = {}) {
    if (disposed || paused || reducedMQ.matches || document.hidden || !ensureGl()) {
      if (typeof onFrame === "function") {
        onFrame({
          phase: "done",
          progress: 1,
          burnProgress: 1,
          elapsedMs: 0,
          radius: 1e6,
          spine: 0,
          originX,
          originY,
          tilt: 0,
          squash: 1,
          energy: 0,
          gravity: 0,
          done: true,
        });
      }
      return;
    }

    syncSize();
    const modeId = MODE_MAP[mode] ?? 1;
    const rawOriginX = Math.max(0, Math.min(viewW, Number.isFinite(originX) ? originX : viewW * 0.5));
    const rawOriginY = Math.max(0, Math.min(viewH, Number.isFinite(originY) ? originY : viewH * 0.5));
    const ox = rawOriginX / viewW;
    const oy = rawOriginY / viewH;

    const scrollTarget = scrollEl || document.getElementById("portfolio-scroll");
    const startScrollTop = scrollTarget ? scrollTarget.scrollTop : 0;

    // Resolve resting card rectangles ONCE per trigger (no per-frame DOM layout thrashing)
    const incomingEntries = [];
    if (Array.isArray(cachedIncomingBoxes) && cachedIncomingBoxes.length > 0) {
      for (const b of cachedIncomingBoxes) {
        if (b && b.width > 8 && b.height > 8) incomingEntries.push({ ...b });
      }
    } else if (Array.isArray(cardEls)) {
      for (const el of cardEls) {
        const b = getElementRestingBox(el);
        if (b) incomingEntries.push({ el, ...b });
      }
    }

    const outgoingEntries = [];
    if (Array.isArray(cachedOutgoingEntries) && cachedOutgoingEntries.length > 0) {
      for (const item of cachedOutgoingEntries) {
        if (item && item.width > 8 && item.height > 8) {
          outgoingEntries.push({ ...item });
        }
      }
    } else if (Array.isArray(outgoingCardEls)) {
      for (const item of outgoingCardEls) {
        const el = item?.el || item;
        const b = getElementRestingBox(el);
        if (b) {
          outgoingEntries.push({
            el,
            ...b,
            weightFn: typeof item?.weight === "function" ? item.weight : null,
          });
        }
      }
    }

    if (perCardWave && outgoingEntries.length > 0 && !outgoingEntries.every((e) => Number.isFinite(e.waveDelayMs))) {
      const vis = [];
      for (const entry of outgoingEntries) {
        if (entry.top < viewH + 72 && entry.top + entry.height > -72) {
          vis.push({ entry, cy: entry.top + entry.height * 0.5 });
        } else {
          entry.waveDelayMs = 0;
        }
      }
      if (vis.length > 0) {
        vis.sort((a, b) => b.cy - a.cy);
        let anchorCy = vis[0].cy;
        let rows = 0;
        for (const item of vis) {
          if (Math.abs(item.cy - anchorCy) > 48) {
            rows++;
            anchorCy = item.cy;
          }
          item.row = rows;
        }
        const totalRows = rows + 1;
        const stepMs = totalRows > 1 ? Math.min(115, 320 / (totalRows - 1)) : 0;
        for (const item of vis) item.entry.waveDelayMs = item.row * stepMs;
      }
    }

    const staticRects = Array.isArray(cardRects) ? cardRects : [];
    if (incomingEntries.length === 0 && outgoingEntries.length === 0 && staticRects.length === 0) {
      if (typeof onFrame === "function") {
        onFrame({
          phase: "done",
          progress: 1,
          burnProgress: 1,
          elapsedMs: 0,
          radius: 1e6,
          spine: 0,
          originX: rawOriginX,
          originY: rawOriginY,
          tilt: 0,
          squash: 1,
          energy: 0,
          gravity: 0,
          done: true,
        });
      }
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const scanBox = (b) => {
      if (!b || b.width <= 8 || b.height <= 8) return;
      minX = Math.min(minX, b.left);
      minY = Math.min(minY, b.top);
      maxX = Math.max(maxX, b.left + b.width);
      maxY = Math.max(maxY, b.top + b.height);
    };
    incomingEntries.forEach(scanBox);
    outgoingEntries.forEach(scanBox);
    staticRects.forEach(scanBox);

    const bounds = Number.isFinite(minX)
      ? { x: minX, y: minY, w: Math.max(60, maxX - minX), h: Math.max(60, maxY - minY) }
      : { x: viewW * 0.15, y: viewH * 0.15, w: viewW * 0.7, h: viewH * 0.6 };

    const k = Math.min(1.65, Math.max(0.68, Math.sqrt((bounds.w * bounds.h) / (393 * 852))));
    const isCenter = modeId === 2;
    const isPerCard = Boolean(perCardWave && (outgoingEntries.length > 0 || incomingEntries.length > 0));
    const preset = makeCardPreset(isCenter, k, isPerCard);

    let maxDelayMs = 0;
    for (const e of outgoingEntries) {
      if (Number.isFinite(e.waveDelayMs) && e.waveDelayMs > maxDelayMs) maxDelayMs = e.waveDelayMs;
    }
    for (const e of incomingEntries) {
      if (Number.isFinite(e.waveDelayMs) && e.waveDelayMs > maxDelayMs) maxDelayMs = e.waveDelayMs;
    }

    const totalSec = isPerCard
      ? maxDelayMs / 1000 + 1.12
      : preset.anticipation + Math.max(
          preset.travel * 0.65,
          preset.linger + preset.rimFade,
          preset.linger + preset.hairlineLinger + preset.hairlineFade,
          preset.particleLife
        );
    const particles = buildParticles(preset.particleCount, preset.particleSize, preset.particleLife);

    if (activeWaves.length >= 3) {
      finishWaveCallbacks(activeWaves[0]);
      activeWaves.shift();
    }

    const waveObj = {
      modeId,
      originX: ox,
      originY: oy,
      rawOriginX,
      rawOriginY,
      startMs: performance.now(),
      intensity,
      defaultRadius: cardRadius,
      scrollEl: scrollTarget,
      startScrollTop,
      layoutDirty: false,
      incomingEntries,
      outgoingEntries,
      staticRects,
      lastBounds: bounds,
      k,
      preset,
      totalSec,
      perCardWave: isPerCard,
      particles,
      dotArray: new Float32Array(particles.length * 3),
      fadeOutStartMs: 0,
      fadeOutMs: 0,
      onFrame,
      notifiedDone: false,
    };
    activeWaves.push(waveObj);
    wake();
    return waveObj;
  }

  function onResize() {
    syncSize();
    for (const w of activeWaves) {
      w.layoutDirty = true;
    }
  }

  function onVisibilityChange() {
    if (document.hidden) {
      stopLoop();
      for (const w of activeWaves) finishWaveCallbacks(w);
      activeWaves.length = 0;
      clearCanvas();
    }
  }

  function onMotionChange() {
    if (reducedMQ.matches) {
      stopLoop();
      for (const w of activeWaves) finishWaveCallbacks(w);
      activeWaves.length = 0;
      clearCanvas();
    }
  }

  function onContextLost() {
    stopLoop();
    for (const w of activeWaves) finishWaveCallbacks(w);
    activeWaves.length = 0;
  }

  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange);
  reducedMQ.addEventListener("change", onMotionChange);
  canvas.addEventListener("webglcontextlost", onContextLost);

  return {
    warm,
    trigger,
    clearCardWaves,
    setPaused(nextPaused) {
      paused = !!nextPaused;
      if (paused) {
        stopLoop();
        for (const w of activeWaves) finishWaveCallbacks(w);
        activeWaves.length = 0;
        clearCanvas();
      }
    },
    clear() {
      stopLoop();
      for (const w of activeWaves) finishWaveCallbacks(w);
      activeWaves.length = 0;
      clearCanvas();
    },
    destroy() {
      disposed = true;
      stopLoop();
      for (const w of activeWaves) finishWaveCallbacks(w);
      activeWaves.length = 0;
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      reducedMQ.removeEventListener("change", onMotionChange);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      if (gl && !gl.isContextLost()) {
        gl.deleteBuffer(quadBuf);
        gl.deleteBuffer(dotBuf);
        gl.deleteVertexArray(vao);
        gl.deleteVertexArray(dotVao);
        gl.deleteProgram(prog);
        gl.deleteProgram(dotProg);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
      gl = null;
    },
  };
}
