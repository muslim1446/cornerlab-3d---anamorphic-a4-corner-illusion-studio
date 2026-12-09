import * as THREE from 'three';
import { getEyePositionCm, getVirtualCubeSpec } from '../engine/rayProjector';
import type { RoomConfig } from '../engine/types';
import { ROOM, ROOM_OBSTACLES, type CollisionBox } from './roomSpec';

export type CameraPreset = 'sweetspot' | 'walkaround' | 'closeup' | 'side-angle';

export interface CameraPoseSpec {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

const FLOOR = ROOM.floorY;
const BOUNDS = {
  minX: 0.17,
  maxX: ROOM.width - 0.17,
  minY: FLOOR + 0.16,
  maxY: -0.12,
  minZ: 0.17,
  maxZ: ROOM.depth - 0.17,
};

const OBSTACLE_BOXES = ROOM_OBSTACLES.map(
  (box) =>
    new THREE.Box3(
      new THREE.Vector3(box.minX, box.minY, box.minZ),
      new THREE.Vector3(box.maxX, box.maxY, box.maxZ)
    )
);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function shortestAngle(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Expands a collision volume so the near plane never touches upholstery. */
function paddedBox(box: THREE.Box3, padding: number): THREE.Box3 {
  return new THREE.Box3(
    new THREE.Vector3(
      box.min.x - padding,
      box.min.y - padding,
      box.min.z - padding
    ),
    new THREE.Vector3(
      box.max.x + padding,
      box.max.y + padding,
      box.max.z + padding
    )
  );
}

const TARGET_BOXES = OBSTACLE_BOXES.map((box) => paddedBox(box, 0.08));
const CAMERA_BOXES = OBSTACLE_BOXES.map((box) => paddedBox(box, 0.1));

/** Room-shell limits shared by the inspector rig and the player camera. */
export const ROOM_CAMERA_BOUNDS = BOUNDS;
/** Furniture volumes padded for lens safety. */
export const ROOM_CAMERA_OBSTACLES = CAMERA_BOXES;

function pushPointOutsideBox(point: THREE.Vector3, box: THREE.Box3): void {
  if (!box.containsPoint(point)) return;
  const distances = [
    { axis: 'x' as const, target: box.min.x - 0.001, d: point.x - box.min.x },
    { axis: 'x' as const, target: box.max.x + 0.001, d: box.max.x - point.x },
    { axis: 'y' as const, target: box.min.y - 0.001, d: point.y - box.min.y },
    { axis: 'y' as const, target: box.max.y + 0.001, d: box.max.y - point.y },
    { axis: 'z' as const, target: box.min.z - 0.001, d: point.z - box.min.z },
    { axis: 'z' as const, target: box.max.z + 0.001, d: box.max.z - point.z },
  ].sort((a, b) => a.d - b.d);
  const chosen = distances[0];
  if (chosen.axis === 'x') point.x = chosen.target;
  else if (chosen.axis === 'y') point.y = chosen.target;
  else point.z = chosen.target;
}

function resolveTarget(point: THREE.Vector3): void {
  // The calibrated cube centre sits at 27 cm from the corner seam, so the
  // look-at point must be allowed closer than a third of a metre. Clamping it
  // harder would silently move the preserved sweet-spot eye position.
  point.x = clamp(point.x, 0.12, ROOM.width - 0.3);
  point.y = clamp(point.y, FLOOR + 0.32, -0.3);
  point.z = clamp(point.z, 0.12, ROOM.depth - 0.3);
  for (let i = 0; i < 8; i++) {
    let moved = false;
    for (const box of TARGET_BOXES) {
      if (box.containsPoint(point)) {
        pushPointOutsideBox(point, box);
        moved = true;
      }
    }
    if (!moved) break;
  }
  point.x = clamp(point.x, 0.12, ROOM.width - 0.3);
  point.z = clamp(point.z, 0.12, ROOM.depth - 0.3);
}

function resolveCamera(position: THREE.Vector3): void {
  position.x = clamp(position.x, BOUNDS.minX, BOUNDS.maxX);
  position.y = clamp(position.y, BOUNDS.minY, BOUNDS.maxY);
  position.z = clamp(position.z, BOUNDS.minZ, BOUNDS.maxZ);
  for (let i = 0; i < 4; i++) {
    let moved = false;
    for (const box of CAMERA_BOXES) {
      if (box.containsPoint(position)) {
        pushPointOutsideBox(position, box);
        moved = true;
      }
    }
    if (!moved) break;
  }
  position.x = clamp(position.x, BOUNDS.minX, BOUNDS.maxX);
  position.y = clamp(position.y, BOUNDS.minY, BOUNDS.maxY);
  position.z = clamp(position.z, BOUNDS.minZ, BOUNDS.maxZ);
}

const SWEEP_RAY = new THREE.Ray();
const SWEEP_HIT = new THREE.Vector3();

/**
 * Moves a desired camera point into the shell and pulls it in front of any
 * furniture it would pass through. Shared by both camera rigs so the player
 * view can never poke through a wall or the bed canopy.
 */
export function sweepCameraToRoom(
  target: THREE.Vector3,
  desired: THREE.Vector3,
  minDistance = 0.3
): void {
  resolveCamera(desired);

  const rayDir = new THREE.Vector3().subVectors(desired, target);
  const distance = rayDir.length();
  if (distance <= 0.002) return;
  rayDir.normalize();

  SWEEP_RAY.set(target, rayDir);
  let closest = distance;
  for (const box of CAMERA_BOXES) {
    if (box.containsPoint(target)) continue;
    const hit = SWEEP_RAY.intersectBox(box, SWEEP_HIT);
    if (!hit) continue;
    const hitDistance = target.distanceTo(hit);
    if (hitDistance > 0.02 && hitDistance < closest) {
      closest = hitDistance;
    }
  }
  if (closest < distance) {
    desired
      .copy(target)
      .addScaledVector(rayDir, Math.max(minDistance, closest - 0.06));
    // Only use the shortened point if it stays inside the shell.
    desired.x = clamp(desired.x, BOUNDS.minX, BOUNDS.maxX);
    desired.y = clamp(desired.y, BOUNDS.minY, BOUNDS.maxY);
    desired.z = clamp(desired.z, BOUNDS.minZ, BOUNDS.maxZ);
    resolveCamera(desired);
  }
}

/**
 * Interior-locked orbit rig. The camera is always reconstructed from the
 * look-at point, so a preset pose can be reproduced to floating-point
 * precision while every interactive frame remains inside the room shell.
 */
export class InteriorOrbitController {
  readonly camera: THREE.PerspectiveCamera;
  private readonly element: HTMLElement;
  private readonly onInteraction: () => void;

  private target = new THREE.Vector3(0.3, -0.8, 0.3);
  private yaw = Math.PI / 4;
  private pitch = -0.2;
  private distance = 2.0;
  private fov = 46;

  private desiredTarget = this.target.clone();
  private desiredYaw = this.yaw;
  private desiredPitch = this.pitch;
  private desiredDistance = this.distance;
  private desiredFov = this.fov;

  /** Continuous input from the on-screen move stick: x=strafe, y=forward. */
  private moveInput = { x: 0, y: 0 };
  /** Continuous input from the on-screen look stick: x=yaw, y=up. */
  private lookInput = { x: 0, y: 0 };

  private pointerMode: 'orbit' | 'pan' = 'orbit';
  private pointers = new Map<number, { x: number; y: number }>();
  private lastPointer: { x: number; y: number } | null = null;
  private pinchDistance = 0;
  private pinchMid = { x: 0, y: 0 };
  private enabled = true;

  hasUserNavigated = false;

  constructor(
    camera: THREE.PerspectiveCamera,
    element: HTMLElement,
    onInteraction: () => void
  ) {
    this.camera = camera;
    this.element = element;
    this.onInteraction = onInteraction;
    element.tabIndex = 0;
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerUp);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    element.addEventListener('contextmenu', this.onContextMenu);
    element.addEventListener('keydown', this.onKeyDown);
  }

  getPose(): CameraPoseSpec {
    return {
      position: new THREE.Vector3(
        this.desiredTarget.x,
        this.desiredTarget.y,
        this.desiredTarget.z
      ).add(this.offsetFrom(this.desiredYaw, this.desiredPitch, this.desiredDistance)),
      target: this.desiredTarget.clone(),
      fov: this.desiredFov,
    };
  }

  /**
   * Disables inspector input while the third-person player owns the camera.
   * The calibrated pose is untouched, ready for an exact return to inspect.
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.pointers.clear();
      this.lastPointer = null;
      this.pinchDistance = 0;
      this.moveInput.x = 0;
      this.moveInput.y = 0;
      this.lookInput.x = 0;
      this.lookInput.y = 0;
    }
  }

  /** Joystick locomotion. x strafes right, y walks forward, both in [-1,1]. */
  setMoveInput(x: number, y: number): void {
    if (!this.enabled) return;
    this.moveInput.x = clamp(x, -1, 1);
    this.moveInput.y = clamp(y, -1, 1);
    if (this.hasMoveInput()) this.markInteraction();
    else this.onInteraction();
  }

  /** Free 360° look stick. x pans around the room, y tilts up, in [-1,1]. */
  setLookInput(x: number, y: number): void {
    if (!this.enabled) return;
    this.lookInput.x = clamp(x, -1, 1);
    this.lookInput.y = clamp(y, -1, 1);
    if (this.hasLookInput()) this.markInteraction();
    else this.onInteraction();
  }

  clearJoystickInput(): void {
    this.moveInput.x = 0;
    this.moveInput.y = 0;
    this.lookInput.x = 0;
    this.lookInput.y = 0;
  }

  private hasMoveInput(): boolean {
    return Math.abs(this.moveInput.x) > 0.01 || Math.abs(this.moveInput.y) > 0.01;
  }

  private hasLookInput(): boolean {
    return Math.abs(this.lookInput.x) > 0.01 || Math.abs(this.lookInput.y) > 0.01;
  }

  setPose(pose: CameraPoseSpec, animate = true): void {
    const offset = new THREE.Vector3().subVectors(pose.position, pose.target);
    const length = Math.max(0.001, offset.length());
    const target = pose.target.clone();
    resolveTarget(target);
    const validOffset = new THREE.Vector3().subVectors(pose.position, target);
    const validLength = Math.max(0.32, Math.min(6.5, validOffset.length() || length));
    validOffset.normalize().multiplyScalar(validLength);

    const nextYaw = Math.atan2(validOffset.x, validOffset.z);
    const nextPitch = Math.asin(clamp(validOffset.y / validLength, -1, 1));

    this.desiredTarget.copy(target);
    this.desiredYaw = nextYaw;
    this.desiredPitch = nextPitch;
    this.desiredDistance = validLength;
    this.desiredFov = pose.fov;
    this.hasUserNavigated = false;

    if (!animate) {
      this.target.copy(this.desiredTarget);
      this.yaw = this.desiredYaw;
      this.pitch = this.desiredPitch;
      this.distance = this.desiredDistance;
      this.fov = this.desiredFov;
      this.applyCamera();
    } else {
      this.onInteraction();
    }
  }

  /** Returns true while the rig is still easing toward its destination. */
  update(delta: number): boolean {
    const dt = Math.max(0.0001, Math.min(0.12, delta));
    const factor = 1 - Math.exp(-9.5 * dt);

    const moving = this.hasMoveInput();
    const looking = this.hasLookInput();

    if (moving) {
      // Walk the whole orbit rig through the room. The eye keeps its current
      // distance/height relationship to the look-at point, so the joystick
      // feels like a dolly rather than a zoom.
      let stickX = this.moveInput.x;
      let stickY = this.moveInput.y;
      const stickLength = Math.hypot(stickX, stickY);
      if (stickLength > 1) {
        stickX /= stickLength;
        stickY /= stickLength;
      }
      const sinYaw = Math.sin(this.yaw);
      const cosYaw = Math.cos(this.yaw);
      const step = 1.35 * dt;
      this.desiredTarget.x += (-sinYaw * stickY + cosYaw * stickX) * step;
      this.desiredTarget.z += (-cosYaw * stickY - sinYaw * stickX) * step;
      resolveTarget(this.desiredTarget);
      this.target.copy(this.desiredTarget);
    }

    if (looking) {
      this.desiredYaw -= this.lookInput.x * 2.05 * dt;
      this.desiredPitch = clamp(
        this.desiredPitch - this.lookInput.y * 1.35 * dt,
        -1.16,
        1.14
      );
    }

    this.yaw += shortestAngle(this.desiredYaw - this.yaw) * factor;
    this.pitch += (this.desiredPitch - this.pitch) * factor;
    this.distance += (this.desiredDistance - this.distance) * factor;
    this.fov += (this.desiredFov - this.fov) * factor;
    this.target.lerp(this.desiredTarget, factor);

    const settled =
      Math.abs(shortestAngle(this.desiredYaw - this.yaw)) < 0.0006 &&
      Math.abs(this.desiredPitch - this.pitch) < 0.0006 &&
      Math.abs(this.desiredDistance - this.distance) < 0.0015 &&
      this.target.distanceToSquared(this.desiredTarget) < 0.000002;

    if (settled) {
      this.yaw = this.desiredYaw;
      this.pitch = this.desiredPitch;
      this.distance = this.desiredDistance;
      this.target.copy(this.desiredTarget);
    }

    if (Math.abs(this.fov - this.desiredFov) < 0.01) {
      this.fov = this.desiredFov;
    }

    this.applyCamera();
    return moving || looking || !settled;
  }

  private offsetFrom(
    yaw: number,
    pitch: number,
    distance: number
  ): THREE.Vector3 {
    const cosPitch = Math.cos(pitch);
    return new THREE.Vector3(
      Math.cos(pitch) * Math.sin(yaw) * distance,
      Math.sin(pitch) * distance,
      cosPitch * Math.cos(yaw) * distance
    );
  }

  private applyCamera(): void {
    const target = this.target;
    const desired = target
      .clone()
      .add(this.offsetFrom(this.yaw, this.pitch, this.distance));

    // Sweep from the look-at point so furniture never clips the lens.
    sweepCameraToRoom(target, desired);
    this.camera.position.copy(desired);
    this.camera.lookAt(target);
    if (Math.abs(this.camera.fov - this.fov) > 0.005) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private markInteraction(): void {
    this.hasUserNavigated = true;
    this.onInteraction();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.enabled) return;
    if (event.button === 2 || (event.button === 0 && event.shiftKey)) {
      this.pointerMode = 'pan';
    } else {
      this.pointerMode = 'orbit';
    }
    this.element.setPointerCapture?.(event.pointerId);
    this.element.focus({ preventScroll: true });
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = Array.from(this.pointers.values());
      this.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.lastPointer = null;
    } else {
      this.lastPointer = { x: event.clientX, y: event.clientY };
    }
    this.markInteraction();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.enabled || !this.pointers.has(event.pointerId)) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.pointers.size >= 2) {
      const [a, b] = Array.from(this.pointers.values());
      const nextDistance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (this.pinchDistance > 0) {
        this.desiredDistance = clamp(
          this.desiredDistance * (this.pinchDistance / nextDistance),
          0.38,
          6.2
        );
      }
      this.applyPan(mid.x - this.pinchMid.x, mid.y - this.pinchMid.y);
      this.pinchDistance = nextDistance;
      this.pinchMid = mid;
      this.markInteraction();
      return;
    }

    if (!this.lastPointer) {
      this.lastPointer = { x: event.clientX, y: event.clientY };
      return;
    }
    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;
    this.lastPointer = { x: event.clientX, y: event.clientY };

    if (this.pointerMode === 'pan') {
      this.applyPan(dx, dy);
    } else {
      this.desiredYaw -= dx * 0.0052;
      this.desiredPitch = clamp(
        this.desiredPitch + dy * 0.0044,
        -1.16,
        1.14
      );
    }
    this.markInteraction();
  };

  private onPointerUp = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    if (this.element.hasPointerCapture?.(event.pointerId)) {
      this.element.releasePointerCapture(event.pointerId);
    }
    if (this.pointers.size === 0) {
      this.lastPointer = null;
      this.pinchDistance = 0;
    } else if (this.pointers.size === 1) {
      const remaining = Array.from(this.pointers.values())[0];
      this.lastPointer = { x: remaining.x, y: remaining.y };
    }
  };

  private applyPan(dx: number, dy: number): void {
    const height = Math.max(1, this.element.clientHeight);
    const worldPerPixel =
      (2 * this.distance * Math.tan((this.fov * Math.PI) / 360)) / height;
    const right = new THREE.Vector3().setFromMatrixColumn(
      this.camera.matrixWorld,
      0
    );
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.desiredTarget.addScaledVector(right, -dx * worldPerPixel);
    this.desiredTarget.addScaledVector(up, dy * worldPerPixel);
    resolveTarget(this.desiredTarget);
  }

  private onWheel = (event: WheelEvent): void => {
    if (!this.enabled) return;
    event.preventDefault();
    const scale = Math.exp(clamp(event.deltaY, -120, 120) * 0.0014);
    this.desiredDistance = clamp(this.desiredDistance * scale, 0.38, 6.2);
    this.markInteraction();
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    const step = 0.07;
    if (event.key === 'ArrowLeft') {
      this.desiredYaw += step;
    } else if (event.key === 'ArrowRight') {
      this.desiredYaw -= step;
    } else if (event.key === 'ArrowUp') {
      this.desiredPitch = clamp(this.desiredPitch + step, -1.16, 1.14);
    } else if (event.key === 'ArrowDown') {
      this.desiredPitch = clamp(this.desiredPitch - step, -1.16, 1.14);
    } else if (event.key === '+' || event.key === '=') {
      this.desiredDistance = clamp(this.desiredDistance * 0.9, 0.38, 6.2);
    } else if (event.key === '-' || event.key === '_') {
      this.desiredDistance = clamp(this.desiredDistance * 1.1, 0.38, 6.2);
    } else {
      return;
    }
    event.preventDefault();
    this.markInteraction();
  };

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerUp);
    this.element.removeEventListener('wheel', this.onWheel);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
    this.element.removeEventListener('keydown', this.onKeyDown);
    this.pointers.clear();
  }
}

