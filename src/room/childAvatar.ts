import * as THREE from 'three';
import { buildRealisticHead, type HeadRig } from './avatarHead';
import { createAvatarTextures, type AvatarTextureSet } from './avatarTextures';
import { roundedBoxGeometry } from './geometry';

/**
 * Anatomically proportioned 11-year-old boy (~1.44 m) with a sculpted 3D head,
 * multi-layer eyes with blinking eyelids, 100+ tapered 3D hair locks,
 * 5-finger hands, and biomechanical walk/idle/sit/jump/sleep kinematics.
 *
 * Grounding invariant:
 *   HIP_Y = 0.752 m; thigh (0.335) + shin (0.345) + sole bottom (0.072) = 0.752 m,
 *   so sneaker soles rest flush at y = 0.000 in avatar-local coordinates.
 */

const HIP_Y = 0.752;

const SKIN = '#e6b89e';
const SKIN_SHADOW = '#d6a488';
const TEE = '#b44e38';
const TEE_DARK = '#9c402e';
const JEANS = '#45546e';
const JEANS_DARK = '#3a4860';
const SOCK = '#f3f0e8';
const SHOE = '#f6f3ec';
const SOLE = '#cbc6ba';

/** Builds a smooth tapered limb segment (e.g. bicep->elbow, forearm->wrist). */
function taperedLimb(
  rTop: number,
  rMid: number,
  rBot: number,
  length: number,
  material: THREE.Material
): THREE.Mesh {
  const half = length * 0.5;
  const pts: THREE.Vector2[] = [];
  const segs = 12;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = half - t * length;
    let r: number;
    if (t < 0.08) {
      r = rTop * Math.sin((t / 0.08) * (Math.PI * 0.5));
    } else if (t > 0.92) {
      r = rBot * Math.sin(((1 - t) / 0.08) * (Math.PI * 0.5));
    } else if (t < 0.45) {
      const k = (t - 0.08) / 0.37;
      r = rTop + (rMid - rTop) * (k * k * (3 - 2 * k));
    } else {
      const k = (t - 0.45) / 0.47;
      r = rMid + (rBot - rMid) * (k * k * (3 - 2 * k));
    }
    pts.push(new THREE.Vector2(Math.max(0.0005, r), y));
  }
  const geo = new THREE.LatheGeometry(pts, 18);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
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
  widthSegments = 18,
  heightSegments = 14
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
  /** Planar walking speed in m/s. */
  speed: number;
  grounded: boolean;
  verticalVelocity: number;
  /** 0 = standing, 1 = fully seated. */
  seatBlend: number;
  /** 0 = upright, 1 = fully lying on the back. */
  lieBlend: number;
  /** 0 = awake, 1 = deep sleep (slower, deeper breathing). */
  asleepBlend: number;
  time: number;
}

interface ArmRig {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  wrist: THREE.Group;
  baseY: number;
}

interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  foot: THREE.Group;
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

export class ChildAvatar {
  readonly group = new THREE.Group();

  private readonly body = new THREE.Group();
  private readonly pelvis = new THREE.Group();
  private readonly spineLower = new THREE.Group();
  private readonly chest = new THREE.Group();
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

  // Facial animation state: autonomous blinking & organic eye saccades
  private blinkTimer = 2.4;
  private blinkDuration = 0.19;
  private blinkProgress = -1;
  private saccadeTimer = 1.4;
  private eyeTargetYaw = 0;
  private eyeTargetPitch = 0;
  private eyeYaw = 0;
  private eyePitch = 0;
  private headLookYaw = 0;
  private headLookPitch = 0;

  // Secondary spring physics for hair strands
  private hairBounce = 0;
  private hairBounceVel = 0;
  private hairYawLag = 0;
  private prevHeadYaw = 0;

