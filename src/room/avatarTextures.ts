import * as THREE from 'three';

/**
 * Shared UV coordinate landmarks for the parametric sculpted human head.
 * Both the 3D vertex sculpting (avatarHead.ts) and the 1024x1024 PBR skin
 * texture maps (albedo, normal, roughness) reference these exact coordinates
 * so pores, blush, freckles, lips, and brow hairs align sub-millimetre.
 *
 * Convention:
 *   u = 0.5 is dead-center front (+Z face midline); u = 0 / 1 is back (-Z).
 *   v = 0.0 is lower neck base; v = 1.0 is top crown of skull.
 */
export const HEAD_UV = {
  eyeU: 0.066, // +/- from 0.5
  eyeV: 0.545,
  browU: 0.068,
  browV: 0.625,
  noseTipV: 0.435,
  noseBridgeV: 0.555,
  mouthV: 0.338,
  mouthHalfU: 0.048,
  cheekU: 0.092,
  cheekV: 0.445,
  chinV: 0.245,
} as const;

export interface AvatarTextureSet {
  skinAlbedo: THREE.CanvasTexture;
  skinNormal: THREE.CanvasTexture;
  skinRoughness: THREE.CanvasTexture;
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
 * Generates coupled 512x512 skin albedo, tangent-space pore normal map, and
 * T-zone roughness map aligned to HEAD_UV landmarks.
 */
function buildSkinMaps(): {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const W = 512;
  const H = 512;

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
    // Canvas y=0 corresponds to UV v=1.0 (top of head)
    const v = 1 - py / (H - 1);
    for (let px = 0; px < W; px++) {
      const u = px / (W - 1);
      const idx = py * W + px;
      const p4 = idx * 4;

      // Multi-frequency skin mottling (hemoglobin + melanin variation)
      const macro = fbm2(u * 14 + 2.1, v * 14 + 5.7, 3) - 0.5;
      const micro = fbm2(u * 68 + 11.4, v * 68 + 3.9, 3) - 0.5;
      const pores =
        (hash2(px * 0.87, py * 0.91) - 0.5) * 0.45 +
        (smoothNoise2(u * 210, v * 210) - 0.5) * 0.55;

      // Base warm healthy youth skin tone (sRGB)
      let r = 232 + macro * 10 + micro * 5;
      let g = 186 + macro * 9 + micro * 4;
      let b = 158 + macro * 8 + micro * 4;

      // Natural rosy cheek flush
      const cheekL = gaussian2(u, v, 0.5 + HEAD_UV.cheekU, HEAD_UV.cheekV, 0.055, 0.042);
      const cheekR = gaussian2(u, v, 0.5 - HEAD_UV.cheekU, HEAD_UV.cheekV, 0.055, 0.042);
      const cheek = Math.min(1, cheekL + cheekR);
      r += cheek * 13;
      g -= cheek * 9;
      b -= cheek * 10;

      // Subtle warm flush on nose tip & chin
      const noseFlush = gaussian2(u, v, 0.5, HEAD_UV.noseTipV, 0.026, 0.026);
      const chinFlush = gaussian2(u, v, 0.5, HEAD_UV.chinV + 0.02, 0.036, 0.024);
      r += (noseFlush * 10 + chinFlush * 6);
      g -= (noseFlush * 6 + chinFlush * 4);
      b -= (noseFlush * 7 + chinFlush * 4);

      // Nostril interior soft shadow
      const nostL = gaussian2(u, v, 0.5 + 0.015, HEAD_UV.noseTipV - 0.022, 0.008, 0.008);
      const nostR = gaussian2(u, v, 0.5 - 0.015, HEAD_UV.noseTipV - 0.022, 0.008, 0.008);
      const nostrilShade = Math.min(1, nostL + nostR);
      r -= nostrilShade * 68;
      g -= nostrilShade * 64;
      b -= nostrilShade * 58;

      // Subtle youth freckles across nose bridge and upper cheeks
      const freckleZone =
        gaussian2(u, v, 0.5, HEAD_UV.noseTipV + 0.04, 0.095, 0.035);
      if (freckleZone > 0.14) {
        const cellU = Math.floor(u * 290);
        const cellV = Math.floor(v * 290);
        const fRand = hash2(cellU * 1.37, cellV * 2.13);
        if (fRand > 0.968) {
          const fu = (u * 290 - cellU) - 0.5;
          const fv = (v * 290 - cellV) - 0.5;
          const spot = Math.max(0, 1 - Math.hypot(fu, fv) * 2.4) * freckleZone;
          r -= spot * 28;
          g -= spot * 36;
          b -= spot * 38;
        }
      }

      // Soft eye socket / crease depth and subtle lower lash line
      for (const side of [-1, 1]) {
        const eyeC = 0.5 + side * HEAD_UV.eyeU;
        const underEye = gaussian2(u, v, eyeC, HEAD_UV.eyeV - 0.026, 0.034, 0.016);
        r -= underEye * 10;
        g -= underEye * 14;
        b -= underEye * 11;

        const upperCrease = gaussian2(u, v, eyeC, HEAD_UV.eyeV + 0.026, 0.036, 0.012);
        r -= upperCrease * 14;
        g -= upperCrease * 18;
        b -= upperCrease * 18;
      }

      // Sculpted natural lips with Cupid's bow & subtle oral crease
      const duMouth = Math.abs(u - 0.5) / HEAD_UV.mouthHalfU;
      if (duMouth < 1.35) {
        const bow = Math.cos(Math.min(1, duMouth) * Math.PI) * 0.004;
        const upperLip = gaussian2(
          u,
          v,
          0.5,
          HEAD_UV.mouthV + 0.011 + bow,
          HEAD_UV.mouthHalfU * 0.78,
          0.011
        );
        const lowerLip = gaussian2(
          u,
          v,
          0.5,
          HEAD_UV.mouthV - 0.013,
          HEAD_UV.mouthHalfU * 0.72,
          0.013
        );
        const lipMask = Math.min(1, upperLip + lowerLip * 0.92);
        const crease = gaussian2(
          u,
          v,
          0.5,
          HEAD_UV.mouthV - 0.001,
          HEAD_UV.mouthHalfU * 0.92,
          0.0036
        );
        // Subtle vertical lip lines
        const lipStriation = Math.sin(u * 420) * 0.04 * lipMask;
        r = r * (1 - lipMask * 0.55) + (192 - lipStriation * 40) * (lipMask * 0.55);
        g = g * (1 - lipMask * 0.62) + (116 - lipStriation * 35) * (lipMask * 0.62);
        b = b * (1 - lipMask * 0.58) + (108 - lipStriation * 30) * (lipMask * 0.58);

        // Mouth line occlusion
        r -= crease * 54;
        g -= crease * 52;
        b -= crease * 48;
      }

      // Subtle neck & under-jaw ambient tone
      if (v < 0.22) {
        const neckT = 1 - v / 0.22;
        r -= neckT * 10;
        g -= neckT * 11;
        b -= neckT * 10;
      }

      // Hairline / scalp tone under hair so parting never shows bright pink scalp
      const scalpMask = Math.max(
        0,
        Math.min(1, (v - 0.69 + Math.abs(u - 0.5) * 0.22) * 6)
      );
      if (scalpMask > 0) {
        r = r * (1 - scalpMask * 0.42) + 128 * (scalpMask * 0.42);
        g = g * (1 - scalpMask * 0.42) + 94 * (scalpMask * 0.42);
        b = b * (1 - scalpMask * 0.42) + 68 * (scalpMask * 0.42);
      }

      aImg.data[p4] = clampByte(r);
      aImg.data[p4 + 1] = clampByte(g);
      aImg.data[p4 + 2] = clampByte(b);
      aImg.data[p4 + 3] = 255;

      // Skin roughness: slightly oilier T-zone (forehead, nose bridge, lips),
      // softer matte cheeks & neck.
      const tZone =
        gaussian2(u, v, 0.5, HEAD_UV.noseBridgeV, 0.035, 0.14) +
        gaussian2(u, v, 0.5, 0.69, 0.11, 0.06);
      const lipGloss = gaussian2(u, v, 0.5, HEAD_UV.mouthV, 0.045, 0.018) * 0.2;
      const baseRough = 0.56 - Math.min(0.14, tZone * 0.12) - lipGloss + pores * 0.05;
      const rByte = clampByte(Math.max(0.28, Math.min(0.8, baseRough)) * 255);
      rImg.data[p4] = rByte;
      rImg.data[p4 + 1] = rByte;
      rImg.data[p4 + 2] = rByte;
      rImg.data[p4 + 3] = 255;

      // Micro skin relief for normal map
      heightField[idx] = pores * 0.65 + micro * 0.35;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Convert heightField -> tangent-space normal map
  const normCanvas = document.createElement('canvas');
  normCanvas.width = W;
  normCanvas.height = H;
  const nCtx = normCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(W, H);
  const strength = 2.1;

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
 * Generates an anatomical 512x512 eyeball map:
 * Mapped around the front pole (+Z) when using SphereGeometry rotated so
 * UV center (u=0.5, v=0.5) faces forward (+Z) -> actually on SphereGeometry
 * (phiStart = -PI/2), u=0.5 is +Z and v=0.5 is equator (y=0).
 */
function buildEyeTexture(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);

  // In SphereGeometry default UV, u=0.5 is -X or +Z depending on phiStart.
  // We will construct the eyeball sphere with phiStart = -Math.PI / 2 so
  // u = 0.5, v = 0.5 points squarely along +Z (forward)!
  const cx = S * 0.5;
  const cy = S * 0.5;

  // Angular radius of iris on a 24mm human eye (~11.5mm iris diameter => ~28 deg)
  // On equirectangular UV, 180 deg vertical = S pixels, 360 deg horizontal = S pixels.
  // So 1 deg vertical = S/180, 1 deg horizontal = S/360.
  const pxPerRadU = S / (Math.PI * 2);
  const pxPerRadV = S / Math.PI;
  const irisRad = 0.44; // radians (~25 deg half-angle)
  const pupilRad = 0.165;

  for (let py = 0; py < S; py++) {
    const dThetaV = (cy - py) / pxPerRadV;
    for (let px = 0; px < S; px++) {
      const dPhiU = (px - cx) / pxPerRadU;
      const rAng = Math.hypot(dPhiU, dThetaV);
      const ang = Math.atan2(dThetaV, dPhiU);
      const p4 = (py * S + px) * 4;

      if (rAng < pupilRad * 0.94) {
        // Deep optical pupil
        img.data[p4] = 10;
        img.data[p4 + 1] = 8;
        img.data[p4 + 2] = 7;
        img.data[p4 + 3] = 255;
      } else if (rAng < pupilRad * 1.06) {
        // Soft pupil-collarette transition
        const t = (rAng - pupilRad * 0.94) / (pupilRad * 0.12);
        img.data[p4] = clampByte(10 + t * 92);
        img.data[p4 + 1] = clampByte(8 + t * 56);
        img.data[p4 + 2] = clampByte(7 + t * 24);
        img.data[p4 + 3] = 255;
      } else if (rAng < irisRad) {
        // Rich radial hazel-chestnut iris stroma
        const normR = (rAng - pupilRad) / (irisRad - pupilRad);
        const fiber1 = Math.sin(ang * 44 + smoothNoise2(Math.cos(ang) * 6, Math.sin(ang) * 6) * 4.5);
        const fiber2 = Math.sin(ang * 97 + normR * 7.5);
        const crypt = smoothNoise2(Math.cos(ang) * 4 + normR * 5, Math.sin(ang) * 4 + 9.2);
        const fiberVal = fiber1 * 0.45 + fiber2 * 0.35 + (crypt - 0.5) * 0.5;

        // Warm amber-ochre inner collarette fading to deep chestnut outer stroma
        const innerMix = Math.max(0, 1 - normR * 1.45);
        let ir = 78 + innerMix * 52 + fiberVal * 26;
        let ig = 50 + innerMix * 38 + fiberVal * 19;
        let ib = 28 + innerMix * 12 + fiberVal * 10;

        // Dark limbal ring at outer iris perimeter
        if (normR > 0.78) {
          const limbus = (normR - 0.78) / 0.22;
          const dark = 1 - limbus * 0.72;
          ir *= dark;
          ig *= dark;
          ib *= dark;
        }

        img.data[p4] = clampByte(ir);
        img.data[p4 + 1] = clampByte(ig);
        img.data[p4 + 2] = clampByte(ib);
        img.data[p4 + 3] = 255;
      } else {
        // Warm natural sclera with subtle peripheral shading and delicate capillaries
        const sclT = Math.min(1, (rAng - irisRad) / 0.55);
        const limbFeather = Math.max(0, 1 - (rAng - irisRad) / 0.035);
        const veinNoise = smoothNoise2(ang * 8.5 + 3.1, rAng * 12);
        const vein = Math.max(0, 1 - Math.abs(veinNoise - 0.5) * 28) * sclT * 0.35;
        const sr = 242 - sclT * 22 - limbFeather * 36 + vein * 14;
        const sg = 236 - sclT * 30 - limbFeather * 36 - vein * 22;
        const sb = 228 - sclT * 34 - limbFeather * 34 - vein * 24;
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
 * Generates coupled 512x512 longitudinal hair fiber albedo, normal, and
 * roughness maps so every 3D hair strand renders individual sunlit hairs.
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
  const strandRough = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const wave = Math.sin(x * 0.42) * 0.25 + Math.sin(x * 1.18) * 0.2;
    strandTone[x] = 0.8 + (rng() - 0.5) * 0.36 + wave * 0.2;
    strandRough[x] = 0.42 + (rng() - 0.5) * 0.16;
  }

  for (let y = 0; y < H; y++) {
    // v along strand length: root (y=H) is slightly darker, mid-shaft brighter
    const v = 1 - y / (H - 1);
    const rootShade = 0.72 + 0.34 * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.5);
    for (let x = 0; x < W; x++) {
      const p4 = (y * W + x) * 4;
      const sway = Math.sin(v * 9.0 + x * 0.04) * 1.2;
      const sx = ((Math.round(x + sway) % W) + W) % W;
      const sxNext = (sx + 1) % W;
      const t = strandTone[sx] * rootShade;

      // Warm chestnut brown fibers (tinted further by material color/vertexColor)
      aImg.data[p4] = clampByte(228 * t);
      aImg.data[p4 + 1] = clampByte(214 * t);
      aImg.data[p4 + 2] = clampByte(200 * t);
      aImg.data[p4 + 3] = 255;

      const rByte = clampByte(Math.max(0.22, Math.min(0.75, strandRough[sx])) * 255);
      rImg.data[p4] = rByte;
      rImg.data[p4 + 1] = rByte;
      rImg.data[p4 + 2] = rByte;
      rImg.data[p4 + 3] = 255;

      // Cross-fiber normal ridge
      const slopeX = (strandTone[sx] - strandTone[sxNext]) * 2.8;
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

/**
 * Generates feathered eyebrow texture with directional angled brow hairs.
 */
function buildBrowTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 64;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  const rng = mulberry32(9913);
  for (let i = 0; i < 360; i++) {
    const t = rng();
    const x = 10 + t * (W - 20);
    const archY = H * (0.58 - Math.sin(t * Math.PI) * 0.24);
    const spread = (rng() - 0.5) * H * (0.48 - t * 0.2);
    const y = archY + spread;
    const len = 8 + rng() * 11;
    const angle = -0.35 - t * 0.45 + (rng() - 0.5) * 0.16;
    const alpha = (0.35 + rng() * 0.55) * Math.sin(t * Math.PI) * 1.15;

    ctx.strokeStyle = `rgba(${56 + Math.floor(rng() * 26)}, ${38 + Math.floor(rng() * 18)}, ${24 + Math.floor(rng() * 14)}, ${Math.min(0.95, alpha).toFixed(2)})`;
    ctx.lineWidth = 0.8 + rng() * 0.9;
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

/** Woven cotton, denim twill, and sneaker leather grain at avatar scale. */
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
