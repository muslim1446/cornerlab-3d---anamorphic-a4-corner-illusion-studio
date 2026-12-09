import * as THREE from 'three';
import { roundedBoxGeometry } from './geometry';

/**
 * A hand-built 11-year-old avatar (~1.45 m) with a smooth, soft-body rig.
 *
 * The model is deliberately proportionate to a child rather than a shrunken
 * adult: larger head, shorter legs, narrow shoulders. Every joint is a pivot
 * group so the controller can blend idle, walk, jump, seated and lying poses.
 */

const SKIN = '#e9bea4';
const SKIN_SHADOW = '#d8a98d';
const HAIR = '#8a633d';
const HAIR_DARK = '#6f4e30';
const HAIR_LIGHT = '#a87c50';
const TEE = '#b44e38';
const TEE_DARK = '#9c402e';
const JEANS = '#45546e';
const JEANS_DARK = '#3a4860';
const SOCK = '#f3f0e8';
const SHOE = '#f6f3ec';
const SOLE = '#cbc6ba';

/** Woven cotton, denim twill and leather grain at avatar scale. */
function makeWeaveTexture(kind: 'jersey' | 'denim' | 'leather'): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);

  let seed = kind === 'jersey' ? 1041 : kind === 'denim' ? 8807 : 3319;
  const random = (): number => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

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
        const twill = ((x + y * 1.65) % 7 < 2 ? -5 : 2) +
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
  widthSegments = 20,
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
}

interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  foot: THREE.Group;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export class ChildAvatar {
  readonly group = new THREE.Group();

  private readonly body = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly leftArm: ArmRig;
  private readonly rightArm: ArmRig;
  private readonly leftLeg: LegRig;
  private readonly rightLeg: LegRig;
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private walkPhase = 0;
  private walkAmount = 0;
  private seat = 0;
  private lie = 0;
  private sleep = 0;
  private airborne = 0;
  private breathTime = 0;

  constructor() {
    this.group.name = 'third-person-child';

    const jerseyMap = makeWeaveTexture('jersey');
    const denimMap = makeWeaveTexture('denim');
    const leatherMap = makeWeaveTexture('leather');
    this.textures.push(jerseyMap, denimMap, leatherMap);

    const skin = new THREE.MeshPhysicalMaterial({
      color: SKIN,
      roughness: 0.58,
      metalness: 0,
      clearcoat: 0.08,
      clearcoatRoughness: 0.7,
      envMapIntensity: 0.34,
    });
    const skinShadow = new THREE.MeshPhysicalMaterial({
      color: SKIN_SHADOW,
      roughness: 0.62,
      metalness: 0,
      envMapIntensity: 0.3,
    });
    const hair = new THREE.MeshPhysicalMaterial({
      color: HAIR,
      roughness: 0.74,
      metalness: 0.02,
      clearcoat: 0.12,
      clearcoatRoughness: 0.62,
      envMapIntensity: 0.32,
    });
    const hairDark = new THREE.MeshPhysicalMaterial({
      color: HAIR_DARK,
      roughness: 0.8,
      metalness: 0,
      envMapIntensity: 0.26,
    });
    const hairLight = new THREE.MeshPhysicalMaterial({
      color: HAIR_LIGHT,
      roughness: 0.72,
      metalness: 0.01,
      clearcoat: 0.1,
      clearcoatRoughness: 0.6,
      envMapIntensity: 0.3,
    });
    const tee = new THREE.MeshPhysicalMaterial({
      color: TEE,
      map: jerseyMap,
      bumpMap: jerseyMap,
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
      map: denimMap,
      bumpMap: denimMap,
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
      map: leatherMap,
      bumpMap: leatherMap,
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
    const eyeWhite = new THREE.MeshPhysicalMaterial({
      color: '#f8f5ef',
      roughness: 0.28,
      clearcoat: 0.5,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.5,
    });
    const iris = new THREE.MeshPhysicalMaterial({
      color: '#5a3a24',
      roughness: 0.3,
      clearcoat: 0.6,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.6,
    });
    const pupil = new THREE.MeshBasicMaterial({ color: '#14100c' });
    const brow = new THREE.MeshStandardMaterial({
      color: HAIR_DARK,
      roughness: 0.85,
      metalness: 0,
    });
    const mouth = new THREE.MeshPhysicalMaterial({
      color: '#b87164',
      roughness: 0.52,
      clearcoat: 0.2,
      clearcoatRoughness: 0.4,
      envMapIntensity: 0.3,
    });
    const lace = new THREE.MeshStandardMaterial({
      color: '#a7a29a',
      roughness: 0.85,
      metalness: 0,
    });

    this.materials.push(
      skin,
      skinShadow,
      hair,
      hairDark,
      hairLight,
      tee,
      teeDark,
      jeans,
      jeansDark,
      sock,
      shoe,
      sole,
      eyeWhite,
      iris,
      pupil,
      brow,
      mouth,
      lace
    );

    // Waist / hips.
    const pelvis = box(0.245, 0.17, 0.155, 0.055, jeansDark);
    pelvis.position.y = 0.79;
    this.body.add(pelvis);

    const belt = box(0.25, 0.026, 0.16, 0.008, jeansDark);
    belt.position.y = 0.865;
    this.body.add(belt);

    for (const side of [-1, 1]) {
      const pocket = box(0.082, 0.085, 0.007, 0.004, jeansDark);
      pocket.position.set(side * 0.06, 0.735, -0.078);
      this.body.add(pocket);
    }

    // Torso group pivots at the waist so it can breathe and sway.
    this.torso.position.y = 0.79;
    this.body.add(this.torso);

    const shirt = box(0.285, 0.365, 0.168, 0.07, tee);
    shirt.position.y = 0.2;
    this.torso.add(shirt);

    const hem = box(0.27, 0.035, 0.16, 0.014, teeDark);
    hem.position.y = 0.032;
    this.torso.add(hem);

    const chestSeam = box(0.012, 0.14, 0.008, 0.004, teeDark);
    chestSeam.position.set(0, 0.23, 0.084);
    this.torso.add(chestSeam);

    const backYoke = box(0.25, 0.008, 0.006, 0.002, teeDark);
    backYoke.position.set(0, 0.3, -0.084);
    this.torso.add(backYoke);

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.055, 0.013, 8, 18),
      teeDark
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.37;
    collar.castShadow = true;
    this.torso.add(collar);

    // Neck.
    const neck = capsule(0.041, 0.055, skin);
    neck.position.y = 0.395;
    this.torso.add(neck);

    // Head.
    this.head.position.y = 0.44;
    this.torso.add(this.head);

    const skull = sphere(0.1, skin);
    skull.scale.set(0.96, 1.08, 0.98);
    skull.position.set(0, 0.095, 0);
    this.head.add(skull);

    const jaw = sphere(0.075, skin);
    jaw.scale.set(0.96, 0.78, 0.9);
    jaw.position.set(0, 0.033, 0.028);
    this.head.add(jaw);

    // Ears.
    for (const side of [-1, 1]) {
      const ear = sphere(0.023, skinShadow);
      ear.scale.set(0.55, 1, 0.82);
      ear.position.set(side * 0.095, 0.09, -0.002);
      this.head.add(ear);
    }

    // Eyes, brows, nose, mouth.
    for (const side of [-1, 1]) {
      const white = sphere(0.017, eyeWhite, 16, 12);
      white.scale.set(1, 1.05, 0.55);
      white.position.set(side * 0.038, 0.112, 0.081);
      this.head.add(white);

      const irisMesh = sphere(0.0085, iris, 14, 10);
      irisMesh.scale.set(1, 1, 0.5);
      irisMesh.position.set(side * 0.038, 0.111, 0.0925);
      this.head.add(irisMesh);

      const pupilMesh = sphere(0.0042, pupil, 10, 8);
      pupilMesh.scale.set(1, 1, 0.5);
      pupilMesh.position.set(side * 0.038, 0.111, 0.0968);
      this.head.add(pupilMesh);

      const eyebrow = box(0.036, 0.0075, 0.008, 0.003, brow);
      eyebrow.position.set(side * 0.039, 0.139, 0.0855);
      eyebrow.rotation.z = side * 0.06;
      this.head.add(eyebrow);
    }

    const nose = sphere(0.0125, skinShadow, 14, 10);
    nose.scale.set(0.9, 0.95, 0.85);
    nose.position.set(0, 0.085, 0.092);
    this.head.add(nose);

    const smile = box(0.048, 0.007, 0.006, 0.003, mouth);
    smile.position.set(0, 0.046, 0.089);
    this.head.add(smile);

    // Hair: top cap, back shell, soft fringe.
    const topCap = new THREE.Mesh(
      new THREE.SphereGeometry(
        0.105,
        24,
        16,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.34
      ),
      hair
    );
    topCap.scale.set(1.015, 1.03, 1.02);
    topCap.position.set(0, 0.1, -0.006);
    topCap.rotation.x = -0.2;
    topCap.castShadow = true;
    this.head.add(topCap);

    const backHair = new THREE.Mesh(
      new THREE.SphereGeometry(
        0.108,
        20,
        14,
        Math.PI * 0.5 + 0.85,
        Math.PI * 2 - 1.7,
        Math.PI * 0.2,
        Math.PI * 0.62
      ),
      hair
    );
    backHair.scale.set(1.02, 1.06, 1.04);
    backHair.position.set(0, 0.095, -0.002);
    backHair.castShadow = true;
    this.head.add(backHair);

    const fringeLocks: Array<[number, number, number, number]> = [
      [-0.055, 0.167, 0.076, -0.18],
      [-0.012, 0.174, 0.084, -0.04],
      [0.032, 0.17, 0.082, 0.1],
      [0.066, 0.16, 0.07, 0.22],
    ];
    for (const [x, y, z, tilt] of fringeLocks) {
      const lock = sphere(0.032, hair, 14, 10);
      lock.scale.set(0.92, 0.72, 0.6);
      lock.position.set(x, y, z);
      lock.rotation.z = tilt;
      this.head.add(lock);
    }

    const sideLocks: Array<[number, number, number]> = [
      [-0.093, 0.13, 0.02],
      [0.093, 0.13, 0.02],
    ];
    for (const [x, y, z] of sideLocks) {
      const lock = sphere(0.03, hairDark, 12, 10);
      lock.scale.set(0.55, 1.35, 0.75);
      lock.position.set(x, y, z);
      this.head.add(lock);
    }

    // Soft tousled clumps that hug the cap instead of stacking into a top-knot.
    const crownLocks: Array<[number, number, number, number, number]> = [
      [-0.072, 0.157, 0.016, 0.72, 0.1],
      [0.072, 0.157, 0.016, -0.72, 0.1],
      [-0.04, 0.174, -0.048, 0.26, -0.24],
      [0.04, 0.174, -0.048, -0.26, -0.24],
      [0, 0.166, 0.062, 0.06, 0.16],
    ];
    for (const [x, y, z, rotZ, rotX] of crownLocks) {
      const strand = sphere(0.032, hairLight, 12, 10);
      strand.scale.set(0.92, 0.4, 1.18);
      strand.position.set(x, y, z);
      strand.rotation.z = rotZ;
      strand.rotation.x = rotX;
      this.head.add(strand);
    }

    // Arms.
    this.leftArm = this.buildArm(-1, tee, teeDark, skin, skinShadow);
    this.rightArm = this.buildArm(1, tee, teeDark, skin, skinShadow);

    // Legs.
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
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.148, 0.335, 0);
    shoulder.rotation.z = side * 0.05;
    this.torso.add(shoulder);

    const sleeve = capsule(0.048, 0.064, tee);
    sleeve.position.y = -0.058;
    shoulder.add(sleeve);

    const cuff = capsule(0.041, 0.012, teeDark);
    cuff.position.y = -0.115;
    shoulder.add(cuff);

    const upper = capsule(0.033, 0.12, skin);
    upper.position.y = -0.148;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.235;
    shoulder.add(elbow);

    const forearm = capsule(0.029, 0.115, skin);
    forearm.position.y = -0.085;
    elbow.add(forearm);

    const wrist = capsule(0.024, 0.025, skinShadow);
    wrist.position.y = -0.163;
    elbow.add(wrist);

    const hand = sphere(0.038, skin, 16, 12);
    hand.scale.set(0.82, 1.15, 0.62);
    hand.position.set(0, -0.204, 0.004);
    elbow.add(hand);

    const thumb = capsule(0.012, 0.025, skin);
    thumb.rotation.z = side * 0.85;
    thumb.position.set(side * -0.026, -0.198, 0.017);
    elbow.add(thumb);

    return { shoulder, elbow };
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
    hip.position.set(side * 0.073, 0.79, 0);
    this.body.add(hip);

    const thigh = capsule(0.058, 0.21, jeans);
    thigh.position.y = -0.155;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.335;
    hip.add(knee);

    const kneePatch = sphere(0.055, jeans, 14, 10);
    kneePatch.scale.set(0.9, 0.72, 0.92);
    kneePatch.position.y = 0.002;
    knee.add(kneePatch);

    const shin = capsule(0.044, 0.22, jeans);
    shin.position.y = -0.145;
    knee.add(shin);

    const cuff = capsule(0.05, 0.014, jeansDark);
    cuff.position.y = -0.278;
    knee.add(cuff);

    const ankle = capsule(0.038, 0.035, sock);
    ankle.position.y = -0.305;
    knee.add(ankle);

    const foot = new THREE.Group();
    foot.position.y = -0.345;
    knee.add(foot);

    const upperShoe = box(0.105, 0.07, 0.2, 0.033, shoe);
    upperShoe.position.set(0, -0.018, 0.045);
    foot.add(upperShoe);

    const toe = sphere(0.052, shoe, 14, 10);
    toe.scale.set(1, 0.6, 1.15);
    toe.position.set(0, -0.032, 0.115);
    foot.add(toe);

    const soleMesh = box(0.112, 0.028, 0.225, 0.012, sole);
    soleMesh.position.set(0, -0.058, 0.045);
    foot.add(soleMesh);

    for (let i = 0; i < 3; i++) {
      const laceBar = box(0.062, 0.006, 0.008, 0.0025, lace);
      laceBar.position.set(0, 0.01 - i * 0.012, 0.065 + i * 0.021);
      foot.add(laceBar);
    }

    return { hip, knee, foot };
  }

  update(dt: number, motion: AvatarMotion): void {
    const step = Math.max(0, Math.min(0.12, dt));
    this.breathTime += step;

    const targetWalk = Math.min(1, motion.speed / 1.75);
    this.walkAmount = damp(this.walkAmount, targetWalk, 10, step);
    this.seat = damp(this.seat, motion.seatBlend, 10, step);
    this.lie = damp(this.lie, motion.lieBlend, 6, step);
    this.sleep = damp(this.sleep, motion.asleepBlend, 1.4, step);

    const airborneTarget =
      motion.grounded || this.lie > 0.5 ? 0 : 1;
    this.airborne = damp(this.airborne, airborneTarget, 12, step);

    this.walkPhase += motion.speed * step * 4.1;
    const phase = this.walkPhase;
    const swing = Math.sin(phase);
    const upright = (1 - this.seat) * (1 - this.lie);
    const walk = this.walkAmount * upright;

    const breath =
      Math.sin(this.breathTime * (1.7 - this.sleep * 0.55)) *
      (0.006 + this.sleep * 0.012);

    this.body.position.y =
      Math.abs(Math.cos(phase)) * 0.026 * walk - 0.013 * walk;

    this.torso.rotation.y = swing * 0.055 * walk;
    this.torso.rotation.x =
      -0.02 * walk - 0.06 * this.seat + 0.01 * Math.sin(this.breathTime * 1.2);
    this.torso.rotation.z = -Math.sin(phase) * 0.02 * walk;
    this.torso.scale.set(
      1 + breath * 0.5,
      1 + breath,
      1 + breath * 0.65
    );

    this.head.rotation.x = -this.torso.rotation.x * 0.55;
    this.head.rotation.y = -this.torso.rotation.y * 0.5;
    this.head.rotation.z = -this.torso.rotation.z * 0.6;

    // Legs: walk swing, then blend into a bent sitting pose or a straight lie.
    const kneeLift = Math.max(0, -Math.sin(phase + 0.5));
    const kneeLiftR = Math.max(0, Math.sin(phase + 0.5));

    const leftHipWalk = swing * 0.52 * walk;
    const rightHipWalk = -swing * 0.52 * walk;
    const leftKneeWalk = (0.12 + kneeLift * 0.8) * walk;
    const rightKneeWalk = (0.12 + kneeLiftR * 0.8) * walk;

    const jumpTuck = this.airborne * 0.72;
    const jumpKnee = this.airborne * 0.95;

    const standHipL = leftHipWalk - jumpTuck;
    const standHipR = rightHipWalk - jumpTuck * 0.7;
    const standKneeL = leftKneeWalk + jumpKnee;
    const standKneeR = rightKneeWalk + jumpKnee * 0.8;

    const seatHip = -1.42;
    const seatKnee = 1.38;
    const lieHip = 0.04;
    const lieKnee = 0.07;

    const hipL = lerp(
      lerp(standHipL, seatHip, this.seat),
      lieHip,
      this.lie
    );
    const hipR = lerp(
      lerp(standHipR, seatHip, this.seat),
      lieHip,
      this.lie
    );
    const kneeL = lerp(
      lerp(standKneeL, seatKnee, this.seat),
      lieKnee,
      this.lie
    );
    const kneeR = lerp(
      lerp(standKneeR, seatKnee, this.seat),
      lieKnee,
      this.lie
    );

    this.leftLeg.hip.rotation.x = hipL;
    this.rightLeg.hip.rotation.x = hipR;
    this.leftLeg.hip.rotation.z = 0.035 + this.lie * 0.045;
    this.rightLeg.hip.rotation.z = -0.035 - this.lie * 0.045;
    this.leftLeg.knee.rotation.x = kneeL;
    this.rightLeg.knee.rotation.x = kneeR;
    this.leftLeg.foot.rotation.x = -kneeL * 0.55 + this.seat * 0.25;
    this.rightLeg.foot.rotation.x = -kneeR * 0.55 + this.seat * 0.25;

    // Arms: counter-swing, rest on the lap when seated, relax outward when lying.
    const armSwing = swing * 0.46 * walk;
    const elbowSwing = Math.max(0, -swing) * 0.35 * walk;

    const jumpArm = -this.airborne * 1.05;

    const shoulderL = lerp(
      lerp(-armSwing + jumpArm, -0.3, this.seat),
      0.04,
      this.lie
    );
    const shoulderR = lerp(
      lerp(armSwing + jumpArm, -0.3, this.seat),
      0.04,
      this.lie
    );
    const elbowL = lerp(
      lerp(0.12 + elbowSwing + this.airborne * 0.7, -0.55, this.seat),
      0.06,
      this.lie
    );
    const elbowR = lerp(
      lerp(
        0.12 + Math.max(0, swing) * 0.35 * walk + this.airborne * 0.7,
        -0.55,
        this.seat
      ),
      0.06,
      this.lie
    );

    this.leftArm.shoulder.rotation.x = shoulderL;
    this.rightArm.shoulder.rotation.x = shoulderR;
    this.leftArm.shoulder.rotation.z =
      0.08 + this.lie * 0.42 + this.airborne * 0.26;
    this.rightArm.shoulder.rotation.z =
      -0.08 - this.lie * 0.42 - this.airborne * 0.26;
    this.leftArm.elbow.rotation.x = elbowL;
    this.rightArm.elbow.rotation.x = elbowR;
    this.leftArm.elbow.rotation.z = 0.06 + this.lie * 0.1;
    this.rightArm.elbow.rotation.z = -0.06 - this.lie * 0.1;
  }

  dispose(): void {
    this.group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        (child as THREE.Mesh).geometry.dispose();
      }
    });
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
  }
}
