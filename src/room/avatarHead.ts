import * as THREE from 'three';
import { HEAD_UV, type AvatarTextureSet } from './avatarTextures';

export interface HeadRig {
  root: THREE.Group;
  leftEye: THREE.Group;
  rightEye: THREE.Group;
  leftUpperLid: THREE.Group;
  rightUpperLid: THREE.Group;
  leftLowerLid: THREE.Group;
  rightLowerLid: THREE.Group;
  leftBrow: THREE.Group;
  rightBrow: THREE.Group;
  fringePivot: THREE.Group;
  crownPivot: THREE.Group;
  backHairPivot: THREE.Group;
  dispose: () => void;
}

/**
 * Physically motivated dual-lobe warm dermal scatter + grazing Fresnel
 * translucency lobe for MeshPhysicalMaterial (Three.js r187 RE_Direct_Physical).
 */
export function applyHumanSkinSSS(material: THREE.MeshPhysicalMaterial): void {
  material.customProgramCacheKey = () => 'human-skin-sss-v2';
  material.onBeforeCompile = (shader) => {
    const target = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
    if (!shader.fragmentShader.includes(target)) return;
    shader.fragmentShader = shader.fragmentShader.replace(
      target,
      `
      float rawDotNL = dot( geometryNormal, directLight.direction );
      float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
      float wrapSSS = saturate( ( rawDotNL + 0.45 ) / 1.45 );
      float scatterBand = smoothstep( -0.38, 0.24, rawDotNL ) * ( 1.0 - smoothstep( 0.14, 0.85, rawDotNL ) );
      float rimScatter = pow( 1.0 - dotNV, 2.4 ) * saturate( -rawDotNL * 0.5 + 0.55 );
      vec3 sssTint = vec3( 0.98, 0.43, 0.28 );
      vec3 dermalScatter = directLight.color * material.diffuseColor * sssTint * ( 0.16 * wrapSSS + 0.24 * scatterBand + 0.12 * rimScatter );
      reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F ) + dermalScatter * ( 1.0 - F );
      `
    );
  };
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

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function buildWarpedAxis(
  segments: number,
  weightFn: (x: number) => number
): Float32Array {
  const SAMPLES = 2048;
  const cdf = new Float64Array(SAMPLES + 1);
  let total = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    cdf[i] = total;
    if (i < SAMPLES) {
      total += weightFn((i + 0.5) / SAMPLES);
    }
  }
  const out = new Float32Array(segments + 1);
  let ptr = 0;
  for (let k = 0; k <= segments; k++) {
    const target = (k / segments) * total;
    while (ptr < SAMPLES - 1 && cdf[ptr + 1] < target) {
      ptr++;
    }
    const a = cdf[ptr];
    const b = cdf[ptr + 1];
    const frac = b > a ? (target - a) / (b - a) : 0;
    out[k] = (ptr + frac) / SAMPLES;
  }
  out[0] = 0;
  out[segments] = 1;
  return out;
}

/**
 * Seamless neck-to-crown sculpted human surface of an 11-year-old British boy.
 * Closes smoothly to a spherical cranial apex (rx = rz = 0) at v = 1.0.
 */
