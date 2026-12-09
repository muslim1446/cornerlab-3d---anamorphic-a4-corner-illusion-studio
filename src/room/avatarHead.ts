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
  leftBrow: THREE.Mesh;
  rightBrow: THREE.Mesh;
  fringePivot: THREE.Group;
  crownPivot: THREE.Group;
  backHairPivot: THREE.Group;
  dispose: () => void;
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

/**
 * Evaluates a point on the anatomically sculpted 11-year-old boy head mesh
 * in head-local metres (origin = atlanto-occipital base at top of neck).
 *
 * u in [0, 1]: 0.5 = front face midline (+Z), 0/1 = occiput (-Z).
 * v in [0, 1]: 0.0 = neck-jaw junction, 1.0 = top crown of skull.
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

  // Height from throat/occiput base (-0.006 m) to top of crown (+0.204 m)
  const yBase = -0.006 + v * 0.21;

  // Cranial-facial envelope: pediatric proportions (full cranium, tapering jaw)
  const dome = Math.sin(Math.pow(clamp01(v), 0.72) * Math.PI);
  const craniumFullness = smoothstep(0.32, 0.74, v);
  const jawTaper = 1 - smoothstep(0.05, 0.45, v) * 0.14;

  // Half-width (X) ~7.4 cm at cheekbones/parietals, narrower at jaw/chin
  let rx = 0.036 + dome * (0.037 * (0.8 + 0.26 * craniumFullness)) * jawTaper;
  // Half-depth (Z) ~9.2 cm front-to-back (human skulls are deeper than wide)
  let rz = 0.038 + dome * (0.054 * (0.84 + 0.2 * craniumFullness));

  // Taper smoothly at the very crown (v -> 1) and neck base (v -> 0)
  const capTaper = Math.sin(clamp01(v) * Math.PI);
  const endEnvelope = Math.pow(capTaper, 0.36);
  rx *= endEnvelope;
  rz *= endEnvelope;

  // Slight forward projection of the face/chin vs backward occipital bulge
  const zShift =
    smoothstep(0.12, 0.48, v) * 0.006 -
    smoothstep(0.55, 0.85, v) * 0.008 * (1 - frontMask);

  // Flatten temples slightly for realistic cranial silhouette
  const templeFlat =
    Math.exp(-Math.pow((v - 0.58) / 0.16, 2)) *
    Math.pow(Math.abs(sinT), 2.5) *
    0.0045;
  rx -= templeFlat;

  let x = sinT * rx;
  let z = cosT * rz + zShift;
  let y = yBase;

  // Sculpted 3D facial anatomy (front hemisphere)
  if (frontMask > 0.02) {
    // 1. Recessed orbital eye sockets
    const orbL = gaussian2(u, v, 0.5 + HEAD_UV.eyeU, HEAD_UV.eyeV, 0.034, 0.044);
    const orbR = gaussian2(u, v, 0.5 - HEAD_UV.eyeU, HEAD_UV.eyeV, 0.034, 0.044);
    const orbital = Math.min(1, orbL + orbR);
    z -= orbital * 0.0135;

    // 2. Supraorbital brow ridge & glabella
    const browL = gaussian2(u, v, 0.5 + HEAD_UV.browU, HEAD_UV.browV, 0.036, 0.024);
    const browR = gaussian2(u, v, 0.5 - HEAD_UV.browU, HEAD_UV.browV, 0.036, 0.024);
    const glabella = gaussian2(u, v, 0.5, HEAD_UV.browV - 0.01, 0.02, 0.022);
    z += (Math.min(1, browL + browR) * 0.0045 + glabella * 0.003);

    // 3. Youthful malar cheeks & tapered chin
    const cheekL = gaussian2(u, v, 0.5 + HEAD_UV.cheekU, HEAD_UV.cheekV, 0.056, 0.052);
    const cheekR = gaussian2(u, v, 0.5 - HEAD_UV.cheekU, HEAD_UV.cheekV, 0.056, 0.052);
    const cheeks = Math.min(1, cheekL + cheekR);
    z += cheeks * 0.006;
    x += sinT * cheeks * 0.003;

    const chin = gaussian2(u, v, 0.5, HEAD_UV.chinV, 0.038, 0.034);
    z += chin * 0.0075;
    y -= chin * 0.003;

    // 4. Sculpted nose: bridge -> tip -> alae -> nostrils
    const bridge = gaussian2(u, v, 0.5, 0.51, 0.017, 0.068);
    const tip = gaussian2(u, v, 0.5, HEAD_UV.noseTipV, 0.017, 0.024);
    const alaeL = gaussian2(u, v, 0.5 + 0.017, HEAD_UV.noseTipV - 0.012, 0.011, 0.014);
    const alaeR = gaussian2(u, v, 0.5 - 0.017, HEAD_UV.noseTipV - 0.012, 0.011, 0.014);
    const nostL = gaussian2(u, v, 0.5 + 0.014, HEAD_UV.noseTipV - 0.024, 0.008, 0.008);
    const nostR = gaussian2(u, v, 0.5 - 0.014, HEAD_UV.noseTipV - 0.024, 0.008, 0.008);

    z += bridge * 0.0095 + tip * 0.014 + Math.min(1, alaeL + alaeR) * 0.0055;
    z -= Math.min(1, nostL + nostR) * 0.0045;
    y -= tip * 0.0035;

    // 5. Philtrum, sculpted upper & lower lips, mouth crease, labiomental fold
    const philtrum = gaussian2(u, v, 0.5, HEAD_UV.mouthV + 0.03, 0.012, 0.018);
    z -= philtrum * 0.0018;

    const duMouth = Math.abs(u - 0.5) / HEAD_UV.mouthHalfU;
    if (duMouth < 1.4) {
      const bow = Math.cos(Math.min(1, duMouth) * Math.PI) * 0.0035;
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
      const crease = gaussian2(
        u,
        v,
        0.5,
        HEAD_UV.mouthV - 0.001,
        HEAD_UV.mouthHalfU * 0.9,
        0.004
      );
      z += upperLip * 0.0055 + lowerLip * 0.0062 - crease * 0.0036;
    }

    const chinCrease = gaussian2(u, v, 0.5, HEAD_UV.mouthV - 0.036, 0.034, 0.014);
    z -= chinCrease * 0.0024;

    // Subtle relaxed corner-of-mouth smile lift
    const cornerL = gaussian2(u, v, 0.5 + HEAD_UV.mouthHalfU * 0.88, HEAD_UV.mouthV + 0.002, 0.012, 0.01);
    const cornerR = gaussian2(u, v, 0.5 - HEAD_UV.mouthHalfU * 0.88, HEAD_UV.mouthV + 0.002, 0.012, 0.01);
    z -= Math.min(1, cornerL + cornerR) * 0.002;
  }

  return target.set(x, y, z);
}

function buildSculptedHeadGeometry(): THREE.BufferGeometry {
  const segU = 84;
  const segV = 64;
  const cols = segU + 1;
  const rows = segV + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const temp = new THREE.Vector3();

  for (let row = 0; row < rows; row++) {
    const v = row / segV;
    for (let col = 0; col < cols; col++) {
      const u = col / segU;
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

  // Weld seam normals along u=0 and u=1 at the back of the head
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

/**
 * Builds an anatomically contoured 3D ear with outer helix rim, concha bowl,
 * and soft earlobe.
 */
