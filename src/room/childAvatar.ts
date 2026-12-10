import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Third-person child avatar backed by a real rigged glTF character.
 *
 * The model is "Teenager" by Grab3D (CC0, see public/assets/avatar/README.md).
 * It ships with a 24-bone humanoid skeleton whose bone names follow the
 * Mixamo convention (Hips, Spine, LeftUpLeg, LeftLeg, ...), plus two in-place
 * clips: `walk` and `run`.
 *
 * Motion contract: the player controller owns the root transform (position and
 * facing) and reports speed, seat, lie and sleep blends. This class turns that
 * into bone poses:
 *   - speed drives the walk clip, cross-faded against a relaxed standing pose
 *   - seat and lie add fixed joint offsets on top of that pose
 *   - sleep slows breathing and relaxes the shoulders
 */

export interface AvatarMotion {
  speed: number;
  grounded: boolean;
  verticalVelocity: number;
  seatBlend: number;
  lieBlend: number;
  asleepBlend: number;
  time: number;
}

const MODEL_URL = '/assets/avatar/child.glb';
/** The source boy measures 1.65 m; the room was built for a 1.44 m child. */
const MODEL_HEIGHT_M = 1.65;
const TARGET_HEIGHT_M = 1.45;

const damp = (current: number, target: number, rate: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-rate * dt));

type Pose = Map<string, THREE.Quaternion>;

interface PoseOffset {
  x?: number;
  y?: number;
  z?: number;
}

/** Degrees-free offsets applied to the standing pose for each state. */
const SEAT_POSE: Record<string, PoseOffset> = {
  LeftUpLeg: { x: -1.45, z: -0.05 },
  RightUpLeg: { x: -1.45, z: 0.05 },
  LeftLeg: { x: 1.42 },
  RightLeg: { x: 1.42 },
  LeftFoot: { x: 0.12 },
  RightFoot: { x: 0.12 },
  Spine: { x: 0.1 },
  Spine01: { x: 0.06 },
  LeftArm: { x: -0.42, z: 0.1 },
  RightArm: { x: -0.42, z: -0.1 },
  LeftForeArm: { x: -0.3 },
  RightForeArm: { x: -0.3 },
};

const AIR_POSE: Record<string, PoseOffset> = {
  LeftUpLeg: { x: -0.34 },
  RightUpLeg: { x: -0.24 },
  LeftLeg: { x: 0.62 },
  RightLeg: { x: 0.48 },
  LeftArm: { x: -0.5, z: -0.16 },
  RightArm: { x: -0.5, z: 0.16 },
};

const ARM_DOWN: Record<string, PoseOffset> = {
  LeftArm: { z: -0.62 },
  RightArm: { z: 0.62 },
  LeftForeArm: { x: -0.12 },
  RightForeArm: { x: -0.12 },
};

export class ChildAvatar {
  readonly group = new THREE.Group();

  private readonly modelPivot = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private walkAction: THREE.AnimationAction | null = null;
  private runAction: THREE.AnimationAction | null = null;

  private readonly bones = new Map<string, THREE.Bone>();
  private readonly bindQuaternion = new Map<string, THREE.Quaternion>();
  private readonly bindPosition = new Map<string, THREE.Vector3>();

  private standPose: Pose = new Map();
  private seatPose: Pose = new Map();
  private airPose: Pose = new Map();
  private liePose: Pose = new Map();

  private ready = false;
  private disposed = false;

  private walkAmount = 0;
  private runAmount = 0;
  private seat = 0;
  private lie = 0;
  private sleep = 0;
  private airborne = 0;
  private breathTime = 0;

  constructor() {
    this.group.name = 'third-person-child';
    this.modelPivot.name = 'child-model';
    this.group.add(this.modelPivot);

    new GLTFLoader().load(
      MODEL_URL,
      (gltf) => {
        if (this.disposed) return;
        this.setup(gltf);
      },
      undefined,
      (error) => {
        console.error('Could not load the child avatar model', error);
      }
    );
  }

