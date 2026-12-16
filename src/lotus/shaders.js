/**
 * WebGL shader compiler and shader source programs for the 3D lotus meadow scene:
 * 1. Background 360-degree twilight sky + periodic aurora
 * 2. Layered 3D curved lotus petals
 * 3. Sculpted 3D receptacle dome, arched stamen filaments, calyx & sepals
 * 4. Soft additive screen-blend radial glow billboard
 * 5. Full-depth meadow, pollen, firefly & 3-ring petal-landing point sprites
 */

export function compileProgram(targetGl, vSrc, fSrc, tfVaryings = null) {
  const prog = targetGl.createProgram();
  const attached = [];
  for (const [src, type] of [
    [vSrc, targetGl.VERTEX_SHADER],
    [fSrc, targetGl.FRAGMENT_SHADER],
  ]) {
    const sh = targetGl.createShader(type);
    targetGl.shaderSource(sh, src);
    targetGl.compileShader(sh);
    if (!targetGl.getShaderParameter(sh, targetGl.COMPILE_STATUS)) {
      const log = targetGl.getShaderInfoLog(sh) || "Shader compile error";
      targetGl.deleteShader(sh);
      throw new Error(log);
    }
    targetGl.attachShader(prog, sh);
    attached.push(sh);
  }
  if (Array.isArray(tfVaryings) && tfVaryings.length > 0) {
    targetGl.transformFeedbackVaryings(prog, tfVaryings, targetGl.INTERLEAVED_ATTRIBS);
  }
  targetGl.linkProgram(prog);
  for (const sh of attached) targetGl.deleteShader(sh);
  if (!targetGl.getProgramParameter(prog, targetGl.LINK_STATUS)) {
    throw new Error(targetGl.getProgramInfoLog(prog) || "Program link error");
  }
  return prog;
}

export const HALO_VERT = `#version 300 es
in vec2 pos;
out vec2 vUv;
void main() {
  gl_Position = vec4(pos, 0.0, 1.0);
  vUv = pos * 0.5 + 0.5;
}`;

export const HALO_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uSize;
uniform float uTime;
uniform vec4 uHalo;   // x: travel (0..1), y: vignetteMix (0..1), z: strength (0..1), w: inward (0/1)
uniform vec2 uOrigin; // lotus UV center (e.g. 0.5, 0.44 in GL bottom-up coords)
out vec4 fragColor;

float haloHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float haloDust(vec2 p, float scale, float t, float seed) {
  vec2 g = p * scale;
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = haloHash(cell + seed);
  if (h < 0.78) return 0.0;
  vec2 jitter = vec2(haloHash(cell + 17.3 + seed), haloHash(cell + 43.9 + seed)) - 0.5;
  float dist = length(f - jitter * 0.58);
  float twinkle = 0.45 + 0.55 * sin(t * (2.1 + h * 3.1) + h * 31.4);
  return smoothstep(0.19, 0.0, dist) * twinkle;
}

void main() {
  float strength = uHalo.z;
  if (strength <= 0.002) discard;

  float aspect = uSize.x / max(1.0, uSize.y);
  vec2 asp = vec2(aspect, 1.0);
  float travel = clamp(uHalo.x, 0.0, 1.0);
  float vigMix = clamp(uHalo.y, 0.0, 1.0);
  bool inward = uHalo.w > 0.5;

  vec3 colGold  = vec3(1.00, 0.90, 0.70);
  vec3 colPearl = vec3(1.00, 0.96, 0.99);
  vec3 colPink  = vec3(1.00, 0.50, 0.78);
  vec3 colLav   = vec3(0.76, 0.56, 1.00);
  vec3 colBlue  = vec3(0.46, 0.82, 1.00);

  // 1. Outward / Inward transition crest expanding from or pulling back into the lotus
  vec3 totalRgb = vec3(0.0);
  if (vigMix < 0.999 && travel > 0.002) {
    vec2 delta = (vUv - uOrigin) * asp;
    float d = length(delta);
    float maxSpan = length(max(uOrigin, 1.0 - uOrigin) * asp) * 0.92;
    float frontR = mix(0.02, maxSpan, travel);
    float ang = atan(delta.y, delta.x);
    float wobble = (0.014 * sin(ang * 5.0 + uTime * 2.1) + 0.008 * cos(ang * 8.0 - uTime * 1.65))
      * smoothstep(0.02, 0.24, d);
    float bandW = 0.145;
    float sDist = inward ? ((frontR + wobble) - d) : (d - (frontR + wobble));

    float gLead  = exp(-pow((sDist - bandW * 0.18) / (bandW * 0.28), 2.0));
    float gCore  = exp(-pow((sDist - bandW * 0.02) / (bandW * 0.20), 2.0));
    float gPink  = exp(-pow((sDist + bandW * 0.12) / (bandW * 0.45), 2.0));
    float gLav   = exp(-pow((sDist + bandW * 0.36) / (bandW * 0.58), 2.0));
    float gBlue  = exp(-pow((sDist + bandW * 0.64) / (bandW * 0.74), 2.0));
    float caustic = 0.82 + 0.18 * sin(ang * 11.0 - d * 22.0 + uTime * 4.2);

    vec3 ringCol =
      colGold  * (gLead * 0.24) +
      colPearl * (gCore * 0.34 * caustic) +
      colPink  * (gPink * 0.42) +
      colLav   * (gLav  * 0.34) +
      colBlue  * (gBlue * 0.28);

    vec2 dirN = d > 0.001 ? delta / d : vec2(0.0, -1.0);
    float ringFade = (1.0 - vigMix) * smoothstep(0.0, 0.14, travel) * (inward ? 1.0 : (1.0 - smoothstep(0.80, 1.0, travel) * 0.55));
    float ringDust = exp(-pow((sDist + bandW * 0.14) / (bandW * 0.65), 2.0)) * ringFade;
    if (ringDust > 0.01) {
      vec2 dp = vUv * asp - dirN * (travel * 0.12);
      float ds = haloDust(dp, 48.0, uTime, 1.3) + haloDust(dp + vec2(0.14, -0.09), 84.0, uTime * 1.15, 19.7) * 0.7;
      ringCol += mix(colPearl, colPink, 0.35) * (ds * ringDust * 0.62);
    }
    totalRgb = ringCol * ringFade;
  }

  // 2. Floating Pastel Corner Vignette Halo (settles smoothly in viewport corners behind flowerbed)
  if (vigMix > 0.002) {
    vec2 q = vUv - 0.5;
    float cAng = atan(q.y, q.x);
    float floatWave =
      0.048 * sin(cAng * 4.0 + uTime * 0.38) +
      0.028 * cos(cAng * 6.0 - uTime * 0.27) +
      0.020 * sin(uTime * 0.52 + cAng * 2.0);
    float ellR = length(q * vec2(1.22, 1.36)) + floatWave;
    float cornerBias = pow(clamp(abs(q.x * 2.0) * abs(q.y * 2.0) * 1.72, 0.0, 1.0), 0.75);
    float vigZone = smoothstep(0.36, 0.78, ellR + cornerBias * 0.18) * (0.48 + 0.52 * cornerBias);
    if (vigZone > 0.002) {
      float outerSoft = 1.0 - 0.18 * smoothstep(0.78, 1.02, ellR);
      float vigEnv = vigZone * outerSoft * vigMix;

      float phase = fract(cAng / 6.2831853 + uTime * 0.022 + ellR * 0.18);
      vec3 vigTint = mix(
        mix(colPink, colLav, smoothstep(0.0, 0.45, abs(sin(phase * 6.2831853)))),
        mix(colBlue, colGold, 0.45 + 0.45 * cos(cAng * 2.0 - uTime * 0.25)),
        0.34 + 0.22 * sin(cAng * 4.0 + uTime * 0.32)
      );
      float breathe = 0.88 + 0.12 * sin(uTime * 0.75 + ellR * 3.0);
      float vigDust = (haloDust(vUv * asp + vec2(uTime * 0.008, -uTime * 0.006), 44.0, uTime * 0.8, 7.1)
        + haloDust(vUv * asp - vec2(uTime * 0.005, uTime * 0.009), 76.0, uTime * 0.95, 29.3) * 0.65) * vigZone * vigMix;

      totalRgb += vigTint * (vigEnv * 0.38 * breathe) + mix(colPearl, colPink, 0.3) * (vigDust * 0.42);
    }
  }

  totalRgb *= strength;
  totalRgb = totalRgb / (vec3(1.0) + totalRgb * 0.32);
  float peak = max(totalRgb.r, max(totalRgb.g, totalRgb.b));
  if (peak < 0.002) discard;

  vec3 rgb = clamp(totalRgb / peak, 0.0, 1.0);
  float alpha = clamp(peak * 0.74, 0.0, 0.62);
  fragColor = vec4(rgb * alpha, alpha);
}`;

export const BG_VERT = `#version 300 es
in vec2 pos;
out vec2 uv;
void main() {
  gl_Position = vec4(pos, 0.0, 1.0);
  uv = pos;
}`;

export const STAR_BAKE_FRAG = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float starLayer360Static(float azNorm, float el, float cols, float threshold, float coreK, float sparkleWeight, float phaseShift) {
  float uCell = azNorm * cols;
  float vCell = el * (cols / 6.2831853) * 1.15;
  vec2 grid = vec2(uCell, vCell);
  vec2 gv = fract(grid) - 0.5;
  vec2 id = vec2(mod(floor(uCell), cols), floor(vCell));
  float rnd = hash21(id + phaseShift);
  if (rnd < threshold) return 0.0;
  vec2 rVec = vec2(hash21(id + vec2(13.7, 29.1) + phaseShift), hash21(id + vec2(71.3, 19.7) + phaseShift));
  vec2 offs = (rVec - 0.5) * 0.34;
  vec2 fp = gv - offs;
  float d2 = dot(fp, fp);
  if (d2 >= 0.1156) return 0.0;
  float dist = sqrt(d2);
  float cellWin = smoothstep(0.34, 0.08, dist);
  if (cellWin <= 0.001) return 0.0;
  float core = exp(-d2 * coreK);
  float halo = exp(-d2 * 28.0) * 0.24;
  float crossRays = sparkleWeight > 0.01
    ? (exp(-abs(fp.x) * 82.0 - abs(fp.y) * 20.0) + exp(-abs(fp.y) * 82.0 - abs(fp.x) * 20.0)) * (sparkleWeight * 0.48)
    : 0.0;
  float starVal = (core + halo + crossRays) * cellWin;
  return starVal * (0.65 + 0.50 * rVec.x);
}

void main() {
  float azNorm = uv.x * 0.5 + 0.5;
  float el = mix(-0.25, 1.5707963, uv.y * 0.5 + 0.5);
  float s1 = starLayer360Static(azNorm, el, 96.0, 0.88, 165.0, 0.0, 0.0) * 0.58;
  float s2 = starLayer360Static(azNorm, el, 48.0, 0.87, 110.0, 0.0, 19.3) * 0.76;
  float s3 = starLayer360Static(azNorm, el, 24.0, 0.88, 110.0, 1.0, 47.9) * 0.86;
  fragColor = vec4(clamp(vec3(s1, s2, s3) * 0.5, 0.0, 1.0), 1.0);
}`;