/**
 * Exact architectural sweet spot plus three interior inspection views.
 * Every position is hand-checked against ROOM_OBSTACLES and the room shell.
 */
export function getCameraPose(
  preset: CameraPreset,
  config: RoomConfig
): CameraPoseSpec {
  const [eyeXcm, eyeYcm, eyeZcm] = getEyePositionCm(config);
  const spec = getVirtualCubeSpec(config);
  const cm = 0.01;

  if (preset === 'sweetspot') {
    return {
      position: new THREE.Vector3(eyeXcm * cm, eyeYcm * cm, eyeZcm * cm),
      target: new THREE.Vector3(
        spec.centerX * cm,
        spec.centerY * cm,
        spec.centerZ * cm
      ),
      fov: config.illusionModel === 'merdeka-tower' ? 56 : 46,
    };
  }

  if (preset === 'closeup') {
    return {
      position: new THREE.Vector3(0.9, -1.56, 0.9),
      target: new THREE.Vector3(0.19, -0.51, 0.19),
      fov: 41,
    };
  }

  if (preset === 'side-angle') {
    // Stand in the clear aisle between the desk and the bed, looking back at
    // the corner seam from an oblique angle.
    return {
      position: new THREE.Vector3(1.5, -1.5, 2.6),
      target: new THREE.Vector3(0.4, -1.0, 0.4),
      fov: 52,
    };
  }

  // Whole-room view from the back corner, high enough to clear the bed and
  // look down across the corner install, desk and door.
  return {
    position: new THREE.Vector3(2.9, -0.35, 3.75),
    target: new THREE.Vector3(1.05, -1.15, 1.15),
    fov: 64,
  };
}

export function collisionBoxes(): CollisionBox[] {
  return ROOM_OBSTACLES;
}