  constructor() {
    this.group.name = 'third-person-child';
    this.textures = createAvatarTextures();

    const skin = new THREE.MeshPhysicalMaterial({
      color: SKIN,
      normalMap: this.textures.skinNormal,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughness: 0.56,
      metalness: 0,
      clearcoat: 0.08,
      clearcoatRoughness: 0.65,
      sheen: 0.25,
      sheenColor: new THREE.Color('#f0ab90'),
      sheenRoughness: 0.72,
      envMapIntensity: 0.34,
    });
    const skinShadow = new THREE.MeshPhysicalMaterial({
      color: SKIN_SHADOW,
      roughness: 0.62,
      metalness: 0,
      sheen: 0.2,
      sheenColor: new THREE.Color('#e8a48b'),
      envMapIntensity: 0.3,
    });
    const tee = new THREE.MeshPhysicalMaterial({
      color: TEE,
      map: this.textures.jerseyMap,
      bumpMap: this.textures.jerseyMap,
      bumpScale: 0.0035,
      roughness: 0.92,
      metalness: 0,
      sheen: 0.45,
      sheenColor: new THREE.Color('#e9b9a6'),
      sheenRoughness: 0.8,
      envMapIntensity: 0.28,
    });
    const teeDark = new THREE.MeshPhysicalMaterial({
      color: TEE_DARK,
      roughness: 0.9,
      metalness: 0,
      envMapIntensity: 0.25,
    });
    const jeans = new THREE.MeshPhysicalMaterial({
      color: JEANS,
      map: this.textures.denimMap,
      bumpMap: this.textures.denimMap,
      bumpScale: 0.0028,
      roughness: 0.94,
      metalness: 0,
      sheen: 0.3,
      sheenColor: new THREE.Color('#8ea3c4'),
      sheenRoughness: 0.85,
      envMapIntensity: 0.24,
    });
    const jeansDark = new THREE.MeshPhysicalMaterial({
      color: JEANS_DARK,
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.22,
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
      roughness: 0.52,
      metalness: 0,
      clearcoat: 0.22,
      clearcoatRoughness: 0.5,
      envMapIntensity: 0.4,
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
      tee,
      teeDark,
      jeans,
      jeansDark,
      sock,
      shoe,
      sole,
      lace
    );

    // Pelvis / hips centered at HIP_Y so soles rest at y = 0.000
    this.pelvis.position.y = HIP_Y;
    this.body.add(this.pelvis);

    const pelvisMesh = box(0.242, 0.165, 0.154, 0.055, jeansDark);
    pelvisMesh.position.y = 0.0;
    this.pelvis.add(pelvisMesh);

    const belt = box(0.248, 0.024, 0.158, 0.008, jeansDark);
    belt.position.y = 0.074;
    this.pelvis.add(belt);

    for (const side of [-1, 1]) {
      const pocket = box(0.08, 0.082, 0.007, 0.004, jeansDark);
      pocket.position.set(side * 0.06, -0.052, -0.077);
      this.pelvis.add(pocket);
    }

    // Two-stage spine for organic breathing, torso twist, and posture
    this.spineLower.position.y = 0.02;
    this.pelvis.add(this.spineLower);

    const lowerShirt = box(0.264, 0.175, 0.158, 0.055, tee);
    lowerShirt.position.y = 0.085;
    this.spineLower.add(lowerShirt);

    const hem = box(0.266, 0.032, 0.16, 0.014, teeDark);
    hem.position.y = 0.012;
    this.spineLower.add(hem);

    // Ribcage / upper chest
    this.chest.position.y = 0.155;
    this.spineLower.add(this.chest);

    const upperShirt = box(0.282, 0.225, 0.166, 0.068, tee);
    upperShirt.position.y = 0.11;
    this.chest.add(upperShirt);

    const chestSeam = box(0.01, 0.12, 0.007, 0.003, teeDark);
    chestSeam.position.set(0, 0.12, 0.083);
    this.chest.add(chestSeam);

    const backYoke = box(0.24, 0.008, 0.006, 0.002, teeDark);
    backYoke.position.set(0, 0.16, -0.083);
    this.chest.add(backYoke);

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.054, 0.012, 10, 22),
      teeDark
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.222;
    collar.castShadow = true;
    this.chest.add(collar);

    // Sculpted neck with gentle trapezius base
    this.neckPivot.position.y = 0.225;
    this.chest.add(this.neckPivot);

    const neckMesh = taperedLimb(0.039, 0.041, 0.048, 0.086, skin);
    neckMesh.position.set(0, 0.034, -0.004);
    this.neckPivot.add(neckMesh);

    // Anatomically sculpted 3D head, eyes, eyelids & layered 3D strand hair
    this.headPivot.position.set(0, 0.068, 0.003);
    this.neckPivot.add(this.headPivot);

    this.headRig = buildRealisticHead(this.textures, this.materials);
    this.headPivot.add(this.headRig.root);

    // Articulated arms with 5-finger hands
    this.leftArm = this.buildArm(-1, tee, teeDark, skin, skinShadow);
    this.rightArm = this.buildArm(1, tee, teeDark, skin, skinShadow);

    // Articulated legs & detailed sneakers
    this.leftLeg = this.buildLeg(-1, jeans, jeansDark, sock, shoe, sole, lace);
    this.rightLeg = this.buildLeg(1, jeans, jeansDark, sock, shoe, sole, lace);

    this.group.add(this.body);
  }