  private setup(gltf: { scene: THREE.Group; animations: THREE.AnimationClip[] }): void {
    const root = gltf.scene;
    root.updateMatrixWorld(true);

    const bounds = new THREE.Box3().setFromObject(root);
    const height = Math.max(0.01, bounds.max.y - bounds.min.y);
    const scale = TARGET_HEIGHT_M / Math.max(MODEL_HEIGHT_M, height);
    root.scale.setScalar(scale);
    root.position.set(-((bounds.min.x + bounds.max.x) / 2) * scale, -bounds.min.y * scale, -((bounds.min.z + bounds.max.z) / 2) * scale);

    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) {
          const standard = material as THREE.MeshStandardMaterial;
          if ('envMapIntensity' in standard) standard.envMapIntensity = 0.55;
          if (standard.map) standard.map.anisotropy = 4;
          standard.side = THREE.FrontSide;
          standard.needsUpdate = true;
        }
      }
      if ((child as THREE.Bone).isBone) {
        const bone = child as THREE.Bone;
        this.bones.set(bone.name, bone);
        this.bindQuaternion.set(bone.name, bone.quaternion.clone());
        this.bindPosition.set(bone.name, bone.position.clone());
      }
    });

    this.modelPivot.add(root);

    this.mixer = new THREE.AnimationMixer(root);
    const walkClip = gltf.animations.find((clip) => /walk/i.test(clip.name));
    const runClip = gltf.animations.find((clip) => /run/i.test(clip.name));

    if (walkClip) {
      this.walkAction = this.mixer.clipAction(walkClip);
      this.walkAction.loop = THREE.LoopRepeat;
      this.walkAction.play();
      this.walkAction.setEffectiveWeight(1);
    }
    if (runClip) {
      this.runAction = this.mixer.clipAction(runClip);
      this.runAction.loop = THREE.LoopRepeat;
      this.runAction.play();
      this.runAction.setEffectiveWeight(0);
    }

    this.buildPoses();
    this.ready = true;
  }

  /** Rotates a bind pose by per-bone Euler offsets, producing a target pose. */
  private offsetPose(base: Pose, offsets: Record<string, PoseOffset>): Pose {
    const pose: Pose = new Map();
    const scratch = new THREE.Quaternion();
    const euler = new THREE.Euler();
    for (const [name, quaternion] of base) {
      const offset = offsets[name];
      if (!offset) {
        pose.set(name, quaternion.clone());
        continue;
      }
      euler.set(offset.x ?? 0, offset.y ?? 0, offset.z ?? 0, 'XYZ');
      scratch.setFromEuler(euler);
      pose.set(name, quaternion.clone().multiply(scratch));
    }
    return pose;
  }

  private buildPoses(): void {
    const bind: Pose = new Map();
    for (const [name, quaternion] of this.bindQuaternion) {
      bind.set(name, quaternion.clone());
    }
    // Relaxed stand: bind pose with the arms brought down from the A-pose.
    this.standPose = this.offsetPose(bind, ARM_DOWN);
    this.seatPose = this.offsetPose(this.standPose, SEAT_POSE);
    this.airPose = this.offsetPose(this.standPose, AIR_POSE);
    this.liePose = this.offsetPose(bind, { LeftArm: { z: -0.35 }, RightArm: { z: 0.35 } });
  }

  update(dt: number, motion: AvatarMotion): void {
    const step = Math.max(0.0001, Math.min(0.08, dt));
    this.breathTime += step;

    const targetWalk = Math.min(1, motion.speed / 1.55);
    this.walkAmount = damp(this.walkAmount, targetWalk, 10, step);
    this.seat = damp(this.seat, motion.seatBlend, 8, step);
    this.lie = damp(this.lie, motion.lieBlend, 5, step);
    this.sleep = damp(this.sleep, motion.asleepBlend, 1.8, step);
    this.airborne = damp(this.airborne, motion.grounded ? 0 : 1, 9, step);
    this.runAmount = damp(this.runAmount, Math.max(0, motion.speed - 1.55) / 1.2, 8, step);

    if (!this.ready || !this.mixer) return;

    if (this.walkAction) this.walkAction.timeScale = THREE.MathUtils.clamp(motion.speed / 1.25, 0.55, 1.75);
    if (this.runAction) {
      this.runAction.timeScale = THREE.MathUtils.clamp(motion.speed / 2.6, 0.7, 1.6);
      this.runAction.setEffectiveWeight(this.runAmount * (1 - this.seat) * (1 - this.lie));
    }
    if (this.walkAction) this.walkAction.setEffectiveWeight(1);

    this.mixer.update(step);

    // Blend the sampled clip pose back toward the relaxed stand pose.
    const walkHold = this.walkAmount * (1 - this.lie);
    const scratch = new THREE.Quaternion();
    for (const bone of this.bones.values()) {
      const base = this.standPose.get(bone.name);
      if (!base) continue;
      bone.quaternion.slerp(base, 1 - walkHold);
      if (bone.name === 'Hips') {
        const bind = this.bindPosition.get('Hips');
        if (bind) bone.position.lerp(bind, (1 - walkHold) * 0.85);
      }
    }

    // Idle breathing and a subtle weight shift.
    const breathWave = Math.sin(this.breathTime * (1.55 - this.sleep * 0.55));
    const idle = (1 - this.walkAmount) * (1 - this.lie);
    this.addOffset('Spine01', breathWave * 0.012 * idle, 0, 0, scratch);
    this.addOffset('Spine', breathWave * 0.006 * idle, Math.sin(this.breathTime * 0.41) * 0.02 * idle, 0, scratch);
    this.addOffset('Head', -breathWave * 0.005 * idle, Math.sin(this.breathTime * 0.33) * 0.05 * idle, 0, scratch);

    if (this.airborne > 0.01) {
      this.blendToPose(this.airPose, this.airborne * (1 - this.lie), scratch);
    }

    if (this.seat > 0.001) {
      this.blendToPose(this.seatPose, this.seat, scratch);
      this.modelPivot.position.y = -0.2 * this.seat;
      this.modelPivot.position.z = 0.02 * this.seat;
    } else if (this.lie > 0.001) {
      this.modelPivot.position.y = 0;
      this.modelPivot.position.z = 0;
      this.blendToPose(this.liePose, this.lie, scratch);
    } else {
      this.modelPivot.position.y = 0;
      this.modelPivot.position.z = 0;
    }
  }

  private addOffset(name: string, x: number, y: number, z: number, scratch: THREE.Quaternion): void {
    const bone = this.bones.get(name);
    if (!bone) return;
    const euler = new THREE.Euler(x, y, z, 'XYZ');
    scratch.setFromEuler(euler);
    bone.quaternion.multiply(scratch);
  }

  private blendToPose(pose: Pose, weight: number, scratch: THREE.Quaternion): void {
    for (const bone of this.bones.values()) {
      const target = pose.get(bone.name);
      if (!target) continue;
      scratch.copy(bone.quaternion);
      bone.quaternion.slerp(target, weight);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        const standard = material as THREE.MeshStandardMaterial;
        standard.map?.dispose();
        standard.normalMap?.dispose();
        standard.roughnessMap?.dispose();
        standard.dispose();
      }
    });
    this.bones.clear();
    this.bindQuaternion.clear();
    this.bindPosition.clear();
    this.modelPivot.clear();
    this.ready = false;
  }
}
