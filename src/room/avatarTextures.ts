import * as THREE from 'three';

/**
 * Shared UV coordinate landmarks for the parametric sculpted human head.
 * Both the 3D vertex sculpting (avatarHead.ts) and the 1024x1024 PBR skin
 * texture maps (albedo, normal, roughness) reference these exact coordinates
 * so pores, blush, freckles, lips, nostrils, and brow follicles align cleanly.
 *
 * Convention:
 *   u = 0.5 is dead-center front (+Z face midline); u = 0 / 1 is back (-Z).
 *   v = 0.0 is lower neck collar base; v = 1.0 is top crown of skull.
 */
export const HEAD_UV = {
  neckEndV: 0.145,
  chinV: 0.228,
  mouthV: 0.326,
  mouthHalfU: 0.042,
  noseTipV: 0.422,
  noseBridgeV: 0.545,
  eyeU: 0.062, // +/- from 0.5
  eyeV: 0.534,
  browU: 0.064,
  browV: 0.612,
  cheekU: 0.086,
  cheekV: 0.436,
} as const;

export interface AvatarTextureSet {
  skinAlbedo: THREE.CanvasTexture;
  skinNormal: THREE.CanvasTexture;
  skinRoughness: THREE.CanvasTexture;
  bodySkinAlbedo: THREE.CanvasTexture;
  eyeMap: THREE.CanvasTexture;
  hairAlbedo: THREE.CanvasTexture;
  hairNormal: THREE.CanvasTexture;
  hairRoughness: THREE.CanvasTexture;
  browMap: THREE.CanvasTexture;
  jerseyMap: THREE.CanvasTexture;
  denimMap: THREE.CanvasTexture;
  leatherMap: THREE.CanvasTexture;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const n00 = hash2(xi, yi);
  const n10 = hash2(xi + 1, yi);
  const n01 = hash2(xi, yi + 1);
  const n11 = hash2(xi + 1, yi + 1);
  return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
}