  private buildArm(
    side: -1 | 1,
    tee: THREE.Material,
    teeDark: THREE.Material,
    skin: THREE.Material,
    skinShadow: THREE.Material
  ): ArmRig {
    const baseY = 0.185;
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.148, baseY, 0);
    shoulder.rotation.z = side * 0.05;
    this.chest.add(shoulder);

    const deltoid = sphere(0.046, tee, 14, 12);
    deltoid.scale.set(0.92, 1.0, 0.92);
    deltoid.position.set(-side * 0.004, -0.005, 0);
    shoulder.add(deltoid);

    const sleeve = taperedLimb(0.045, 0.047, 0.042, 0.115, tee);
    sleeve.position.y = -0.055;
    shoulder.add(sleeve);

    const cuff = capsule(0.04, 0.01, teeDark);
    cuff.position.y = -0.112;
    shoulder.add(cuff);

    const upper = taperedLimb(0.033, 0.031, 0.028, 0.145, skin);
    upper.position.y = -0.165;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.238;
    shoulder.add(elbow);

    const elbowJoint = sphere(0.027, skin, 12, 10);
    elbow.add(elbowJoint);

    const forearm = taperedLimb(0.029, 0.027, 0.021, 0.165, skin);
    forearm.position.y = -0.082;
    elbow.add(forearm);

    const wrist = new THREE.Group();
    wrist.position.y = -0.168;
    elbow.add(wrist);

    const wristCap = sphere(0.02, skinShadow, 10, 8);
    wrist.add(wristCap);

    // Sculpted palm + 5 natural relaxed fingers
    const palm = box(0.024, 0.058, 0.046, 0.009, skin);
    palm.position.set(0, -0.032, 0.004);
    wrist.add(palm);

    // Opposable thumb on the front (+Z) inner edge
    const thumbBase = new THREE.Group();
    thumbBase.position.set(-side * 0.008, -0.018, 0.023);
    thumbBase.rotation.set(0.45, side * 0.25, -side * 0.35);
    wrist.add(thumbBase);

    const thumbProx = capsule(0.0075, 0.02, skin);
    thumbProx.position.y = -0.012;
    thumbBase.add(thumbProx);
    const thumbTip = capsule(0.0065, 0.016, skinShadow);
    thumbTip.position.set(0, -0.026, 0.004);
    thumbTip.rotation.x = 0.35;
    thumbBase.add(thumbTip);

