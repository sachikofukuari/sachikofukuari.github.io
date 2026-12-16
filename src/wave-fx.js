/**
 * Native WebGL2 Card-Confined Optical Wave, Burn-Out & Edge-Aura Engine.
 *
 * Renders card-confined rounded-box distortion ripples (`singleScreen`), per-card
 * staggered Sakura-Ember burn-outs with trailing embers, Beat 2 live aurora crests,
 * and floating golden-ratio card sparkles.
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
const int MAX_CARDS = 24;
const int LUMP_COUNT = 7;

uniform vec2 uSize;        // viewport CSS size
uniform float uTime;
uniform vec4 uOrigin;      // xy: normalized origin (0..1), z: mode (0=radial, 1=vertical, 2=center), w: intensity
uniform vec4 uFlags;       // x: direction (0=out, 1=in), y: radial travel, z: crestFade, w: pointScale k
uniform float uF[19];      // MIT wave state: ox, oy, spine, radius, squash, time, energy, swell, w, h, gravity, glow, clearR, rim, tilt, isRing, hold, launched, hairClearR
uniform vec4 uCardRects[MAX_CARDS]; // cx, cy, hw, hh in CSS px
uniform vec4 uCardMeta[MAX_CARDS];  // x: radiusPx, y: weight (0..1), z: role (0=outgoing, 1=incoming/steady), w: unused
uniform int uCardCount;
uniform vec3 uPal[7];
uniform vec3 uAhead;
uniform vec3 uBehind;
uniform vec4 uWaveKnobs;   // x: lead, y: tail, z: strength, w: rimWidth
uniform vec4 uRimKnobs;    // x: rimSoftness, y: uneven, z: pulse, w: hairWidth
uniform vec2 uHairKnobs;   // x: hairOpacity, y: hairWhite
uniform vec3 uLumps[LUMP_COUNT];

uniform sampler2D uLeaving;
uniform sampler2D uLeavingSoft;
uniform sampler2D uLeavingSofter;
uniform vec4 uLeavingRect;  // x, y, w, h in CSS px
uniform vec4 uWarpFlags;    // x: mode (0=aura, 1=singleScreen warp, 2=burnOut), y: singleScreen flag, z: screenAlpha, w: crossHalfWidth
uniform vec4 uLensKnobs;    // x: throws, y: lensAhead, z: lensBehind, w: splits
uniform vec4 uPullKnobs;    // x: pullReach, y: splitReach, z: softAhead, w: softBehind
uniform vec2 uSoftLevels;   // x: softLittle, y: softMost

vec4 sampleScreen(vec2 at, float softAmt, float softerAmt) {
  vec4 rect = uLeavingRect;
  if (rect.z <= 1.0 || rect.w <= 1.0) return vec4(0.0);
  vec2 own = at - rect.xy;
  vec2 beyond = max(-own, own - rect.zw);
  if (max(beyond.x, beyond.y) > 0.5) return vec4(0.0);
  vec2 uv = clamp(own, vec2(0.5), rect.zw - 0.5) / rect.zw;
  vec4 c = texture(uLeaving, uv);
  if (softAmt > 0.001) c = mix(c, texture(uLeavingSoft, uv), softAmt);
  if (softerAmt > 0.001) c = mix(c, texture(uLeavingSofter, uv), softerAmt);
  return c;
}

vec4 splitScreen(vec2 at, vec2 splitVec, float softAmt, float softerAmt) {
  if (dot(splitVec, splitVec) < 0.0225) {
    return sampleScreen(at, softAmt, softerAmt);
  }
  vec4 far = sampleScreen(at - splitVec, softAmt, softerAmt);
  vec4 near = sampleScreen(at - splitVec / 3.0, softAmt, softerAmt);
  vec4 nearOther = sampleScreen(at + splitVec / 3.0, softAmt, softerAmt);
  vec4 farOther = sampleScreen(at + splitVec, softAmt, softerAmt);
  vec3 rgb =
    far.rgb * vec3(0.55, 0.05, 0.0) +
    near.rgb * vec3(0.35, 0.45, 0.1) +
    nearOther.rgb * vec3(0.1, 0.45, 0.35) +
    farOther.rgb * vec3(0.0, 0.05, 0.55);
  float alpha = (far.a + farOther.a) * 0.2 + (near.a + nearOther.a) * 0.3;
  return vec4(rgb, clamp(max(alpha, max(max(rgb.r, rgb.g), rgb.b)), 0.0, 1.0));
}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmBurn(vec2 p) {
  float v = 0.0;
  float a = 0.56;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise2(p);
    p = p * 2.07 + vec2(13.1, -7.4);
    a *= 0.5;
  }
  return v;
}

float fbmSmoke(vec2 p) {
  return 0.65 * vnoise2(p) + 0.35 * vnoise2(p * 2.09 + vec2(11.3, -6.7));
}

float sdRoundedBox(vec2 p, vec2 b, float r) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + vec2(rr);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr;
}

float starDustLayer(vec2 p, float scale, float t, float seedShift) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 gv = fract(g) - 0.5;
  float r = hash21(id + seedShift);
  if (r < 0.78) return 0.0;
  vec2 jitter = vec2(hash21(id + 17.3 + seedShift), hash21(id + 43.9 + seedShift)) - 0.5;
  vec2 d = gv - jitter * 0.58;
  float dist2 = dot(d, d);
  if (dist2 > 0.14) return 0.0;
  float core = exp(-dist2 * 240.0);
  float halo = exp(-dist2 * 46.0) * 0.24;
  float cellWin = smoothstep(0.14, 0.04, dist2);
  float twinkle = 0.36 + 0.64 * pow(0.5 + 0.5 * sin(t * (4.2 + r * 5.4) + r * 47.0), 1.5);
  return (core + halo) * cellWin * twinkle * smoothstep(0.78, 0.99, r);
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

void main() {
  float intensity = uOrigin.w;

  // ---------------------------------------------------------------------------
  // Modes 1 & 2: Strictly Card-Confined Optical Distortion Waves & Burns
  // ---------------------------------------------------------------------------
  if (uCardCount <= 0) discard;
  vec2 p = vUv * uSize;

  float time = uF[5];
  float energy = uF[6];
  float gravity = uF[10];
  float glow = uF[11];
  float launched = uF[17] > 0.5 ? 1.0 : 0.0;
  float warpMode = uWarpFlags.x;
  bool isBurn = warpMode > 1.5;
  bool hasWarp = warpMode > 0.5;
  float kScale = max(uFlags.w, 0.5);

  Field w;
  float d = 0.0;
  vec2 thrown = vec2(0.0);
  vec4 seen = vec4(0.0);
  float leavingAmt = 1.0;

  if (!isBurn) {
    w = fieldAt(p);
    d = w.d;
    if (hasWarp) {
      float push = energy;
      vec2 splitVec = vec2(0.0);
      float softAmt = 0.0;
      float softerAmt = 0.0;

      if (push > 0.0 || gravity > 0.0) {
        float lu = d / (d > 0.0 ? uLensKnobs.y : uLensKnobs.z);
        float lFall = 1.0 + lu * lu;
        vec2 out0 = w.n * push * uLensKnobs.x * (1.0 / (lFall * lFall));
        vec2 fromOrig = p - vec2(uF[0], uF[1]);
        float far = max(length(fromOrig), 1.0);
        vec2 inward = fromOrig / far;
        thrown = out0 - inward * gravity / (1.0 + far / max(uPullKnobs.x, 1.0));
        splitVec = (out0 - inward * gravity / (1.0 + far / max(uPullKnobs.y, 1.0))) * uLensKnobs.w;

        float across = d / (d > 0.0 ? uPullKnobs.z : uPullKnobs.w);
        float softness = push * uSoftLevels.y * exp(-across * across);
        softAmt = smoothstep(0.0, 1.0, softness / max(uSoftLevels.x, 0.1));
        softerAmt = smoothstep(0.0, 1.0, (softness - uSoftLevels.x) / max(uSoftLevels.y - uSoftLevels.x, 0.1));
      }

      leavingAmt = (uWarpFlags.y > 0.5 || launched < 0.5) ? 1.0 : smoothstep(-uWarpFlags.w, uWarpFlags.w, d);
      if (uWarpFlags.z > 0.002) {
        vec2 sampleP = p - thrown;
        seen = splitScreen(sampleP, splitVec, softAmt, softerAmt) * uWarpFlags.z;
      }
    }
  } else {
    // -------------------------------------------------------------------------
    // Per-Element Staggered Sakura-Ember Burn-Out with Big Billowing Ember Trail
    // -------------------------------------------------------------------------
    float outBoxD = 1e6;
    vec2 outCenter = vec2(0.0);
    vec2 outHalf = vec2(100.0);
    float outMaxW = 0.0;
    float outBurnP = 0.0;
    float outIdx = 0.0;

    for (int i = 0; i < MAX_CARDS; i++) {
      if (i >= uCardCount) break;
      if (uCardMeta[i].z >= 0.5) continue;
      float wgt = uCardMeta[i].y;
      if (wgt <= 0.004) continue;
      float dCard = sdRoundedBox(p - uCardRects[i].xy, uCardRects[i].zw, uCardMeta[i].x);
      if (dCard < outBoxD) {
        outBoxD = dCard;
        outCenter = uCardRects[i].xy;
        outHalf = uCardRects[i].zw;
        outMaxW = wgt;
        outBurnP = uCardMeta[i].w;
        outIdx = float(i);
      }
    }

    if (outMaxW > 0.004 && outBoxD < 64.0 * kScale) {
      float outShadowMask = (1.0 - smoothstep(2.0, 62.0, outBoxD)) * outMaxW;
      if (outBurnP <= 0.001) {
        seen = sampleScreen(p, 0.0, 0.0) * outShadowMask;
      } else {
        vec2 igPt = outCenter;
        float maxSpan = length(outHalf);
        float nScale = 0.024 / kScale;
        float burnNoise = fbmBurn(p * nScale + vec2(outIdx * 3.71, time * 1.95)) * 2.0 - 1.0;
        float fineNoise = vnoise2(p * (nScale * 3.6) + vec2(time * 1.1, time * 2.7)) * 2.0 - 1.0;
        float jagged = (burnNoise * 28.0 + fineNoise * 9.5) * kScale;

        float frontDist = -24.0 * kScale + clamp(outBurnP, 0.0, 1.62) * (maxSpan + 118.0 * kScale);
        float localDist = length(p - igPt);
        float bd = (localDist - frontDist) + jagged;

        if (bd > 46.0 * kScale) {
          seen = sampleScreen(p, 0.0, 0.0) * outShadowMask;
        } else if (bd < -260.0 * kScale) {
          seen = vec4(0.0);
        } else {
          float cardIgnited = smoothstep(0.001, 0.03, outBurnP);
          float smokeWisp = fbmSmoke(p * (0.015 / kScale) + vec2(outIdx * 2.1, time * 2.55));
          vec2 sampleP = p;
          vec2 splitVec = vec2(0.0);
          float softAmt = 0.0;
          float softerAmt = 0.0;

          if (cardIgnited > 0.001) {
            float lu = bd / (bd > 0.0 ? uLensKnobs.y : uLensKnobs.z);
            float lFall = 1.0 + lu * lu;
            vec2 fireN = localDist > 0.5 ? (p - igPt) / localDist : vec2(0.0, -1.0);
            float localHeat = cardIgnited * exp(-max(bd, 0.0) / (58.0 * kScale)) * smoothstep(-18.0 * kScale, 8.0 * kScale, bd);
            thrown = fireN * (localHeat * 18.0 * kScale * (1.0 / (lFall * lFall)));
            thrown.y += burnNoise * 7.5 * kScale * localHeat;
            splitVec = thrown * uLensKnobs.w;
            float softness = localHeat * uSoftLevels.y;
            softAmt = smoothstep(0.0, 1.0, softness / max(uSoftLevels.x, 0.1));
            softerAmt = smoothstep(0.0, 1.0, (softness - uSoftLevels.x) / max(uSoftLevels.y - uSoftLevels.x, 0.1));
            sampleP = p - thrown;
          }

          vec4 sLeave = splitScreen(sampleP, splitVec, softAmt, softerAmt);
          vec4 sLeaveSoft = sampleScreen(sampleP, 0.72, 0.42);
          float outCardMask = (1.0 - smoothstep(-1.5, 2.0, outBoxD)) * outMaxW;
          float trailEndFade = 1.0 - smoothstep(1.08, 1.58, outBurnP);
          float outTrailMask = (1.0 - smoothstep(-2.0, 26.0 * kScale, outBoxD)) * outMaxW * trailEndFade;
          float matterFloor = mix(0.05, 0.34, smoothstep(0.0, 4.0, outBoxD));
          float cardMatter = smoothstep(matterFloor, matterFloor + 0.22, max(sLeave.a, sLeaveSoft.a * 0.9));

          // Char/singe only on the narrow unburned rim right ahead of this card's flame front
          float charMask = cardIgnited * smoothstep(32.0 * kScale, 0.0, bd) * smoothstep(-6.0 * kScale, 5.0 * kScale, bd);
          sLeave.rgb = mix(sLeave.rgb, vec3(0.26, 0.05, 0.15) * sLeave.a, charMask * outCardMask * 0.68);

          float unburned = mix(1.0, smoothstep(-6.0 * kScale, 10.0 * kScale, bd), cardIgnited);
          vec4 burnedLeave = sLeave * unburned * outShadowMask;

          float behind = max(0.0, -bd);
          float behindMask = smoothstep(7.0 * kScale, -3.0 * kScale, bd);
          float emberActive = cardIgnited * outTrailMask * cardMatter * smoothstep(0.0, 0.08, outBurnP);

          // 4-band Sakura-Ember Fire + Wide 160px Billowing Ash & Spark Wake
          float emberCore  = exp(-pow((bd - 1.0 * kScale) / (3.2 * kScale), 2.0)) * (0.68 + 0.52 * clamp(burnNoise + 0.35, 0.0, 1.0));
          float emberRim   = exp(-pow((bd + 2.5 * kScale) / (10.5 * kScale), 2.0));
          float fireBody   = behindMask * exp(-behind / (32.0 * kScale)) * (0.55 + 0.72 * smokeWisp);
          float wideWake   = behindMask * exp(-behind / (104.0 * kScale)) * smoothstep(0.22, 0.78, smokeWisp + 0.14);
          float ashDust    = starDustLayer(p + vec2(0.0, time * 54.0), 0.14 / kScale, time * 1.4, outIdx * 7.3)
            * behindMask * exp(-behind / (135.0 * kScale)) * 1.35;

          vec3 emberHdr = (
            vec3(0.84, 0.18, 0.56) * (wideWake * 1.08) +
            vec3(0.98, 0.32, 0.58) * (fireBody * 1.15) +
            vec3(1.00, 0.66, 0.44) * (emberRim * 1.32) +
            vec3(1.00, 0.96, 0.88) * (emberCore * 1.48) +
            vec3(1.00, 0.82, 0.58) * ashDust
          ) * emberActive;

          float emberPeak = max(emberHdr.r, max(emberHdr.g, emberHdr.b));
          vec3 emberColor = emberPeak > 0.001
            ? mix(clamp(emberHdr / emberPeak, 0.0, 1.0), vec3(1.0, 0.98, 0.95), smoothstep(1.05, 2.35, emberPeak) * 0.38)
            : vec3(0.0);
          float emberAlpha = clamp((wideWake * 0.58 + fireBody * 0.74 + emberRim * 0.88 + emberCore * 0.98 + ashDust * 0.85) * emberActive, 0.0, 0.98);
          vec3 emberPremul = emberColor * emberAlpha;

          vec3 burnRgb = clamp(emberPremul + burnedLeave.rgb * (1.0 - emberAlpha * 0.88), 0.0, 1.0);
          float burnA = clamp(emberAlpha + burnedLeave.a * (1.0 - emberAlpha), 0.0, 1.0);
          seen = vec4(burnRgb, burnA);
        }
      }
    }
  }

  vec2 maskP = isBurn ? p : (hasWarp ? (p - thrown) : p);
  float boxD = 1e6;
  vec2 nearC = vec2(0.0);
  vec2 nearH = vec2(100.0);
  float nearR = 18.0;
  float nearW = 0.0;
  float nearRole = 1.0;
  float nearInP = 0.0;
  float nearIdx = 0.0;

  for (int i = 0; i < MAX_CARDS; i++) {
    if (i >= uCardCount) break;
    if (isBurn && uCardMeta[i].z < 0.5) continue;
    float wgt = uCardMeta[i].y;
    if (!isBurn && hasWarp && uWarpFlags.y < 0.5) {
      wgt *= (uCardMeta[i].z < 0.5 ? leavingAmt : (1.0 - leavingAmt));
    }
    if (wgt <= 0.004) continue;
    vec2 cCenter = uCardRects[i].xy;
    vec2 cHalf = uCardRects[i].zw;
    float cRad = uCardMeta[i].x;
    float dCard = sdRoundedBox(maskP - cCenter, cHalf, cRad);
    if (dCard < boxD) {
      boxD = dCard;
      nearC = cCenter;
      nearH = cHalf;
      nearR = cRad;
      nearW = wgt;
      nearRole = uCardMeta[i].z;
      nearInP = uCardMeta[i].w;
      nearIdx = float(i);
    }
  }

  float cardMask = (1.0 - smoothstep(-0.75, 0.75, boxD)) * nearW;
  if (cardMask <= 0.002 && (!hasWarp || seen.a <= 0.002)) discard;

  bool inBorderless = isBurn && nearR < 2.0;
  float rim = isBurn
    ? (inBorderless ? 0.0 : smoothstep(0.02, 0.24, nearInP) * (1.0 - smoothstep(0.92, 1.18, nearInP)) * 0.85)
    : ((nearRole > 0.5 || uWarpFlags.y > 0.5) ? uF[13] : 0.0);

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

  // Beat 2 Per-Element Luminous Sakura-Aurora Crest synced 1:1 to live DOM card radial mask
  if (isBurn && cardMask > 0.002 && nearInP > 0.002) {
    vec2 igIn = nearC;
    float spanIn = max(length(nearH), 40.0);
    float sweepP = clamp(nearInP, 0.0, 1.0);
    float crestR = -20.0 + sweepP * (spanIn + 108.0);
    vec2 fromIg = p - igIn;
    float distIg = length(fromIg);
    vec2 dirIn = distIg > 0.5 ? fromIg / distIg : vec2(0.0, -1.0);
    float inD = distIg - crestR;
    float revealMask = 1.0 - smoothstep(-34.0, 18.0, inD);
    float crestEnv = smoothstep(0.0, 0.08, nearInP) * (1.0 - smoothstep(0.86, 1.18, nearInP));

    if (!inBorderless && crestEnv > 0.002) {
      float crestWobble = (fbmBurn(vec2(p.x * 0.016 / kScale + nearIdx * 2.3, time * 1.5)) - 0.5) * 11.0 * kScale;
      float cD = inD + crestWobble;
      float coreCrest = exp(-pow(cD / (5.5 * kScale), 2.0));
      float pinkBand  = exp(-pow((cD + 8.0 * kScale) / (19.0 * kScale), 2.0));
      float prismWash = exp(-pow((cD + 20.0 * kScale) / (40.0 * kScale), 2.0));
      float glitter   = starDustLayer(p - dirIn * (time * 28.0), 0.13 / kScale, time * 1.8, nearIdx * 11.7)
        * exp(-abs(cD + 8.0 * kScale) / (48.0 * kScale)) * 1.15;
      vec3 crestCol =
        vec3(0.72, 0.86, 1.00) * (prismWash * 0.36) +
        vec3(1.00, 0.52, 0.78) * (pinkBand * 0.72) +
        vec3(1.00, 0.88, 0.80) * (coreCrest * 0.88) +
        vec3(1.00, 0.96, 0.99) * (coreCrest * 0.52 + glitter * 0.78);
      float cPeak = max(crestCol.r, max(crestCol.g, crestCol.b));
      vec3 cRgb = cPeak > 0.001 ? clamp(crestCol / max(1.0, cPeak * 0.90), 0.0, 1.0) : vec3(0.0);
      float cA = clamp((coreCrest * 0.44 + pinkBand * 0.30 + prismWash * 0.16 + glitter * 0.42) * crestEnv * cardMask, 0.0, 0.56);
      waveRgb = cRgb * cA;
      waveA = cA;
    }

    if (nearEdge && revealMask > 0.002 && crestEnv > 0.002) {
      vec2 edge = perimeterAt(maskP - nearC, nearH, nearR);
      float thickness = uneven > 0.0 ? max(1.0 + (rimThickness(edge.x, edge.y) - 1.0) * uneven, 0.04) : 1.0;
      float hk = inset / max(rimWidth * thickness, 0.5);
      float shimmer = 0.5 + 0.5 * sin(time * 3.8 - edge.x / edge.y * 4.0 * PI);
      float rimA = exp(-hk * hk) * revealMask * rim * crestEnv * mix(1.0, 0.7 + 0.3 * shimmer, pulse);
      float hairA = 0.0;
      if (hairW > 0.0) {
        float line = 1.0 - smoothstep(hairW * 0.5, hairW * 0.5 + 0.75, inset);
        hairA = line * revealMask * rim * crestEnv * hairO * mix(0.5, 1.0, smoothstep(0.1, 1.5, thickness)) * mix(1.0, 0.55 + 0.45 * shimmer, pulse);
      }
      float combA = clamp((1.0 - (1.0 - rimA) * (1.0 - hairA)) * cardMask * 0.74, 0.0, 0.70);
      if (combA > 0.002) {
        vec2 c = maskP - nearC;
        float aroundA = atan(c.y / max(nearH.y * 2.0, 1.0), c.x / max(nearH.x * 2.0, 1.0));
        vec3 rimLab = paletteAt(aroundA / (2.0 * PI) + time * 0.22 + inset * 0.0012);
        rimLab.x = mix(rimLab.x, rimLab.x * 0.82, 0.55);
        rimLab.yz *= 1.22;
        vec3 rimRgb = mix(oklabToSRGB(rimLab), vec3(1.0), hairA * hairWhite * 0.75);
        waveRgb = clamp(waveRgb + rimRgb * combA * (1.0 - waveA), 0.0, 1.0);
        waveA = clamp(waveA + combA * (1.0 - waveA), 0.0, 0.78);
      }
    }
  }

  float activeGlow = isBurn ? 0.0 : glow;
  if (!isBurn && cardMask > 0.002 && (activeGlow > 0.001 || nearEdge)) {
    bool ring = uF[15] > 0.5;
    float turn = atan(w.q.y, w.q.x);
    float along = w.q.x * 0.0068;
    float lobes = ring
      ? 0.5 + 0.5 * sin(2.0 * turn + time * 1.4) * cos(turn - time * 0.7 + 1.2)
      : 0.5 + 0.5 * sin(along * 1.3 + time * 1.4) * cos(along * 0.6 - time * 0.7 + 1.2);

    float bandA = 0.0;
    if (activeGlow > 0.0 && d < lead) {
      float held = heldAt(p);
      if (d >= 0.0) {
        float k = 1.0 - d / max(lead, 1.0);
        bandA = k * k * k * (k * (k * 6.0 - 15.0) + 10.0);
      } else {
        bandA = pow(1.0 - clamp(-d / max(tail * mix(0.6, 1.3, lobes), 1.0), 0.0, 1.0), 2.3);
      }
      bandA *= activeGlow * strength * mix(0.62, 1.0, exp(-inset / 140.0)) * held;
    }

    vec2 c = maskP - nearC;
    float aroundA = atan(c.y / max(nearH.y * 2.0, 1.0), c.x / max(nearH.x * 2.0, 1.0));
    float rimA = 0.0;
    float hairA = 0.0;
    float shimmer = 0.5;
    if (nearEdge) {
      vec2 edge = perimeterAt(c, nearH, nearR);
      float thickness = 1.0;
      if (uneven > 0.0) {
        thickness = max(1.0 + (rimThickness(edge.x, edge.y) - 1.0) * uneven, 0.04);
      }
      float hk = inset / max(rimWidth * thickness, 0.5);
      float hug = exp(-hk * hk);
      float reached = isBurn ? 1.0 : (1.0 - smoothstep(-lead * 0.7, lead * 0.5, d));
      float kept = isBurn ? 1.0 : smoothstep(-rimSoftness, rimSoftness, d + (uF[3] - uF[12]) / w.g);
      shimmer = 0.5 + 0.5 * sin(time * 3.4 - edge.x / edge.y * 4.0 * PI);
      rimA = hug * reached * kept * rim * mix(1.0, 0.7 + 0.3 * shimmer, pulse);
      if (hairW > 0.0) {
        float line = 1.0 - smoothstep(hairW * 0.5, hairW * 0.5 + 0.75, inset);
        float hairKept = isBurn ? 1.0 : smoothstep(-rimSoftness, rimSoftness, d + (uF[3] - uF[18]) / w.g);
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

  if (hasWarp) {
    vec3 outRgb = isBurn
      ? clamp(seen.rgb + waveRgb * (1.0 - seen.a), 0.0, 1.0)
      : clamp(waveRgb + seen.rgb * (1.0 - waveA), 0.0, 1.0);
    float outA = clamp(isBurn ? (seen.a + waveA * (1.0 - seen.a)) : (waveA + seen.a * (1.0 - waveA)), 0.0, 1.0);
    if (outA < 0.002) discard;
    fragColor = vec4(outRgb, outA);
  } else {
    if (waveA < 0.002) discard;
    fragColor = vec4(waveRgb, waveA);
  }
}`;

const HALF_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform vec2 uFromSize;
out vec4 fragColor;
void main() {
  vec2 at = floor(gl_FragCoord.xy) * 2.0 + 0.5;
  vec4 c = texture(uFrom, at / uFromSize)
    + texture(uFrom, (at + vec2(1.0, 0.0)) / uFromSize)
    + texture(uFrom, (at + vec2(0.0, 1.0)) / uFromSize)
    + texture(uFrom, (at + vec2(1.0, 1.0)) / uFromSize);
  fragColor = c * 0.25;
}`;

const BLUR_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform vec2 uSize;
uniform vec2 uStep;
uniform float uWeights[13];
uniform float uReach;
out vec4 fragColor;
vec4 sampleSafe(vec2 uv) {
  return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0)
    ? vec4(0.0)
    : texture(uFrom, uv);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec4 c = texture(uFrom, uv) * uWeights[0];
  for (int i = 1; i < 13; i++) {
    if (float(i) > uReach) break;
    vec2 off = uStep * float(i);
    c += (sampleSafe(uv + off) + sampleSafe(uv - off)) * uWeights[i];
  }
  fragColor = c;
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
const int MAX_CARDS = 24;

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
  float feather = uBurnMode > 0.5 ? (nearRole < 0.5 ? 44.0 : 12.0) : 0.75;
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
        ? mix(vec3(1.00, 0.30, 0.60), vec3(1.00, 0.90, 0.72), smoothstep(0.16, 0.80, a))
        : mix(vec3(1.00, 0.62, 0.86), vec3(1.00, 0.96, 0.98), smoothstep(0.20, 0.82, a)))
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

function makeCardPreset(isCenter, k, burnMode = false) {
  const s = (n) => n * k;
  if (burnMode) {
    return {
      isRing: isCenter,
      anticipation: 0.03,
      travel: 0.78,
      linger: 0.14,
      rimFade: 0.42,
      hairlineLinger: 0.06,
      hairlineFade: 0.34,
      pull: s(isCenter ? 10 : 14),
      inhale: s(isCenter ? 14 : 20),
      gatherGlow: 0.22,
      gatherDots: 0.75,
      amplitude: s(isCenter ? 19 : 26),
      lensWidth: s(isCenter ? 84 : 112),
      swell: s(isCenter ? 14 : 18),
      lead: s(70),
      tail: s(135),
      strength: 0.54,
      rimWidth: s(11.0),
      rimUnevenness: 0.88,
      rimStrength: 0.78,
      rimSoftness: s(155),
      rimPulse: 0.62,
      hairlineWidth: 1.5 / Math.sqrt(k),
      hairlineOpacity: 0.94,
      hairlineWhite: 0.96,
      orientation: isCenter ? 0.32 : 0.48,
      particleCount: 120,
      particleSize: 2.3 / Math.sqrt(k),
      particleReach: s(115),
      particleFlight: s(24),
      particleGap: s(12),
      particleLife: 1.05,
      particleSpread: 0.95,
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
  let halfProg = null;
  let blurProg = null;
  let quadBuf = null;
  let dotBuf = null;
  let vao = null;
  let dotVao = null;
  let u = null;
  let du = null;
  let hu = null;
  let bu = null;
  let emptyTex = null;
  let slots = null;
  const blurWeights = new Float32Array(13);

  let widthPx = 0;
  let heightPx = 0;
  let dpr = 1;
  let viewW = Math.max(1, window.innerWidth);
  let viewH = Math.max(1, window.innerHeight);
  let raf = 0;
  let hasDrawnFrame = false;
  const activeWaves = [];
  const fArray = new Float32Array(19);
  const MAX_CARDS = 24;
  const MAX_DOTS = 140;
  const SETTLE_MS = 120;
  const packedRects = new Float32Array(MAX_CARDS * 4);
  const packedMeta = new Float32Array(MAX_CARDS * 4);
  const lumpScratch = new Float32Array(LUMP_COUNT * 3);

  function createTarget(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h };
  }

  function resizeTarget(t, w, h) {
    if (t && t.w === w && t.h === h) return t;
    if (t) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fb);
    }
    return createTarget(w, h);
  }

  function createBlurSlot() {
    const sharpTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, sharpTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return { sharp: sharpTex, half1: null, half2: null, softH: null, soft: null, softerH: null, softer: null };
  }

  function destroyBlurSlot(slot) {
    if (!slot || !gl || gl.isContextLost()) return;
    if (slot.sharp) gl.deleteTexture(slot.sharp);
    for (const k of ["half1", "half2", "softH", "soft", "softerH", "softer"]) {
      if (slot[k]) {
        gl.deleteTexture(slot[k].tex);
        gl.deleteFramebuffer(slot[k].fb);
      }
    }
  }

  function blitToFbo(srcTex, dst) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, dst.w, dst.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function runSeparableBlur(srcTex, w, h, sigma, tempKey, outKey, slot) {
    const temp = (slot[tempKey] = resizeTarget(slot[tempKey], w, h));
    const out = (slot[outKey] = resizeTarget(slot[outKey], w, h));
    const safeSigma = Math.max(0.35, sigma);
    const reach = Math.min(12, Math.max(1, Math.ceil(safeSigma * 3)));
    let weightSum = 0;
    for (let i = 0; i <= reach; i++) {
      const wt = Math.exp(-(i * i) / (2 * safeSigma * safeSigma));
      blurWeights[i] = wt;
      weightSum += wt * (i ? 2 : 1);
    }
    for (let i = 0; i <= reach; i++) blurWeights[i] /= weightSum;

    gl.useProgram(blurProg);
    gl.bindVertexArray(vao);
    gl.uniform1i(bu.uFrom, 0);
    gl.uniform2f(bu.uSize, w, h);
    gl.uniform1fv(bu.uWeights, blurWeights);
    gl.uniform1f(bu.uReach, reach);
    gl.uniform2f(bu.uStep, 1 / w, 0);
    blitToFbo(srcTex, temp);
    gl.uniform2f(bu.uStep, 0, 1 / h);
    blitToFbo(temp.tex, out);
    gl.bindVertexArray(null);
    return out;
  }

  function uploadSnapshotToSlot(slot, canvasSrc, scale, softLittle, softMost) {
    if (!slot || !canvasSrc || !gl || gl.isContextLost()) return false;
    const w0 = Math.max(2, canvasSrc.width);
    const h0 = Math.max(2, canvasSrc.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindTexture(gl.TEXTURE_2D, slot.sharp);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasSrc);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    // 2x downsample -> soft blur (~4.2px CSS equivalent)
    const w1 = Math.max(2, Math.ceil(w0 / 2));
    const h1 = Math.max(2, Math.ceil(h0 / 2));
    slot.half1 = resizeTarget(slot.half1, w1, h1);
    gl.useProgram(halfProg);
    gl.bindVertexArray(vao);
    gl.uniform1i(hu.uFrom, 0);
    gl.uniform2f(hu.uFromSize, w0, h0);
    blitToFbo(slot.sharp, slot.half1);

    const w2 = Math.max(2, Math.ceil(w1 / 2));
    const h2 = Math.max(2, Math.ceil(h1 / 2));
    slot.half2 = resizeTarget(slot.half2, w2, h2);
    gl.uniform2f(hu.uFromSize, w1, h1);
    blitToFbo(slot.half1.tex, slot.half2);
    gl.bindVertexArray(null);

    runSeparableBlur(slot.half1.tex, w1, h1, (softLittle * scale) / 2, "softH", "soft", slot);
    runSeparableBlur(slot.half2.tex, w2, h2, (softMost * scale) / 4, "softerH", "softer", slot);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, widthPx, heightPx);
    return true;
  }

  function syncSize() {
    viewW = Math.max(1, window.innerWidth);
    viewH = Math.max(1, window.innerHeight);
    if (!gl || gl.isContextLost()) return;
    dpr = Math.min(window.devicePixelRatio || 1, 1.0);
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
      halfProg = compileProgram(ctx, WAVE_VERT, HALF_FRAG);
      blurProg = compileProgram(ctx, WAVE_VERT, BLUR_FRAG);
    } catch {
      glUnavailable = true;
      return false;
    }

    gl = ctx;
    emptyTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    slots = { leaving: createBlurSlot() };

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
      uLeaving: loc(prog, "uLeaving"),
      uLeavingSoft: loc(prog, "uLeavingSoft"),
      uLeavingSofter: loc(prog, "uLeavingSofter"),
      uLeavingRect: loc(prog, "uLeavingRect"),
      uWarpFlags: loc(prog, "uWarpFlags"),
      uLensKnobs: loc(prog, "uLensKnobs"),
      uPullKnobs: loc(prog, "uPullKnobs"),
      uSoftLevels: loc(prog, "uSoftLevels"),
    };

    hu = { uFrom: loc(halfProg, "uFrom"), uFromSize: loc(halfProg, "uFromSize") };
    bu = {
      uFrom: loc(blurProg, "uFrom"),
      uSize: loc(blurProg, "uSize"),
      uStep: loc(blurProg, "uStep"),
      uWeights: loc(blurProg, "uWeights"),
      uReach: loc(blurProg, "uReach"),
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
    gl.uniform1i(u.uLeaving, 0);
    gl.uniform1i(u.uLeavingSoft, 1);
    gl.uniform1i(u.uLeavingSofter, 2);
    syncSize();

    // Pre-compile ANGLE/Metal pipeline states during warm-up instead of first-tab-click stall
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.colorMask(false, false, false, false);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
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
    gl.uniform4f(u.uWarpFlags, 2, 0, 1, 36);
    gl.uniform4f(u.uLeavingRect, 0, 0, 10, 10);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(halfProg);
    gl.uniform1i(hu.uFrom, 0);
    gl.uniform2f(hu.uFromSize, 2, 2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(blurProg);
    gl.uniform1i(bu.uFrom, 0);
    gl.uniform2f(bu.uSize, 2, 2);
    gl.uniform2f(bu.uStep, 0.5, 0);
    gl.uniform1f(bu.uReach, 1);
    blurWeights[0] = 1;
    gl.uniform1fv(bu.uWeights, blurWeights);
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

  function packWaveCards(w, elapsedMs, burnAlpha = 1, outGain = 1) {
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
      if (cy + hh < -20 || cy - hh > viewH + 20) return;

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
    const outRoleWeight = w.burnMode ? burnAlpha : outFadeWeight;
    const P = w.preset;

    if (w.outgoingEntries.length > 0 && outRoleWeight > 0.004) {
      for (const entry of w.outgoingEntries) {
        const itemWeight = entry.weightFn ? entry.weightFn() : 1;
        let cardBurnP = 0;
        let cardWeight = itemWeight * outRoleWeight;
        const eTop = entry.top - scrollDy;
        entry._cx = entry.left + entry.width * 0.5;
        entry._cy = eTop + entry.height * 0.5;
        entry._hw = entry.width * 0.5;
        entry._hh = entry.height * 0.5;
        if (w.burnMode) {
          const cardDelayMs = Number.isFinite(entry.burnDelayMs) ? entry.burnDelayMs : (entry.rank || 0) * 220;
          const cardElapsedMs = elapsedMs - P.anticipation * 1000 - cardDelayMs;
          cardBurnP = cardElapsedMs <= 0 ? 0 : Math.min(1.62, cardElapsedMs / 540);
          entry._burnP = cardBurnP;
          const trailFade = cardBurnP >= 1.58 ? 0 : 1 - smoothstep(1.08, 1.58, cardBurnP);
          cardWeight *= trailFade;
        }
        addEntry(entry.left, eTop, entry.width, entry.height, entry.radius, 0, cardWeight, cardBurnP);
      }
    }

    if (w.incomingEntries.length > 0 && outFadeWeight > 0.004) {
      for (const entry of w.incomingEntries) {
        if (w.burnMode) {
          const st = typeof entry.stateFn === "function" ? entry.stateFn() : null;
          const inP = st ? st.p : 0;
          entry._inP = inP;
          if (inP <= 0.002 || inP >= 1.24) continue;
          const scale = st.scale ?? 1;
          const adjW = entry.width * scale;
          const adjH = entry.height * scale;
          const adjLeft = entry.left + (entry.width - adjW) * 0.5;
          const adjTop = (entry.top - scrollDy) + (entry.height - adjH) * 0.5 + (st.dy ?? 0);
          entry._cx = adjLeft + adjW * 0.5;
          entry._cy = adjTop + adjH * 0.5;
          entry._hw = adjW * 0.5;
          entry._hh = adjH * 0.5;
          const itemWeight = entry.weightFn ? entry.weightFn() : 1;
          const inWeight = itemWeight * outFadeWeight * (1 - smoothstep(1.02, 1.24, inP));
          addEntry(adjLeft, adjTop, adjW, adjH, entry.radius, 1, inWeight, inP);
        } else {
          const itemWeight = entry.weightFn ? entry.weightFn() : 1;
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

    if (w.burnMode) {
      const outList = w.outgoingEntries;
      const inList = w.incomingEntries;
      const outLen = outList.length;
      const inLen = inList.length;
      const burnEmberCount = inLen > 0 ? Math.min(84, Math.floor(w.particles.length * 0.7)) : w.particles.length;

      for (let i = 0; i < w.particles.length; i++) {
        const pt = w.particles[i];
        const twinkle = 0.5 + 0.5 * Math.sin(state.time * pt.twinkleRate + pt.phase);
        const bright = pt.brightness * (0.7 + 0.3 * twinkle);
        let px = 0;
        let py = 0;
        let alpha = 0;

        if (i < burnEmberCount && outLen > 0) {
          const entry = outList[i % outLen];
          const burnP = entry._burnP || 0;
          if (burnP > 0.01 && burnP < 1.56 && entry._hw > 4 && entry._hh > 4) {
            const cx = entry._cx;
            const cy = entry._cy;
            const hw = entry._hw;
            const hh = entry._hh;
            const maxSpan = Math.hypot(hw, hh);
            const frontR = -24 * w.k + Math.min(burnP, 1.56) * (maxSpan + 118 * w.k);
            const lagDist = pt.pace * 145 * w.k;
            const rSpark = frontR - lagDist;
            if (rSpark > 2) {
              const ang = pt.heading;
              const ax = cx + Math.cos(ang) * rSpark;
              const ay = cy + Math.sin(ang) * rSpark;
              const clampedX = cx + Math.max(-hw * 0.96, Math.min(hw * 0.96, ax - cx));
              const clampedY = cy + Math.max(-hh * 0.96, Math.min(hh * 0.96, ay - cy));
              const riseY = lagDist * 0.38 + pt.drift * 0.45 * burnP;
              const curlX = pt.sway * 1.35 * Math.sin(pt.swayRate * state.time + pt.phase);
              px = clampedX + curlX;
              py = clampedY - riseY;
              const trailEnv = 1 - smoothstep(1.04, 1.56, burnP);
              const wakeEnv = Math.max(0.25, 1 - pt.pace * 0.55);
              alpha = bright * trailEnv * wakeEnv;
            }
          }
        } else if (inLen > 0) {
          const entry = inList[(i - burnEmberCount) % inLen];
          const inP = entry._inP || 0;
          if (inP > 0.02 && inP < 1.12 && entry._hw > 4 && entry._hh > 4) {
            const cx = entry._cx;
            const cy = entry._cy;
            const hw = entry._hw;
            const hh = entry._hh;
            const maxSpan = Math.max(40, Math.hypot(hw, hh));
            const crestR = -20 + Math.min(1, inP) * (maxSpan + 108);
            const rSpark = crestR - pt.pace * 42 * w.k;
            if (rSpark > 2) {
              const ang = pt.heading;
              px = cx + Math.max(-hw * 0.96, Math.min(hw * 0.96, Math.cos(ang) * rSpark)) + pt.sway * 0.45 * Math.sin(pt.swayRate * state.time + pt.phase);
              py = cy + Math.max(-hh * 0.96, Math.min(hh * 0.96, Math.sin(ang) * rSpark));
              alpha = (1 - pt.pace * 0.45) * smoothstep(0.02, 0.14, inP) * (1 - smoothstep(0.86, 1.12, inP)) * bright;
            }
          }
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
    const energyEnv = w.burnMode
      ? 1 - smoothstep(0.55, 0.98, h)
      : 1 - smoothstep(0.24, 0.72, h);
    const R0 = A;
    const radius = cSec < 0 ? R0 + P.inhale * (1 - uIn) : R0 + (N + 72 - R0) * moved;
    const gGather = Math.min(0.5 * Math.max(P.gatherGlow, 0), 1);
    const clearStart = A - P.rimSoftness;
    const clearEnd = N + (P.rimSoftness + P.swell) * squash;
    const clearT = Math.min(Math.max((cSec - P.linger) / Math.max(P.rimFade, 0.01), 0), 1);
    const hairT = Math.min(Math.max((cSec - P.linger - P.hairlineLinger) / Math.max(P.hairlineFade, 0.01), 0), 1);
    const clearRadius = clearStart + (clearEnd - clearStart) * EASE_IN_OUT(clearT);
    const hairClearRadius = clearStart + (clearEnd - clearStart) * EASE_IN_OUT(hairT);
    const tailEndFade = 1 - smoothstep(0.84, 1.0, elapsedSec / Math.max(w.totalSec, 0.1));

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
      const burnProgress = w.burnMode
        ? Math.min(1, Math.max(0, (elapsedMs - P.anticipation * 1000) / Math.max(1, P.travel * 1000)))
        : 0;
      const burnAlpha = w.burnMode ? outGain : 0;

      const cards = packWaveCards(w, elapsedMs, burnAlpha, outGain);
      if (cards.count === 0) {
        finishWaveCallbacks(w);
        activeWaves.splice(i, 1);
        continue;
      }

      const state = evaluateCardWave(w, elapsedSec, cards.bounds);

      if (w.hasWarp && !w.burnMode && state.launched && state.energy <= 0.001 && w.settledAtMs === null) {
        w.settledAtMs = elapsedMs;
      }
      const settleT = w.hasWarp && !w.burnMode && w.settledAtMs !== null
        ? Math.min(1, Math.max(0, (elapsedMs - w.settledAtMs) / SETTLE_MS))
        : 0;
      const screenAlpha = w.hasWarp
        ? (w.burnMode ? burnAlpha : (1 - settleT * settleT * (3 - 2 * settleT)) * outGain)
        : 0;
      const wavePhase = !state.launched
        ? "anticipation"
        : (w.hasWarp && !w.burnMode && w.settledAtMs !== null ? "settle" : "travel");

      if (typeof w.onFrame === "function") {
        w.onFrame({
          phase: wavePhase,
          progress: Math.min(1, elapsedMs / totalMs),
          burnProgress,
          burnAlpha,
          elapsedMs,
          settleT,
          screenAlpha,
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

      if (w.hasWarp) {
        const bindSlot = (unitBase, slot, fallbackTex) => {
          gl.activeTexture(gl.TEXTURE0 + unitBase);
          gl.bindTexture(gl.TEXTURE_2D, slot?.sharp || fallbackTex);
          gl.activeTexture(gl.TEXTURE0 + unitBase + 1);
          gl.bindTexture(gl.TEXTURE_2D, slot?.soft?.tex || slot?.sharp || fallbackTex);
          gl.activeTexture(gl.TEXTURE0 + unitBase + 2);
          gl.bindTexture(gl.TEXTURE_2D, slot?.softer?.tex || slot?.sharp || fallbackTex);
        };
        bindSlot(0, slots.leaving, emptyTex);
        const lr = w.leavingRect;
        const dy = cards.scrollDy || 0;
        gl.uniform4f(u.uLeavingRect, lr.left, lr.top - dy, lr.width, lr.height);
        gl.uniform4f(u.uWarpFlags, w.burnMode ? 2 : 1, w.singleScreen ? 1 : 0, screenAlpha, 36 * w.k);
        gl.uniform4f(u.uLensKnobs, 22 * w.k, 77 * w.k, 135 * w.k, w.burnMode ? 0.42 : 0.78);
        gl.uniform4f(u.uPullKnobs, 540 * w.k, 144 * w.k, 54 * w.k, 144 * w.k);
        gl.uniform2f(u.uSoftLevels, 4.2 * w.k, 10.8 * w.k);
      } else {
        gl.uniform4f(u.uWarpFlags, 0, 0, 0, 36 * w.k);
      }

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
        gl.uniform1f(du.uBurnMode, w.burnMode ? 1 : 0);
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
    leavingSnap = null,
    singleScreen = false,
    burnMode = false,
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

    if (burnMode && !singleScreen && outgoingEntries.length > 0 && !outgoingEntries.every((e) => Number.isFinite(e.burnDelayMs))) {
      const vis = [];
      for (const entry of outgoingEntries) {
        if (entry.top < viewH + 40 && entry.top + entry.height > -40) {
          vis.push({ entry, cy: entry.top + entry.height * 0.5 });
        } else {
          entry.burnDelayMs = 0;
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
        const stepMs = totalRows > 1 ? Math.min(160, 420 / (totalRows - 1)) : 0;
        for (const item of vis) item.entry.burnDelayMs = item.row * stepMs;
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
    const isBurn = Boolean(burnMode && !singleScreen);
    const preset = makeCardPreset(isCenter, k, isBurn);
    if (singleScreen && !isBurn) {
      preset.travel = Math.min(preset.travel, 0.38);
      preset.particleLife = Math.min(preset.particleLife, 0.42);
    }

    let hasWarp = false;
    if (leavingSnap?.canvas && (singleScreen || isBurn)) {
      hasWarp = uploadSnapshotToSlot(slots.leaving, leavingSnap.canvas, leavingSnap.scale || 1, 4.2 * k, 10.8 * k);
    }

    const activeBurn = isBurn && hasWarp;
    let totalSec;
    if (activeBurn) {
      totalSec = 1.72;
    } else if (singleScreen && hasWarp) {
      totalSec = 0.46;
    } else {
      totalSec = Math.max(
        hasWarp ? preset.anticipation + preset.travel * 0.72 + (SETTLE_MS / 1000) + 0.04 : 0,
        preset.anticipation + Math.max(
          preset.travel * 0.65,
          preset.linger + preset.rimFade,
          preset.linger + preset.hairlineLinger + preset.hairlineFade,
          preset.particleLife
        )
      );
    }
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
      hasWarp,
      burnMode: activeBurn,
      singleScreen: Boolean(singleScreen),
      leavingRect: leavingSnap?.rect || { left: 0, top: 0, width: 0, height: 0 },
      settledAtMs: null,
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
        destroyBlurSlot(slots?.leaving);
        if (emptyTex) gl.deleteTexture(emptyTex);
        gl.deleteBuffer(quadBuf);
        gl.deleteBuffer(dotBuf);
        gl.deleteVertexArray(vao);
        gl.deleteVertexArray(dotVao);
        gl.deleteProgram(prog);
        gl.deleteProgram(dotProg);
        if (halfProg) gl.deleteProgram(halfProg);
        if (blurProg) gl.deleteProgram(blurProg);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
      gl = null;
    },
  };
}