function fbm2(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += smoothNoise2(x * freq, y * freq) * amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

function gaussian2(
  u: number,
  v: number,
  cu: number,
  cv: number,
  su: number,
  sv: number
): number {
  const du = (u - cu) / su;
  const dv = (v - cv) / sv;
  return Math.exp(-(du * du + dv * dv));
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Generates coupled 1024x1024 fair British boy skin albedo, tangent-space
 * pore normal map, and regional roughness map aligned to HEAD_UV landmarks.
 */
function buildSkinMaps(): {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const W = 1024;
  const H = 1024;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = W;
  albedoCanvas.height = H;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(W, H);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = W;
  roughCanvas.height = H;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(W, H);

  const heightField = new Float32Array(W * H);

  for (let py = 0; py < H; py++) {
    const v = 1 - py / (H - 1);
    for (let px = 0; px < W; px++) {
      const u = px / (W - 1);
      const idx = py * W + px;
      const p4 = idx * 4;

      // Natural skin melanin/hemoglobin variation + fine pore grain
      const macro = fbm2(u * 14 + 2.1, v * 14 + 5.7, 3) - 0.5;
      const micro = fbm2(u * 82 + 11.4, v * 82 + 3.9, 3) - 0.5;
      const pores =
        (hash2(px * 0.87, py * 0.91) - 0.5) * 0.38 +
        (smoothNoise2(u * 320, v * 320) - 0.5) * 0.62;

      // Rich fair British complexion (warm living peach-ivory that stays alive under ACES)
      let r = 236 + macro * 10 + micro * 5;
      let g = 191 + macro * 8 + micro * 4;
      let b = 165 + macro * 8 + micro * 4;

      // Natural subtle hemoglobin warmth across malar cheeks, nose tip, and chin
      const cheekL = gaussian2(u, v, 0.5 + HEAD_UV.cheekU, HEAD_UV.cheekV - 0.01, 0.068, 0.048);
      const cheekR = gaussian2(u, v, 0.5 - HEAD_UV.cheekU, HEAD_UV.cheekV - 0.01, 0.068, 0.048);
      const cheek = Math.min(1, cheekL + cheekR);
      r += cheek * 8;
      g -= cheek * 5;
      b -= cheek * 5;

      const noseFlush = gaussian2(u, v, 0.5, HEAD_UV.noseTipV + 0.004, 0.022, 0.026);
      const chinFlush = gaussian2(u, v, 0.5, HEAD_UV.chinV + 0.012, 0.032, 0.02);
      r += noseFlush * 7 + chinFlush * 4;
      g -= noseFlush * 4 + chinFlush * 3;
      b -= noseFlush * 4 + chinFlush * 3;

      // Deep realistic nostril cavities & subtle alar crease occlusion
      const nostL = gaussian2(u, v, 0.5 + 0.0115, HEAD_UV.noseTipV - 0.018, 0.0052, 0.0054);
      const nostR = gaussian2(u, v, 0.5 - 0.0115, HEAD_UV.noseTipV - 0.018, 0.0052, 0.0054);
      const nostrilShade = Math.min(1, nostL + nostR);
      r -= nostrilShade * 92;
      g -= nostrilShade * 86;
      b -= nostrilShade * 78;

      const alarCreaseL = gaussian2(u, v, 0.5 + 0.021, HEAD_UV.noseTipV - 0.008, 0.0045, 0.012);
      const alarCreaseR = gaussian2(u, v, 0.5 - 0.021, HEAD_UV.noseTipV - 0.008, 0.0045, 0.012);
      const alarCrease = Math.min(1, alarCreaseL + alarCreaseR);
      r -= alarCrease * 16;
      g -= alarCrease * 19;
      b -= alarCrease * 18;

      // Delicate natural English freckles across nose bridge & upper cheeks
      const freckleZone =
        gaussian2(u, v, 0.5, HEAD_UV.noseTipV + 0.044, 0.086, 0.03) * 0.92 +
        gaussian2(u, v, 0.5 + 0.066, HEAD_UV.cheekV + 0.028, 0.038, 0.022) * 0.7 +
        gaussian2(u, v, 0.5 - 0.066, HEAD_UV.cheekV + 0.028, 0.038, 0.022) * 0.7;
      if (freckleZone > 0.14) {
        const cellU = Math.floor(u * 380);
        const cellV = Math.floor(v * 380);
        const fRand = hash2(cellU * 1.37, cellV * 2.13);
        if (fRand > 0.962) {
          const fu = u * 380 - cellU - 0.5;
          const fv = v * 380 - cellV - 0.5;
          const spot = Math.max(0, 1 - Math.hypot(fu, fv) * 2.3) * Math.min(1, freckleZone);
          r -= spot * 28;
          g -= spot * 38;
          b -= spot * 42;
        }
      }

      // Orbital depth, eyelid fold occlusion, subtle lash shadow, and soft brow root tone
      for (const side of [-1, 1]) {
        const eyeC = 0.5 + side * HEAD_UV.eyeU;
        const underEye = gaussian2(u, v, eyeC, HEAD_UV.eyeV - 0.023, 0.03, 0.013);
        r -= underEye * 10;
        g -= underEye * 13;
        b -= underEye * 9;

        const upperCrease = gaussian2(u, v, eyeC, HEAD_UV.eyeV + 0.022, 0.03, 0.0085);
        r -= upperCrease * 18;
        g -= upperCrease * 22;
        b -= upperCrease * 21;

        const browC = 0.5 + side * HEAD_UV.browU;
        const browT = Math.max(0, Math.min(1, ((u - browC) / 0.034 + 1) * 0.5));
        const browArch = Math.sin(browT * Math.PI) * 0.0045;
        const browSoft = gaussian2(u, v, browC, HEAD_UV.browV + browArch, 0.027, 0.0068);
        r -= browSoft * 28;
        g -= browSoft * 32;
        b -= browSoft * 38;
      }

      // Natural sculpted lips with Cupid's bow, vermilion border, and crisp oral crease
      const duMouth = Math.abs(u - 0.5) / HEAD_UV.mouthHalfU;
      let lipHeightDelta = 0;
      if (duMouth < 1.35) {
        const bow = Math.cos(Math.min(1, duMouth) * Math.PI) * 0.0032;
        const upperLip = gaussian2(
          u,
          v,
          0.5,
          HEAD_UV.mouthV + 0.0095 + bow,
          HEAD_UV.mouthHalfU * 0.76,
          0.009
        );
        const lowerLip = gaussian2(
          u,
          v,
          0.5,
          HEAD_UV.mouthV - 0.011,
          HEAD_UV.mouthHalfU * 0.7,
          0.011
        );
        const cornerFade = Math.max(0, 1 - Math.pow(duMouth / 1.15, 2.2));
        const lipMask = Math.min(1, (upperLip + lowerLip * 0.94) * cornerFade);
        const crease = gaussian2(
          u,
          v,
          0.5,
          HEAD_UV.mouthV - 0.001,
          HEAD_UV.mouthHalfU * 0.94,
          0.003
        );
        const cornerDimple =
          gaussian2(u, v, 0.5 + HEAD_UV.mouthHalfU * 0.95, HEAD_UV.mouthV - 0.001, 0.008, 0.006) +
          gaussian2(u, v, 0.5 - HEAD_UV.mouthHalfU * 0.95, HEAD_UV.mouthV - 0.001, 0.008, 0.006);
        const lipStriation = Math.sin(u * 520 + macro * 2.2) * 0.036 * lipMask;
        lipHeightDelta = lipStriation * 0.95 - crease * 0.85;

        // Natural healthy boyish rose-peach vermilion
        r = r * (1 - lipMask * 0.62) + (206 - lipStriation * 30) * (lipMask * 0.62);
        g = g * (1 - lipMask * 0.66) + (128 - lipStriation * 26) * (lipMask * 0.66);
        b = b * (1 - lipMask * 0.62) + (119 - lipStriation * 22) * (lipMask * 0.62);

        const mouthOcc = Math.min(1, crease + cornerDimple * 0.55);
        r -= mouthOcc * 64;
        g -= mouthOcc * 62;
        b -= mouthOcc * 58;
      }

      // Mentolabial fold under lower lip & crisp submental jaw shadow
      const mento = gaussian2(u, v, 0.5, HEAD_UV.mouthV - 0.03, 0.028, 0.01);
      r -= mento * 11;
      g -= mento * 13;
      b -= mento * 12;

      const jawUnder = gaussian2(u, v, 0.5, HEAD_UV.neckEndV + 0.022, 0.16, 0.032);
      r -= jawUnder * 18;
      g -= jawUnder * 20;
      b -= jawUnder * 18;

      if (v < 0.16) {
        const neckT = 1 - v / 0.16;
        r -= neckT * 10;
        g -= neckT * 11;
        b -= neckT * 10;
      }

      // Shaded warm ash-blond scalp root shadow strictly behind natural forehead hairline
      const frontDist = Math.abs(u - 0.5);
      const sideT = Math.max(0, Math.min(1, (frontDist - 0.145) / 0.165));
      const sideSmooth = sideT * sideT * (3 - 2 * sideT);
      const hairlineV = 0.735 - sideSmooth * 0.44;
      const scalpMask = Math.max(0, Math.min(1, (v - hairlineV) * 11));
      if (scalpMask > 0) {
        r = r * (1 - scalpMask * 0.64) + 154 * (scalpMask * 0.64);
        g = g * (1 - scalpMask * 0.64) + 122 * (scalpMask * 0.64);
        b = b * (1 - scalpMask * 0.64) + 78 * (scalpMask * 0.64);
      }

      aImg.data[p4] = clampByte(r);
      aImg.data[p4 + 1] = clampByte(g);
      aImg.data[p4 + 2] = clampByte(b);
      aImg.data[p4 + 3] = 255;

      // Regional roughness: subtle sheen on nose tip/bridge, upper cheeks, and lower lip; matte jaw/neck
      const tZone =
        gaussian2(u, v, 0.5, HEAD_UV.noseBridgeV, 0.032, 0.14) +
        gaussian2(u, v, 0.5, 0.67, 0.1, 0.05) +
        Math.min(1, cheekL + cheekR) * 0.45;
      const lipGloss = gaussian2(u, v, 0.5, HEAD_UV.mouthV, 0.04, 0.015) * 0.2;
      const baseRough = 0.54 - Math.min(0.16, tZone * 0.13) - lipGloss + pores * 0.045;
      const rByte = clampByte(Math.max(0.26, Math.min(0.76, baseRough)) * 255);
      rImg.data[p4] = rByte;
      rImg.data[p4 + 1] = rByte;
      rImg.data[p4 + 2] = rByte;
      rImg.data[p4 + 3] = 255;

      heightField[idx] = pores * 0.5 + micro * 0.38 + lipHeightDelta * 0.55;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = W;
  normCanvas.height = H;
  const nCtx = normCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(W, H);
  const strength = 2.2;

  for (let py = 0; py < H; py++) {
    const pyUp = Math.max(0, py - 1);
    const pyDn = Math.min(H - 1, py + 1);
    for (let px = 0; px < W; px++) {
      const pxL = (px - 1 + W) % W;
      const pxR = (px + 1) % W;
      const hL = heightField[py * W + pxL];
      const hR = heightField[py * W + pxR];
      const hU = heightField[pyUp * W + px];
      const hD = heightField[pyDn * W + px];
      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const len = Math.hypot(dx, dy, 1);
      const p4 = (py * W + px) * 4;
      nImg.data[p4] = clampByte(((dx / len) * 0.5 + 0.5) * 255);
      nImg.data[p4 + 1] = clampByte(((dy / len) * 0.5 + 0.5) * 255);
      nImg.data[p4 + 2] = clampByte(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[p4 + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const albedo = new THREE.CanvasTexture(albedoCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.ClampToEdgeWrapping;

  const normal = new THREE.CanvasTexture(normCanvas);
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.ClampToEdgeWrapping;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.ClampToEdgeWrapping;

  return { albedo, normal, roughness };
}

/**
 * Generates an anatomical 512x512 British boy eyeball map:
 * Crisp blue-grey-green radial iris fibers, subtle warm amber inner collarette,
 * deep dark limbal ring, and natural off-white sclera with delicate vessels.
 */
function buildEyeTexture(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);

  const cx = S * 0.5;
  const cy = S * 0.5;
  const pxPerRadU = S / (Math.PI * 2);
  const pxPerRadV = S / Math.PI;
  const irisRad = 0.43;
  const pupilRad = 0.145;

  for (let py = 0; py < S; py++) {
    const dThetaV = (cy - py) / pxPerRadV;
    for (let px = 0; px < S; px++) {
      const dPhiU = (px - cx) / pxPerRadU;
      const rAng = Math.hypot(dPhiU, dThetaV);
      const ang = Math.atan2(dThetaV, dPhiU);
      const p4 = (py * S + px) * 4;

      if (rAng < pupilRad * 0.93) {
        img.data[p4] = 7;
        img.data[p4 + 1] = 9;
        img.data[p4 + 2] = 11;
        img.data[p4 + 3] = 255;
      } else if (rAng < pupilRad * 1.07) {
        const t = (rAng - pupilRad * 0.93) / (pupilRad * 0.14);
        img.data[p4] = clampByte(7 + t * 124);
        img.data[p4 + 1] = clampByte(9 + t * 116);
        img.data[p4 + 2] = clampByte(11 + t * 92);
        img.data[p4 + 3] = 255;
      } else if (rAng < irisRad) {
        const normR = (rAng - pupilRad) / (irisRad - pupilRad);
        const f1 = Math.sin(ang * 50 + smoothNoise2(Math.cos(ang) * 7, Math.sin(ang) * 7) * 4.2);
        const f2 = Math.sin(ang * 108 + normR * 9);
        const crypt = smoothNoise2(Math.cos(ang) * 4.5 + normR * 6, Math.sin(ang) * 4.5 + 7.1);
        const fiberVal = f1 * 0.45 + f2 * 0.35 + (crypt - 0.5) * 0.52;

        const innerGold = Math.exp(-Math.pow((normR - 0.15) / 0.16, 2));
        let ir = 74 + innerGold * 54 + fiberVal * 28;
        let ig = 122 + innerGold * 28 + fiberVal * 28;
        let ib = 152 - innerGold * 22 + fiberVal * 30;

        // Crisp dark slate limbal ring for lifelike eye contrast
        if (normR > 0.76) {
          const limbus = (normR - 0.76) / 0.24;
          const dark = 1 - limbus * 0.74;
          ir *= dark;
          ig *= dark * 1.04;
          ib *= dark * 1.08;
        }

        img.data[p4] = clampByte(ir);
        img.data[p4 + 1] = clampByte(ig);
        img.data[p4 + 2] = clampByte(ib);
        img.data[p4 + 3] = 255;
      } else {
        const sclT = Math.min(1, (rAng - irisRad) / 0.48);
        const limbFeather = Math.max(0, 1 - (rAng - irisRad) / 0.035);
        const veinNoise = smoothNoise2(ang * 9.5 + 3.1, rAng * 12.5);
        const vein = Math.max(0, 1 - Math.abs(veinNoise - 0.5) * 32) * sclT * 0.3;
        const cornerAO = Math.pow(sclT, 1.4) * 34;
        const sr = 240 - cornerAO - limbFeather * 36 + vein * 10;
        const sg = 236 - cornerAO * 1.15 - limbFeather * 34 - vein * 18;
        const sb = 234 - cornerAO * 1.2 - limbFeather * 28 - vein * 20;
        img.data[p4] = clampByte(sr);
        img.data[p4 + 1] = clampByte(sg);
        img.data[p4 + 2] = clampByte(sb);
        img.data[p4 + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-frequency longitudinal blond hair fiber albedo, normal, and
 * roughness maps so every 3D hair lock renders crisp sunlit individual hairs.
 */
function buildHairMaps(): {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const W = 512;
  const H = 512;
  const aCanvas = document.createElement('canvas');
  aCanvas.width = W;
  aCanvas.height = H;
  const aCtx = aCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(W, H);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = W;
  rCanvas.height = H;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(W, H);

  const nCanvas = document.createElement('canvas');
  nCanvas.width = W;
  nCanvas.height = H;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(W, H);

  const rng = mulberry32(4109);
  const strandTone = new Float32Array(W);
  const strandWarmth = new Float32Array(W);
  const strandRough = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const wave = Math.sin(x * 0.72) * 0.2 + Math.sin(x * 1.9) * 0.14;
    strandTone[x] = 0.84 + (rng() - 0.5) * 0.28 + wave * 0.14;
    strandWarmth[x] = (rng() - 0.5) * 0.12;
    strandRough[x] = 0.68 + (rng() - 0.5) * 0.16;
  }

  for (let y = 0; y < H; y++) {
    const v = 1 - y / (H - 1);
    const rootShade = 0.78 + 0.24 * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.5);
    for (let x = 0; x < W; x++) {
      const p4 = (y * W + x) * 4;
      const sway = Math.sin(v * 11 + x * 0.05) * 1.1;
      const sx = ((Math.round(x + sway) % W) + W) % W;
      const sxNext = (sx + 1) % W;
      const t = strandTone[sx] * rootShade;
      const warm = strandWarmth[sx];

      aImg.data[p4] = clampByte(232 * t + warm * 18);
      aImg.data[p4 + 1] = clampByte(220 * t + warm * 12);
      aImg.data[p4 + 2] = clampByte(198 * t - warm * 12);
      aImg.data[p4 + 3] = 255;

      const rByte = clampByte(Math.max(0.54, Math.min(0.86, strandRough[sx])) * 255);
      rImg.data[p4] = rByte;
      rImg.data[p4 + 1] = rByte;
      rImg.data[p4 + 2] = rByte;
      rImg.data[p4 + 3] = 255;

      const slopeX = (strandTone[sx] - strandTone[sxNext]) * 1.8;
      const len = Math.hypot(slopeX, 1);
      nImg.data[p4] = clampByte(((slopeX / len) * 0.5 + 0.5) * 255);
      nImg.data[p4 + 1] = 128;
      nImg.data[p4 + 2] = clampByte(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[p4 + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.ClampToEdgeWrapping;

  const normal = new THREE.CanvasTexture(nCanvas);
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.ClampToEdgeWrapping;

  const roughness = new THREE.CanvasTexture(rCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.ClampToEdgeWrapping;

  return { albedo, normal, roughness };
}

function buildBrowTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 64;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  const rng = mulberry32(9913);
  for (let i = 0; i < 320; i++) {
    const t = rng();
    const x = 10 + t * (W - 20);
    const archY = H * (0.58 - Math.sin(t * Math.PI) * 0.24);
    const spread = (rng() - 0.5) * H * (0.46 - t * 0.2);
    const y = archY + spread;
    const len = 8 + rng() * 11;
    const angle = -0.35 - t * 0.45 + (rng() - 0.5) * 0.16;
    const alpha = (0.3 + rng() * 0.48) * Math.sin(t * Math.PI);

    ctx.strokeStyle = `rgba(${118 + Math.floor(rng() * 34)}, ${94 + Math.floor(rng() * 28)}, ${62 + Math.floor(rng() * 20)}, ${Math.min(0.88, alpha).toFixed(2)})`;
    ctx.lineWidth = 0.75 + rng() * 0.85;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Seamless 256x256 dermis albedo for arms, hands and neck. Keeps the body tone
 * coupled to the face complexion instead of a flat plastic fill colour.
 */
function buildBodySkinMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  const random = mulberry32(6151);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const u = x / size;
      const v = y / size;
      const macro = fbm2(u * 6 + 1.7, v * 6 + 4.2, 3) - 0.5;
      const micro = fbm2(u * 42 + 3.3, v * 42 + 8.1, 2) - 0.5;
      const pores = (random() - 0.5) * 0.32;
      const tone = macro * 7 + micro * 3.5 + pores * 2.4;
      image.data[i] = clampByte(236 + tone);
      image.data[i + 1] = clampByte(191 + tone * 0.94);
      image.data[i + 2] = clampByte(165 + tone * 0.88);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.needsUpdate = true;
  return texture;
}

function makeWeaveTexture(kind: 'jersey' | 'denim' | 'leather'): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);

  const random = mulberry32(kind === 'jersey' ? 1041 : kind === 'denim' ? 8807 : 3319);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      let value: number;
      if (kind === 'jersey') {
        const rib =
          Math.sin(y * 0.72 + Math.sin(x * 0.08) * 2.4) * 4 +
          Math.sin(x * 0.09) * 2;
        value = 242 + rib + (random() - 0.5) * 4;
      } else if (kind === 'denim') {
        const twill =
          ((x + y * 1.65) % 7 < 2 ? -5 : 2) +
          Math.sin(x * 0.22 + y * 0.05) * 1.5;
        value = 239 + twill + (random() - 0.5) * 5;
      } else {
        const grain =
          Math.sin(x * 0.37 + Math.sin(y * 0.13) * 3) * 3 +
          Math.sin(y * 0.41 + x * 0.09) * 2;
        value = 244 + grain + (random() - 0.5) * 6;
      }
      const v = Math.max(214, Math.min(255, value));
      image.data[i] = v;
      image.data[i + 1] = v;
      image.data[i + 2] = v;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(kind === 'denim' ? 3 : 2, kind === 'denim' ? 4 : 2);
  texture.needsUpdate = true;
  return texture;
}

export function createAvatarTextures(): AvatarTextureSet {
  const skin = buildSkinMaps();
  const bodySkinAlbedo = buildBodySkinMap();
  const eyeMap = buildEyeTexture();
  const hair = buildHairMaps();
  const browMap = buildBrowTexture();
  const jerseyMap = makeWeaveTexture('jersey');
  const denimMap = makeWeaveTexture('denim');
  const leatherMap = makeWeaveTexture('leather');

  const all = [
    skin.albedo,
    skin.normal,
    skin.roughness,
    bodySkinAlbedo,
    eyeMap,
    hair.albedo,
    hair.normal,
    hair.roughness,
    browMap,
    jerseyMap,
    denimMap,
    leatherMap,
  ];

  return {
    skinAlbedo: skin.albedo,
    skinNormal: skin.normal,
    skinRoughness: skin.roughness,
    bodySkinAlbedo,
    eyeMap,
    hairAlbedo: hair.albedo,
    hairNormal: hair.normal,
    hairRoughness: hair.roughness,
    browMap,
    jerseyMap,
    denimMap,
    leatherMap,
    dispose: () => {
      for (const tex of all) tex.dispose();
    },
  };
}
