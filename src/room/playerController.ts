import * as THREE from 'three';
import { ChildAvatar } from './childAvatar';
import { PLAYER_ANCHORS, PLAYER_OBSTACLES, ROOM } from './roomSpec';
import { sweepCameraToRoom } from './roomCamera';

export type PlayerState =
  | 'standing'
  | 'sitting-chair'
  | 'sitting-bed'
  | 'lying'
  | 'asleep';

export type SeatContext = 'chair' | 'bed' | null;

export interface PlayerCallbacks {
  onStateChange?: (state: PlayerState) => void;
  onAsleepChange?: (asleep: boolean) => void;
  onSeatContextChange?: (context: SeatContext) => void;
  onFadeChange?: (alpha: number) => void;
  onNotice?: (message: string) => void;
  requestRender?: () => void;
}

const FLOOR = ROOM.floorY;
const PLAYER_RADIUS = 0.16;
const PLAYER_HEIGHT = 1.45;
const WALK_SPEED = 1.6;
const JUMP_SPEED = 3.95;
const GRAVITY = 9.8;

const SPAWN = new THREE.Vector3(1.62, FLOOR, 2.55);
const CHAIR_XZ = new THREE.Vector2(0.98, 2.03);
const BED_BOX = { minX: 1.78, maxX: 3.54, minZ: 0.0, maxZ: 2.2 };

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

const damp = (current: number, target: number, rate: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-rate * dt));