function buildSculptedEarGeometry(side: -1 | 1): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.022, 20, 18);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Flatten ear thickness along X, elongate vertically, tilt slightly back
    const ny = y / 0.022;
    const nz = z / 0.022;
    const radial = Math.hypot(ny, nz);

    x *= 0.36;
    y *= 1.18;
    z *= 0.78;

    // Outer helix ridge vs recessed concha bowl on outer face
    const outerFace = side * x > 0;
    if (outerFace) {
      const concha = Math.exp(-Math.pow(radial / 0.55, 2));
      const helix = Math.exp(-Math.pow((radial - 0.85) / 0.18, 2));
      x -= side * concha * 0.0045;
      x += side * helix * 0.0022;
    }

    // Soft earlobe at bottom
    if (ny < -0.45) {
      z *= 0.85;
      y -= 0.002;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds curved spherical-shell upper/lower eyelids that closely wrap the
 * 24.8mm eyeball with zero clipping.
 */
function buildEyelidGeometry(isUpper: boolean): THREE.BufferGeometry {
  const radius = 0.0133;
  // Cover front half of eye sphere around +Z
  const phiStart = -Math.PI * 0.5 - 0.72;
  const phiLength = 1.44;
  const thetaStart = isUpper ? 0.12 : Math.PI * 0.5;
  const thetaLength = isUpper ? Math.PI * 0.5 - 0.12 : Math.PI * 0.44;

  const geo = new THREE.SphereGeometry(
    radius,
    18,
    12,
    phiStart,
    phiLength,
    thetaStart,
    thetaLength
  );
  // Subtle almond lid margin shaping
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i);
    const edgeCurve = Math.pow(Math.min(1, Math.abs(x) / 0.011), 2);
    if (isUpper && Math.abs(y) < 0.003) {
      y -= edgeCurve * 0.0018;
    } else if (!isUpper && Math.abs(y) < 0.003) {
      y += edgeCurve * 0.0014;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a custom tapered 3D curved hair lock mesh along a CatmullRom spline.
 * Cross-section is a flattened ribbon-tube that tapers smoothly to a fine tip,
 * with vertex colors for root-to-tip depth.
 */
function buildTaperedHairStrand(
  points: THREE.Vector3[],
  baseWidth: number,
  baseThick: number,
  tipScale: number,
  rootColor: THREE.Color,
  tipColor: THREE.Color,
  steps = 12,
  radialSegs = 6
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

    // Orient ribbon flat against skull radial outward direction
    radialRef.set(pt.x, pt.y - 0.1, pt.z).normalize();
    if (Math.abs(tangent.dot(radialRef)) > 0.94) {
      radialRef.set(0, 1, 0);
    }
    binormal.crossVectors(tangent, radialRef).normalize();
    normal.crossVectors(binormal, tangent).normalize();

    // Smooth taper: slight plumpness near root-mid, crisp taper to fine tip
    const taper =
      (1 - Math.pow(t, 1.55) * (1 - tipScale)) *
      (0.88 + 0.18 * Math.sin(t * Math.PI));
    const w = baseWidth * taper;
    const h = baseThick * taper;

    colTmp.copy(rootColor).lerp(tipColor, Math.pow(t, 0.8));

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

function buildScalpCapGeometry(): THREE.BufferGeometry {
  // Covers the upper cranium and back of the skull cleanly beneath the 3D hair strands
  const segU = 56;
  const segV = 36;
  const cols = segU + 1;
  const rows = segV + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const colors = new Float32Array(cols * rows * 3);
  const indices: number[] = [];
  const temp = new THREE.Vector3();
  const rootColor = new THREE.Color('#3b2617');
  const midColor = new THREE.Color('#5a3c26');
  const tmpCol = new THREE.Color();

  for (let r = 0; r < rows; r++) {
    const rv = r / segV;
    for (let c = 0; c < cols; c++) {
      const u = c / segU;
      const frontDist = Math.abs(u - 0.5);
      // Hairline dips lower in back (nape v=0.22) and sides (v=0.45), higher on forehead (v=0.69)
      const frontMask = Math.exp(-Math.pow(frontDist / 0.18, 2));
      const sideMask = Math.exp(-Math.pow((frontDist - 0.24) / 0.1, 2));
      const vMin = 0.23 + frontMask * 0.46 + sideMask * 0.16;
      const v = vMin + rv * (1 - vMin);

      sampleHeadSurface(u, v, temp);
      // Lift slightly above skin surface (+2.5mm -> +5mm at crown)
      const lift = 0.0024 + Math.sin(rv * Math.PI * 0.7) * 0.0035;
      const outDir = new THREE.Vector3(temp.x, temp.y - 0.1, temp.z).normalize();
      temp.addScaledVector(outDir, lift);

      const idx = r * cols + c;
      positions[idx * 3] = temp.x;
      positions[idx * 3 + 1] = temp.y;
      positions[idx * 3 + 2] = temp.z;
      uvs[idx * 2] = (u * 4) % 1;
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

  // 1. PBR Human Skin Material with micro-pore normal, T-zone roughness, and warm sheen
  const skinMat = new THREE.MeshPhysicalMaterial({
    map: textures.skinAlbedo,
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughnessMap: textures.skinRoughness,
    roughness: 1.0,
    metalness: 0,
    clearcoat: 0.1,
    clearcoatRoughness: 0.56,
    sheen: 0.3,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#f0aa90'),
    envMapIntensity: 0.36,
  });

  const skinEarMat = new THREE.MeshPhysicalMaterial({
    color: '#e5b297',
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughness: 0.52,
    metalness: 0,
    sheen: 0.42,
    sheenColor: new THREE.Color('#f29c82'),
    sheenRoughness: 0.65,
    envMapIntensity: 0.34,
  });

  // 2. Sculpted Head Mesh
  const headGeo = buildSculptedHeadGeometry();
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  root.add(headMesh);

  // 3. Sculpted Ears
  for (const side of [-1, 1] as const) {
    const earGeo = buildSculptedEarGeometry(side);
    const earAnchor = sampleHeadSurface(0.5 + side * 0.245, 0.495);
    const ear = new THREE.Mesh(earGeo, skinEarMat);
    ear.position.set(
      earAnchor.x + side * 0.0025,
      earAnchor.y,
      earAnchor.z - 0.004
    );
    ear.rotation.y = side * -0.26;
    ear.rotation.x = -0.14;
    ear.castShadow = true;
    ear.receiveShadow = true;
    root.add(ear);
  }

  // 4. Anatomical Multi-Layer Eyes + Cornea + Articulated Eyelids
  const eyeMat = new THREE.MeshPhysicalMaterial({
    map: textures.eyeMap,
    roughness: 0.22,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.55,
  });
  const corneaMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.04,
    metalness: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    envMapIntensity: 1.15,
  });
  const lidMat = new THREE.MeshPhysicalMaterial({
    color: '#deb095',
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.2, 0.2),
    roughness: 0.56,
    metalness: 0,
    sheen: 0.25,
    sheenColor: new THREE.Color('#edaa90'),
    side: THREE.DoubleSide,
    envMapIntensity: 0.3,
  });
  const lashMat = new THREE.MeshStandardMaterial({
    color: '#2b1d14',
    roughness: 0.75,
    metalness: 0,
  });
  const caruncleMat = new THREE.MeshPhysicalMaterial({
    color: '#d48d84',
    roughness: 0.42,
    clearcoat: 0.3,
  });

  const buildEye = (side: -1 | 1) => {
    const socketPos = sampleHeadSurface(0.5 + side * HEAD_UV.eyeU, HEAD_UV.eyeV);
    const eyeSocket = new THREE.Group();
    // Place eyeball center just behind the sculpted orbital opening
    eyeSocket.position.set(socketPos.x, socketPos.y + 0.001, socketPos.z - 0.0068);
    root.add(eyeSocket);

    const eyeballPivot = new THREE.Group();
    eyeSocket.add(eyeballPivot);

    // phiStart = -PI/2 maps UV center (0.5, 0.5) squarely onto +Z
    const eyeball = new THREE.Mesh(
      new THREE.SphereGeometry(0.0124, 24, 18, -Math.PI / 2, Math.PI * 2, 0, Math.PI),
      eyeMat
    );
    eyeballPivot.add(eyeball);

    const cornea = new THREE.Mesh(
      new THREE.SphereGeometry(0.0128, 20, 14, -Math.PI / 2 - 0.55, 1.1, Math.PI * 0.5 - 0.55, 1.1),
      corneaMat
    );
    eyeballPivot.add(cornea);

    // Medial tear-duct caruncle
    const caruncle = new THREE.Mesh(
      new THREE.SphereGeometry(0.0022, 8, 6),
      caruncleMat
    );
    caruncle.scale.set(0.7, 0.7, 1.0);
    caruncle.position.set(-side * 0.0102, -0.001, 0.0068);
    eyeSocket.add(caruncle);

    // Upper eyelid + curved eyelash rim
    const upperLid = new THREE.Group();
    const upperLidMesh = new THREE.Mesh(buildEyelidGeometry(true), lidMat);
    upperLid.add(upperLidMesh);

    const lashCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.0102, 0.0014, 0.0086),
      new THREE.Vector3(-0.005, 0.0005, 0.0128),
      new THREE.Vector3(0, 0.0002, 0.014),
      new THREE.Vector3(0.005, 0.0005, 0.0128),
      new THREE.Vector3(0.0102, 0.0014, 0.0086),
    ]);
    const lashMesh = new THREE.Mesh(
      new THREE.TubeGeometry(lashCurve, 14, 0.00065, 5, false),
      lashMat
    );
    upperLid.add(lashMesh);
    upperLid.rotation.x = -0.34; // Natural alert eye aperture
    eyeSocket.add(upperLid);

    // Lower eyelid
    const lowerLid = new THREE.Group();
    const lowerLidMesh = new THREE.Mesh(buildEyelidGeometry(false), lidMat);
    lowerLid.add(lowerLidMesh);
    lowerLid.rotation.x = 0.28;
    eyeSocket.add(lowerLid);

    return { eye: eyeballPivot, upperLid, lowerLid };
  };

  const leftEyeAsm = buildEye(1);
  const rightEyeAsm = buildEye(-1);

  // 5. Feathered Eyebrows hugging the supraorbital ridge
  const browMat = new THREE.MeshStandardMaterial({
    map: textures.browMap,
    transparent: true,
    alphaTest: 0.06,
    roughness: 0.84,
    metalness: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const buildBrow = (side: -1 | 1): THREE.Mesh => {
    const browGeo = new THREE.PlaneGeometry(0.032, 0.0095, 10, 4);
    const pos = browGeo.getAttribute('position') as THREE.BufferAttribute;
    const uv = browGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      // Mirror UV horizontally for right brow
      if (side < 0) uv.setX(i, 1 - uv.getX(i));
      const u = 0.5 + side * HEAD_UV.browU + lx * 1.95;
      const v = HEAD_UV.browV + ly * 4.4;
      const surf = sampleHeadSurface(u, v);
      const out = new THREE.Vector3(surf.x, surf.y - 0.1, surf.z).normalize();
      surf.addScaledVector(out, 0.0012);
      pos.setXYZ(i, surf.x, surf.y, surf.z);
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    browGeo.computeVertexNormals();
    const mesh = new THREE.Mesh(browGeo, browMat);
    root.add(mesh);
    return mesh;
  };

  const leftBrow = buildBrow(1);
  const rightBrow = buildBrow(-1);

  // 6. Real 3D Multi-Strand Layered Hair (Anisotropic PBR + Vertex Colors)
  const hairMat = new THREE.MeshPhysicalMaterial({
    color: '#735036',
    map: textures.hairAlbedo,
    normalMap: textures.hairNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: textures.hairRoughness,
    roughness: 0.72,
    metalness: 0.04,
    anisotropy: 0.74,
    anisotropyRotation: Math.PI * 0.5,
    sheen: 0.42,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#c2946a'),
    vertexColors: true,
    envMapIntensity: 0.52,
  });

  const scalpGeo = buildScalpCapGeometry();
  const scalpMesh = new THREE.Mesh(scalpGeo, hairMat);
  scalpMesh.castShadow = true;
  scalpMesh.receiveShadow = true;
  root.add(scalpMesh);

  const fringePivot = new THREE.Group();
  fringePivot.position.set(0, 0.165, 0.055);
  root.add(fringePivot);

  const crownPivot = new THREE.Group();
  crownPivot.position.set(0, 0.185, -0.01);
  root.add(crownPivot);

  const backHairPivot = new THREE.Group();
  backHairPivot.position.set(0, 0.11, -0.055);
  root.add(backHairPivot);

  const rng = deterministicRand(20261);
  const rootPalette = [
    new THREE.Color('#4a311f'),
    new THREE.Color('#5a3d27'),
    new THREE.Color('#3f2919'),
  ];
  const tipPalette = [
    new THREE.Color('#8c6342'),
    new THREE.Color('#9d724e'),
    new THREE.Color('#785235'),
    new THREE.Color('#a67b54'),
  ];

  const addStrand = (
    parent: THREE.Group,
    worldPoints: THREE.Vector3[],
    width: number,
    thick: number,
    tipScale = 0.14
  ) => {
    // Convert head-space points into parent-local points
    const localPts = worldPoints.map((p) => p.clone().sub(parent.position));
    const rc = rootPalette[Math.floor(rng() * rootPalette.length)];
    const tc = tipPalette[Math.floor(rng() * tipPalette.length)];
    const geo = buildTaperedHairStrand(localPts, width, thick, tipScale, rc, tc, 12, 6);
    const mesh = new THREE.Mesh(geo, hairMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };

  const headPoint = (u: number, v: number, lift: number): THREE.Vector3 => {
    const p = sampleHeadSurface(u, v);
    const out = new THREE.Vector3(p.x, p.y - 0.1, p.z).normalize();
    return p.addScaledVector(out, lift);
  };

  // Layer A: Crown & top tousled locks radiating from whorl (u~0.56, v~0.88)
  for (let i = 0; i < 28; i++) {
    const t = i / 28;
    const uTarget = 0.2 + t * 0.6 + (rng() - 0.5) * 0.04;
    const lift = 0.008 + rng() * 0.01;
    const p0 = headPoint(0.54 + (rng() - 0.5) * 0.08, 0.87 + (rng() - 0.5) * 0.05, 0.004);
    const p1 = headPoint(0.52 + (uTarget - 0.5) * 0.45, 0.83 - rng() * 0.06, lift + 0.005);
    const p2 = headPoint(uTarget, 0.72 - rng() * 0.08, lift + 0.002);
    const p3 = headPoint(uTarget + (rng() - 0.5) * 0.025, 0.63 - rng() * 0.05, lift * 0.5);
    addStrand(crownPivot, [p0, p1, p2, p3], 0.011 + rng() * 0.005, 0.005 + rng() * 0.002, 0.12);
  }

  // Layer B: Front tousled bangs / fringe sweeping diagonally across forehead
  for (let i = 0; i < 26; i++) {
    const frac = i / 25;
    const uStart = 0.36 + frac * 0.28 + (rng() - 0.5) * 0.025;
    // Gentle part bias from anatomical left toward right
    const sweep = -0.025 + (frac - 0.5) * 0.045 + (rng() - 0.5) * 0.018;
    const uEnd = uStart + sweep;
    const endV = 0.635 + Math.sin(frac * Math.PI) * 0.018 + (rng() - 0.5) * 0.032;
    const lift = 0.007 + (i % 3) * 0.0038 + rng() * 0.003;

    const p0 = headPoint(uStart, 0.84 - rng() * 0.05, 0.004);
    const p1 = headPoint((uStart + uEnd) * 0.5, 0.75, lift + 0.004);
    const p2 = headPoint(uEnd, (0.75 + endV) * 0.5, lift + 0.003);
    const p3 = headPoint(uEnd + sweep * 0.35, endV, lift * 0.65);
    addStrand(fringePivot, [p0, p1, p2, p3], 0.0095 + rng() * 0.0045, 0.0042 + rng() * 0.0018, 0.08);
  }

  // Layer C: Side sweeps & temple locks curving cleanly around ears
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 14; i++) {
      const frac = i / 13;
      const u0 = 0.5 + side * (0.14 + frac * 0.16);
      const u1 = u0 + side * 0.02;
      const v0 = 0.76 - frac * 0.08;
      const vEnd = 0.44 + (1 - frac) * 0.1 + (rng() - 0.5) * 0.04;
      const lift = 0.006 + (i % 2) * 0.0035 + rng() * 0.002;

      const p0 = headPoint(u0, v0, 0.003);
      const p1 = headPoint(u0 + side * 0.01, (v0 + vEnd) * 0.54, lift + 0.003);
      const p2 = headPoint(u1, (v0 + vEnd) * 0.46, lift + 0.002);
      const p3 = headPoint(u1 - side * 0.012, vEnd, lift * 0.45);
      addStrand(crownPivot, [p0, p1, p2, p3], 0.01 + rng() * 0.0045, 0.0045 + rng() * 0.0016, 0.12);
    }
  }

  // Layer D: Back & nape layered locks hugging the occiput down to the hairline
  for (let i = 0; i < 32; i++) {
    const frac = i / 31;
    // Wrap around back: u from 0.0..0.24 and 0.76..1.0
    const u = frac < 0.5 ? frac * 0.48 : 0.76 + (frac - 0.5) * 0.48;
    const vTop = 0.78 - rng() * 0.12;
    const vBot = 0.21 + rng() * 0.09;
    const lift = 0.006 + (i % 3) * 0.003 + rng() * 0.003;

    const p0 = headPoint(u, vTop, 0.003);
    const p1 = headPoint(u + (rng() - 0.5) * 0.02, vTop * 0.68 + vBot * 0.32, lift + 0.0035);
    const p2 = headPoint(u + (rng() - 0.5) * 0.025, vTop * 0.32 + vBot * 0.68, lift + 0.0025);
    const p3 = headPoint(u + (rng() - 0.5) * 0.02, vBot, lift * 0.35);
    addStrand(backHairPivot, [p0, p1, p2, p3], 0.0115 + rng() * 0.005, 0.0048 + rng() * 0.002, 0.14);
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