export const BG_FRAG = `#version 300 es
precision highp float;
in vec2 uv;
uniform float uTime;
uniform float uAspect;
uniform float uFocal;
uniform mat3 uViewMat;
uniform vec2 uAim;
uniform float uSettle;
uniform float uSkyFade;
uniform sampler2D uStarTex;
out vec4 fragColor;

void main() {
  vec3 col = vec3(0.0);

  // Intro V-valley sill that dissolves smoothly as the camera orbits around 360 degrees
  float sillScale = clamp((uAspect - 0.45) / 1.15, 0.28, 1.0) * uSkyFade;
  float ax = abs(uv.x);
  float asym = uv.x < 0.0 ? 1.06 : 0.94;
  float vWall = (0.04 + (ax * 0.44 + ax * ax * 0.44) * asym) * sillScale;
  float sillEdgeBase = mix(-0.45, vWall - 0.06, uSkyFade);
  if (uv.y < sillEdgeBase - 0.16) {
    fragColor = vec4(vec3(0.010, 0.012, 0.010) * (uSkyFade * 0.85), 1.0);
    return;
  }

  vec2 ndc = uv - uAim * vec2(mix(0.032, 0.018, uSettle), mix(0.020, 0.014, uSettle));
  vec3 rayView = normalize(vec3((ndc.x * uAspect) / max(0.2, uFocal), ndc.y / max(0.2, uFocal), 1.0));
  vec3 rayWorld = normalize(vec3(
    dot(uViewMat[0], rayView),
    dot(uViewMat[1], rayView),
    dot(uViewMat[2], rayView)
  ));
  if (uSkyFade < 0.001 && rayWorld.y <= -0.219) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float az = atan(rayWorld.x, rayWorld.z);
  float el = asin(clamp(rayWorld.y, -1.0, 1.0));
  float azNorm = az / 6.2831853 + 0.5;

  float sillEdge = -0.45;
  if (uSkyFade >= 0.001) {
    sillEdge = mix(-0.45, vWall - 0.06 + 0.015 * sin(az * 6.0), uSkyFade);
    float sillMask = (1.0 - smoothstep(sillEdge - 0.14, sillEdge + 0.04, uv.y)) * uSkyFade;
    col = mix(col, vec3(0.010, 0.012, 0.010), sillMask * 0.85);
  }

  // 360-degree seamless twilight aurora ribbons & cached spherical starfield with per-layer twinkle
  float skyMask = smoothstep(sillEdge - 0.04, sillEdge + 0.14, uv.y) * smoothstep(-0.22, 0.04, el);
  if (skyMask > 0.004) {
    float curveP = 0.24 + 0.08 * sin(az * 2.0 + 0.4 + uTime * 0.05)
      + 0.045 * cos(az * 4.0 - uTime * 0.07)
      + 0.025 * sin(az * 7.0 + uTime * 0.04);
    float dyP = el - curveP;

    float curveB = 0.30 + 0.075 * cos(az * 2.0 - 0.8 - uTime * 0.04)
      + 0.04 * sin(az * 3.0 + uTime * 0.06)
      + 0.02 * cos(az * 6.0 - uTime * 0.05);
    float dyB = el - curveB;

    float curtainP = dyP >= 0.0 ? exp(-dyP * 7.2) : exp(dyP * 16.0);
    if (dyP > -0.02) {
      curtainP += exp(-max(0.0, dyP - 0.04) * 3.8) * 0.25 * smoothstep(-0.02, 0.04, dyP);
    }
    float curtainB = dyB >= 0.0 ? exp(-dyB * 6.6) : exp(dyB * 14.5);
    if (dyB > -0.02) {
      curtainB += exp(-max(0.0, dyB - 0.04) * 3.6) * 0.24 * smoothstep(-0.02, 0.04, dyB);
    }

    float shimmerP = 0.68 + 0.32 * (0.6 * (0.5 + 0.5 * sin(az * 12.0 - dyP * 4.0 + uTime * 0.14)) + 0.4 * (0.5 + 0.5 * cos(az * 19.0 + uTime * 0.10)));
    float shimmerB = 0.66 + 0.34 * (0.6 * (0.5 + 0.5 * cos(az * 11.0 + dyB * 4.0 - uTime * 0.12)) + 0.4 * (0.5 + 0.5 * sin(az * 17.0 + uTime * 0.09)));

    float topFade = 1.0 - smoothstep(0.95, 1.35, el);
    vec3 pinkCol = mix(vec3(1.0, 0.48, 0.76), vec3(0.88, 0.58, 0.92), clamp(dyP * 3.8 + 0.25, 0.0, 1.0));
    vec3 blueCol = mix(vec3(0.46, 0.80, 1.0), vec3(0.68, 0.72, 1.0), clamp(dyB * 3.4 + 0.25, 0.0, 1.0));
    col += pinkCol * (curtainP * shimmerP * topFade * skyMask) * 0.165;
    col += blueCol * (curtainB * shimmerB * topFade * skyMask) * 0.145;

    vec2 starUv = vec2(azNorm, clamp((el + 0.25) / 1.8207963, 0.0, 1.0));
    vec3 st = texture(uStarTex, starUv).rgb * 2.0;
    float tw1 = 0.56 + 0.44 * sin(uTime * 1.55 + az * 13.0 + el * 19.0);
    float tw2 = 0.56 + 0.44 * sin(uTime * 2.05 - az * 9.0 + el * 15.0);
    float tw3 = 0.54 + 0.46 * sin(uTime * 2.45 + az * 7.0 - el * 11.0);
    vec3 starCol = vec3(1.0, 0.97, 1.0) * (st.r * tw1 + st.b * tw3) + vec3(1.0, 0.84, 0.93) * (st.g * tw2);
    col += starCol * skyMask;
  }

  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (grain - 0.5) * 0.006 * step(0.01, col.r + col.g + col.b);
  fragColor = vec4(col, 1.0);
}`;

export const SAKURA_VERT = `#version 300 es
precision highp float;
in vec4 aPetalUV;   // x: u (0..1), y: v (-1..1), z: ringNorm, w: petalAz
in vec4 aPetalDim;  // x: len, y: maxW, z: seed, w: ringIndex

uniform vec3 uCamPos;
uniform mat3 uViewMat;
uniform vec4 uLens;
uniform vec4 uAction;      // x: time, y: bloom, z: diveMix, w: mouseActive
uniform vec2 uState;       // x: settle, y: aspect
uniform vec2 uAim;

out vec2 vUv;
out vec2 vNdc;
out float vDist;
out float vSide;
out float vRing;
out float vBloom;
out vec3 vNormal;
out vec3 vWorldPos;

float lotusWidthClosed(float u) {
  float t = clamp(u, 0.0, 1.0);
  if (t <= 0.0001 || t >= 0.9999) return 0.0;
  return sin(pow(t, 0.60) * 3.14159265) * (1.0 - 0.10 * t * t);
}

float lotusWidthOpen(float u) {
  float t = clamp(u, 0.0, 1.0);
  if (t >= 0.9999) return 0.0;
  float baseJoin = 0.62 * pow(max(0.0, 1.0 - t), 1.75);
  return (baseJoin + sin(pow(max(0.0001, t), 0.68) * 3.14159265)) * (1.0 - 0.10 * t * t);
}

vec3 evalSakuraPoint(float u, float v, float ringNorm, float petalAz, float len, float maxW, float rb, float t, float settle) {
  float uSafe = max(0.0001, u);
  float wClosed = lotusWidthClosed(u);
  float wOpen = lotusWidthOpen(u);
  float wEnv = mix(wClosed, wOpen, rb);
  float breath = sin(t * 0.85 + petalAz * 2.0 + u) * mix(0.008, 0.020, rb);

  // 1. Fully closed, sealed teardrop lotus bud (rb = 0)
  float budH = 3.66 - 0.22 * ringNorm;
  float yClosed = pow(uSafe, 0.96) * budH;
  float shellR = mix(1.48, 0.94, ringNorm);
  float baseC = mix(0.05, 0.015, ringNorm) * (1.0 - u) * (1.0 - u);
  float rClosed = baseC + shellR * wClosed * (1.0 - 0.08 * u) + 0.015 * (1.0 - ringNorm) * (1.0 - u);

  // 2. Fully open lush overlapping lotus bowl (rb = 1)
  float dive = uAction.z;
  float openTilt = mix(1.24, 0.76, ringNorm) + breath + dive * 0.04 * (1.0 - ringNorm * 0.3);
  float along = u * len * (1.0 - 0.08 * rb);
  float baseO = mix(0.48, 0.36, ringNorm);
  float baseYO = mix(0.18, 0.38, ringNorm);
  float bellyArc = sin(u * 3.14159265) * mix(0.34, 0.18, ringNorm);
  float tipLift = pow(uSafe, 2.1) * mix(0.42, 0.30, ringNorm);
  float spoon = mix(0.11, 0.065, ringNorm) * wOpen * (1.0 - v * v);
  float nRadO = cos(openTilt);
  float nYO = -sin(openTilt);
  float rOpen = baseO + sin(openTilt) * along + nRadO * (bellyArc + spoon);
  float yOpen = baseYO + cos(openTilt) * along + nYO * (bellyArc + spoon) + tipLift;

  float peel = sin(rb * 3.14159265) * (0.16 * (1.0 - ringNorm)) * sin(u * 3.14159265);
  float radial = mix(rClosed, rOpen, rb) + peel + breath * u * 0.42;
  float height = mix(yClosed, yOpen, rb);

  float effTilt = mix(0.12 + 0.14 * (1.0 - ringNorm), openTilt, rb);
  float nRad = cos(effTilt);
  float nY = -sin(effTilt);
  float petalPillow = mix(0.022, 0.016, ringNorm) * wEnv * (1.0 - v * v) * (1.0 - rb * 0.65);
  float shingle = v * wEnv * (0.078 + 0.018 * rb);

  float rEff = radial + nRad * (petalPillow + shingle);
  float yEff = height + nY * (petalPillow + shingle);

  float halfW = wEnv * (maxW * 0.5) * (1.22 + 0.16 * rb);
  float wrapR = max(rEff, 0.04);
  float arcAng = clamp((v * halfW) / wrapR, -0.76, 0.76) * (1.0 - rb);
  float tangOpen = v * halfW * rb;

  float ang = petalAz + arcAng;
  float ca = cos(ang);
  float sa = sin(ang);
  float rx = rEff * ca - tangOpen * sa;
  float rz = rEff * sa + tangOpen * ca;

  float bloomLift = smoothstep(0.0, 1.0, uAction.y) * 2.10;
  float scaleL = 1.0 + rb * 0.40 + settle * 0.08;
  vec3 anchor = vec3(0.0, 0.42 + bloomLift, 8.5);
  return anchor + vec3(rx, yEff + settle * 0.04 * u, rz) * scaleL;
}

void main() {
  float u = aPetalUV.x;
  float v = aPetalUV.y;
  float ringNorm = aPetalUV.z;
  float petalAz = aPetalUV.w;
  float len = aPetalDim.x;
  float maxW = aPetalDim.y;
  float rb = smoothstep(ringNorm * 0.18, ringNorm * 0.18 + 0.78, uAction.y);
  float t = uAction.x;
  float settle = uState.x;

  vec3 wPos = evalSakuraPoint(u, v, ringNorm, petalAz, len, maxW, rb, t, settle);

  float uN = clamp(u, 0.04, 0.96);
  float vN = clamp(v, -0.90, 0.90);
  vec3 p0 = (abs(u - uN) + abs(v - vN)) < 0.0001
    ? wPos
    : evalSakuraPoint(uN, vN, ringNorm, petalAz, len, maxW, rb, t, settle);
  vec3 pU1 = evalSakuraPoint(uN + 0.025, vN, ringNorm, petalAz, len, maxW, rb, t, settle);
  vec3 pV1 = evalSakuraPoint(uN, vN + 0.030, ringNorm, petalAz, len, maxW, rb, t, settle);
  vec3 rawN = cross(pU1 - p0, pV1 - p0);
  vec3 nrm = rawN / max(length(rawN), 0.0001);

  vec3 view = uViewMat * (wPos - uCamPos);
  float dep = max(0.35, view.z);

  vec2 p = vec2((view.x * uLens.x) / uLens.y, view.y * uLens.x);
  p.x += uAim.x * dep * mix(0.032, 0.018, settle);
  p.y += uAim.y * dep * mix(0.020, 0.014, settle);

  float zn = ((dep - 0.35) / 78.0) * 2.0 - 1.0;
  gl_Position = vec4(p, zn * dep, dep);

  vUv = vec2(u, v);
  vNdc = p / max(0.1, dep);
  vDist = clamp(u, 0.0, 1.0);
  vSide = v * lotusWidthClosed(u);
  vRing = ringNorm;
  vBloom = rb;
  vNormal = nrm;
  vWorldPos = wPos;
}`;