    // 4 fingers (index -> pinky) with realistic length & slight natural curl
    const fingerSpecs: Array<[number, number, number]> = [
      [0.017, 0.046, 0.32],
      [0.0055, 0.05, 0.36],
      [-0.006, 0.046, 0.42],
      [-0.017, 0.037, 0.48],
    ];
    for (const [zOff, len, curl] of fingerSpecs) {
      const fingerBase = new THREE.Group();
      fingerBase.position.set(-side * 0.001, -0.058, zOff + 0.003);
      fingerBase.rotation.z = -side * curl * 0.45;
      wrist.add(fingerBase);

      const seg1 = capsule(0.0056, len * 0.52, skin);
      seg1.position.y = -len * 0.28;
      fingerBase.add(seg1);

      const seg2 = capsule(0.0048, len * 0.42, skinShadow);
      seg2.position.set(-side * 0.004, -len * 0.68, 0);
      seg2.rotation.z = -side * curl * 0.65;
      fingerBase.add(seg2);
    }

    return { shoulder, elbow, wrist, baseY };
  }

  private buildLeg(
    side: -1 | 1,
    jeans: THREE.Material,
    jeansDark: THREE.Material,
    sock: THREE.Material,
    shoe: THREE.Material,
    sole: THREE.Material,
    lace: THREE.Material
  ): LegRig {
    const hip = new THREE.Group();
    hip.position.set(side * 0.072, HIP_Y, 0);
    this.body.add(hip);

    const thigh = taperedLimb(0.06, 0.057, 0.049, 0.33, jeans);
    thigh.position.y = -0.165;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.335;
    hip.add(knee);

    const kneePatch = sphere(0.051, jeans, 14, 10);
    kneePatch.scale.set(0.92, 0.78, 0.94);
    knee.add(kneePatch);

    const shin = taperedLimb(0.048, 0.044, 0.039, 0.3, jeans);
    shin.position.y = -0.148;
    knee.add(shin);

    const cuff = capsule(0.046, 0.012, jeansDark);
    cuff.position.y = -0.285;
    knee.add(cuff);

    const ankle = capsule(0.036, 0.036, sock);
    ankle.position.y = -0.312;
    knee.add(ankle);

    const foot = new THREE.Group();
    foot.position.y = -0.345;
    knee.add(foot);

    // Sculpted sneaker with collar, tongue, toe cap, sole, and laces
    const upperShoe = box(0.102, 0.068, 0.195, 0.032, shoe);
    upperShoe.position.set(0, -0.018, 0.042);
    foot.add(upperShoe);

    const tongue = box(0.064, 0.042, 0.042, 0.014, shoe);
    tongue.position.set(0, 0.014, 0.044);
    tongue.rotation.x = -0.45;
    foot.add(tongue);

    const heelCounter = box(0.098, 0.048, 0.055, 0.02, sole);
    heelCounter.position.set(0, -0.025, -0.035);
    foot.add(heelCounter);

    const toe = sphere(0.05, shoe, 16, 12);
    toe.scale.set(1.0, 0.58, 1.15);
    toe.position.set(0, -0.032, 0.112);
    foot.add(toe);

    const soleMesh = box(0.11, 0.028, 0.222, 0.012, sole);
    soleMesh.position.set(0, -0.058, 0.045);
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

    // Detect landing impact for realistic knee-bend absorption
    if (!this.prevGrounded && motion.grounded && this.lie < 0.3 && this.seat < 0.3) {
      this.landingVel = Math.max(this.landingVel, 2.1);
    }
    this.prevGrounded = motion.grounded;

    // Second-order spring for landing compression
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

    // Subtle organic idle weight shift between legs
    const weightShift = Math.sin(this.breathTime * 0.78) * idleAmount;
    const idleShiftX = weightShift * 0.014;
    const idlePelvisRoll = weightShift * 0.028;

    // Natural ribcage breathing (deeper & slower when asleep)
    const breathFreq = 1.65 - this.sleep * 0.6;
    const breathWave = Math.sin(this.breathTime * breathFreq);
    const breathAmp = 0.008 + this.sleep * 0.013;

    // Vertical center-of-mass bob + landing crouch
    const walkBob = (Math.abs(cosPhase) * 0.024 - 0.012) * walk;
    const landDrop = -this.landingCompression * 0.14 * upright;
    const squatKneeExtra = this.landingCompression * 0.85 * upright;
    this.body.position.y = walkBob + landDrop;
    this.body.position.x = idleShiftX + cosPhase * 0.011 * walk;

    // Pelvis list & yaw rotation during gait
    this.pelvis.rotation.z = idlePelvisRoll - swing * 0.032 * walk;
    this.pelvis.rotation.y = -swing * 0.065 * walk;
    this.pelvis.rotation.x = this.landingCompression * 0.12 * upright;

    // Lower spine & upper chest counter-twist against pelvis
    this.spineLower.rotation.y = swing * 0.075 * walk;
    this.spineLower.rotation.x =
      0.04 * walk +
      0.05 * this.seat -
      0.03 * this.lie +
      this.landingCompression * 0.18 * upright;
    this.spineLower.rotation.z = -idlePelvisRoll * 0.5 + swing * 0.018 * walk;

    this.chest.rotation.y = swing * 0.06 * walk + weightShift * 0.025;
    this.chest.rotation.x =
      0.02 * walk +
      0.03 * this.seat +
      breathWave * 0.016 -
      this.airborne * 0.08;
    this.chest.rotation.z = -swing * 0.02 * walk;
    this.chest.scale.set(
      1 + breathWave * breathAmp * 0.65,
      1 + breathWave * breathAmp * 0.45,
      1 + breathWave * breathAmp * 1.1
    );

    // Natural head micro-look & pillow rest when lying down
    if (this.lie < 0.25 && this.sleep < 0.25) {
      this.saccadeTimer -= step;
      if (this.saccadeTimer <= 0) {
        this.saccadeTimer = 1.4 + (Math.sin(this.breathTime * 7.3) * 0.5 + 0.5) * 2.2;
        const lookBias = Math.sin(this.breathTime * 1.31);
        const lookVert = Math.cos(this.breathTime * 0.93);
        this.eyeTargetYaw = clamp(lookBias * 0.16 * (1 - this.walkAmount * 0.6), -0.2, 0.2);
        this.eyeTargetPitch = clamp(lookVert * 0.08 + this.walkAmount * 0.03, -0.1, 0.12);
      }
    } else {
      this.eyeTargetYaw = 0;
      this.eyeTargetPitch = 0;
    }

    this.eyeYaw = damp(this.eyeYaw, this.eyeTargetYaw, 18, step);
    this.eyePitch = damp(this.eyePitch, this.eyeTargetPitch, 18, step);

    const idleHeadYaw = Math.sin(this.breathTime * 0.42) * 0.09 * idleAmount;
    const idleHeadPitch = Math.sin(this.breathTime * 0.57 + 0.7) * 0.035 * idleAmount;
    this.headLookYaw = damp(this.headLookYaw, idleHeadYaw + this.eyeYaw * 0.25, 4.5, step);
    this.headLookPitch = damp(this.headLookPitch, idleHeadPitch + this.eyePitch * 0.25, 4.5, step);

    // Neck & head vestibulo-ocular stabilization + pillow cradle when lying
    const lieHeadLift = this.lie * 0.21;
    this.neckPivot.rotation.x =
      -this.chest.rotation.x * 0.35 + lieHeadLift * 0.45 - breathWave * 0.008;
    this.neckPivot.rotation.y = -this.chest.rotation.y * 0.45 + this.headLookYaw * 0.4;

    this.headPivot.rotation.x =
      -this.spineLower.rotation.x * 0.35 + lieHeadLift * 0.55 + this.headLookPitch;
    this.headPivot.rotation.y = -this.chest.rotation.y * 0.35 + this.headLookYaw * 0.6;
    this.headPivot.rotation.z = -this.chest.rotation.z * 0.5 - weightShift * 0.025;

    // Eyeball gaze (with upward roll when peacefully asleep)
    const sleepEyeUp = this.sleep * -0.12;
    this.headRig.leftEye.rotation.y = this.eyeYaw;
    this.headRig.rightEye.rotation.y = this.eyeYaw;
    this.headRig.leftEye.rotation.x = -this.eyePitch + sleepEyeUp;
    this.headRig.rightEye.rotation.x = -this.eyePitch + sleepEyeUp;

    // Natural spontaneous blinking + sleep eyelid closure
    this.blinkTimer -= step;
    if (this.blinkTimer <= 0 && this.blinkProgress < 0) {
      this.blinkProgress = 0;
      const pseudo = Math.abs(Math.sin(this.breathTime * 19.7));
      this.blinkTimer = 2.5 + pseudo * 3.1;
    }

    let blinkAmount = 0;
    if (this.blinkProgress >= 0) {
      this.blinkProgress += step / this.blinkDuration;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
      } else {
        // Quick close (0..0.38), brief hold (0.38..0.52), smooth open (0.52..1)
        const b = this.blinkProgress;
        if (b < 0.38) blinkAmount = Math.sin((b / 0.38) * (Math.PI * 0.5));
        else if (b < 0.52) blinkAmount = 1;
        else blinkAmount = Math.cos(((b - 0.52) / 0.48) * (Math.PI * 0.5));
      }
    }

    // Drowsiness starts closing lids during lie transition, fully closed in sleep
    const drowsyClose = clamp(this.lie * 0.62 + this.sleep * 0.5, 0, 1);
    const eyeClosure = Math.max(blinkAmount, drowsyClose);

    const upperOpen = -0.34 - this.eyePitch * 0.35 + this.airborne * -0.08;
    const upperClosed = 0.25;
    const upperRot = lerp(upperOpen, upperClosed, eyeClosure);
    this.headRig.leftUpperLid.rotation.x = upperRot;
    this.headRig.rightUpperLid.rotation.x = upperRot;

    const lowerOpen = 0.28 - this.eyePitch * 0.15;
    const lowerClosed = 0.14;
    const lowerRot = lerp(lowerOpen, lowerClosed, eyeClosure);
    this.headRig.leftLowerLid.rotation.x = lowerRot;
    this.headRig.rightLowerLid.rotation.x = lowerRot;

    // Subtle brow lift when jumping or gazing upward
    const browLift = this.airborne * 0.002 + Math.max(0, this.eyePitch) * 0.008;
    this.headRig.leftBrow.position.y = browLift;
    this.headRig.rightBrow.position.y = browLift;

    // Secondary hair spring physics (footstep bounce, jump air-lift, head turn lag)
    const headYawVel = (this.headPivot.rotation.y - this.prevHeadYaw) / step;
    this.prevHeadYaw = this.headPivot.rotation.y;
    const targetHairLift =
      clamp(-motion.verticalVelocity * 0.015, -0.04, 0.07) +
      Math.abs(cosPhase) * 0.018 * walk -
      this.lie * 0.045;
    const hairForce = -140 * (this.hairBounce - targetHairLift) - 14 * this.hairBounceVel;
    this.hairBounceVel += hairForce * step;
    this.hairBounce = clamp(this.hairBounce + this.hairBounceVel * step, -0.07, 0.09);
    this.hairYawLag = damp(this.hairYawLag, clamp(-headYawVel * 0.012, -0.06, 0.06), 12, step);

    this.headRig.fringePivot.rotation.x = -this.hairBounce * 1.1;
    this.headRig.fringePivot.rotation.y = this.hairYawLag;
    this.headRig.crownPivot.rotation.x = -this.hairBounce * 0.6;
    this.headRig.crownPivot.rotation.y = this.hairYawLag * 0.7;
    this.headRig.backHairPivot.rotation.x = this.hairBounce * 0.45 + this.lie * 0.06;

    // Legs: biomechanical walk cycle with heel-strike / toe-off ankle roll
    const kneeLiftL = Math.max(0, -Math.sin(phase + 0.55));
    const kneeLiftR = Math.max(0, Math.sin(phase + 0.55));

    const leftHipWalk = swing * 0.48 * walk;
    const rightHipWalk = -swing * 0.48 * walk;
    const leftKneeWalk = (0.08 + kneeLiftL * 0.85) * walk;
    const rightKneeWalk = (0.08 + kneeLiftR * 0.85) * walk;

    // Idle knee soften on unweighted leg
    const idleKneeL = Math.max(0, -weightShift) * 0.09 + squatKneeExtra;
    const idleKneeR = Math.max(0, weightShift) * 0.09 + squatKneeExtra;
    const idleHipL = -idleKneeL * 0.5;
    const idleHipR = -idleKneeR * 0.5;

    const jumpTuck = this.airborne * 0.68;
    const jumpKnee = this.airborne * 0.94;

    const standHipL = leftHipWalk + idleHipL - jumpTuck;
    const standHipR = rightHipWalk + idleHipR - jumpTuck * 0.72;
    const standKneeL = leftKneeWalk + idleKneeL + jumpKnee;
    const standKneeR = rightKneeWalk + idleKneeR + jumpKnee * 0.82;

    // Foot pitch: natural heel-strike, mid-stance flatness, toe-off push, and swing clearance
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
    this.leftLeg.hip.rotation.z = 0.032 + this.lie * 0.048 - idlePelvisRoll * 0.8;
    this.rightLeg.hip.rotation.z = -0.032 - this.lie * 0.048 - idlePelvisRoll * 0.8;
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

    // Arms: natural counter-swing, subtle breath shoulder rise, elbow & wrist lag
    const armSwing = swing * 0.44 * walk;
    const elbowSwingL = Math.max(0, -swing) * 0.34 * walk;
    const elbowSwingR = Math.max(0, swing) * 0.34 * walk;
    const jumpArm = -this.airborne * 1.02;

    const idleArmBreath = breathWave * 0.015 * (1 - this.walkAmount);
    this.leftArm.shoulder.position.y = this.leftArm.baseY + breathWave * 0.0025;
    this.rightArm.shoulder.position.y = this.rightArm.baseY + breathWave * 0.0025;

    const shoulderL = lerp(
      lerp(-armSwing + jumpArm + idleArmBreath, -0.34, this.seat),
      0.04,
      this.lie
    );
    const shoulderR = lerp(
      lerp(armSwing + jumpArm + idleArmBreath, -0.34, this.seat),
      0.04,
      this.lie
    );
    const elbowL = lerp(
      lerp(-0.14 - elbowSwingL - this.airborne * 0.65, -0.58, this.seat),
      -0.08,
      this.lie
    );
    const elbowR = lerp(
      lerp(-0.14 - elbowSwingR - this.airborne * 0.65, -0.58, this.seat),
      -0.08,
      this.lie
    );

    this.leftArm.shoulder.rotation.x = shoulderL;
    this.rightArm.shoulder.rotation.x = shoulderR;
    this.leftArm.shoulder.rotation.z =
      0.075 + this.lie * 0.4 + this.airborne * 0.26 + breathWave * 0.008;
    this.rightArm.shoulder.rotation.z =
      -0.075 - this.lie * 0.4 - this.airborne * 0.26 - breathWave * 0.008;

    this.leftArm.elbow.rotation.x = elbowL;
    this.rightArm.elbow.rotation.x = elbowR;
    this.leftArm.elbow.rotation.z = 0.05 + this.lie * 0.1;
    this.rightArm.elbow.rotation.z = -0.05 - this.lie * 0.1;

    this.leftArm.wrist.rotation.x = -cosPhase * 0.12 * walk;
    this.rightArm.wrist.rotation.x = cosPhase * 0.12 * walk;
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