export function sampleHeadSurface(
  u: number,
  v: number,
  target = new THREE.Vector3()
): THREE.Vector3 {
  const theta = (u - 0.5) * Math.PI * 2;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const frontMask = Math.max(0, cosT);
  const sideAbs = Math.abs(sinT);

  // Height spans from inside collar (-0.068 m) up to rounded skull vertex (+0.194 m)
  const yBase = -0.068 + v * 0.262;

  // Lower cervical neck with sternocleidomastoid fullness
  const neckBaseFlare = (1 - smoothstep(0.0, 0.075, v)) * 0.0055;
  const sternocleido =
    (1 - smoothstep(0.02, 0.16, v)) *
    Math.exp(-Math.pow((Math.abs(u - 0.5) - 0.125) / 0.06, 2)) *
    0.0024;
  const neckRx = 0.04 + neckBaseFlare + sternocleido;
  const neckRz = 0.042 + neckBaseFlare;

  // Cranial-facial envelope above neckEndV, closing with true spherical dome tangent (zero crown cone)
  const hv = clamp01((v - HEAD_UV.neckEndV) / (1 - HEAD_UV.neckEndV));
  const domeT = clamp01((v - 0.56) / 0.44);
  const crownCap = Math.sqrt(Math.max(0, 1 - domeT * domeT));
  const craniumFullness = smoothstep(0.24, 0.68, hv);
  const jawTaper = 1 - (1 - smoothstep(0.05, 0.44, hv)) * 0.25;

  let headRx = (0.068 + craniumFullness * 0.006) * jawTaper * crownCap;
  let headRz = (0.088 + craniumFullness * 0.007) * crownCap;

  // Defined mandibular jawline & gonial angle
  const mandibleAngle =
    Math.exp(-Math.pow((v - 0.25) / 0.055, 2)) *
    Math.exp(-Math.pow((Math.abs(u - 0.5) - 0.138) / 0.05, 2)) *
    0.0065;
  headRx += mandibleAngle * crownCap;

  // Subtle temporal hollow
  const templeFlat =
    Math.exp(-Math.pow((v - 0.58) / 0.14, 2)) *
    Math.pow(sideAbs, 2.3) *
    0.0046;
  headRx = Math.max(0, headRx - templeFlat * crownCap);

  // Smooth transition from cylindrical neck into forward jawline & posterior occiput
  const headBlendFront = smoothstep(0.145, 0.222, v);
  const headBlendBack = smoothstep(0.16, 0.42, v);
  const headBlend = frontMask * headBlendFront + (1 - frontMask) * headBlendBack;

  const rx = neckRx * (1 - headBlend) + headRx * headBlend;
  const rz = neckRz * (1 - headBlend) + headRz * headBlend;

  const zShift =
    (-0.006 * (1 - headBlend) +
      smoothstep(0.14, 0.34, v) * 0.006 * frontMask -
      smoothstep(0.45, 0.78, v) * 0.007 * (1 - frontMask)) *
    crownCap;

  let x = sinT * rx;
  let z = cosT * rz + zShift;
  let y = yBase;

  if (frontMask > 0.02 && v > 0.12 && v < 0.88) {
    const faceGate = smoothstep(0.12, 0.195, v) * (1 - smoothstep(0.76, 0.88, v));

    // 1. Orbital sockets + supraorbital brow ridge + glabella
    const orbL = gaussian2(u, v, 0.5 + HEAD_UV.eyeU, HEAD_UV.eyeV, 0.029, 0.032);
    const orbR = gaussian2(u, v, 0.5 - HEAD_UV.eyeU, HEAD_UV.eyeV, 0.029, 0.032);
    const orbital = Math.min(1, orbL + orbR);
    z -= orbital * 0.0102 * faceGate;

    const browL = gaussian2(u, v, 0.5 + HEAD_UV.browU, HEAD_UV.browV, 0.033, 0.019);
    const browR = gaussian2(u, v, 0.5 - HEAD_UV.browU, HEAD_UV.browV, 0.033, 0.019);
    const glabella = gaussian2(u, v, 0.5, HEAD_UV.browV - 0.008, 0.018, 0.018);
    z += (Math.min(1, browL + browR) * 0.0036 + glabella * 0.002) * faceGate;

    // 2. Sculpted zygomatic cheekbones + lean sub-malar cheek plane
    const cheekL = gaussian2(u, v, 0.5 + HEAD_UV.cheekU, HEAD_UV.cheekV + 0.018, 0.044, 0.036);
    const cheekR = gaussian2(u, v, 0.5 - HEAD_UV.cheekU, HEAD_UV.cheekV + 0.018, 0.044, 0.036);
    const cheeks = Math.min(1, cheekL + cheekR);
    const subMalarL = gaussian2(u, v, 0.5 + 0.105, 0.355, 0.035, 0.042);
    const subMalarR = gaussian2(u, v, 0.5 - 0.105, 0.355, 0.035, 0.042);
    const subMalar = Math.min(1, subMalarL + subMalarR);
    z += (cheeks * 0.0064 - subMalar * 0.0028) * faceGate;
    x += sinT * cheeks * 0.0028 * faceGate;

    // 3. Natural pre-teen chin mental protuberance & clean submental under-jaw tuck
    const chin = gaussian2(u, v, 0.5, HEAD_UV.chinV, 0.028, 0.024);
    const submental = gaussian2(u, v, 0.5, HEAD_UV.neckEndV + 0.02, 0.052, 0.02);
    z += (chin * 0.007 - submental * 0.0048) * faceGate;
    y -= chin * 0.002 * faceGate;

    // 4. Sculpted nose: bridge -> tip -> alar wings -> creases -> nostrils
    const bridge = gaussian2(u, v, 0.5, 0.5, 0.0135, 0.06);
    const tip = gaussian2(u, v, 0.5, HEAD_UV.noseTipV, 0.014, 0.02);
    const alaeL = gaussian2(u, v, 0.5 + 0.0145, HEAD_UV.noseTipV - 0.01, 0.0085, 0.011);
    const alaeR = gaussian2(u, v, 0.5 - 0.0145, HEAD_UV.noseTipV - 0.01, 0.0085, 0.011);
    const alarCreaseL = gaussian2(u, v, 0.5 + 0.021, HEAD_UV.noseTipV - 0.007, 0.0045, 0.012);
    const alarCreaseR = gaussian2(u, v, 0.5 - 0.021, HEAD_UV.noseTipV - 0.007, 0.0045, 0.012);
    const nostL = gaussian2(u, v, 0.5 + 0.0115, HEAD_UV.noseTipV - 0.019, 0.0054, 0.0055);
    const nostR = gaussian2(u, v, 0.5 - 0.0115, HEAD_UV.noseTipV - 0.019, 0.0054, 0.0055);

    z +=
      (bridge * 0.0098 +
        tip * 0.015 +
        Math.min(1, alaeL + alaeR) * 0.0052 -
        Math.min(1, alarCreaseL + alarCreaseR) * 0.0018) *
      faceGate;
    z -= Math.min(1, nostL + nostR) * 0.0042 * faceGate;
    y -= tip * 0.003 * faceGate;

    // 5. Philtrum hollow + ridges, Cupid's bow, sculpted upper/lower lips, oral corners
    const philtrum = gaussian2(u, v, 0.5, HEAD_UV.mouthV + 0.027, 0.009, 0.015);
    const philRidgeL = gaussian2(u, v, 0.5 + 0.012, HEAD_UV.mouthV + 0.025, 0.0045, 0.014);
    const philRidgeR = gaussian2(u, v, 0.5 - 0.012, HEAD_UV.mouthV + 0.025, 0.0045, 0.014);
    z += (-philtrum * 0.0019 + Math.min(1, philRidgeL + philRidgeR) * 0.0011) * faceGate;

    const duMouth = Math.abs(u - 0.5) / HEAD_UV.mouthHalfU;
    if (duMouth < 1.4) {
      const bow = Math.cos(Math.min(1, duMouth) * Math.PI) * 0.0032;
      const cornerFade = Math.max(0, 1 - Math.pow(duMouth / 1.2, 2.2));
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
        0.0108
      );
      const crease = gaussian2(
        u,
        v,
        0.5,
        HEAD_UV.mouthV - 0.001,
        HEAD_UV.mouthHalfU * 0.9,
        0.0032
      );
      z +=
        (upperLip * 0.0055 * cornerFade +
          lowerLip * 0.0064 * cornerFade -
          crease * 0.0038) *
        faceGate;
    }

    const chinCrease = gaussian2(u, v, 0.5, HEAD_UV.mouthV - 0.031, 0.028, 0.011);
    z -= chinCrease * 0.0025 * faceGate;

    const cornerL = gaussian2(u, v, 0.5 + HEAD_UV.mouthHalfU * 0.92, HEAD_UV.mouthV, 0.009, 0.0075);
    const cornerR = gaussian2(u, v, 0.5 - HEAD_UV.mouthHalfU * 0.92, HEAD_UV.mouthV, 0.009, 0.0075);
    z -= Math.min(1, cornerL + cornerR) * 0.0026 * faceGate;
  }

  return target.set(x, y, z);
}