export const SAKURA_FRAG = `#version 300 es
precision highp float;
uniform vec3 uCamPos;
uniform vec4 uAction;
uniform vec2 uState;
uniform vec2 uAim;

in vec2 vUv;
in vec2 vNdc;
in float vDist;
in float vSide;
in float vRing;
in float vBloom;
in vec3 vNormal;
in vec3 vWorldPos;
out vec4 fragColor;

void main() {
  float settle = uState.x;
  float u = vUv.x;
  float v = vUv.y;
  float d = vDist;

  vec3 throat = vec3(0.96, 0.44, 0.58);
  vec3 mid = vec3(0.99, 0.64, 0.75);
  vec3 edge = vec3(1.00, 0.80, 0.86);

  vec3 col = mix(throat, mid, smoothstep(0.05, 0.48, d));
  col = mix(col, edge, smoothstep(0.68, 1.0, d) * 0.72);
  col = mix(col, mix(col * 1.05, edge, 0.16), vRing * 0.30);

  float veinWave = 0.5 + 0.5 * cos(v * 22.0);
  float veinMask = smoothstep(0.14, 0.38, d) * (1.0 - smoothstep(0.76, 0.98, d)) * (1.0 - settle * 0.25);
  col *= 1.0 - veinWave * veinMask * 0.05;

  float ao = 0.65 + 0.35 * smoothstep(-0.35, 0.18, vSide);
  col = mix(col * vec3(0.80, 0.46, 0.58), col, ao);

  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 viewDir = normalize(uCamPos - vWorldPos);
  vec3 introLight = normalize(vec3(-0.32, 0.72, -0.62));
  vec3 openLight = normalize(viewDir * 0.42 + vec3(0.0, 0.90, 0.0));
  vec3 lightDir = normalize(mix(introLight, openLight, vBloom * 0.72));
  float diff = max(dot(n, lightDir), 0.0);
  float wrap = 0.5 + 0.5 * dot(n, lightDir);
  float shadeT = clamp(wrap * 0.70 + diff * 0.38, 0.0, 1.0);
  float bounce = max(dot(n, normalize(vec3(0.25, -0.55, -0.45))), 0.0);
  vec3 lightTint = mix(vec3(0.76, 0.49, 0.59), vec3(1.08, 0.91, 0.96), shadeT);
  lightTint += vec3(0.14, 0.08, 0.10) * bounce;
  lightTint = mix(lightTint, vec3(0.97, 0.81, 0.87), settle * 0.10);
  col *= lightTint;

  vec3 halfVec = normalize(lightDir + viewDir);
  float sss = pow(clamp(dot(-viewDir, lightDir) * 0.5 + 0.5, 0.0001, 1.0), 1.5) * (0.35 + 0.65 * d);
  float rim = pow(clamp(1.0 - max(dot(n, viewDir), 0.0), 0.0001, 1.0), 2.2);
  float spec = pow(max(dot(n, halfVec), 0.0001), 16.0) * (1.0 - settle * 0.8);
  col += vec3(1.00, 0.46, 0.64) * exp(-d * 1.85) * (0.22 + 0.18 * vBloom);
  col += vec3(1.00, 0.56, 0.72) * sss * (0.18 + 0.15 * vBloom);
  col += vec3(1.00, 0.86, 0.90) * spec * 0.18;

  float rimEdge = max(smoothstep(0.76, 0.99, abs(v)), smoothstep(0.80, 0.995, u)) * (1.0 - settle * 0.06);
  col = mix(col, vec3(1.00, 0.77, 0.86), clamp(rimEdge * 0.42 + rim * 0.34 * (1.0 - settle * 0.12), 0.0, 0.54));
  col += vec3(1.00, 0.56, 0.72) * (pow(rim, 2.0) * (0.24 + 0.16 * vBloom) + rimEdge * (0.16 + 0.12 * vBloom));
  float closedMask = 1.0 - smoothstep(0.0, 0.45, vBloom);
  col += vec3(1.00, 0.56, 0.76) * (pow(rim, 1.8) * 0.22 + rimEdge * 0.10) * closedMask;

  vec2 hDiff = vNdc - uAim;
  hDiff.x *= uState.y;
  float hoverClos = exp(-dot(hDiff, hDiff) * 7.5) * uAction.w * (1.0 - settle * 0.72);
  col *= 1.0 + hoverClos * 0.14;
  col += vec3(1.00, 0.66, 0.78) * hoverClos * (0.10 + 0.06 * vBloom + 0.04 * d);

  // Soft rolloff preserving shadow-to-rim dynamic range -> clamp BEFORE chroma ceilings (never flat/white/purple)
  col = col / (vec3(1.0) + col * 0.42);
  col = clamp(col * 1.22, 0.0, 1.0);
  col.g = min(col.g, col.r * 0.785);
  col.b = min(col.b, min(col.r * 0.87, col.g + 0.098));

  float veilSoft = smoothstep(0.35, 1.0, settle);
  col *= mix(1.0, 0.98, veilSoft);
  fragColor = vec4(col, 1.0);
}`;