function shortestAngle(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function dampAngle(current: number, target: number, rate: number, dt: number): number {
  return current + shortestAngle(target - current) * (1 - Math.exp(-rate * dt));
}

function pointInsideObstacle(x: number, z: number, y: number): boolean {
  for (const box of PLAYER_OBSTACLES) {
    if (y + PLAYER_HEIGHT * 0.9 < box.minY || y > box.maxY) continue;
    const nearestX = clamp(x, box.minX, box.maxX);
    const nearestZ = clamp(z, box.minZ, box.maxZ);
    const dx = x - nearestX;
    const dz = z - nearestZ;
    if (dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS) return true;
  }
  return false;
}

function distanceToBed(x: number, z: number): number {
  const nearestX = clamp(x, BED_BOX.minX, BED_BOX.maxX);
  const nearestZ = clamp(z, BED_BOX.minZ, BED_BOX.maxZ);
  return Math.hypot(x - nearestX, z - nearestZ);
}

export class PlayerController {
  readonly avatar = new ChildAvatar();
  readonly camera: THREE.PerspectiveCamera;

  private readonly element: HTMLElement;
  private readonly callbacks: PlayerCallbacks;

  private readonly position = SPAWN.clone();
  private readonly planarVelocity = new THREE.Vector3();
  private readonly preSeat = SPAWN.clone();
  private readonly preSleep = SPAWN.clone();
  private verticalVelocity = 0;
  private grounded = true;
  private facing = 0;

  private state: PlayerState = 'standing';
  private nearSeat: SeatContext = null;

  private moveInput = { x: 0, y: 0 };
  private lookInput = { x: 0, y: 0 };
  private readonly keys = new Set<string>();

  private yaw = 0.72;
  private pitch = 0.22;
  private desiredYaw = 0.72;
  private desiredPitch = 0.22;
  private zoomDistance = 2.2;
  private distance = 2.2;
  private readonly cameraFocus = new THREE.Vector3();
  private readonly cameraPosition = new THREE.Vector3();
  private cameraReady = false;

  private readonly rootPosition = SPAWN.clone();
  private readonly rootQuaternion = new THREE.Quaternion();
  private transitionElapsed = 10;
  private lieElapsed = 0;
  private fade = 0;
  private asleep = false;

  private enabled = false;
  private settle = 0;
  private elapsed = 0;
  private dragPointer: number | null = null;
  private lastPointer = { x: 0, y: 0 };
  private noticeCooldown = 0;

  private readonly desiredRootPosition = new THREE.Vector3();
  private readonly desiredRootQuaternion = new THREE.Quaternion();
  private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly renderCameraPosition = new THREE.Vector3();
  private readonly desiredCameraPosition = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();

  constructor(
    camera: THREE.PerspectiveCamera,
    element: HTMLElement,
    callbacks: PlayerCallbacks = {}
  ) {
    this.camera = camera;
    this.element = element;
    this.callbacks = callbacks;

    this.facing = this.yaw + Math.PI;
    this.rootQuaternion.setFromEuler(this.tempEuler.set(0, this.facing, 0));
    this.avatar.group.position.copy(this.position);
    this.avatar.group.quaternion.copy(this.rootQuaternion);
    this.avatar.group.visible = false;

    element.style.touchAction = 'none';
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerUp);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    element.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  getState(): PlayerState {
    return this.state;
  }

  isAsleep(): boolean {
    return this.asleep;
  }

  getNearSeat(): SeatContext {
    return this.nearSeat;
  }

  setActive(active: boolean): void {
    if (this.enabled === active) return;
    this.enabled = active;
    this.avatar.group.visible = active;
    this.cameraReady = false;
    this.moveInput.x = 0;
    this.moveInput.y = 0;
    this.lookInput.x = 0;
    this.lookInput.y = 0;
    this.keys.clear();
    this.dragPointer = null;
    this.settle = 0.6;
    if (active) {
      // Continue from whatever the inspector was showing; the smoothing below
      // glides into the third-person view instead of cutting.
      this.cameraPosition.copy(this.camera.position);
      this.cameraFocus.set(
        this.position.x,
        this.position.y + 1.12,
        this.position.z
      );
      this.cameraReady = true;
      this.camera.fov = Math.min(this.camera.fov, 58);
      this.camera.updateProjectionMatrix();
    }
    this.callbacks.requestRender?.();
  }

  setMoveInput(x: number, y: number): void {
    if (!this.enabled) return;
    this.moveInput.x = clamp(x, -1, 1);
    this.moveInput.y = clamp(y, -1, 1);
    this.settle = Math.max(this.settle, 0.4);
    this.callbacks.requestRender?.();
  }

  setLookInput(x: number, y: number): void {
    if (!this.enabled) return;
    this.lookInput.x = clamp(x, -1, 1);
    this.lookInput.y = clamp(y, -1, 1);
    this.settle = Math.max(this.settle, 0.4);
    this.callbacks.requestRender?.();
  }

  requestJump(): void {
    if (!this.enabled) return;
    if (this.state === 'standing' && this.grounded) {
      this.verticalVelocity = JUMP_SPEED;
      this.grounded = false;
      this.settle = 0.8;
      this.callbacks.requestRender?.();
      return;
    }
    if (this.state !== 'standing') {
      this.notify('Stand up first, then jump.');
    }
  }

  requestSit(): void {
    if (!this.enabled) return;
    this.settle = 0.8;
    this.callbacks.requestRender?.();

    if (this.state === 'sitting-chair' || this.state === 'sitting-bed') {
      this.standFromSeat();
      return;
    }
    if (this.state !== 'standing') return;

    const context = this.seatContextAt(this.position.x, this.position.z);
    if (!context) {
      this.notify('Walk closer to the office chair or the bed.');
      return;
    }

    this.preSeat.copy(this.position);
    this.planarVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.grounded = true;
    this.state = context === 'chair' ? 'sitting-chair' : 'sitting-bed';
    this.transitionElapsed = 0;
    this.callbacks.onStateChange?.(this.state);
  }

  requestSleep(): void {
    if (!this.enabled) return;
    if (this.state === 'asleep' || this.state === 'lying') return;
    this.settle = 0.8;
    this.callbacks.requestRender?.();

    if (this.state === 'standing' && distanceToBed(this.position.x, this.position.z) < 0.9) {
      this.preSleep.copy(this.position);
      this.startLying();
      return;
    }
    if (this.state === 'sitting-bed') {
      this.preSleep.copy(this.preSeat);
      this.startLying();
      return;
    }
    if (this.state === 'sitting-chair') {
      this.notify('Hop over to the bed to fall asleep.');
      return;
    }
    this.notify('The bed is just over there — walk closer to it.');
  }

  requestWake(): void {
    if (!this.enabled) return;
    if (this.state !== 'lying' && this.state !== 'asleep') return;

    const wakeSpot = this.preSleep.clone();
    wakeSpot.y = FLOOR;
    this.position.copy(wakeSpot);
    this.planarVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.grounded = true;
    this.yaw = 0.72;
    this.desiredYaw = this.yaw;
    this.pitch = 0.22;
    this.desiredPitch = this.pitch;
    this.facing = this.yaw + Math.PI;
    this.rootPosition.copy(wakeSpot);
    this.rootQuaternion.setFromEuler(this.tempEuler.set(0, this.facing, 0));
    this.state = 'standing';
    this.transitionElapsed = 0;
    this.lieElapsed = 0;
    this.asleep = false;
    this.cameraReady = false;
    this.callbacks.onAsleepChange?.(false);
    this.callbacks.onStateChange?.(this.state);
    this.settle = 1;
    this.callbacks.requestRender?.();
  }

  private standFromSeat(): void {
    const spot = this.preSeat;
    this.state = 'standing';
    this.position.x = clamp(spot.x, 0.2, ROOM.width - 0.2);
    this.position.z = clamp(spot.z, 0.2, ROOM.depth - 0.2);
    this.position.y = FLOOR;
    this.facing = this.yaw + Math.PI;
    this.transitionElapsed = 0;
    this.grounded = true;
    this.verticalVelocity = 0;
    this.planarVelocity.set(0, 0, 0);
    this.callbacks.onStateChange?.(this.state);
  }

  private startLying(): void {
    this.state = 'lying';
    this.transitionElapsed = 0;
    this.lieElapsed = 0;
    this.planarVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.grounded = true;
    this.yaw = -0.55;
    this.desiredYaw = this.yaw;
    this.pitch = 0.42;
    this.desiredPitch = this.pitch;
    this.callbacks.onStateChange?.(this.state);
  }

  private notify(message: string): void {
    if (this.noticeCooldown > 0) return;
    this.noticeCooldown = 1.4;
    this.callbacks.onNotice?.(message);
  }

  private seatContextAt(x: number, z: number): SeatContext {
    const chairDistance = Math.hypot(x - CHAIR_XZ.x, z - CHAIR_XZ.y);
    const bedDistance = distanceToBed(x, z);
    // The aisle between the chair and the bed is narrow, so an absolute
    // chair radius takes priority; otherwise the bed wins comfortably.
    if (chairDistance < 0.82) return 'chair';
    if (bedDistance < 0.85) return 'bed';
    return null;
  }

  private isWalkingState(): boolean {
    return this.state === 'standing';
  }

  private applyCamera(dt: number): void {
    const seated =
      this.state === 'sitting-chair' || this.state === 'sitting-bed';
    const lying = this.state === 'lying' || this.state === 'asleep';

    if (lying) {
      this.yaw = dampAngle(this.yaw, -0.55, 2.2, dt);
      this.desiredYaw = this.yaw;
      this.pitch = damp(this.pitch, 0.44, 2.2, dt);
      this.desiredPitch = this.pitch;
    } else if (this.state === 'sitting-bed') {
      // Swing round to the open side of the bed so the child is seen sitting on
      // the edge instead of disappearing behind the duvet.
      this.yaw = dampAngle(this.yaw, -1.62, 4.2, dt);
      this.pitch = damp(this.pitch, 0.17, 4.2, dt);
    } else {
      this.yaw = dampAngle(this.yaw, this.desiredYaw, 16, dt);
      this.pitch = damp(this.pitch, this.desiredPitch, 16, dt);
    }

    const targetDistance = lying ? 1.62 : seated ? 1.8 : this.zoomDistance;
    this.distance = damp(this.distance, targetDistance, 5, dt);

    if (lying) {
      this.focus.set(2.65, -1.8, 0.88);
    } else if (this.state === 'sitting-chair') {
      this.focus.set(
        PLAYER_ANCHORS.chairSeat.x,
        PLAYER_ANCHORS.chairSeat.y + 1.04,
        PLAYER_ANCHORS.chairSeat.z
      );
    } else if (this.state === 'sitting-bed') {
      this.focus.set(
        PLAYER_ANCHORS.bedSit.x - 0.04,
        PLAYER_ANCHORS.bedSit.y + 1.0,
        PLAYER_ANCHORS.bedSit.z
      );
    } else {
      this.focus.set(
        this.position.x,
        this.position.y + 1.03,
        this.position.z
      );
    }

    const cosPitch = Math.cos(this.pitch);
    this.offset.set(
      cosPitch * Math.sin(this.yaw) * this.distance,
      Math.sin(this.pitch) * this.distance,
      cosPitch * Math.cos(this.yaw) * this.distance
    );
    this.desiredCameraPosition.copy(this.focus).add(this.offset);
    sweepCameraToRoom(this.focus, this.desiredCameraPosition, 0.32);

    if (!this.cameraReady) {
      this.cameraPosition.copy(this.camera.position);
      this.cameraFocus.copy(this.focus);
      this.cameraReady = true;
    }

    const focusBlend = 1 - Math.exp(-14 * dt);
    this.cameraFocus.lerp(this.focus, focusBlend);

    const positionBlend = 1 - Math.exp(-11 * dt);
    this.cameraPosition.lerp(this.desiredCameraPosition, positionBlend);
    this.renderCameraPosition.copy(this.cameraPosition);
    sweepCameraToRoom(this.cameraFocus, this.renderCameraPosition, 0.3);
    clampToShell(this.renderCameraPosition);

    this.camera.position.copy(this.renderCameraPosition);
    this.camera.lookAt(this.cameraFocus);
    // When a wall forces the lens right up against the child, hide the model
    // instead of showing the inside of the shirt. Normal follow distance keeps
    // the avatar fully visible.
    this.avatar.group.visible =
      this.enabled && this.camera.position.distanceTo(this.cameraFocus) > 0.68;
    const targetFov = lying ? 50 : 58;
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = damp(this.camera.fov, targetFov, 6, dt);
      this.camera.updateProjectionMatrix();
    }
  }

  update(delta: number): boolean {
    if (!this.enabled) return false;
    const dt = clamp(delta, 0.0001, 0.05);
    this.elapsed += dt;
    if (this.noticeCooldown > 0) this.noticeCooldown -= dt;
    if (this.settle > 0) this.settle -= dt;

    const walking = this.isWalkingState();
    const seated =
      this.state === 'sitting-chair' || this.state === 'sitting-bed';
    const lying = this.state === 'lying' || this.state === 'asleep';

    let active = this.settle > 0;

    // Look stick spins the follow camera 360 degrees, with a gentle tilt.
    if (Math.abs(this.lookInput.x) > 0.001 || Math.abs(this.lookInput.y) > 0.001) {
      this.desiredYaw -= this.lookInput.x * 2.15 * dt;
      this.desiredPitch = clamp(
        this.desiredPitch - this.lookInput.y * 1.25 * dt,
        -0.32,
        1.08
      );
      active = true;
    }

    // Keyboard fallback: WASD walks, arrows look.
    let keyX = 0;
    let keyY = 0;
    if (this.keys.has('KeyA')) keyX -= 1;
    if (this.keys.has('KeyD')) keyX += 1;
    if (this.keys.has('KeyW')) keyY += 1;
    if (this.keys.has('KeyS')) keyY -= 1;
    if (this.keys.has('ArrowLeft')) this.desiredYaw += 1.9 * dt;
    if (this.keys.has('ArrowRight')) this.desiredYaw -= 1.9 * dt;
    if (this.keys.has('ArrowUp'))
      this.desiredPitch = clamp(this.desiredPitch - 1.2 * dt, -0.32, 1.08);
    if (this.keys.has('ArrowDown'))
      this.desiredPitch = clamp(this.desiredPitch + 1.2 * dt, -0.32, 1.08);

    let inputX = this.moveInput.x + keyX;
    let inputY = this.moveInput.y + keyY;
    const inputLength = Math.hypot(inputX, inputY);
    if (inputLength > 1) {
      inputX /= inputLength;
      inputY /= inputLength;
    }
    if (inputLength > 0.02) active = true;

    if (walking) {
      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      let directionX = forwardX * inputY + rightX * inputX;
      let directionZ = forwardZ * inputY + rightZ * inputX;
      const directionLength = Math.hypot(directionX, directionZ);
      if (directionLength > 1) {
        directionX /= directionLength;
        directionZ /= directionLength;
      }

      const speedTarget = WALK_SPEED * Math.min(1, inputLength);
      const targetVX = directionX * speedTarget;
      const targetVZ = directionZ * speedTarget;
      const accel = inputLength > 0.02 ? 14 : 18;
      this.planarVelocity.x = damp(this.planarVelocity.x, targetVX, accel, dt);
      this.planarVelocity.z = damp(this.planarVelocity.z, targetVZ, accel, dt);

      if (inputLength > 0.15) {
        const desiredFacing = Math.atan2(directionX, directionZ);
        this.facing = dampAngle(this.facing, desiredFacing, 14, dt);
      }

      this.moveWithCollisions(dt);

      if (!this.grounded || this.verticalVelocity > 0) {
        this.verticalVelocity -= GRAVITY * dt;
        this.position.y += this.verticalVelocity * dt;
        if (this.position.y <= FLOOR) {
          this.position.y = FLOOR;
          this.verticalVelocity = 0;
          this.grounded = true;
        }
      }
    } else {
      this.planarVelocity.set(0, 0, 0);
    }

    // State-specific bed logic and fade-to-black.
    if (this.state === 'lying') {
      this.lieElapsed += dt;
      if (this.lieElapsed > 1.25) {
        const target = Math.min(
          0.94,
          ((this.lieElapsed - 1.25) / 1.45) * 0.94
        );
        this.fade = damp(this.fade, target, 3.4, dt);
      }
      if (this.lieElapsed > 2.75 && !this.asleep) {
        this.state = 'asleep';
        this.asleep = true;
        this.callbacks.onAsleepChange?.(true);
        this.callbacks.onStateChange?.(this.state);
      }
      active = true;
    } else if (this.state === 'asleep') {
      this.fade = damp(this.fade, 0.94, 3, dt);
      active = true;
    } else {
      this.fade = damp(this.fade, 0, 4.5, dt);
      if (this.fade > 0.002) active = true;
    }
    this.callbacks.onFadeChange?.(this.fade);

    // Proximity hints for the sit/sleep controls.
    const context =
      this.state === 'sitting-chair'
        ? 'chair'
        : this.state === 'sitting-bed'
          ? 'bed'
          : lying
            ? null
            : this.seatContextAt(this.position.x, this.position.z);
    if (context !== this.nearSeat) {
      this.nearSeat = context;
      this.callbacks.onSeatContextChange?.(context);
    }

    // Root transform: stand in place, or ease onto the chair / bed.
    const nowSeated = seated;
    if (nowSeated) {
      if (this.state === 'sitting-chair') {
        this.desiredRootPosition.set(
          PLAYER_ANCHORS.chairSeat.x,
          PLAYER_ANCHORS.chairSeat.y,
          PLAYER_ANCHORS.chairSeat.z
        );
        this.rootQuaternionFor(this.desiredRootQuaternion, PLAYER_ANCHORS.chairSeat.facing, false);
      } else {
        this.desiredRootPosition.set(
          PLAYER_ANCHORS.bedSit.x,
          PLAYER_ANCHORS.bedSit.y,
          PLAYER_ANCHORS.bedSit.z
        );
        this.rootQuaternionFor(this.desiredRootQuaternion, PLAYER_ANCHORS.bedSit.facing, false);
      }
    } else if (lying) {
      this.desiredRootPosition.set(
        PLAYER_ANCHORS.bedLie.x,
        PLAYER_ANCHORS.bedLie.y,
        PLAYER_ANCHORS.bedLie.z
      );
      this.rootQuaternionFor(this.desiredRootQuaternion, 0, true);
    } else {
      this.desiredRootPosition.copy(this.position);
      this.rootQuaternionFor(this.desiredRootQuaternion, this.facing, false);
    }

    this.transitionElapsed += dt;
    const rootBlend = 1 - Math.exp(-(nowSeated || lying ? 5.2 : 18) * dt);
    this.rootPosition.lerp(this.desiredRootPosition, rootBlend);
    if (!nowSeated && !lying) {
      if (this.rootPosition.distanceToSquared(this.desiredRootPosition) < 1e-6) {
        this.rootPosition.copy(this.desiredRootPosition);
      }
    }
    this.rootQuaternion.slerp(this.desiredRootQuaternion, rootBlend);

    const transitionArc =
      this.transitionElapsed < 1.1
        ? Math.sin((this.transitionElapsed / 1.1) * Math.PI) *
          (lying ? 0.1 : nowSeated ? 0.03 : 0)
        : 0;

    this.avatar.group.position.copy(this.rootPosition);
    this.avatar.group.position.y += transitionArc;
    this.avatar.group.quaternion.copy(this.rootQuaternion);

    this.avatar.update(dt, {
      speed: this.planarVelocity.length(),
      grounded: this.grounded,
      verticalVelocity: this.verticalVelocity,
      seatBlend: nowSeated ? 1 : 0,
      lieBlend: lying ? 1 : 0,
      asleepBlend: this.asleep ? 1 : 0,
      time: this.elapsed,
    });

    const beforeX = this.camera.position.x;
    const beforeY = this.camera.position.y;
    const beforeZ = this.camera.position.z;
    this.applyCamera(dt);
    if (
      Math.abs(this.camera.position.x - beforeX) > 0.0004 ||
      Math.abs(this.camera.position.y - beforeY) > 0.0004 ||
      Math.abs(this.camera.position.z - beforeZ) > 0.0004
    ) {
      active = true;
    }

    if (this.planarVelocity.lengthSq() > 0.0004) active = true;
    if (!this.grounded) active = true;
    if (lying) active = true;
    // Keep alive for continuous human idle breathing, blinking, saccades, and hair motion
    return active || this.enabled;
  }

  private rootQuaternionFor(
    quaternion: THREE.Quaternion,
    yaw: number,
    lying: boolean
  ): void {
    if (lying) {
      quaternion.setFromEuler(this.tempEuler.set(-Math.PI / 2, yaw, 0, 'YXZ'));
    } else {
      quaternion.setFromEuler(this.tempEuler.set(0, yaw, 0, 'YXZ'));
    }
  }

  private moveWithCollisions(dt: number): void {
    const minX = 0.2 + PLAYER_RADIUS * 0.2;
    const maxX = ROOM.width - 0.2 - PLAYER_RADIUS * 0.2;
    const minZ = 0.2 + PLAYER_RADIUS * 0.2;
    const maxZ = ROOM.depth - 0.2 - PLAYER_RADIUS * 0.2;

    const nextX = clamp(
      this.position.x + this.planarVelocity.x * dt,
      minX,
      maxX
    );
    if (!pointInsideObstacle(nextX, this.position.z, this.position.y)) {
      this.position.x = nextX;
    } else {
      this.planarVelocity.x = 0;
    }

    const nextZ = clamp(
      this.position.z + this.planarVelocity.z * dt,
      minZ,
      maxZ
    );
    if (!pointInsideObstacle(this.position.x, nextZ, this.position.y)) {
      this.position.z = nextZ;
    } else {
      this.planarVelocity.z = 0;
    }

    this.position.x = clamp(this.position.x, minX, maxX);
    this.position.z = clamp(this.position.z, minZ, maxZ);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.enabled || event.button !== 0) return;
    this.dragPointer = event.pointerId;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.element.setPointerCapture?.(event.pointerId);
    this.element.focus({ preventScroll: true });
    this.settle = Math.max(this.settle, 0.2);
    this.callbacks.requestRender?.();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.enabled || this.dragPointer !== event.pointerId) return;
    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.desiredYaw -= dx * 0.0052;
    this.desiredPitch = clamp(
      this.desiredPitch + dy * 0.0036,
      -0.32,
      1.08
    );
    this.settle = Math.max(this.settle, 0.3);
    this.callbacks.requestRender?.();
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.dragPointer !== event.pointerId) return;
    this.dragPointer = null;
    if (this.element.hasPointerCapture?.(event.pointerId)) {
      this.element.releasePointerCapture(event.pointerId);
    }
  };

  private onWheel = (event: WheelEvent): void => {
    if (!this.enabled) return;
    event.preventDefault();
    const scale = Math.exp(clamp(event.deltaY, -120, 120) * 0.0014);
    this.zoomDistance = clamp(this.zoomDistance * scale, 1.2, 3.6);
    this.settle = Math.max(this.settle, 0.4);
    this.callbacks.requestRender?.();
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.tagName === 'SELECT' ||
      target?.isContentEditable
    ) {
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      this.requestJump();
      return;
    }
    if (event.code === 'KeyE') {
      this.requestSit();
      return;
    }
    if (event.code === 'KeyF') {
      this.requestSleep();
      return;
    }
    if (event.code === 'Escape') {
      this.requestWake();
      return;
    }
    if (
      event.code === 'KeyW' ||
      event.code === 'KeyA' ||
      event.code === 'KeyS' ||
      event.code === 'KeyD' ||
      event.code.startsWith('Arrow')
    ) {
      event.preventDefault();
      this.keys.add(event.code);
      this.settle = Math.max(this.settle, 0.3);
      this.callbacks.requestRender?.();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  dispose(): void {
    this.avatar.dispose();
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerUp);
    this.element.removeEventListener('wheel', this.onWheel);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }
}

function clampToShell(position: THREE.Vector3): void {
  position.x = clamp(position.x, 0.17, ROOM.width - 0.17);
  position.y = clamp(position.y, FLOOR + 0.16, -0.12);
  position.z = clamp(position.z, 0.17, ROOM.depth - 0.17);
}