function buildSculptedHeadGeometry(): THREE.BufferGeometry {
  const segU = 140;
  const segV = 108;
  const cols = segU + 1;
  const rows = segV + 1;
  const vertCount = cols * rows;

  const uAxis = buildWarpedAxis(
    segU,
    (u) => 1 + 3.4 * Math.exp(-Math.pow((u - 0.5) / 0.145, 2))
  );
  const vAxis = buildWarpedAxis(
    segV,
    (v) => 1 + 3.2 * Math.exp(-Math.pow((v - 0.45) / 0.22, 2))
  );

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const temp = new THREE.Vector3();

  for (let row = 0; row < rows; row++) {
    const v = vAxis[row];
    for (let col = 0; col < cols; col++) {
      const u = uAxis[col];
      sampleHeadSurface(u, v, temp);
      const idx = row * cols + col;
      positions[idx * 3] = temp.x;
      positions[idx * 3 + 1] = temp.y;
      positions[idx * 3 + 2] = temp.z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  const indices: number[] = [];
  for (let row = 0; row < segV; row++) {
    for (let col = 0; col < segU; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = (row + 1) * cols + col;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let row = 0; row < rows; row++) {
    const i0 = row * cols;
    const i1 = row * cols + segU;
    const nx = (norm.getX(i0) + norm.getX(i1)) * 0.5;
    const ny = (norm.getY(i0) + norm.getY(i1)) * 0.5;
    const nz = (norm.getZ(i0) + norm.getZ(i1)) * 0.5;
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i0, nx / len, ny / len, nz / len);
    norm.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  norm.needsUpdate = true;
  geo.computeTangents();
  return geo;
}

function buildSculptedEarGeometry(side: -1 | 1): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.02, 22, 18);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = y / 0.02;
    const nz = z / 0.02;
    const radial = Math.hypot(ny, nz);

    x *= 0.34;
    y *= 1.18;
    z *= 0.76;

    const outerFace = side * x > 0;
    if (outerFace) {
      const concha = Math.exp(-Math.pow(radial / 0.52, 2));
      const helix = Math.exp(-Math.pow((radial - 0.85) / 0.17, 2));
      const tragus = Math.exp(-Math.pow((nz - 0.55) / 0.25, 2) - Math.pow((ny + 0.15) / 0.28, 2));
      x -= side * concha * 0.0044;
      x += side * helix * 0.0022;
      x += side * tragus * 0.0018;
    }

    if (ny < -0.45) {
      z *= 0.84;
      y -= 0.0018;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildEyelidGeometry(isUpper: boolean): THREE.BufferGeometry {
  const radius = 0.0135;
  const halfPhi = 0.78;
  const phiStart = Math.PI * 0.5 - halfPhi;
  const phiLength = halfPhi * 2;
  const thetaStart = isUpper ? 0.18 : Math.PI * 0.49;
  const thetaLength = isUpper ? Math.PI * 0.5 - 0.18 : Math.PI * 0.42;

  const geo = new THREE.SphereGeometry(
    radius,
    22,
    14,
    phiStart,
    phiLength,
    thetaStart,
    thetaLength
  );

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const edgeCurve = Math.pow(Math.min(1, Math.abs(x) / 0.0098), 2);
    if (isUpper && y < 0.0026) {
      y -= edgeCurve * 0.002;
    } else if (!isUpper && y > -0.0026) {
      y += edgeCurve * 0.0017;
    }
    z -= edgeCurve * 0.0024;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildTaperedHairStrand(
  points: THREE.Vector3[],
  baseWidth: number,
  baseThick: number,
  tipScale: number,
  rootColor: THREE.Color,
  tipColor: THREE.Color,
  steps = 10,
  radialSegs = 5
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.45);
  const ringCount = steps + 1;
  const cols = radialSegs + 1;
  const vertCount = ringCount * cols;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const radialRef = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const colTmp = new THREE.Color();

  for (let i = 0; i < ringCount; i++) {
    const t = i / steps;
    curve.getPointAt(t, pt);
    curve.getTangentAt(t, tangent).normalize();

    radialRef.set(pt.x, pt.y - 0.08, pt.z).normalize();
    if (Math.abs(tangent.dot(radialRef)) > 0.94) {
      radialRef.set(0, 1, 0);
    }
    binormal.crossVectors(tangent, radialRef).normalize();
    normal.crossVectors(binormal, tangent).normalize();

    const taper =
      (1 - Math.pow(t, 1.45) * (1 - tipScale)) *
      (0.9 + 0.16 * Math.sin(t * Math.PI));
    const w = baseWidth * taper;
    const h = baseThick * taper;

    colTmp.copy(rootColor).lerp(tipColor, Math.pow(t, 0.72));

    for (let j = 0; j < cols; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const vx = pt.x + binormal.x * cosA * w + normal.x * sinA * h;
      const vy = pt.y + binormal.y * cosA * w + normal.y * sinA * h;
      const vz = pt.z + binormal.z * cosA * w + normal.z * sinA * h;

      const idx = i * cols + j;
      positions[idx * 3] = vx;
      positions[idx * 3 + 1] = vy;
      positions[idx * 3 + 2] = vz;

      uvs[idx * 2] = j / radialSegs;
      uvs[idx * 2 + 1] = 1 - t;

      colors[idx * 3] = colTmp.r;
      colors[idx * 3 + 1] = colTmp.g;
      colors[idx * 3 + 2] = colTmp.b;
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, c, d);
      indices.push(a, d, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Flush matte root-shadow layer hugging the closed cranial dome (+0.4mm)
 * beneath the 3D hair locks so partings show shaded roots with zero bare skin.
 */
function buildScalpRootShadowGeometry(): THREE.BufferGeometry {
  const segU = 64;
  const segV = 36;
  const cols = segU + 1;
  const rows = segV + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const colors = new Float32Array(cols * rows * 3);
  const indices: number[] = [];
  const temp = new THREE.Vector3();
  const rootColor = new THREE.Color('#7f6137');
  const midColor = new THREE.Color('#a8874e');
  const tmpCol = new THREE.Color();

  for (let r = 0; r < rows; r++) {
    const rv = r / segV;
    for (let c = 0; c < cols; c++) {
      const u = c / segU;
      const frontDist = Math.abs(u - 0.5);
      const sideT = clamp01((frontDist - 0.145) / 0.165);
      const vMin = 0.735 - sideT * sideT * (3 - 2 * sideT) * 0.44;
      const v = vMin + rv * (1 - vMin);

      sampleHeadSurface(u, v, temp);
      const outDir = new THREE.Vector3(temp.x, temp.y - 0.08, temp.z).normalize();
      const volumeLift = 0.0008 + Math.sin(rv * Math.PI * 0.85) * 0.0028;
      temp.addScaledVector(outDir, volumeLift);

      const idx = r * cols + c;
      positions[idx * 3] = temp.x;
      positions[idx * 3 + 1] = temp.y;
      positions[idx * 3 + 2] = temp.z;
      uvs[idx * 2] = (u * 5) % 1;
      uvs[idx * 2 + 1] = rv;

      tmpCol.copy(rootColor).lerp(midColor, rv * 0.7);
      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }
  }

  for (let r = 0; r < segV; r++) {
    for (let c = 0; c < segU; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const cc = (r + 1) * cols + c;
      const d = cc + 1;
      indices.push(a, b, d);
      indices.push(a, d, cc);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function deterministicRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildRealisticHead(
  textures: AvatarTextureSet,
  materialsToDispose: THREE.Material[]
): HeadRig {
  const root = new THREE.Group();
  root.name = 'boy-sculpted-head';

  const skinMat = new THREE.MeshPhysicalMaterial({
    map: textures.skinAlbedo,
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: textures.skinRoughness,
    roughness: 1.0,
    metalness: 0,
    clearcoat: 0.08,
    clearcoatRoughness: 0.56,
    sheen: 0.24,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#f4b49e'),
    envMapIntensity: 0.36,
  });
  applyHumanSkinSSS(skinMat);

  const skinEarMat = new THREE.MeshPhysicalMaterial({
    color: '#ebb498',
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.5,
    metalness: 0,
    sheen: 0.44,
    sheenColor: new THREE.Color('#f5a28a'),
    sheenRoughness: 0.65,
    envMapIntensity: 0.34,
  });
  applyHumanSkinSSS(skinEarMat);

  const headGeo = buildSculptedHeadGeometry();
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  root.add(headMesh);

  for (const side of [-1, 1] as const) {
    const earGeo = buildSculptedEarGeometry(side);
    const earAnchor = sampleHeadSurface(0.5 + side * 0.245, 0.495);
    const ear = new THREE.Mesh(earGeo, skinEarMat);
    ear.position.set(earAnchor.x + side * 0.0018, earAnchor.y, earAnchor.z - 0.004);
    ear.rotation.y = side * -0.25;
    ear.rotation.x = -0.14;
    ear.castShadow = true;
    ear.receiveShadow = true;
    root.add(ear);
  }

  // Multi-Layer Blue-Grey-Green Eyes + Front Cornea + Articulated Eyelids
  const eyeMat = new THREE.MeshPhysicalMaterial({
    map: textures.eyeMap,
    roughness: 0.12,
    metalness: 0,
    clearcoat: 0.75,
    clearcoatRoughness: 0.04,
    envMapIntensity: 0.85,
  });
  const corneaMat = new THREE.MeshPhysicalMaterial({
    color: '#000000',
    roughness: 0.01,
    metalness: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.01,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    envMapIntensity: 1.6,
  });
  const lidMat = new THREE.MeshPhysicalMaterial({
    color: '#e2ae93',
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughness: 0.52,
    metalness: 0,
    sheen: 0.24,
    sheenColor: new THREE.Color('#f2b39c'),
    side: THREE.DoubleSide,
    envMapIntensity: 0.32,
  });
  applyHumanSkinSSS(lidMat);

  const lashMat = new THREE.MeshStandardMaterial({
    color: '#4e3b25',
    roughness: 0.78,
    metalness: 0,
  });
  const caruncleMat = new THREE.MeshPhysicalMaterial({
    color: '#d89288',
    roughness: 0.3,
    clearcoat: 0.6,
  });

  const buildEye = (side: -1 | 1) => {
    const socketPos = sampleHeadSurface(0.5 + side * HEAD_UV.eyeU, HEAD_UV.eyeV);
    const eyeSocket = new THREE.Group();
    eyeSocket.position.set(socketPos.x, socketPos.y + 0.0008, socketPos.z - 0.0026);
    root.add(eyeSocket);

    const eyeballPivot = new THREE.Group();
    eyeSocket.add(eyeballPivot);

    const eyeball = new THREE.Mesh(
      new THREE.SphereGeometry(0.0128, 28, 22, -Math.PI / 2, Math.PI * 2, 0, Math.PI),
      eyeMat
    );
    eyeballPivot.add(eyeball);

    const cornea = new THREE.Mesh(
      new THREE.SphereGeometry(0.0132, 22, 16, Math.PI * 0.5 - 0.55, 1.1, Math.PI * 0.5 - 0.55, 1.1),
      corneaMat
    );
    eyeballPivot.add(cornea);

    const caruncle = new THREE.Mesh(
      new THREE.SphereGeometry(0.002, 8, 6),
      caruncleMat
    );
    caruncle.scale.set(0.65, 0.68, 1.0);
    caruncle.position.set(-side * 0.01, -0.0008, 0.0076);
    eyeSocket.add(caruncle);

    const upperLid = new THREE.Group();
    const upperLidMesh = new THREE.Mesh(buildEyelidGeometry(true), lidMat);
    upperLid.add(upperLidMesh);

    const lashCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.0098, 0.0014, 0.0087),
      new THREE.Vector3(-0.005, 0.0004, 0.0127),
      new THREE.Vector3(0, 0.0001, 0.0137),
      new THREE.Vector3(0.005, 0.0004, 0.0127),
      new THREE.Vector3(0.0098, 0.0014, 0.0087),
    ]);
    const lashMesh = new THREE.Mesh(
      new THREE.TubeGeometry(lashCurve, 14, 0.00044, 5, false),
      lashMat
    );
    upperLid.add(lashMesh);
    upperLid.rotation.x = -0.25;
    eyeSocket.add(upperLid);

    const lowerLid = new THREE.Group();
    const lowerLidMesh = new THREE.Mesh(buildEyelidGeometry(false), lidMat);
    lowerLid.add(lowerLidMesh);
    lowerLid.rotation.x = 0.24;
    eyeSocket.add(lowerLid);

    return { eye: eyeballPivot, upperLid, lowerLid };
  };

  const leftEyeAsm = buildEye(1);
  const rightEyeAsm = buildEye(-1);

  // 42 curved overlapping 3D ash-blond eyebrow hairs per brow
  const browMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.72,
    metalness: 0,
    sheen: 0.3,
    sheenColor: new THREE.Color('#dcc89e'),
    vertexColors: true,
    envMapIntensity: 0.36,
  });

  const browRng = deterministicRand(7741);
  const browRootCol = new THREE.Color('#6b512f');
  const browTipCol = new THREE.Color('#96774a');

  const buildBrow = (side: -1 | 1): THREE.Group => {
    const browGroup = new THREE.Group();
    for (let i = 0; i < 42; i++) {
      const t = i / 41;
      const uMid = 0.5 + side * (HEAD_UV.browU - 0.02 + t * 0.044);
      const archV = Math.sin(t * Math.PI) * 0.0052 - t * 0.0024;
      const vRow = HEAD_UV.browV + archV + (browRng() - 0.5) * 0.0095;

      const rootPt = sampleHeadSurface(uMid, vRow);
      const out = new THREE.Vector3(rootPt.x, rootPt.y - 0.08, rootPt.z).normalize();
      rootPt.addScaledVector(out, 0.0003);

      const lenU = side * (0.0044 + t * 0.004) * (0.85 + browRng() * 0.3);
      const lenV = (0.0054 - t * 0.0074) * (0.85 + browRng() * 0.3);

      const midPt = sampleHeadSurface(uMid + lenU * 0.5, vRow + lenV * 0.5);
      const midOut = new THREE.Vector3(midPt.x, midPt.y - 0.08, midPt.z).normalize();
      midPt.addScaledVector(midOut, 0.00105);

      const tipPt = sampleHeadSurface(uMid + lenU, vRow + lenV);
      const tipOut = new THREE.Vector3(tipPt.x, tipPt.y - 0.08, tipPt.z).normalize();
      tipPt.addScaledVector(tipOut, 0.00075);

      const thickness = (0.00074 - Math.pow(t, 1.5) * 0.00022) * (0.88 + browRng() * 0.24);
      const geo = buildTaperedHairStrand(
        [rootPt, midPt, tipPt],
        thickness,
        thickness * 0.85,
        0.2,
        browRootCol,
        browTipCol,
        4,
        4
      );
      const hair = new THREE.Mesh(geo, browMat);
      browGroup.add(hair);
    }
    root.add(browGroup);
    return browGroup;
  };

  const leftBrow = buildBrow(1);
  const rightBrow = buildBrow(-1);

  const scalpRootMat = new THREE.MeshStandardMaterial({
    map: textures.hairAlbedo,
    roughness: 0.98,
    metalness: 0,
    vertexColors: true,
    envMapIntensity: 0.1,
  });
  const scalpGeo = buildScalpRootShadowGeometry();
  const scalpMesh = new THREE.Mesh(scalpGeo, scalpRootMat);
  scalpMesh.castShadow = false;
  scalpMesh.receiveShadow = true;
  root.add(scalpMesh);

  // Volumetric layered blond British boy hair (~360 silky curved ribbon locks, smooth crown whorl)
  const hairMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    map: textures.hairAlbedo,
    normalMap: textures.hairNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: textures.hairRoughness,
    roughness: 0.92,
    metalness: 0,
    anisotropy: 0.45,
    anisotropyRotation: Math.PI * 0.5,
    sheen: 0.34,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color('#f4e2b8'),
    vertexColors: true,
    envMapIntensity: 0.32,
  });

  const fringePivot = new THREE.Group();
  fringePivot.position.set(0, 0.12, 0.068);
  root.add(fringePivot);

  const crownPivot = new THREE.Group();
  crownPivot.position.set(0, 0.158, -0.01);
  root.add(crownPivot);

  const backHairPivot = new THREE.Group();
  backHairPivot.position.set(0, 0.088, -0.06);
  root.add(backHairPivot);

  const rng = deterministicRand(20283);
  const rootPalette = [
    new THREE.Color('#86693d'),
    new THREE.Color('#967747'),
    new THREE.Color('#7c5f36'),
  ];
  const tipPalette = [
    new THREE.Color('#ceb072'),
    new THREE.Color('#dac086'),
    new THREE.Color('#c2a164'),
    new THREE.Color('#e2cb95'),
  ];

  const addStrand = (
    parent: THREE.Group,
    worldPoints: THREE.Vector3[],
    width: number,
    thick: number,
    tipScale = 0.14,
    steps = 10
  ) => {
    const localPts = worldPoints.map((p) => p.clone().sub(parent.position));
    const rc = rootPalette[Math.floor(rng() * rootPalette.length)];
    const tc = tipPalette[Math.floor(rng() * tipPalette.length)];
    const geo = buildTaperedHairStrand(localPts, width, thick, tipScale, rc, tc, steps, 5);
    const mesh = new THREE.Mesh(geo, hairMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };

  const headPoint = (u: number, v: number, lift: number): THREE.Vector3 => {
    const p = sampleHeadSurface(u, v);
    const out = new THREE.Vector3(p.x, p.y - 0.08, p.z).normalize();
    return p.addScaledVector(out, lift);
  };

  // Layer A1: Smooth rounded cranial dome locks hugging the spherical vertex whorl
  for (let i = 0; i < 96; i++) {
    const uDir = (i / 96 + (rng() - 0.5) * 0.014 + 1) % 1;
    const lift = 0.0035 + rng() * 0.0042;
    const p0 = headPoint((uDir + 0.03) % 1, 0.99 - rng() * 0.02, 0.0004);
    const p1 = headPoint(uDir, 0.89 - rng() * 0.03, 0.0022 + lift * 0.42);
    const p2 = headPoint(uDir, 0.77 - rng() * 0.04, lift + 0.0014);
    const p3 = headPoint((uDir + (rng() - 0.5) * 0.018 + 1) % 1, 0.65 - rng() * 0.05, lift * 0.45);
    addStrand(crownPivot, [p0, p1, p2, p3], 0.007 + rng() * 0.0026, 0.0021 + rng() * 0.0008, 0.16, 10);
  }

  // Layer A2: Mid-crown tousled layering radiating forward/sideways from soft whorl
  for (let i = 0; i < 64; i++) {
    const t = i / 64;
    const uTarget = 0.1 + t * 0.8 + (rng() - 0.5) * 0.04;
    const vStart = 0.89 + (rng() - 0.5) * 0.05;
    const uStart = 0.56 + (uTarget - 0.56) * 0.28 + (rng() - 0.5) * 0.04;
    const lift = 0.0042 + rng() * 0.0048;
    const p0 = headPoint(uStart, vStart, 0.0008);
    const p1 = headPoint(uStart + (uTarget - uStart) * 0.45, vStart * 0.72 + 0.21, lift + 0.0024);
    const p2 = headPoint(uTarget, 0.71 - rng() * 0.05, lift + 0.0016);
    const p3 = headPoint(uTarget + (rng() - 0.5) * 0.02, 0.59 - rng() * 0.05, lift * 0.42);
    addStrand(crownPivot, [p0, p1, p2, p3], 0.006 + rng() * 0.0024, 0.0019 + rng() * 0.0008, 0.12, 10);
  }

  // Layer B: Soft side-swept forehead fringe clearing both eyes and brows cleanly
  for (let i = 0; i < 72; i++) {
    const frac = i / 71;
    const uStart = 0.34 + frac * 0.32 + (rng() - 0.5) * 0.02;
    const partSweep = uStart > 0.58 ? 0.018 : -0.042;
    const sweep = partSweep + (frac - 0.5) * 0.03 + (rng() - 0.5) * 0.014;
    const uEnd = uStart + sweep;
    const endV = 0.672 + Math.sin(frac * Math.PI) * 0.016 + (rng() - 0.5) * 0.02;
    const lift = 0.0045 + (i % 3) * 0.002 + rng() * 0.0022;

    const p0 = headPoint(uStart, 0.87 - rng() * 0.04, 0.0012);
    const p1 = headPoint((uStart + uEnd) * 0.5, 0.775, lift + 0.003);
    const p2 = headPoint(uEnd, (0.775 + endV) * 0.5, lift + 0.002);
    const p3 = headPoint(uEnd + sweep * 0.24, endV, lift * 0.52);
    addStrand(fringePivot, [p0, p1, p2, p3], 0.0054 + rng() * 0.0022, 0.0018 + rng() * 0.0007, 0.1, 10);
  }

  // Layer C: Side sweeps, temple tapers & fine sideburns framing ears
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 36; i++) {
      const frac = i / 35;
      const isSideburn = i >= 30;
      const u0 = isSideburn
        ? 0.5 + side * (0.175 + ((i - 30) / 5) * 0.03)
        : 0.5 + side * (0.14 + frac * 0.17);
      const u1 = u0 + side * (isSideburn ? 0.008 : 0.016);
      const v0 = isSideburn ? 0.66 - (i - 30) * 0.01 : 0.79 - frac * 0.08;
      const vEnd = isSideburn
        ? 0.47 + (rng() - 0.5) * 0.03
        : 0.42 + (1 - frac) * 0.09 + (rng() - 0.5) * 0.036;
      const lift = isSideburn ? 0.0028 + rng() * 0.0014 : 0.0046 + (i % 2) * 0.0022 + rng() * 0.0018;

      const p0 = headPoint(u0, v0, 0.0012);
      const p1 = headPoint(u0 + side * 0.006, (v0 + vEnd) * 0.54, lift + 0.0026);
      const p2 = headPoint(u1, (v0 + vEnd) * 0.46, lift + 0.0014);
      const p3 = headPoint(u1 - side * 0.008, vEnd, lift * 0.34);
      const w = isSideburn ? 0.003 + rng() * 0.0012 : 0.0052 + rng() * 0.0024;
      const th = isSideburn ? 0.0012 + rng() * 0.0005 : 0.0022 + rng() * 0.0009;
      addStrand(crownPivot, [p0, p1, p2, p3], w, th, 0.1, 9);
    }
  }

  // Layer D: Back & nape layered locks from upper occiput (0.86) down to tapered nape hairline (0.24..0.34)
  for (let i = 0; i < 88; i++) {
    const frac = i / 87;
    const u = frac < 0.5 ? frac * 0.48 : 0.76 + (frac - 0.5) * 0.48;
    const vTop = 0.86 - rng() * 0.14;
    const centerDist = Math.abs(u < 0.5 ? u : 1 - u);
    const vBot = 0.24 + centerDist * 0.12 + rng() * 0.07;
    const lift = 0.0046 + (i % 3) * 0.0025 + rng() * 0.0024;

    const p0 = headPoint(u, vTop, 0.0015);
    const p1 = headPoint(u + (rng() - 0.5) * 0.018, vTop * 0.68 + vBot * 0.32, lift + 0.0032);
    const p2 = headPoint(u + (rng() - 0.5) * 0.022, vTop * 0.32 + vBot * 0.68, lift + 0.002);
    const p3 = headPoint(u + (rng() - 0.5) * 0.016, vBot, lift * 0.3);
    addStrand(backHairPivot, [p0, p1, p2, p3], 0.0054 + rng() * 0.0026, 0.0025 + rng() * 0.001, 0.08, 9);
  }

  // Layer E: Fine wispy flyaways along hairline & crown
  for (let i = 0; i < 36; i++) {
    const isFront = i < 18;
    const uBase = isFront ? 0.36 + (i / 17) * 0.28 : 0.16 + ((i - 18) / 17) * 0.68;
    const vStart = isFront ? 0.74 + rng() * 0.06 : 0.76 + rng() * 0.14;
    const vEnd = isFront ? 0.65 + rng() * 0.025 : 0.56 + rng() * 0.14;
    const lift = 0.0085 + rng() * 0.0045;
    const sweep = (rng() - 0.5) * 0.028;
    const p0 = headPoint(uBase, vStart, 0.002);
    const p1 = headPoint(uBase + sweep * 0.5, (vStart + vEnd) * 0.5, lift);
    const p2 = headPoint(uBase + sweep, vEnd, lift * 0.78);
    addStrand(
      isFront ? fringePivot : crownPivot,
      [p0, p1, p2],
      0.0022 + rng() * 0.001,
      0.0011 + rng() * 0.0005,
      0.05,
      7
    );
  }

  materialsToDispose.push(
    skinMat,
    skinEarMat,
    eyeMat,
    corneaMat,
    lidMat,
    lashMat,
    caruncleMat,
    browMat,
    scalpRootMat,
    hairMat
  );

  return {
    root,
    leftEye: leftEyeAsm.eye,
    rightEye: rightEyeAsm.eye,
    leftUpperLid: leftEyeAsm.upperLid,
    rightUpperLid: rightEyeAsm.upperLid,
    leftLowerLid: leftEyeAsm.lowerLid,
    rightLowerLid: rightEyeAsm.lowerLid,
    leftBrow,
    rightBrow,
    fringePivot,
    crownPivot,
    backHairPivot,
    dispose: () => {
      root.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          (child as THREE.Mesh).geometry.dispose();
        }
      });
    },
  };
}