export const STAMEN_VERT = `#version 300 es
precision highp float;
in vec4 aPart;  // x: u (0..1), y: v (-1..1 or az), z: kind (0=dome, 1=fil, 2=calyx/stem, 3=sepal), w: ringOrSeed
in vec4 aGeom;  // kind 0/2: base,r,h | kind 1: az,baseR,spanR,tipH | kind 3: az,len,maxW,0

uniform vec3 uCamPos;
uniform mat3 uViewMat;
uniform vec4 uLens;
uniform vec4 uAction;  // x: time, y: bloom, z: diveMix, w: mouseActive
uniform vec2 uState;   // x: settle, y: aspect
uniform vec2 uAim;

out vec4 vMeta;    // x: u, y: v, z: kind, w: reveal
out vec2 vNdc;
out float vRing;
out vec3 vNormal;
out vec3 vWorldPos;

vec3 evalFilCenter(float u, float az, float baseR, float spanR, float tipH, float rNorm, float t, float bloomOpen) {
  float sway = sin(t * 1.15 + az * 3.0 + rNorm * 2.1) * (0.04 * u * u);
  float rr = (baseR + pow(max(0.0001, u), 0.86) * spanR + 0.06 * sin(u * 3.14159265)) * mix(0.26, 1.0, bloomOpen);
  float yy = 0.56 + (sin(u * 2.05) * tipH + u * (0.30 - 0.16 * rNorm)) * mix(0.30, 1.0, bloomOpen);
  float ca = cos(az + sway);
  float sa = sin(az + sway);
  return vec3(ca * rr, yy, sa * rr);
}

vec2 evalCalyxProfile(float u, float chaliceR, float stemLen) {
  float rr;
  float yy;
  if (u < 0.45) {
    float s = u / 0.45;
    rr = mix(chaliceR, 0.32, smoothstep(0.0, 1.0, pow(s, 0.72)));
    yy = mix(0.14, -0.32, smoothstep(0.0, 1.0, s));
  } else {
    float s = (u - 0.45) / 0.55;
    rr = mix(0.32, 0.14, pow(s, 0.55));
    yy = mix(-0.32, -0.32 - stemLen, s);
  }
  return vec2(rr, yy);
}

void main() {
  float u = aPart.x;
  float v = aPart.y;
  float kind = aPart.z;
  float rNorm = aPart.w;

  float t = uAction.x;
  float bloom = uAction.y;
  float settle = uState.x;

  float reveal = kind < 1.5
    ? smoothstep(0.18, 0.82, bloom)
    : smoothstep(0.08, 0.65, bloom);
  if (reveal < 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vMeta = vec4(u, v, kind, 0.0);
    vNdc = vec2(0.0);
    vRing = rNorm;
    vNormal = vec3(0.0, 1.0, 0.0);
    vWorldPos = vec3(0.0);
    return;
  }

  float bloomScale = smoothstep(0.0, 0.92, bloom);
  float bloomLift = smoothstep(0.0, 1.0, bloom) * 2.10;
  float scaleL = 1.0 + bloomScale * 0.40 + settle * 0.08;
  vec3 anchor = vec3(0.0, 0.42 + bloomLift, 8.5);
  vec3 wPos;
  vec3 nrm = vec3(0.0, 1.0, 0.0);

  if (kind < 0.5) {
    float domeScale = mix(0.35, 1.0, reveal);
    float rr = (u < 0.68
      ? sin((u / 0.68) * 1.5707963)
      : mix(1.0, 0.44, (u - 0.68) / 0.32)) * aGeom.z * domeScale;
    float yy = aGeom.y + mix(aGeom.w, -0.08, pow(max(0.0001, u), 1.45)) * domeScale + 0.010 * sin(t * 0.9 + u * 3.0);
    wPos = anchor + vec3(cos(v) * rr, yy, sin(v) * rr) * scaleL;

    if (u > 0.03) {
      float u1 = min(1.0, u + 0.02);
      float rr1 = (u1 < 0.68
        ? sin((u1 / 0.68) * 1.5707963)
        : mix(1.0, 0.44, (u1 - 0.68) / 0.32)) * aGeom.z * domeScale;
      float yy1 = aGeom.y + mix(aGeom.w, -0.08, pow(max(0.0001, u1), 1.45)) * domeScale;
      float dR = rr1 - rr;
      float dY = yy1 - yy;
      vec3 slopeN = normalize(vec3(cos(v) * (-dY), dR, sin(v) * (-dY)));
      nrm = normalize(mix(vec3(0.0, 1.0, 0.0), slopeN, smoothstep(0.03, 0.14, u)));
    }
  } else if (kind < 1.5) {
    float az = aGeom.x;
    float baseR = aGeom.y;
    float spanR = aGeom.z;
    float tipH = aGeom.w;
    float bloomOpen = smoothstep(0.28, 0.94, bloom);

    vec3 c0 = anchor + evalFilCenter(u, az, baseR, spanR, tipH, rNorm, t, bloomOpen) * scaleL;
    float uNext = u > 0.96 ? u - 0.025 : u + 0.025;
    vec3 cOther = anchor + evalFilCenter(uNext, az, baseR, spanR, tipH, rNorm, t, bloomOpen) * scaleL;
    vec3 tang = normalize(u > 0.96 ? (c0 - cOther) : (cOther - c0));
    vec3 toCam = normalize(uCamPos - c0);
    vec3 rawSide = cross(tang, toCam);
    vec3 sideAxis = length(rawSide) > 0.001 ? normalize(rawSide) : vec3(-sin(az), 0.0, cos(az));

    float stalkW = mix(0.021, 0.014, clamp(u / 0.72, 0.0, 1.0));
    float antherT = clamp((u - 0.72) / 0.28, 0.0, 1.0);
    float antherW = 0.052 * pow(sin(antherT * 3.14159265), 0.68);
    float halfW = (u < 0.72 ? stalkW : max(stalkW * (1.0 - antherT), antherW)) * mix(0.4, 1.0, bloomOpen);
    wPos = c0 + sideAxis * (v * halfW * scaleL);
    nrm = normalize(sideAxis * v + toCam * sqrt(max(0.05, 1.0 - v * v)));
  } else if (kind < 2.5) {
    vec2 p0 = evalCalyxProfile(u, aGeom.y, aGeom.z);
    float u1 = min(1.0, u + 0.025);
    vec2 p1 = evalCalyxProfile(u1, aGeom.y, aGeom.z);
    float stemSway = sin(t * 0.75 + u * 2.4) * (0.04 * u * u);
    vec3 localPos = vec3(cos(v) * p0.x + stemSway, p0.y * mix(0.45, 1.0, reveal), sin(v) * p0.x);
    wPos = anchor + localPos * scaleL;
    float dR = p1.x - p0.x;
    float dY = (p1.y - p0.y) * mix(0.45, 1.0, reveal);
    nrm = normalize(vec3(cos(v) * dY, -dR, sin(v) * dY));
  } else {
    float az = aGeom.x;
    float sLen = aGeom.y;
    float sMaxW = aGeom.z;
    float sepTilt = 1.48 + sin(t * 0.8 + az * 2.0) * 0.012;
    float sAlong = u * sLen * mix(0.45, 1.0, reveal);
    float cup = sin(u * 3.14159265) * 0.10;
    float rr = 0.48 + sin(sepTilt) * sAlong + cos(sepTilt) * cup;
    float yy = 0.10 + cos(sepTilt) * sAlong - sin(sepTilt) * cup + pow(max(0.0001, u), 2.0) * 0.06 - settle * 0.08;
    float wEnv = sin(pow(clamp(u, 0.001, 0.999), 0.70) * 3.14159265) * 0.5 * sMaxW;
    float ca = cos(az);
    float sa = sin(az);
    vec3 localPos = vec3(rr * ca - v * wEnv * sa, yy, rr * sa + v * wEnv * ca);
    wPos = anchor + localPos * scaleL;
    nrm = normalize(vec3(cos(sepTilt) * ca, sin(sepTilt) * 0.85, cos(sepTilt) * sa));
  }

  vec3 view = uViewMat * (wPos - uCamPos);
  float dep = max(0.35, view.z);
  vec2 p = vec2((view.x * uLens.x) / uLens.y, view.y * uLens.x);
  p.x += uAim.x * dep * mix(0.032, 0.018, settle);
  p.y += uAim.y * dep * mix(0.020, 0.014, settle);

  float zn = ((dep - 0.35) / 78.0) * 2.0 - 1.0;
  gl_Position = vec4(p, zn * dep, dep);

  vMeta = vec4(u, v, kind, reveal);
  vNdc = p / max(0.1, dep);
  vRing = rNorm;
  vNormal = nrm;
  vWorldPos = wPos;
}`;

export const STAMEN_FRAG = `#version 300 es
precision highp float;
uniform vec3 uCamPos;
uniform vec4 uAction;
uniform vec2 uState;
uniform vec2 uAim;

in vec4 vMeta;
in vec2 vNdc;
in float vRing;
in vec3 vNormal;
in vec3 vWorldPos;
out vec4 fragColor;

void main() {
  float settle = uState.x;
  float reveal = vMeta.w;
  if (reveal < 0.004) discard;
  float u = vMeta.x;
  float v = vMeta.y;
  float kind = vMeta.z;

  vec2 hDiff = vNdc - uAim;
  hDiff.x *= uState.y;
  float hoverGlow = exp(-dot(hDiff, hDiff) * 7.5) * uAction.w * (1.0 - settle * 0.55);

  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 viewDir = normalize(uCamPos - vWorldPos);
  vec3 lightDir = normalize(vec3(-0.32, 0.78, -0.52));
  float diff = max(dot(n, lightDir), 0.0);
  float wrap = 0.5 + 0.5 * dot(n, lightDir);
  float bounce = max(dot(n, normalize(vec3(0.25, -0.55, -0.45))), 0.0);
  float rim = pow(clamp(1.0 - max(dot(n, viewDir), 0.0), 0.0001, 1.0), 2.2);

  vec3 col;

  if (kind < 0.5) {
    float centerFade = exp(-u * u * 2.2);
    float podPattern = 0.5 + 0.5 * cos(u * 28.0) * cos(v * 14.0 + u * 6.0);
    float seedPit = smoothstep(0.68, 0.96, podPattern) * smoothstep(0.06, 0.72, u) * (1.0 - smoothstep(0.75, 0.96, u));

    vec3 crownCol = vec3(1.0, 0.82, 0.34);
    vec3 midCol = vec3(0.98, 0.64, 0.36);
    vec3 rimCol = vec3(0.94, 0.52, 0.62);
    col = mix(midCol, crownCol, centerFade);
    col = mix(col, rimCol, smoothstep(0.55, 1.0, u));
    col = mix(col, vec3(0.80, 0.46, 0.30), seedPit * 0.22 * (1.0 - settle * 0.45));
    col *= mix(0.76, 1.12, clamp(wrap * 0.65 + diff * 0.35, 0.0, 1.0));
    col += vec3(0.26, 0.14, 0.12) * bounce;
    col += vec3(1.0, 0.78, 0.24) * (0.22 + 0.20 * centerFade);
    col += vec3(1.0, 0.72, 0.22) * rim * 0.36;
  } else if (kind < 1.5) {
    float cyl = sqrt(max(0.05, 1.0 - v * v));
    float isAnther = smoothstep(0.66, 0.82, u);
    vec3 stalkCol = mix(vec3(0.94, 0.54, 0.64), vec3(0.98, 0.72, 0.56), smoothstep(0.0, 0.68, u));
    float antherCore = 1.0 - abs(v) * 0.72;
    vec3 antherCol = mix(vec3(1.0, 0.72, 0.22), vec3(1.0, 0.92, 0.48), antherCore * smoothstep(0.70, 0.92, u));
    col = mix(stalkCol, antherCol, isAnther);
    col *= (0.82 + 0.26 * cyl) * (0.92 + 0.16 * (1.0 - vRing * 0.5));
    col += vec3(1.0, 0.78, 0.26) * isAnther * (0.34 + 0.28 * cyl);
    col += vec3(1.0, 0.68, 0.48) * smoothstep(0.35, 0.75, u) * 0.12;
  } else if (kind < 2.5) {
    vec3 cupRim = vec3(0.74, 0.44, 0.56);
    vec3 jadeMid = vec3(0.24, 0.48, 0.32);
    vec3 stemDeep = vec3(0.14, 0.32, 0.20);
    col = mix(cupRim, jadeMid, smoothstep(0.0, 0.24, u));
    col = mix(col, stemDeep, smoothstep(0.45, 0.98, u));
    col *= mix(0.62, 1.08, clamp(wrap * 0.68 + diff * 0.32, 0.0, 1.0));
    col += vec3(0.32, 0.16, 0.24) * bounce;
    col += vec3(0.55, 0.84, 0.68) * rim * 0.22;
  } else {
    vec3 sepBase = vec3(0.22, 0.46, 0.30);
    vec3 sepTip = vec3(0.78, 0.46, 0.62);
    col = mix(sepBase, sepTip, smoothstep(0.35, 0.95, u));
    col *= mix(0.64, 1.08, clamp(wrap * 0.68 + diff * 0.32, 0.0, 1.0));
    col += vec3(0.26, 0.14, 0.20) * bounce;
    col += vec3(0.92, 0.72, 0.84) * rim * 0.18;
  }

  col += vec3(1.0, 0.82, 0.42) * hoverGlow * 0.16;
  col = (col / (vec3(1.0) + col * 0.22)) * 1.10;
  col *= mix(1.0, 0.94, smoothstep(0.35, 1.0, settle));
  col = clamp(col, 0.0, 1.0);
  fragColor = vec4(col * reveal, reveal);
}`;

