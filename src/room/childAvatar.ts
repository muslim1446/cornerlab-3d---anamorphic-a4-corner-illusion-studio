import * as THREE from 'three';
import { applyHumanSkinSSS, buildRealisticHead, type HeadRig } from './avatarHead';
import { createAvatarTextures, type AvatarTextureSet } from './avatarTextures';
import { roundedBoxGeometry } from './geometry';

/**
 * Industry-grade anatomically proportioned 11-year-old British boy (~1.44 m)
 * driven by a unified THREE.Bone skeleton and seamless THREE.SkinnedMesh
 * torso, short sleeves, continuous elbow-skinned arms, and continuous
 * knee-skinned denim trousers (zero mannequin ball joints or cuff gaps).
 *
 * Grounding invariant:
 *   HIP_Y = 0.752 m; thigh (0.335) + shin (0.345) + sole bottom (0.072) = 0.752 m,
 *   so sneaker soles rest flush at y = 0.000 in avatar-local coordinates.
 */

const HIP_Y = 0.752;

const SKIN_SHADOW = '#dda98b';
const NAIL = '#f5dcd0';
const TEE = '#2f4055';
const TEE_DARK = '#243342';
const JEANS = '#33415a';
const JEANS_DARK = '#28333f';
const SOCK = '#f1eee6';
const SHOE = '#efece4';
const SOLE = '#c7c2b6';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function taperedLimb(
  rTop: number,
  rMid: number,
  rBot: number,
  length: number,
  material: THREE.Material,
  radialSegs = 16
): THREE.Mesh {
  const half = length * 0.5;
  const pts: THREE.Vector2[] = [];
  const segs = 12;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = half - t * length;
    let r: number;
    if (t < 0.06) {
      r = rTop * Math.sin((t / 0.06) * (Math.PI * 0.5));
    } else if (t > 0.94) {
      r = rBot * Math.sin(((1 - t) / 0.06) * (Math.PI * 0.5));
    } else if (t < 0.45) {
      const k = (t - 0.06) / 0.39;
      r = rTop + (rMid - rTop) * (k * k * (3 - 2 * k));
    } else {
      const k = (t - 0.45) / 0.49;
      r = rMid + (rBot - rMid) * (k * k * (3 - 2 * k));
    }
    pts.push(new THREE.Vector2(Math.max(0.0003, r), y));
  }
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildContouredShell(
  height: number,
  profile: (v: number, theta: number) => { rx: number; rz: number; zOff?: number },
  material: THREE.Material,
  segU = 40,
  segV = 18
): THREE.Mesh {
  const cols = segU + 1;
  const rows = segV + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let r = 0; r < rows; r++) {
    const v = r / segV;
    const y = v * height;
    for (let c = 0; c < cols; c++) {
      const u = c / segU;
      const theta = u * Math.PI * 2;
      const { rx, rz, zOff = 0 } = profile(v, theta);
      const x = Math.sin(theta) * rx;
      const z = Math.cos(theta) * rz + zOff;

      const idx = r * cols + c;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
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
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let r = 0; r < rows; r++) {
    const i0 = r * cols;
    const i1 = r * cols + segU;
    const nx = (norm.getX(i0) + norm.getX(i1)) * 0.5;
    const ny = (norm.getY(i0) + norm.getY(i1)) * 0.5;
    const nz = (norm.getZ(i0) + norm.getZ(i1)) * 0.5;
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i0, nx / len, ny / len, nz / len);
    norm.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  norm.needsUpdate = true;

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

interface SkinnedRing {
  xCenter?: number;
  yBody: number;
  zOff?: number;
  rx: number;
  rz: number;
  radialWarp?: (theta: number) => { drx?: number; drz?: number; dz?: number };
  weights: Array<[number, number]>;
}

function buildSkinnedTube(
  rings: SkinnedRing[],
  segU: number,
  material: THREE.Material,
  skeleton: THREE.Skeleton,
  vScale = 1
): THREE.SkinnedMesh {
  const cols = segU + 1;
  const rows = rings.length;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const skinIndices = new Uint16Array(vertCount * 4);
  const skinWeights = new Float32Array(vertCount * 4);
  const indices: number[] = [];

  for (let r = 0; r < rows; r++) {
    const ring = rings[r];
    const vCoord = (r / Math.max(1, rows - 1)) * vScale;
    const cx = ring.xCenter ?? 0;
    const cz = ring.zOff ?? 0;

    let wSum = 0;
    const bIdx = [0, 0, 0, 0];
    const bWgt = [0, 0, 0, 0];
    for (let k = 0; k < Math.min(4, ring.weights.length); k++) {
      bIdx[k] = ring.weights[k][0];
      bWgt[k] = ring.weights[k][1];
      wSum += bWgt[k];
    }
    if (wSum > 0) {
      for (let k = 0; k < 4; k++) bWgt[k] /= wSum;
    } else {
      bWgt[0] = 1;
    }

    for (let c = 0; c < cols; c++) {
      const u = c / segU;
      const theta = u * Math.PI * 2;
      const warp = ring.radialWarp ? ring.radialWarp(theta) : {};
      const rx = Math.max(0.0005, ring.rx + (warp.drx ?? 0));
      const rz = Math.max(0.0005, ring.rz + (warp.drz ?? 0));
      const x = cx + Math.sin(theta) * rx;
      const z = cz + Math.cos(theta) * rz + (warp.dz ?? 0);

      const idx = r * cols + c;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = ring.yBody;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = vCoord;

      skinIndices[idx * 4] = bIdx[0];
      skinIndices[idx * 4 + 1] = bIdx[1];
      skinIndices[idx * 4 + 2] = bIdx[2];
      skinIndices[idx * 4 + 3] = bIdx[3];

      skinWeights[idx * 4] = bWgt[0];
      skinWeights[idx * 4 + 1] = bWgt[1];
      skinWeights[idx * 4 + 2] = bWgt[2];
      skinWeights[idx * 4 + 3] = bWgt[3];
    }
  }

  for (let r = 0; r < rows - 1; r++) {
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
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let r = 0; r < rows; r++) {
    const i0 = r * cols;
    const i1 = r * cols + segU;
    const nx = (norm.getX(i0) + norm.getX(i1)) * 0.5;
    const ny = (norm.getY(i0) + norm.getY(i1)) * 0.5;
    const nz = (norm.getZ(i0) + norm.getZ(i1)) * 0.5;
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i0, nx / len, ny / len, nz / len);
    norm.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  norm.needsUpdate = true;

  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.bind(skeleton, new THREE.Matrix4());
  return mesh;
}

function capsule(
  radius: number,
  length: number,
  material: THREE.Material
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(radius, Math.max(0.001, length), 6, 14),
    material
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function sphere(
  radius: number,
  material: THREE.Material,
  widthSegments = 16,
  heightSegments = 12
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, widthSegments, heightSegments),
    material
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function box(
  width: number,
  height: number,
  depth: number,
  radius: number,
  material: THREE.Material
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    roundedBoxGeometry(width, height, depth, radius, 3),
    material
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface AvatarMotion {
  speed: number;
  grounded: boolean;
  verticalVelocity: number;
  seatBlend: number;
  lieBlend: number;
  asleepBlend: number;
  time: number;
}

interface ArmRig {
  shoulder: THREE.Bone;
  elbow: THREE.Bone;
  wrist: THREE.Group;
  fingers: THREE.Group[];
  baseY: number;
}

interface LegRig {
  hip: THREE.Bone;
  knee: THREE.Bone;
  foot: THREE.Group;
}

const BONE_PELVIS = 0;
const BONE_SPINE = 1;
const BONE_CHEST = 2;
const BONE_L_SHOULDER = 3;
const BONE_L_ELBOW = 4;
const BONE_R_SHOULDER = 5;
const BONE_R_ELBOW = 6;
const BONE_L_HIP = 7;
const BONE_L_KNEE = 8;
const BONE_R_HIP = 9;
const BONE_R_KNEE = 10;

export class ChildAvatar {
  readonly group = new THREE.Group();

  private readonly body = new THREE.Group();
  private readonly pelvis = new THREE.Bone();
  private readonly spineLower = new THREE.Bone();
  private readonly chest = new THREE.Bone();
  private readonly neckPivot = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly headRig: HeadRig;

  private readonly leftArm: ArmRig;
  private readonly rightArm: ArmRig;
  private readonly leftLeg: LegRig;
  private readonly rightLeg: LegRig;

  private readonly textures: AvatarTextureSet;
  private readonly materials: THREE.Material[] = [];

  private walkPhase = 0;
  private walkAmount = 0;
  private seat = 0;
  private lie = 0;
  private sleep = 0;
  private airborne = 0;
  private prevGrounded = true;
  private landingCompression = 0;
  private landingVel = 0;
  private breathTime = 0;

  private blinkTimer = 2.4;
  private blinkDuration = 0.18;
  private blinkProgress = -1;
  private saccadeTimer = 1.4;
  private eyeTargetYaw = 0;
  private eyeTargetPitch = 0;
  private eyeYaw = 0;
  private eyePitch = 0;
  private headLookYaw = 0;
  private headLookPitch = 0;

  private hairBounce = 0;
  private hairBounceVel = 0;
  private hairYawLag = 0;
  private prevHeadYaw = 0;

  constructor() {
    this.group.name = 'third-person-child';
    this.textures = createAvatarTextures();

    const skin = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: this.textures.bodySkinAlbedo,
      normalMap: this.textures.skinNormal,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughness: 0.62,
      metalness: 0,
      clearcoat: 0.04,
      clearcoatRoughness: 0.7,
      sheen: 0.14,
      sheenColor: new THREE.Color('#e0a48e'),
      sheenRoughness: 0.8,
      envMapIntensity: 0.2,
    });
    applyHumanSkinSSS(skin);

    const skinShadow = new THREE.MeshPhysicalMaterial({
      color: SKIN_SHADOW,
      roughness: 0.6,
      metalness: 0,
      sheen: 0.2,
      sheenColor: new THREE.Color('#eba68f'),
      envMapIntensity: 0.32,
    });
    applyHumanSkinSSS(skinShadow);

    const nail = new THREE.MeshPhysicalMaterial({
      color: NAIL,
      roughness: 0.36,
      metalness: 0,
      clearcoat: 0.35,
      clearcoatRoughness: 0.35,
    });

    const tee = new THREE.MeshPhysicalMaterial({
      color: TEE,
      map: this.textures.jerseyMap,
      bumpMap: this.textures.jerseyMap,
      bumpScale: 0.005,
      roughness: 0.92,
      metalness: 0,
      sheen: 0.38,
      sheenColor: new THREE.Color('#9db1c9'),
      sheenRoughness: 0.82,
      envMapIntensity: 0.26,
    });
    const teeDark = new THREE.MeshPhysicalMaterial({
      color: TEE_DARK,
      roughness: 0.94,
      metalness: 0,
      envMapIntensity: 0.2,
    });
    const jeans = new THREE.MeshPhysicalMaterial({
      color: JEANS,
      map: this.textures.denimMap,
      bumpMap: this.textures.denimMap,
      bumpScale: 0.0042,
      roughness: 0.94,
      metalness: 0,
      sheen: 0.28,
      sheenColor: new THREE.Color('#8094b2'),
      sheenRoughness: 0.85,
      envMapIntensity: 0.24,
    });
    const jeansDark = new THREE.MeshPhysicalMaterial({
      color: JEANS_DARK,
      roughness: 0.94,
      metalness: 0,
      envMapIntensity: 0.2,
    });
    const sock = new THREE.MeshStandardMaterial({
      color: SOCK,
      roughness: 0.95,
      metalness: 0,
    });
    const shoe = new THREE.MeshPhysicalMaterial({
      color: SHOE,
      map: this.textures.leatherMap,
      bumpMap: this.textures.leatherMap,
      bumpScale: 0.002,
      roughness: 0.54,
      metalness: 0,
      clearcoat: 0.2,
      clearcoatRoughness: 0.52,
      envMapIntensity: 0.38,
    });
    const sole = new THREE.MeshStandardMaterial({
      color: SOLE,
      roughness: 0.92,
      metalness: 0,
    });
    const lace = new THREE.MeshStandardMaterial({
      color: '#a7a29a',
      roughness: 0.85,
      metalness: 0,
    });

    this.materials.push(
      skin,
      skinShadow,
      nail,
      tee,
      teeDark,
      jeans,
      jeansDark,
      sock,
      shoe,
      sole,
      lace
    );

    // Master anatomical bone hierarchy in neutral rest pose
    this.pelvis.position.set(0, HIP_Y, 0);
    this.body.add(this.pelvis);

    this.spineLower.position.set(0, 0.014, 0);
    this.pelvis.add(this.spineLower);

    this.chest.position.set(0, 0.156, 0);
    this.spineLower.add(this.chest);

    this.neckPivot.position.set(0, 0.224, -0.002);
    this.chest.add(this.neckPivot);

    this.headPivot.position.set(0, 0.058, 0.004);
    this.neckPivot.add(this.headPivot);

    this.headRig = buildRealisticHead(this.textures, this.materials);
    this.headPivot.add(this.headRig.root);

    this.leftArm = this.buildArmBones(-1, skin, skinShadow, nail);
    this.rightArm = this.buildArmBones(1, skin, skinShadow, nail);

    this.leftLeg = this.buildLegBones(-1, sock, shoe, sole, lace);
    this.rightLeg = this.buildLegBones(1, sock, shoe, sole, lace);

    const bones: THREE.Bone[] = [
      this.pelvis,
      this.spineLower,
      this.chest,
      this.leftArm.shoulder,
      this.leftArm.elbow,
      this.rightArm.shoulder,
      this.rightArm.elbow,
      this.leftLeg.hip,
      this.leftLeg.knee,
      this.rightLeg.hip,
      this.rightLeg.knee,
    ];
    this.body.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    skeleton.calculateInverses();

    // 1. Pelvis / hips tucked cleanly underneath draped torso shirt & thighs
    const pelvisMesh = buildContouredShell(
      0.145,
      (v, theta) => {
        const capBot = Math.sin(Math.min(1, v * 2.2) * (Math.PI * 0.5));
        const waistTuck = v > 0.42 ? 1 - ((v - 0.42) / 0.58) * 0.18 : 1;
        const hipCurve = 0.91 + Math.sin(v * Math.PI * 0.65) * 0.09;
        const glute = Math.cos(theta) < 0 ? Math.abs(Math.cos(theta)) * 0.002 * Math.sin(v * Math.PI) : 0;
        return {
          rx: 0.114 * hipCurve * waistTuck * capBot,
          rz: (0.061 * hipCurve + glute) * waistTuck * capBot,
        };
      },
      jeans
    );
    pelvisMesh.position.y = -0.084;
    this.pelvis.add(pelvisMesh);

    // 2. Seamless skinned torso crew jumper (inward hem fold -> waist -> chest -> sloped shoulder -> collar)
    this.buildTorsoShirtSkinned(tee, skeleton);

    // 3. Seamless skinned short sleeves + continuous skinned arms (zero elbow balls or cuff holes)
    this.buildSleeveSkinned(-1, BONE_L_SHOULDER, tee, skeleton);
    this.buildSleeveSkinned(1, BONE_R_SHOULDER, tee, skeleton);
    this.buildArmSkinned(-1, BONE_L_SHOULDER, BONE_L_ELBOW, skin, skeleton);
    this.buildArmSkinned(1, BONE_R_SHOULDER, BONE_R_ELBOW, skin, skeleton);

    // 4. Seamless skinned denim trouser legs (pelvis -> thigh -> smooth knee -> folded ankle cuff)
    this.buildLegSkinned(-1, BONE_L_HIP, BONE_L_KNEE, jeans, skeleton);
    this.buildLegSkinned(1, BONE_R_HIP, BONE_R_KNEE, jeans, skeleton);

    this.group.add(this.body);
  }

  private buildTorsoShirtSkinned(
    tee: THREE.Material,
    skeleton: THREE.Skeleton
  ): void {
    const chestY = HIP_Y + 0.014 + 0.156;
    const botY = HIP_Y - 0.004;
    const topY = chestY + 0.228;
    const height = topY - botY;

    const rings: SkinnedRing[] = [];
    // Inward hem lining (top -> bottom -> outward bottom rim) for outward normals
    rings.push({
      yBody: botY + 0.015,
      rx: 0.125,
      rz: 0.075,
      weights: [[BONE_PELVIS, 0.45], [BONE_SPINE, 0.55]],
    });
    rings.push({
      yBody: botY,
      rx: 0.125,
      rz: 0.075,
      weights: [[BONE_PELVIS, 0.45], [BONE_SPINE, 0.55]],
    });

    const segV = 22;
    for (let i = 0; i <= segV; i++) {
      const v = i / segV;
      const yBody = botY + v * height;

      const wPelvis = (1 - smoothstep(0.0, 0.28, v)) * 0.45;
      const wChest = smoothstep(0.24, 0.62, v);
      const wSpine = Math.max(0, 1 - wPelvis - wChest);

      const waistEase = 1 + smoothstep(0.0, 0.55, v) * 0.035;
      const chestFull = smoothstep(0.32, 0.82, v) * (1 - smoothstep(0.82, 0.95, v) * 0.16);
      const shoulderSlope = v > 0.81 ? Math.pow((v - 0.81) / 0.19, 1.05) : 0;

      const baseRx = 0.142 * waistEase + chestFull * 0.017 - shoulderSlope * 0.088;
      const baseRz = 0.086 * waistEase + chestFull * 0.009 - shoulderSlope * 0.04;
      const collarRib = v > 0.94 ? Math.sin(((v - 0.94) / 0.06) * Math.PI) * 0.003 : 0;

      rings.push({
        yBody,
        rx: Math.max(0.046, baseRx + collarRib),
        rz: Math.max(0.046, baseRz + collarRib),
        zOff: v > 0.8 ? -0.0025 * shoulderSlope : 0,
        radialWarp: (theta) => {
          const cosT = Math.cos(theta);
          const sinT = Math.sin(theta);
          const pec = cosT > 0 ? Math.pow(cosT, 1.7) * 0.0065 * chestFull * (1 - shoulderSlope) : 0;
          const scap = cosT < 0 ? Math.pow(-cosT, 1.6) * 0.0045 * chestFull * (1 - shoulderSlope) : 0;
          const fold =
            (Math.sin(theta * 5 + v * 6) * 0.0026 +
              Math.sin(theta * 11 - v * 3.4) * 0.0012 +
              Math.sin(theta * 2.3 + v * 2.1) * 0.0022) *
            Math.sin(v * Math.PI) *
            (1 - shoulderSlope);
          const dz = Math.abs(sinT) < 0.35 && v > 0.8 ? -0.002 * shoulderSlope : 0;
          return { drx: fold, drz: pec + scap + fold * 0.7, dz };
        },
        weights: [
          [BONE_PELVIS, wPelvis],
          [BONE_SPINE, wSpine],
          [BONE_CHEST, wChest],
        ],
      });
    }

    // Top collar step inward -> down inside collar hugging neck
    rings.push({
      yBody: topY,
      rx: 0.041,
      rz: 0.042,
      zOff: -0.002,
      weights: [[BONE_CHEST, 1]],
    });
    rings.push({
      yBody: topY - 0.013,
      rx: 0.041,
      rz: 0.042,
      zOff: -0.002,
      weights: [[BONE_CHEST, 1]],
    });

    const mesh = buildSkinnedTube(rings, 44, tee, skeleton, 2);
    this.body.add(mesh);
  }

  private buildSleeveSkinned(
    side: -1 | 1,
    shoulderBoneIdx: number,
    tee: THREE.Material,
    skeleton: THREE.Skeleton
  ): void {
    const shX = side * 0.134;
    const shY = HIP_Y + 0.014 + 0.156 + 0.165;
    // Ordered bottom-up (with closed inward cuff lining first) so outer sleeve normals face outward
    const spec: Array<[number, number, number, number]> = [
      [-0.095, 0.0334, 0.0325, 1.0],
      [-0.115, 0.0334, 0.0325, 1.0],
      [-0.116, 0.0388, 0.0377, 1.0],
      [-0.111, 0.0403, 0.0392, 1.0],
      [-0.104, 0.0392, 0.0381, 1.0],
      [-0.075, 0.041, 0.0399, 1.0],
      [-0.04, 0.042, 0.0409, 1.0],
      [-0.014, 0.0412, 0.0401, 0.85],
      [0.002, 0.0376, 0.037, 0.58],
      [0.014, 0.0311, 0.0311, 0.28],
      [0.024, 0.0214, 0.0214, 0.08],
    ];

    const rings: SkinnedRing[] = spec.map(([yRel, rx, rz, wSh]) => ({
      xCenter: shX - side * (yRel > -0.015 ? (yRel + 0.015) * 0.58 : 0),
      yBody: shY + yRel,
      rx,
      rz,
      weights: [
        [BONE_CHEST, 1 - wSh],
        [shoulderBoneIdx, wSh],
      ],
    }));

    const mesh = buildSkinnedTube(rings, 24, tee, skeleton, 1);
    this.body.add(mesh);
  }

  private buildArmSkinned(
    side: -1 | 1,
    shoulderBoneIdx: number,
    elbowBoneIdx: number,
    skin: THREE.Material,
    skeleton: THREE.Skeleton
  ): void {
    const shX = side * 0.134;
    const shY = HIP_Y + 0.014 + 0.156 + 0.165;
    const elbowRel = -0.236;
    const wristRel = -0.404;

    const rings: SkinnedRing[] = [];
    const steps = 24;
    // Bottom-to-top ring order so vertex normals point outward
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const yRel = lerp(wristRel, -0.045, t);
      const wElbow = smoothstep(elbowRel + 0.052, elbowRel - 0.052, yRel);

      let r: number;
      if (yRel > elbowRel) {
        const u = (yRel - elbowRel) / (-0.045 - elbowRel);
        r = lerp(0.0258, 0.0342, Math.pow(u, 0.72));
      } else {
        const u = (elbowRel - yRel) / (elbowRel - wristRel);
        const swell = Math.exp(-Math.pow((u - 0.28) / 0.24, 2)) * 0.0028;
        r = lerp(0.0264, 0.0196, u) + swell;
      }

      rings.push({
        xCenter: shX,
        yBody: shY + yRel,
        rx: r * 0.96,
        rz: r * 1.04,
        weights: [
          [shoulderBoneIdx, 1 - wElbow],
          [elbowBoneIdx, wElbow],
        ],
      });
    }

    const mesh = buildSkinnedTube(rings, 22, skin, skeleton, 1);
    this.body.add(mesh);
  }

  private buildLegSkinned(
    side: -1 | 1,
    hipBoneIdx: number,
    kneeBoneIdx: number,
    jeans: THREE.Material,
    skeleton: THREE.Skeleton
  ): void {
    const hipX = side * 0.078;
    const hipY = HIP_Y;
    const kneeRel = -0.335;
    const cuffRel = -0.635;

    const rings: SkinnedRing[] = [];
    // Closed inward denim cuff lining first, then outer leg strictly bottom-to-top
    rings.push({
      xCenter: hipX,
      yBody: hipY + cuffRel + 0.014,
      rx: 0.0345,
      rz: 0.0355,
      weights: [[kneeBoneIdx, 1]],
    });
    rings.push({
      xCenter: hipX,
      yBody: hipY + cuffRel - 0.004,
      rx: 0.0345,
      rz: 0.0355,
      weights: [[kneeBoneIdx, 1]],
    });
    rings.push({
      xCenter: hipX,
      yBody: hipY + cuffRel - 0.005,
      rx: 0.0405,
      rz: 0.0415,
      weights: [[kneeBoneIdx, 1]],
    });

    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const yRel = lerp(cuffRel, 0.02, t);

      const wHipFromPelvis = smoothstep(0.025, -0.055, yRel);
      const wKnee = smoothstep(kneeRel + 0.058, kneeRel - 0.058, yRel);
      const wHip = Math.max(0, wHipFromPelvis - wKnee);
      const wPelvis = Math.max(0, 1 - wHip - wKnee);

      let rx: number;
      let rz: number;
      if (yRel > kneeRel) {
        const u = (yRel - kneeRel) / (0.02 - kneeRel);
        const r = lerp(0.048, 0.066, Math.pow(u, 0.75));
        rx = r * 0.98;
        rz = r * 1.04;
      } else {
        const u = (kneeRel - yRel) / (kneeRel - cuffRel);
        const calf = Math.exp(-Math.pow((u - 0.3) / 0.22, 2)) * 0.006;
        const r = lerp(0.047, 0.0365, u) + calf;
        rx = r;
        rz = r * 1.03;
      }

      // Soft denim bunching: knee hollow crease and stacked ankle break
      const kneeFold =
        Math.exp(-Math.pow((yRel - kneeRel - 0.012) / 0.028, 2)) * 0.0016;
      const ankleFold =
        smoothstep(cuffRel + 0.09, cuffRel + 0.01, yRel) *
        (1 - smoothstep(cuffRel + 0.01, cuffRel - 0.01, yRel));
      const ankleBreak = ankleFold * Math.sin((yRel - cuffRel) * 95) * 0.0018;
      const seamAmount = 0.0009 * smoothstep(0.02, -0.2, yRel);

      rings.push({
        xCenter: hipX,
        yBody: hipY + yRel,
        rx,
        rz,
        radialWarp: (theta) => {
          const seam = Math.pow(Math.max(0, Math.cos(theta)), 6) * seamAmount;
          const foldWarp = kneeFold + ankleBreak + seam;
          return { drx: foldWarp, drz: foldWarp * 1.05 };
        },
        weights: [
          [BONE_PELVIS, wPelvis],
          [hipBoneIdx, wHip],
          [kneeBoneIdx, wKnee],
        ],
      });
    }

    const mesh = buildSkinnedTube(rings, 24, jeans, skeleton, 2);
    this.body.add(mesh);
  }

  private buildArmBones(
    side: -1 | 1,
    skin: THREE.Material,
    skinShadow: THREE.Material,
    nail: THREE.Material
  ): ArmRig {
    const baseY = 0.165;
    const shoulder = new THREE.Bone();
    shoulder.position.set(side * 0.134, baseY, 0);
    this.chest.add(shoulder);

    const elbow = new THREE.Bone();
    elbow.position.set(0, -0.236, 0);
    shoulder.add(elbow);

    const wrist = new THREE.Group();
    wrist.position.set(0, -0.168, 0);
    wrist.scale.setScalar(1.14);
    elbow.add(wrist);

    const wristCap = sphere(0.0182, skinShadow, 10, 8);
    wrist.add(wristCap);

    // Sculpted palm + thenar pad + 5 tapered fingers with dorsal nails
    const palm = box(0.02, 0.056, 0.043, 0.0082, skin);
    palm.position.set(0, -0.031, 0.004);
    wrist.add(palm);

    const thenar = sphere(0.0105, skin, 10, 8);
    thenar.scale.set(0.74, 1.24, 0.88);
    thenar.position.set(-side * 0.005, -0.022, 0.018);
    wrist.add(thenar);

    const thumbBase = new THREE.Group();
    thumbBase.position.set(-side * 0.0072, -0.018, 0.021);
    thumbBase.rotation.set(0.45, side * 0.25, -side * 0.35);
    wrist.add(thumbBase);

    const thumbProx = taperedLimb(0.0072, 0.0066, 0.0058, 0.024, skin, 10);
    thumbProx.position.y = -0.012;
    thumbBase.add(thumbProx);
    const thumbTip = taperedLimb(0.0058, 0.0054, 0.0042, 0.018, skinShadow, 10);
    thumbTip.position.set(0, -0.028, 0.004);
    thumbTip.rotation.x = 0.35;
    thumbBase.add(thumbTip);

    const thumbNail = box(0.0018, 0.0065, 0.0056, 0.0008, nail);
    thumbNail.position.set(side * 0.0036, -0.0042, 0);
    thumbTip.add(thumbNail);

    const fingers: THREE.Group[] = [];
    const fingerSpecs: Array<[number, number, number]> = [
      [0.016, 0.046, 0.32],
      [0.0052, 0.05, 0.36],
      [-0.0058, 0.046, 0.42],
      [-0.016, 0.037, 0.48],
    ];
    for (const [zOff, len, curl] of fingerSpecs) {
      const fingerBase = new THREE.Group();
      fingerBase.position.set(-side * 0.001, -0.057, zOff + 0.003);
      fingerBase.rotation.z = -side * curl * 0.44;
      fingerBase.userData.baseCurlZ = fingerBase.rotation.z;
      wrist.add(fingerBase);
      fingers.push(fingerBase);

      const seg1 = taperedLimb(0.0054, 0.0049, 0.0045, len * 0.54, skin, 10);
      seg1.position.y = -len * 0.27;
      fingerBase.add(seg1);

      const seg2 = taperedLimb(0.0045, 0.0041, 0.0033, len * 0.46, skinShadow, 10);
      seg2.position.set(-side * 0.0036, -len * 0.71, 0);
      seg2.rotation.z = -side * curl * 0.62;
      fingerBase.add(seg2);

      const fNail = box(0.0015, 0.0058, 0.0048, 0.0007, nail);
      fNail.position.set(side * 0.0031, -len * 0.14, 0);
      seg2.add(fNail);
    }

    return { shoulder, elbow, wrist, fingers, baseY };
  }

  private buildLegBones(
    side: -1 | 1,
    sock: THREE.Material,
    shoe: THREE.Material,
    sole: THREE.Material,
    lace: THREE.Material
  ): LegRig {
    const hip = new THREE.Bone();
    hip.position.set(side * 0.078, 0, 0);
    this.pelvis.add(hip);

    const knee = new THREE.Bone();
    knee.position.set(0, -0.335, 0);
    hip.add(knee);

    const ankle = capsule(0.034, 0.044, sock);
    ankle.position.y = -0.315;
    knee.add(ankle);

    const foot = new THREE.Group();
    foot.position.y = -0.345;
    knee.add(foot);

    const upperShoe = box(0.102, 0.068, 0.222, 0.032, shoe);
    upperShoe.position.set(0, -0.018, 0.05);
    foot.add(upperShoe);

    const tongue = box(0.064, 0.042, 0.042, 0.014, shoe);
    tongue.position.set(0, 0.014, 0.044);
    tongue.rotation.x = -0.45;
    foot.add(tongue);

    const heelCounter = box(0.098, 0.048, 0.055, 0.02, sole);
    heelCounter.position.set(0, -0.025, -0.035);
    foot.add(heelCounter);

    const toe = sphere(0.05, shoe, 16, 12);
    toe.scale.set(1.0, 0.58, 1.25);
    toe.position.set(0, -0.032, 0.13);
    foot.add(toe);

    const soleMesh = box(0.11, 0.028, 0.25, 0.012, sole);
    soleMesh.position.set(0, -0.058, 0.052);
    foot.add(soleMesh);

    for (let i = 0; i < 3; i++) {
      const laceBar = box(0.06, 0.0055, 0.0075, 0.0025, lace);
      laceBar.position.set(0, 0.009 - i * 0.011, 0.066 + i * 0.021);
      foot.add(laceBar);
    }

    return { hip, knee, foot };
  }

  update(dt: number, motion: AvatarMotion): void {
    const step = Math.max(0.0001, Math.min(0.08, dt));
    this.breathTime += step;

    const targetWalk = Math.min(1, motion.speed / 1.65);
    this.walkAmount = damp(this.walkAmount, targetWalk, 11, step);
    this.seat = damp(this.seat, motion.seatBlend, 9, step);
    this.lie = damp(this.lie, motion.lieBlend, 6, step);
    this.sleep = damp(this.sleep, motion.asleepBlend, 1.8, step);

    const airborneTarget = motion.grounded || this.lie > 0.5 ? 0 : 1;
    this.airborne = damp(this.airborne, airborneTarget, 12, step);

    if (!this.prevGrounded && motion.grounded && this.lie < 0.3 && this.seat < 0.3) {
      this.landingVel = Math.max(this.landingVel, 2.1);
    }
    this.prevGrounded = motion.grounded;

    const landForce = -110 * this.landingCompression - 16 * this.landingVel;
    this.landingVel += landForce * step;
    this.landingCompression = clamp(this.landingCompression + this.landingVel * step, -0.08, 0.22);

    this.walkPhase += motion.speed * step * 4.25;
    const phase = this.walkPhase;
    const swing = Math.sin(phase);
    const cosPhase = Math.cos(phase);
    const upright = (1 - this.seat) * (1 - this.lie);
    const walk = this.walkAmount * upright;
    const idleAmount = (1 - this.walkAmount) * upright * (1 - this.airborne);

    const weightShift = Math.sin(this.breathTime * 0.72) * idleAmount;
    const idleShiftX = weightShift * 0.015;
    const idlePelvisRoll = weightShift * 0.028;

    const breathFreq = 1.62 - this.sleep * 0.6;
    const breathWave = Math.sin(this.breathTime * breathFreq);
    const breathAmp = 0.008 + this.sleep * 0.012;

    const walkBob = (Math.abs(cosPhase) * 0.024 - 0.012) * walk;
    const landDrop = -this.landingCompression * 0.14 * upright;
    const squatKneeExtra = this.landingCompression * 0.85 * upright;
    this.body.position.y = walkBob + landDrop - 0.0005 * idleAmount;
    this.body.position.x = idleShiftX + cosPhase * 0.011 * walk;

    this.pelvis.rotation.z = idlePelvisRoll - swing * 0.032 * walk;
    this.pelvis.rotation.y = -swing * 0.065 * walk;
    this.pelvis.rotation.x = this.landingCompression * 0.12 * upright;

    this.spineLower.rotation.y = swing * 0.075 * walk;
    this.spineLower.rotation.x =
      0.04 * walk +
      0.05 * this.seat -
      0.03 * this.lie +
      this.landingCompression * 0.18 * upright;
    this.spineLower.rotation.z = -idlePelvisRoll * 0.5 + swing * 0.018 * walk;
    this.spineLower.scale.set(1, 1, 1 + breathWave * breathAmp * 0.45);

    this.chest.rotation.y = swing * 0.06 * walk + weightShift * 0.025;
    this.chest.rotation.x =
      0.02 * walk +
      0.03 * this.seat +
      breathWave * 0.017 -
      this.airborne * 0.08;
    this.chest.rotation.z = -swing * 0.02 * walk;
    this.chest.scale.set(
      1 + breathWave * breathAmp * 0.55,
      1 + breathWave * breathAmp * 0.38,
      1 + breathWave * breathAmp * 1.05
    );

    if (this.lie < 0.25 && this.sleep < 0.25) {
      this.saccadeTimer -= step;
      if (this.saccadeTimer <= 0) {
        this.saccadeTimer = 1.5 + (Math.sin(this.breathTime * 7.3) * 0.5 + 0.5) * 2.3;
        const lookBias = Math.sin(this.breathTime * 1.31);
        const lookVert = Math.cos(this.breathTime * 0.93);
        this.eyeTargetYaw = clamp(lookBias * 0.14 * (1 - this.walkAmount * 0.6), -0.18, 0.18);
        this.eyeTargetPitch = clamp(lookVert * 0.065 + this.walkAmount * 0.025, -0.09, 0.1);
      }
    } else {
      this.eyeTargetYaw = 0;
      this.eyeTargetPitch = 0;
    }

    this.eyeYaw = damp(this.eyeYaw, this.eyeTargetYaw, 18, step);
    this.eyePitch = damp(this.eyePitch, this.eyeTargetPitch, 18, step);

    const idleHeadYaw = Math.sin(this.breathTime * 0.42) * 0.08 * idleAmount;
    const idleHeadPitch = Math.sin(this.breathTime * 0.57 + 0.7) * 0.03 * idleAmount;
    this.headLookYaw = damp(this.headLookYaw, idleHeadYaw + this.eyeYaw * 0.28, 4.5, step);
    this.headLookPitch = damp(this.headLookPitch, idleHeadPitch + this.eyePitch * 0.28, 4.5, step);

    const lieHeadLift = this.lie * 0.2;
    this.neckPivot.rotation.x =
      -this.chest.rotation.x * 0.35 + lieHeadLift * 0.45 - breathWave * 0.008;
    this.neckPivot.rotation.y = -this.chest.rotation.y * 0.45 + this.headLookYaw * 0.4;

    this.headPivot.rotation.x =
      -this.spineLower.rotation.x * 0.35 + lieHeadLift * 0.55 + this.headLookPitch;
    this.headPivot.rotation.y = -this.chest.rotation.y * 0.35 + this.headLookYaw * 0.6;
    this.headPivot.rotation.z = -this.chest.rotation.z * 0.5 - weightShift * 0.025;

    const sleepEyeUp = this.sleep * -0.1;
    this.headRig.leftEye.rotation.y = this.eyeYaw;
    this.headRig.rightEye.rotation.y = this.eyeYaw;
    this.headRig.leftEye.rotation.x = -this.eyePitch + sleepEyeUp;
    this.headRig.rightEye.rotation.x = -this.eyePitch + sleepEyeUp;

    this.blinkTimer -= step;
    if (this.blinkTimer <= 0 && this.blinkProgress < 0) {
      this.blinkProgress = 0;
      const pseudo = Math.abs(Math.sin(this.breathTime * 19.7));
      this.blinkTimer = 2.6 + pseudo * 3.1;
    }

    let blinkAmount = 0;
    if (this.blinkProgress >= 0) {
      this.blinkProgress += step / this.blinkDuration;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
      } else {
        const b = this.blinkProgress;
        if (b < 0.38) blinkAmount = Math.sin((b / 0.38) * (Math.PI * 0.5));
        else if (b < 0.52) blinkAmount = 1;
        else blinkAmount = Math.cos(((b - 0.52) / 0.48) * (Math.PI * 0.5));
      }
    }

    const drowsyClose = clamp(this.lie * 0.62 + this.sleep * 0.5, 0, 1);
    const eyeClosure = Math.max(blinkAmount, drowsyClose);

    const upperOpen = -0.25 - this.eyePitch * 0.32 + this.airborne * -0.07;
    const upperClosed = 0.06;
    const upperRot = lerp(upperOpen, upperClosed, eyeClosure);
    this.headRig.leftUpperLid.rotation.x = upperRot;
    this.headRig.rightUpperLid.rotation.x = upperRot;

    const lowerOpen = 0.2 - this.eyePitch * 0.12;
    const lowerClosed = 0.04;
    const lowerRot = lerp(lowerOpen, lowerClosed, eyeClosure);
    this.headRig.leftLowerLid.rotation.x = lowerRot;
    this.headRig.rightLowerLid.rotation.x = lowerRot;

    const browLift = this.airborne * 0.0018 + Math.max(0, this.eyePitch) * 0.006;
    this.headRig.leftBrow.position.y = browLift;
    this.headRig.rightBrow.position.y = browLift;

    const headYawVel = (this.headPivot.rotation.y - this.prevHeadYaw) / step;
    this.prevHeadYaw = this.headPivot.rotation.y;
    const targetHairLift =
      clamp(-motion.verticalVelocity * 0.015, -0.015, 0.065) +
      Math.abs(cosPhase) * 0.018 * walk +
      this.lie * 0.02;
    const hairForce = -140 * (this.hairBounce - targetHairLift) - 14 * this.hairBounceVel;
    this.hairBounceVel += hairForce * step;
    this.hairBounce = clamp(this.hairBounce + this.hairBounceVel * step, -0.025, 0.085);
    this.hairYawLag = damp(this.hairYawLag, clamp(-headYawVel * 0.011, -0.05, 0.05), 12, step);

    this.headRig.fringePivot.rotation.x = Math.min(0.005, -this.hairBounce * 0.9);
    this.headRig.fringePivot.rotation.y = this.hairYawLag;
    this.headRig.crownPivot.rotation.x = -this.hairBounce * 0.5;
    this.headRig.crownPivot.rotation.y = this.hairYawLag * 0.65;
    this.headRig.backHairPivot.rotation.x = Math.max(-0.02, this.hairBounce * 0.4 + this.lie * 0.04);

    // Legs: biomechanical walk cycle + natural slightly abducted idle stance
    const kneeLiftL = Math.max(0, -Math.sin(phase + 0.55));
    const kneeLiftR = Math.max(0, Math.sin(phase + 0.55));

    const leftHipWalk = swing * 0.48 * walk;
    const rightHipWalk = -swing * 0.48 * walk;
    const leftKneeWalk = (0.08 + kneeLiftL * 0.85) * walk;
    const rightKneeWalk = (0.08 + kneeLiftR * 0.85) * walk;

    const idleKneeL = 0.045 + Math.max(0, -weightShift) * 0.08 + squatKneeExtra;
    const idleKneeR = 0.045 + Math.max(0, weightShift) * 0.08 + squatKneeExtra;
    const idleHipL = -idleKneeL * 0.5;
    const idleHipR = -idleKneeR * 0.5;

    const jumpTuck = this.airborne * 0.68;
    const jumpKnee = this.airborne * 0.94;

    const standHipL = leftHipWalk + idleHipL - jumpTuck;
    const standHipR = rightHipWalk + idleHipR - jumpTuck * 0.72;
    const standKneeL = leftKneeWalk + idleKneeL + jumpKnee;
    const standKneeR = rightKneeWalk + idleKneeR + jumpKnee * 0.82;

    const standFootL =
      (-standKneeL * 0.45 - swing * 0.14 * walk) + this.airborne * 0.35;
    const standFootR =
      (-standKneeR * 0.45 + swing * 0.14 * walk) + this.airborne * 0.3;

    const seatHip = -1.44;
    const seatKnee = 1.4;
    const lieHip = 0.04;
    const lieKnee = 0.08;

    const hipL = lerp(lerp(standHipL, seatHip, this.seat), lieHip, this.lie);
    const hipR = lerp(lerp(standHipR, seatHip, this.seat), lieHip, this.lie);
    const kneeL = lerp(lerp(standKneeL, seatKnee, this.seat), lieKnee, this.lie);
    const kneeR = lerp(lerp(standKneeR, seatKnee, this.seat), lieKnee, this.lie);

    this.leftLeg.hip.rotation.x = hipL;
    this.rightLeg.hip.rotation.x = hipR;
    this.leftLeg.hip.rotation.z = -(0.03 + this.lie * 0.045) - idlePelvisRoll * 0.8;
    this.rightLeg.hip.rotation.z = (0.03 + this.lie * 0.045) - idlePelvisRoll * 0.8;
    this.leftLeg.knee.rotation.x = kneeL;
    this.rightLeg.knee.rotation.x = kneeR;

    this.leftLeg.foot.rotation.x = lerp(
      lerp(standFootL, 0.08, this.seat),
      0.18,
      this.lie
    );
    this.rightLeg.foot.rotation.x = lerp(
      lerp(standFootR, 0.08, this.seat),
      0.18,
      this.lie
    );
    this.leftLeg.foot.rotation.y = -0.1 * (1 - this.lie);
    this.rightLeg.foot.rotation.y = 0.1 * (1 - this.lie);

    const armSwing = swing * 0.44 * walk;
    const elbowSwingL = Math.max(0, -swing) * 0.34 * walk;
    const elbowSwingR = Math.max(0, swing) * 0.34 * walk;
    const jumpArm = -this.airborne * 1.02;

    const idleArmBreath = breathWave * 0.014 * (1 - this.walkAmount);
    this.leftArm.shoulder.position.y = this.leftArm.baseY + breathWave * 0.0022;
    this.rightArm.shoulder.position.y = this.rightArm.baseY + breathWave * 0.0022;

    const shoulderL = lerp(
      lerp(-armSwing + jumpArm + idleArmBreath - 0.05 * idleAmount, -0.34, this.seat),
      0.04,
      this.lie
    );
    const shoulderR = lerp(
      lerp(armSwing + jumpArm + idleArmBreath - 0.05 * idleAmount, -0.34, this.seat),
      0.04,
      this.lie
    );
    const elbowL = lerp(
      lerp(-0.24 - elbowSwingL - this.airborne * 0.65, -0.58, this.seat),
      -0.08,
      this.lie
    );
    const elbowR = lerp(
      lerp(-0.24 - elbowSwingR - this.airborne * 0.65, -0.58, this.seat),
      -0.08,
      this.lie
    );

    this.leftArm.shoulder.rotation.x = shoulderL;
    this.rightArm.shoulder.rotation.x = shoulderR;
    // Left arm (-X) rotates negative Z outward; right arm (+X) rotates positive Z outward
    this.leftArm.shoulder.rotation.z =
      -(0.125 + this.lie * 0.36 + this.airborne * 0.28 + breathWave * 0.008);
    this.rightArm.shoulder.rotation.z =
      0.125 + this.lie * 0.36 + this.airborne * 0.28 + breathWave * 0.008;

    this.leftArm.elbow.rotation.x = elbowL;
    this.rightArm.elbow.rotation.x = elbowR;
    this.leftArm.elbow.rotation.z = 0.032 - this.lie * 0.08;
    this.rightArm.elbow.rotation.z = -0.032 + this.lie * 0.08;

    this.leftArm.wrist.rotation.x = -cosPhase * 0.12 * walk;
    this.rightArm.wrist.rotation.x = cosPhase * 0.12 * walk;

    const fingerBreath = breathWave * 0.03 * (1 - this.walkAmount);
    for (const f of this.leftArm.fingers) {
      f.rotation.z = (f.userData.baseCurlZ as number) + fingerBreath;
    }
    for (const f of this.rightArm.fingers) {
      f.rotation.z = (f.userData.baseCurlZ as number) - fingerBreath;
    }
  }

  dispose(): void {
    this.headRig.dispose();
    this.group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        (child as THREE.Mesh).geometry.dispose();
      }
    });
    for (const material of this.materials) material.dispose();
    this.textures.dispose();
  }
}