export const GLOW_VERT = `#version 300 es
precision highp float;
in vec2 aQuad;
uniform vec3 uCamPos;
uniform mat3 uViewMat;
uniform vec4 uLens;
uniform vec2 uAim;
uniform float uSettle;
uniform vec4 uGlowCenter; // xyz: world center, w: world radius

out vec2 vQuad;

void main() {
  vec3 view = uViewMat * (uGlowCenter.xyz - uCamPos);
  view.xy += aQuad * uGlowCenter.w;
  float dep = max(0.35, view.z);
  vec2 p = vec2((view.x * uLens.x) / uLens.y, view.y * uLens.x);
  p.x += uAim.x * dep * mix(0.032, 0.018, uSettle);
  p.y += uAim.y * dep * mix(0.020, 0.014, uSettle);
  float zn = ((dep - 0.35) / 78.0) * 2.0 - 1.0;
  gl_Position = vec4(p, zn * dep, dep);
  vQuad = aQuad;
}`;

export const GLOW_FRAG = `#version 300 es
precision highp float;
uniform vec4 uGlowColorA; // rgb: inner col, a: opacity
uniform vec4 uGlowColorB; // rgb: outer col, a: sharpness
uniform vec2 uGlowRay;    // x: volumetric sanctuary ray mix (0..1), y: time

in vec2 vQuad;
out vec4 fragColor;

void main() {
  float r2 = dot(vQuad, vQuad);
  if (r2 >= 1.0) discard;
  float edgeFade = smoothstep(0.98, 0.10, r2);
  float inner = exp(-r2 * uGlowColorB.a);
  float outer = exp(-r2 * 3.4);
  vec3 col = mix(uGlowColorB.rgb, uGlowColorA.rgb, clamp(inner * 1.15, 0.0, 1.0));
  float a = (outer * 0.52 + inner * 0.48) * edgeFade * uGlowColorA.a;

  // Delicate rotating volumetric moonlight sanctuary rays behind the lotus
  if (uGlowRay.x > 0.002 && r2 > 0.008) {
    float ang = atan(vQuad.y, vQuad.x);
    float r = sqrt(r2);
    float raysA = pow(0.5 + 0.5 * cos(ang * 6.0 - uGlowRay.y * 0.14), 2.6);
    float raysB = pow(0.5 + 0.5 * cos(ang * 10.0 + uGlowRay.y * 0.10 + 1.1), 3.4);
    float rayEnv = smoothstep(0.08, 0.34, r) * smoothstep(0.96, 0.22, r) * exp(-r2 * 1.85);
    float rayVal = (raysA * 0.65 + raysB * 0.35) * rayEnv * uGlowRay.x;
    vec3 rayTint = mix(vec3(1.0, 0.88, 0.96), vec3(0.76, 0.84, 1.0), 0.36 + 0.36 * sin(ang * 2.0 + uGlowRay.y * 0.18));
    col += rayTint * rayVal * 0.62;
    a = min(1.0, a + rayVal * 0.26 * uGlowColorA.a);
  }

  col = min(col, vec3(1.0));
  fragColor = vec4(col * a, a);
}`;

export const WIND_SIM_VERT = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aWindState; // xy: dispIso, zw: velIso

uniform highp sampler2D uParticleTex;
uniform vec3 uCamPos;
uniform mat3 uViewMat;
uniform vec4 uLens;      // focal, aspect, heightPx, maxPointSize
uniform vec2 uAim;
uniform vec4 uSimTime;   // x: tClock, y: dt, z: windAllowed (0/1), w: hardReset (0/1)
uniform vec4 uCursorSeg; // prevHeadX, prevHeadY, headX, headY (NDC)
uniform vec4 uCursorVel; // x: vxIso, y: vyIso, z: speedNorm, w: activeFlag

out vec4 vNextState;

void main() {
  if (uSimTime.w > 0.5) {
    vNextState = vec4(0.0);
    return;
  }

  int pid = gl_VertexID;
  int pRow = pid >> 8;
  int pCol = (pid & 255) * 3;
  vec4 aBase = texelFetch(uParticleTex, ivec2(pCol, pRow), 0);
  vec4 aStyle = texelFetch(uParticleTex, ivec2(pCol + 1, pRow), 0);

  if (aStyle.w > 0.5 || aBase.w <= 0.001) {
    vNextState = vec4(0.0);
    return;
  }

  vec2 disp = aWindState.xy;
  vec2 vel = aWindState.zw;
  float dt = uSimTime.y;
  float t = uSimTime.x;

  if (uSimTime.z < 0.5) {
    float damp = exp(-dt * 5.0);
    disp *= damp;
    vel *= damp;
    if (dot(disp, disp) + dot(vel, vel) < 1e-6) {
      disp = vec2(0.0);
      vel = vec2(0.0);
    }
    vNextState = vec4(disp, vel);
    return;
  }

  float tile = aStyle.x;
  float seed = aStyle.y;
  float ang = seed * 53.0;
  float blossom = step(15.9, tile);
  float dust = step(31.9, tile);
  float bug = step(32.9, tile);
  float light = max(blossom, dust);

  float x = aBase.x;
  float y = aBase.y;
  float z = aBase.z;
  float gust = sin(t * 1.05 - z * 0.26 + x * 0.30) + 0.36 * sin(t * 0.62 + x * 0.52 + z * 0.18);
  float flex = mix(0.065, 0.145, blossom) * (0.76 + 0.32 * seed);
  x += gust * flex + 0.02 * sin(t * 1.65 + ang);
  y += flex * (0.26 * cos(t * 1.05 - z * 0.26 + x * 0.30) - 0.15 * gust * gust);
  if (dust > 0.5 && bug < 0.5) {
    y += sin(t * 0.24 + ang) * 0.65;
    x += cos(t * 0.15 + ang) * 0.48;
  }
  if (bug > 0.5) {
    x += 0.45 * sin(t * (0.55 + 0.22 * seed) + ang) + 0.14 * cos(t * 1.12 + ang);
    y += 0.22 * sin(t * 0.88 + ang * 1.25);
    z += 0.35 * cos(t * 0.48 + ang * 1.55);
  }

  vec3 view = uViewMat * (vec3(x, y, z) - uCamPos);
  float dep = view.z;
  float depthWind = (1.0 - smoothstep(7.5, 31.0, dep)) * step(0.55, dep);

  if (depthWind > 0.001 && uCursorVel.w > 0.5 && uCursorVel.z > 0.015) {
    vec2 qRest = vec2((view.x * uLens.x) / uLens.y, view.y * uLens.x) / max(0.1, dep) + vec2(uAim.x * 0.032, uAim.y * 0.020);
    vec2 curPos = qRest + vec2(disp.x / uLens.y, disp.y);
    vec2 pIso = vec2(curPos.x * uLens.y, curPos.y);
    vec2 aIso = vec2(uCursorSeg.x * uLens.y, uCursorSeg.y);
    vec2 bIso = vec2(uCursorSeg.z * uLens.y, uCursorSeg.w);
    vec2 ab = bIso - aIso;
    float ab2 = dot(ab, ab);
    float segT = ab2 > 1e-6 ? clamp(dot(pIso - aIso, ab) / ab2, 0.0, 1.0) : 1.0;
    vec2 d = pIso - (aIso + ab * segT);

    float speed = length(uCursorVel.xy);
    float speedNorm = uCursorVel.z;
    float rad = 0.115 + min(0.075, speedNorm * 0.045);
    float fall = exp(-dot(d, d) / (rad * rad));
    if (fall > 0.004) {
      vec2 gustDir = speed > 1e-3 ? uCursorVel.xy / speed : vec2(0.0, 1.0);
      vec2 gustPerp = vec2(-gustDir.y, gustDir.x);
      float sideSign = clamp(dot(d, gustPerp) / max(rad * 0.55, 0.04), -1.0, 1.0);
      float mobility = mix(0.06, 1.0, light) * (0.78 + 0.44 * seed);

      vec2 targetAir = (uCursorVel.xy * 0.25 + gustPerp * (sideSign * speed * 0.11)) * mobility;
      targetAir.y += speed * mix(0.008, 0.20, light) * (0.70 + 0.60 * fract(seed * 7.31));
      float airborne = smoothstep(0.02, 0.16, length(disp));
      float revisitGuard = mix(1.0, smoothstep(0.55, 2.2, speed), airborne * 0.72);
      float catchRate = min(0.92, fall * dt * (8.5 + speed * 1.6)) * depthWind * revisitGuard;
      vel += (targetAir - vel) * catchRate;
      float vLen = length(vel);
      if (vLen > 1.75) vel *= 1.75 / vLen;
    }
  }

  vel *= exp(-dt * mix(5.8, 3.3, light));
  disp += vel * dt;

  float dLen = length(disp);
  if (dLen > 0.46) {
    disp *= (0.46 + 0.16 * tanh((dLen - 0.46) / 0.16)) / dLen;
    dLen = length(disp);
  }
  if (dLen > 0.0004) {
    float fallGate = 1.0 - smoothstep(0.02, 0.22, vel.y);
    float fallSpeed = mix(0.28, 0.095 + 0.048 * fract(seed * 11.13), light);
    float cushion = smoothstep(0.0, 0.055, dLen);
    float glide = fallSpeed * fallGate * cushion;
    vec2 toHome = -disp / dLen;
    float swayEnv = light * smoothstep(0.015, 0.13, dLen) * fallGate;
    float flutterX = sin(t * (2.5 + seed * 1.9) + seed * 41.3) * 0.075 * swayEnv;
    float flutterY = cos(t * (3.1 + seed * 2.2) + seed * 19.7) * 0.016 * swayEnv;
    vec2 stepBack = vec2(toHome.x * glide * 0.78 + flutterX, toHome.y * glide * 1.08 + flutterY) * dt;
    if (length(stepBack) > dLen && fallGate > 0.8 && length(vel) < 0.02) {
      disp = vec2(0.0);
      vel = vec2(0.0);
    } else {
      disp += stepBack;
    }
  } else if (length(vel) < 0.003) {
    disp = vec2(0.0);
    vel = vec2(0.0);
  }

  vNextState = vec4(disp, vel);
}`;

export const WIND_SIM_FRAG = `#version 300 es
precision highp float;
void main() {}`;

export const PV_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec2 aCorner;
in uint aParticleId;

uniform highp sampler2D uParticleTex;
uniform highp sampler2D uWindStateTex;
uniform vec3 uCamPos;
uniform mat3 uViewMat;
uniform vec4 uLens;
uniform vec4 uAction;   // x: time, y: bloom, z: flyMix, w: mouseActive
uniform vec2 uState;    // x: settle, y: diveMix
uniform vec2 uClose;    // x: closeTossTime (sec), y: closeTossAmp (0..1)
uniform vec3 uWave;     // x: world radius, y: amp (0..1), z: band width
uniform vec2 uAim;
uniform vec2 uOverlay;
uniform float uTilePx;

out vec4 vBot;
out vec4 vColor;
out vec2 vQuad;
out vec2 vRotCS;
out vec2 vDepthFx;
out vec4 vTileInfo;

float smoother5(float e0, float e1, float x) {
  float u = clamp((x - e0) / max(0.0001, e1 - e0), 0.0, 1.0);
  return u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
}

vec3 evalLanderPetalSurf(
  float u, float v, float lRingNorm, float lLen, float lMaxW,
  float lTilt, float lCa, float lSa, float rbL, float lScale,
  float lAnchorY, float settle
) {
  float uS = max(0.0001, u);
  float lAlong = u * lLen * (1.0 - 0.08 * rbL);
  float lBaseO = mix(0.48, 0.36, lRingNorm);
  float lBaseYO = mix(0.18, 0.38, lRingNorm);
  float lBelly = sin(u * 3.14159265) * mix(0.34, 0.18, lRingNorm);
  float lTipLift = pow(uS, 2.1) * mix(0.42, 0.30, lRingNorm);
  float lWOpen = (0.62 * pow(max(0.0, 1.0 - u), 1.75) + sin(pow(uS, 0.68) * 3.14159265)) * (1.0 - 0.10 * u * u);
  float lSpoon = mix(0.11, 0.065, lRingNorm) * lWOpen * (1.0 - v * v);
  float lShingle = v * lWOpen * (0.078 + 0.018 * rbL);
  float lROpen = lBaseO + sin(lTilt) * lAlong + cos(lTilt) * (lBelly + lSpoon + lShingle);
  float lYOpen = lBaseYO + cos(lTilt) * lAlong - sin(lTilt) * (lBelly + lSpoon + lShingle) + lTipLift;
  float lTang = v * lWOpen * (lMaxW * 0.5) * (1.22 + 0.16 * rbL) * rbL;
  return vec3(
    (lROpen * lCa - lTang * lSa) * lScale,
    lAnchorY + (lYOpen + settle * 0.04 * u) * lScale,
    8.5 + (lROpen * lSa + lTang * lCa) * lScale
  );
}

void main() {
  int pid = int(aParticleId);
  int pRow = pid >> 8;
  int pCol = (pid & 255) * 3;
  vec4 aBase = texelFetch(uParticleTex, ivec2(pCol, pRow), 0);
  vec4 aStyle = texelFetch(uParticleTex, ivec2(pCol + 1, pRow), 0);
  vec4 aExtra = texelFetch(uParticleTex, ivec2(pCol + 2, pRow), 0);

  float t = uAction.x;
  float bloom = uAction.y;
  float fly = uAction.z;
  float settle = uState.x;

  float tile = aStyle.x;
  float seed = aStyle.y;
  float lit = aStyle.z;
  float role = aStyle.w; // 0: meadow/dust/bug, 1: sakura stamen pollen, 2: calyx pads

  float x = aBase.x;
  float y = aBase.y;
  float z = aBase.z;
  float ptSize = aBase.w;

  float blossom = step(15.9, tile);
  float dust = step(31.9, tile);
  float bug = step(32.9, tile);
  float isHeart = step(0.5, role) * (1.0 - step(1.5, role));
  float isPad = step(1.5, role);

  float ang = seed * 53.0;
  float defocus = 0.0;
  float opacity = 1.0;
  float spriteRot = ang * 0.35;
  float scatterGlow = 0.0;
  float landedAmt = 0.0;
  vec3 landNormal = vec3(0.0, 1.0, 0.0);
  float closeHang = 0.0;

  float waveRingGlow = 0.0;
  float dive = uState.y;
  if (isHeart > 0.5) {
    float bloomLift = smoothstep(0.0, 1.0, bloom) * 2.10;
    float heartScale = 1.0 + bloom * 0.40 + settle * 0.08;
    vec3 anchor = vec3(0.0, 0.42 + bloomLift, 8.5);
    float hReveal = smoothstep(0.24, 0.88, bloom);
    float isAscend = step(0.48, seed) * smoothstep(0.32, 0.90, bloom);
    float ascCycle = fract(t * (0.09 + 0.06 * seed) + seed * 3.7);
    float ascEnv = sin(ascCycle * 3.14159265);
    float ascAngle = ang + ascCycle * 3.8 * (seed > 0.74 ? 1.0 : -1.0);
    float ascR = (0.35 + ascCycle * 1.35) * heartScale;
    float lx = aBase.x * (0.65 + 0.85 * hReveal) * heartScale + 0.04 * sin(t * 1.3 + ang);
    float ly = (0.72 + 0.78 * bloom + aBase.y * (0.55 + 0.45 * hReveal)) * heartScale + 0.03 * cos(t * 1.0 + ang);
    float lz = aExtra.w * (0.65 + 0.85 * hReveal) * heartScale;
    lx = mix(lx, cos(ascAngle) * ascR, isAscend * 0.72);
    ly += ascCycle * 2.45 * heartScale * isAscend;
    lz = mix(lz, sin(ascAngle) * ascR, isAscend * 0.72);
    x = anchor.x + lx;
    y = anchor.y + ly;
    z = anchor.z + lz;
    opacity = hReveal * mix(0.75, 0.65, dive) * (0.45 + 0.55 * (sin(t * 1.8 + ang) * 0.5 + 0.5)) * mix(1.0, ascEnv * 1.05, isAscend);
    spriteRot = ang * 0.4 + t * 0.1;
    scatterGlow = hReveal * (0.48 + 0.32 * isAscend * ascEnv) * (1.0 - settle * 0.35);
    defocus = mix(0.0, 0.25, settle);
  } else {
    float gust = sin(t * 1.05 - z * 0.26 + x * 0.30) + 0.36 * sin(t * 0.62 + x * 0.52 + z * 0.18);
    float flex = mix(0.065, 0.145, blossom) * (0.76 + 0.32 * seed);
    x += gust * flex + 0.02 * sin(t * 1.65 + ang);
    y += flex * (0.26 * cos(t * 1.05 - z * 0.26 + x * 0.30) - 0.15 * gust * gust);

    if (dust > 0.5 && bug < 0.5) {
      y += sin(t * 0.24 + ang) * 0.65;
      x += cos(t * 0.15 + ang) * 0.48;
    }

    if (bug > 0.5) {
      x += 0.45 * sin(t * (0.55 + 0.22 * seed) + ang) + 0.14 * cos(t * 1.12 + ang);
      y += 0.22 * sin(t * 0.88 + ang * 1.25);
      z += 0.35 * cos(t * 0.48 + ang * 1.55);
    }

    if (isPad < 0.5) {
      float radialAngle = aExtra.x;
      float liftWeight = aExtra.z;
      float isLander = step(9.5, aExtra.w) * blossom * (1.0 - dust);

      if (isLander > 0.5) {
        // Literal 3D petal + stamen-dome lander decoding: 10 + ringIdx*100 + round(u*50) + (v*0.45 + 0.5)
        float rawCode = aExtra.w - 10.0;
        float lRingIdx = clamp(floor(rawCode / 100.0 + 0.001), 0.0, 3.0);
        float uCode = rawCode - lRingIdx * 100.0;
        float uLand = floor(uCode + 0.001) / 50.0;
        float vLand = clamp((fract(uCode) - 0.5) / 0.45, -0.90, 0.90);
        float lPetalAz = aExtra.y;
        float nOff = 0.11 + fract(seed * 19.73) * 0.06;

        float landX;
        float landY;
        float landZ;
        float lCa = cos(lPetalAz);
        float lSa = sin(lPetalAz);
        float closeAmp = uClose.y;
        float landBloom = mix(bloom, 1.0, closeAmp);
        float landSettle = mix(settle, 1.0, closeAmp);
        float landDive = mix(dive, 1.0, closeAmp);

        if (lRingIdx > 2.5) {
          float rbD = smoothstep(0.18, 0.82, landBloom);
          float dScale = mix(0.35, 1.0, rbD);
          float lScale = 1.0 + smoothstep(0.0, 0.92, landBloom) * 0.40 + landSettle * 0.08;
          float lAnchorY = 0.42 + smoothstep(0.0, 1.0, landBloom) * 2.10;
          float dR = (uLand <= 0.68
            ? sin((uLand / 0.68) * 1.5707963) * 0.76
            : mix(0.76, 1.26, (uLand - 0.68) / 0.32)) * dScale;
          float dY = uLand <= 0.68
            ? 0.52 + mix(0.82, -0.08, pow(max(0.0001, uLand), 1.45)) * dScale + 0.010 * sin(t * 0.9 + uLand * 3.0)
            : (0.56 + 0.76 + 0.12 * ((uLand - 0.68) / 0.32)) * mix(0.45, 1.0, rbD);
          landX = lCa * dR * lScale;
          landY = lAnchorY + (dY + nOff) * lScale;
          landZ = 8.5 + lSa * dR * lScale;
        } else {
          float lRingNorm = lRingIdx * 0.5;
          float rbL = smoothstep(lRingNorm * 0.18, lRingNorm * 0.18 + 0.78, landBloom);
          float isMid = step(0.5, lRingIdx) * (1.0 - step(1.5, lRingIdx));
          float isIn = step(1.5, lRingIdx);
          float lLen = mix(mix(3.65, 3.40, isMid), 3.12, isIn);
          float lMaxW = mix(mix(1.92, 1.76, isMid), 1.56, isIn);
          float lBreath = sin(t * 0.85 + lPetalAz * 2.0 + uLand) * mix(0.008, 0.020, rbL);
          float lTilt = mix(1.24, 0.76, lRingNorm) + lBreath + landDive * 0.04 * (1.0 - lRingNorm * 0.3);
          float lScale = 1.0 + rbL * 0.40 + landSettle * 0.08;
          float lAnchorY = 0.42 + smoothstep(0.0, 1.0, landBloom) * 2.10;

          vec3 p0 = evalLanderPetalSurf(uLand, vLand, lRingNorm, lLen, lMaxW, lTilt, lCa, lSa, rbL, lScale, lAnchorY, landSettle);
          vec3 pU = evalLanderPetalSurf(min(0.99, uLand + 0.015), vLand, lRingNorm, lLen, lMaxW, lTilt, lCa, lSa, rbL, lScale, lAnchorY, landSettle);
          vec3 pV = evalLanderPetalSurf(uLand, min(0.99, vLand + 0.015), lRingNorm, lLen, lMaxW, lTilt, lCa, lSa, rbL, lScale, lAnchorY, landSettle);
          vec3 nSurf = cross(pV - p0, pU - p0);
          if (dot(nSurf, nSurf) < 1e-8) {
            landNormal = vec3(-cos(lTilt) * lCa, sin(lTilt), -cos(lTilt) * lSa);
          } else {
            if (nSurf.y < 0.0) nSurf = -nSurf;
            landNormal = normalize(nSurf);
          }
          vec3 landPos = p0 + landNormal * nOff;
          landX = landPos.x;
          landY = landPos.y;
          landZ = landPos.z;
        }

        float drag = fract(seed * 13.37);
        float flyAbove = max(0.0, fly - 0.22 * settle);
        float touchCutoff = mix(0.085, 0.0, drag) * smoothstep(0.05, 0.45, settle);
        float effAir = max(0.0, flyAbove - touchCutoff) / max(0.25, 1.0 - touchCutoff);
        float airCurve = clamp(((effAir / 0.76) * (effAir / (effAir + 0.09))) / 0.894, 0.0, 1.0);
        landedAmt = smoothstep(0.06, 0.88, settle) * (1.0 - smoothstep(0.005, 0.24, effAir));

        float petalHold = smoothstep(0.02, 0.86, settle * (0.86 + 0.14 * drag));
        float calmWind = 1.0 - landedAmt;
        float windY = flex * (0.26 * cos(t * 1.05 - aBase.z * 0.26 + aBase.x * 0.30) - 0.15 * gust * gust);
        float restX = mix(aBase.x + (gust * flex + 0.02 * sin(t * 1.65 + ang)) * calmWind, landX, petalHold);
        float restZ = mix(aBase.z, landZ, petalHold);
        float restY = mix(aBase.y + windY * calmWind, landY, petalHold);

        // Launch from grass at the exact same cloud height as the surrounding flowerbed, clearing target petal before landing
        float natPeakY = aBase.y + 0.76 * 2.73 * liftWeight * (1.05 + seed * 1.15);
        float peakY = max(natPeakY, landY + 0.35 + drag * 0.55);
        float swirlAng = radialAngle + 0.35 * sin(t * 0.35 + seed * 6.283);
        float airRise = airCurve * 0.76 * 2.73 * liftWeight * (1.0 - landedAmt);
        x = restX + cos(swirlAng) * airRise * 0.65;
        z = restZ + sin(swirlAng) * airRise * 0.22;
        y = mix(restY, peakY, airCurve);
        scatterGlow = airCurve * 0.72;

        if (closeAmp > 0.001) {
          float tc = uClose.x;
          float tRise = 0.78 + drag * 0.24;
          float tFallStart = tRise + 0.18 + drag * 0.22;
          float tEnd = 3.55 + drag * 0.95;
          float upP = smoother5(0.0, tRise, tc);
          float downP = smoother5(tFallStart, tEnd, tc);
          float hangEnv = upP * (1.0 - downP);

          float apexY = landY + 1.25 + drag * 1.15;
          float hangBob = (0.10 * sin(t * 2.0 + seed * 14.0) + 0.06 * cos(t * 1.3 + radialAngle * 2.0)) * hangEnv;
          float windX = gust * flex + 0.02 * sin(t * 1.65 + ang);
          float swirlC = radialAngle + 0.45 * sin(t * 0.42 + seed * 6.283);
          float burstR = (0.45 + drag * 0.65) * hangEnv;

          float xClose = mix(landX, aBase.x + windX, downP) + cos(swirlC) * burstR + 0.18 * sin(t * 1.1 + seed * 19.0) * hangEnv;
          float zClose = mix(landZ, aBase.z, downP) + sin(swirlC) * burstR * 0.55;
          float yClose = mix(mix(landY, apexY, upP), aBase.y + windY, downP) + hangBob;

          x = mix(x, xClose, closeAmp);
          y = mix(y, yClose, closeAmp);
          z = mix(z, zClose, closeAmp);
          landedAmt = mix(landedAmt, 1.0 - smoothstep(0.0, 0.30, upP), closeAmp);
          scatterGlow = mix(scatterGlow, hangEnv * 0.62, closeAmp);
          closeHang = hangEnv * closeAmp * (0.65 + drag * 0.55);
        }
      } else {
        float frontMask = smoothstep(0.8, 2.6, aBase.z) * (1.0 - smoothstep(4.5, 8.2, aBase.z));
        float launchPart = smoothstep(0.0, 0.42, max(0.0, fly - 0.22 * settle));
        float centerCorridor = exp(-aBase.x * aBase.x * 0.35) * frontMask * launchPart;
        float partDir = (aBase.x + (seed - 0.5) * 0.18) >= 0.0 ? 1.0 : -1.0;

        float rBase = length(vec2(aBase.x, aBase.z - 8.5));
        // Exact lotus-underside clearance ceiling (0.83..1.72 units below outer petal underside out to r = 8.0),
        // driven only by bloom so Intro (bloom = 0) is 100% untouched and landing has zero end-of-fall jerk.
        float underMask = (1.0 - smoothstep(6.2, 8.0, rBase)) * smoothstep(0.08, 0.78, bloom) * (1.0 - dust);
        float hoverBob = settle * (0.14 * sin(t * 0.85 + radialAngle * 2.0) + 0.08 * cos(t * 0.55 + seed * 12.0)) * (1.0 - underMask * 0.85);
        float grassDamp = mix(1.0 - underMask * 0.80, 1.0, max(blossom, dust));
        float rise = (fly * (0.28 + blossom * 2.45) + hoverBob * (0.35 + blossom * 0.65)) * liftWeight * grassDamp;
        float yLiftMult = (1.05 + seed * 1.15) * (1.0 - centerCorridor * 0.55);

        float uApprox = clamp((rBase - 0.7) / 4.9, 0.0, 1.0);
        float lotusFloorY = 0.42 + smoothstep(0.0, 1.0, bloom) * 2.10;
        float restLiftY = (0.22 * (0.28 + blossom * 2.45)) * liftWeight * grassDamp * (1.05 + seed * 1.15);
        float underCeil = lotusFloorY - 0.82 + uApprox * uApprox * 1.55 - restLiftY;
        float diffU = underCeil - y;
        float smoothMinY = underCeil - 0.5 * (diffU + sqrt(diffU * diffU + 0.36));
        y = mix(y, smoothMinY, underMask);

        float swirlAng = radialAngle + 0.35 * sin(t * 0.35 + seed * 6.283);
        x += cos(swirlAng) * rise * 0.65 + partDir * fly * blossom * centerCorridor * (1.25 + seed * 0.55);
        y += rise * yLiftMult;
        z += sin(swirlAng) * rise * 0.22 * (1.0 - frontMask * 0.85);
        scatterGlow = fly * blossom * 0.72 * (1.0 - settle * 0.55);
      }

      if (uWave.y > 0.001) {
        float rWave = length(vec2(x, z - 8.5));
        float wDelta = (rWave - uWave.x) / max(0.8, uWave.z);
        float wEnv = exp(-wDelta * wDelta) * uWave.y;
        float wLift = wEnv * mix(0.07, 0.24, blossom) * (1.0 - landedAmt);
        y += wLift;
        x += cos(radialAngle) * wLift * 0.28;
        z += sin(radialAngle) * wLift * 0.28;
        scatterGlow += wEnv * (0.38 + 0.52 * blossom);
        waveRingGlow = wEnv * blossom;
      }
    } else {
      y -= bloom * 0.22;
      opacity = 1.0 - smoothstep(0.15, 0.75, bloom);
    }

    spriteRot = ang * 0.28 + gust * mix(0.048, 0.12, blossom) + sin(t * 1.1 + ang) * 0.02 + fly * 0.52 + closeHang;
    if (landedAmt > 0.001) {
      spriteRot = mix(spriteRot, aExtra.y * 0.65 + seed * 6.28318 + sin(t * 0.85 + aExtra.y * 2.0) * 0.03, landedAmt);
    }
  }

  vec3 view = uViewMat * (vec3(x, y, z) - uCamPos);
  float dep = view.z;

  if (isHeart < 0.5) {
    float nearBlur = (1.0 - smoothstep(1.0, 2.8, dep)) * 0.62;
    float farBlur = smoothstep(32.0, 62.0, dep) * 0.72;
    float bgBokeh = smoothstep(12.0, 26.0, dep) * smoothstep(0.25, 0.95, settle) * 0.64;
    defocus = max(max(nearBlur, farBlur), bgBokeh) * (1.0 - landedAmt);
    float transit = 4.0 * dive * (1.0 - dive);
    float nearAlpha = smoothstep(mix(0.55, 1.35, dive) + transit * 0.95, mix(1.28, 3.0, dive) + transit * 1.55, dep);
    float farHorizon = 1.0 - smoothstep(62.0, 76.0, dep);
    opacity *= nearAlpha * farHorizon;
  }

  vec2 p = vec2((view.x * uLens.x) / uLens.y, view.y * uLens.x);
  p.x += uAim.x * dep * mix(0.032, 0.018, settle);
  p.y += uAim.y * dep * mix(0.020, 0.014, settle);

  vec2 diff = p / max(0.1, dep) - uAim;
  diff.x *= uLens.y;
  float clos = exp(-dot(diff, diff) * 14.0) * uAction.w;

  // Outer-intro cursor wind: stateful GPU per-particle float physics; inner pages keep calm hover parting.
  float outerStage = 1.0 - smoothstep(0.0, 0.35, dive);
  float outerWindGate = outerStage * (1.0 - landedAmt) * (1.0 - isHeart) * (1.0 - isPad);
  float innerPart = (1.0 - outerStage) * 0.12 * (1.0 - dive * 0.7) * (1.0 - landedAmt);
  vec2 push = diff * dep * (clos * innerPart);
  float windMag = 0.0;
  if (outerWindGate > 0.001) {
    vec4 wSt = texelFetch(uWindStateTex, ivec2(pid & 255, pid >> 8), 0);
    vec2 windDisp = wSt.xy * outerWindGate;
    float wDispLen = length(windDisp);
    float wVelLen = length(wSt.zw) * outerWindGate;
    if (wDispLen > 0.0005 || wVelLen > 0.002) {
      float light = max(blossom, dust);
      push += windDisp * dep;
      float flutterSpin = sin(t * (2.8 + seed * 2.6) + ang) * min(1.0, wDispLen * 5.2) * 0.55;
      spriteRot += (windDisp.x * 1.65 + flutterSpin) * mix(0.14, 1.0, light) * outerWindGate;
      scatterGlow += min(wDispLen * 0.52 + wVelLen * 0.12, 0.22) * light * outerWindGate;
      windMag = min(wDispLen * 3.0 + wVelLen * 0.5, 1.15) * outerWindGate;
    }
  }
  push.x /= uLens.y;
  p += push;

  float sizePx = (ptSize * uLens.z * uLens.x * 0.5) / max(0.65, dep);
  float quadPx = clamp(sizePx, 1.0, uLens.w);

  float depDepth = dep;
  if (landedAmt > 0.001) {
    float worldSpan = (2.0 * quadPx * dep) / max(1.0, uLens.z * uLens.x);
    vec3 nView = uViewMat * landNormal;
    float vLen = max(1.0, length(view));
    float denom0 = dot(nView, view);
    float ndotv = denom0 / vLen;
    float facing = smoothstep(0.02, -0.06, ndotv);
    float backMask = smoothstep(-0.02, 0.08, ndotv);
    vec3 cornerRay = vec3(view.x + aCorner.x * worldSpan, view.y + aCorner.y * worldSpan, dep);
    float dc = dot(nView, cornerRay);
    float sPlane = denom0 / min(-0.35, dc);
    float planeDep = clamp(dep * sPlane, dep - worldSpan * 1.15, dep + worldSpan * 0.55) - 0.18;
    float targetDep = mix(dep + worldSpan * 0.45 * backMask, planeDep, facing);
    depDepth = mix(dep, targetDep, landedAmt);
  }
  float zn = ((depDepth - 0.35) / 78.0) * 2.0 - 1.0;

  vec2 quadHalfNdc = vec2(quadPx / max(1.0, uLens.z * uLens.y), quadPx / max(1.0, uLens.z));
  vec2 clipPos = p + aCorner * 2.0 * quadHalfNdc * dep;
  gl_Position = vec4(clipPos, zn * dep, dep);

  float farFade = 1.0 - smoothstep(14.0, 56.0, dep) * mix(0.58, 0.28, max(blossom, isHeart));
  float backLift = smoothstep(10.0, 32.0, dep) * mix(0.06, 0.12, blossom);
  float hillTex = 0.88 + 0.24 * (0.5 + 0.5 * sin(x * 0.45 + z * 0.30) * cos(x * 0.28 - z * 0.38));
  float bright = (0.30 + 0.70 * farFade + backLift) * lit * mix(0.76, 1.02, max(blossom, isHeart));
  bright *= mix(1.0, hillTex, smoothstep(10.0, 20.0, dep));
  bright *= 1.0 + clos * 0.30 * max(blossom, isHeart) + waveRingGlow * 0.32 + min(windMag, 1.25) * 0.12 * max(blossom, dust);
  bright *= mix(1.0, 0.76, settle);
  bright = mix(bright, (0.94 + 0.14 * lit), landedAmt);

  if (bug > 0.5) {
    float beat = 0.5 + 0.5 * sin(t * (1.6 + seed * 0.85) + ang);
    opacity = (0.18 + 0.82 * smoothstep(0.24, 0.94, beat)) * (1.0 - smoothstep(16.0, 36.0, dep));
  }
  if (uOverlay.y > 0.5) {
    if (isPad > 0.5 || dep > 18.5) opacity = 0.0;
    else if (blossom < 0.5) opacity *= 1.0 - smoothstep(0.08, 0.35, bloom);
  }
  opacity *= uOverlay.x;

  float ptMargin = (quadPx / max(1.0, uLens.z)) * 1.15;
  float clipX = dep * (1.06 + ptMargin / max(0.35, uLens.y));
  float clipY = dep * (1.06 + ptMargin);
  if (dep < 0.55 || dep > 77.0 || opacity < 0.004 || abs(p.x) > clipX || abs(p.y) > clipY) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  float tileCol = mod(tile, 8.0);
  float tileRow = floor(tile / 8.0);
  float isBlue = step(15.9, tile) * (1.0 - dust) * step(5.5, tileCol);
  float maxLod = max(0.0, log2(max(32.0, uTilePx)) - 5.0);
  float tileLod = clamp(log2(max(1.0, uTilePx / max(1.0, quadPx))), 0.0, maxLod);

  vBot = vec4(tile, clamp(defocus, 0.0, 1.0), seed, max(blossom * (1.0 - dust), isHeart));
  vColor = vec4(bright, scatterGlow, dust, clamp(opacity, 0.0, 1.0));
  vQuad = vec2(aCorner.x, -aCorner.y);
  vRotCS = vec2(cos(spriteRot), sin(spriteRot));
  vDepthFx = vec2(
    smoothstep(42.0, 74.0, dep) * 0.18,
    smoothstep(11.0, 44.0, dep)
  ) * (1.0 - dust) * (1.0 - bug) * (1.0 - isHeart);
  vTileInfo = vec4(tileCol, tileRow, isBlue, tileLod);
}`;

export const PV_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform float uTilePx;
in vec4 vBot;
in vec4 vColor;
in vec2 vQuad;
in vec2 vRotCS;
in vec2 vDepthFx;
in vec4 vTileInfo;
out vec4 fragColor;

void main() {
  vec2 q = vQuad;
  float q2 = dot(q, q);
  if (vBot.x > 32.9) {
    float core = exp(-q2 * 310.0);
    float aura = exp(-q2 * 24.0);
    float a = clamp((core + 0.46 * aura) * vColor.w, 0.0, 1.0);
    if (a < 0.008) discard;
    vec3 fireCol = mix(vec3(1.0, 0.74, 0.85), vec3(1.0, 0.97, 0.88), core);
    fragColor = vec4(fireCol * a, a);
    return;
  }

  if (vColor.z > 0.5) {
    float a = exp(-q2 * 26.0) * (0.12 + vBot.z * 0.32) * vColor.w;
    if (a < 0.004) discard;
    fragColor = vec4(vec3(0.98, 0.84, 0.91) * a, a);
    return;
  }

  if (q2 > 0.248) discard;

  vec2 uv = mat2(vRotCS.x, -vRotCS.y, vRotCS.y, vRotCS.x) * q + 0.5;
  if (any(lessThan(uv, vec2(0.003))) || any(greaterThan(uv, vec2(0.997)))) discard;

  float lodScale = exp2(vTileInfo.w);
  float halfTex = max(0.003, (0.5 * lodScale) / max(32.0, uTilePx));
  vec2 safeUv = clamp(uv, halfTex, 1.0 - halfTex);
  vec2 loc = (vTileInfo.xy + safeUv) / 8.0;

  float blurMix = smoothstep(0.22, 0.62, vBot.y);
  vec4 texel;
  if (blurMix <= 0.004) {
    texel = textureLod(uImage, loc, vTileInfo.w);
  } else if (blurMix >= 0.996) {
    texel = textureLod(uImage, loc + vec2(0.0, 0.5), vTileInfo.w);
  } else {
    texel = mix(textureLod(uImage, loc, vTileInfo.w), textureLod(uImage, loc + vec2(0.0, 0.5), vTileInfo.w), blurMix);
  }

  float isFlower = step(15.9, vBot.x) * (1.0 - step(31.5, vBot.x));
  float quadPxEst = uTilePx / max(1.0, lodScale);
  float nearHalo = smoothstep(24.0, 44.0, quadPxEst);
  float haloBase = max(0.0, 1.0 - q2 * 4.15);
  float haloAura = haloBase * haloBase * isFlower * nearHalo;

  if (texel.a < 0.015 && haloAura < 0.016) discard;

  float isBlue = vTileInfo.z;
  vec3 rgb = vec3(0.0);
  if (texel.a >= 0.015) {
    vec3 pinkTint = mix(vec3(1.04, 0.94, 1.00), vec3(1.14, 0.78, 0.98), vDepthFx.y * mix(0.45, 1.0, vBot.w));
    vec3 blueTint = mix(vec3(0.94, 1.00, 1.08), vec3(0.76, 0.93, 1.16), vDepthFx.y);
    vec3 backTint = mix(pinkTint, blueTint, isBlue);
    rgb = texel.rgb * vColor.x * backTint;
    float bloomGlow = vBot.w * (0.15 + vColor.y * 0.17 + vDepthFx.y * 0.16);
    vec3 glowCol = mix(vec3(0.38, 0.16, 0.28), vec3(0.16, 0.30, 0.46), isBlue);
    rgb += glowCol * texel.a * bloomGlow * min(vColor.x, 1.15);
    rgb += vec3(0.04, 0.01, 0.03) * texel.a * vDepthFx.y * (1.0 - vBot.w);
    if (vBot.w > 0.5) {
      vec3 straight = rgb / max(texel.a, 0.001);
      straight = (straight / (vec3(1.0) + straight * 0.28)) * 1.14;
      if (isBlue > 0.5) {
        straight.r = min(straight.r, straight.b * 0.84);
        straight.g = min(straight.g, straight.b * 0.93);
      } else {
        straight.g = min(straight.g, straight.r * 0.82);
      }
      rgb = clamp(straight, 0.0, 1.0) * texel.a;
    }
    vec3 mistCol = vec3(0.16, 0.04, 0.10);
    rgb = mix(rgb, mistCol * texel.a, vDepthFx.x);
  }
  vec3 pastelAuraCol = mix(vec3(1.00, 0.54, 0.78), vec3(0.50, 0.80, 1.00), isBlue);
  float auraLift = haloAura * (1.0 - texel.a * 0.72) * (0.10 + vColor.y * 0.07) * clamp(vColor.x, 0.35, 1.15) * (1.0 - vDepthFx.x);
  fragColor = vec4((rgb + pastelAuraCol * auraLift) * vColor.w, texel.a * vColor.w);
}`;
