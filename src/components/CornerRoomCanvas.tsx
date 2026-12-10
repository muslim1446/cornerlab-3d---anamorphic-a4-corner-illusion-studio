import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Armchair,
  ArrowUp,
  Gamepad2,
  Moon,
  Move3d,
  Rotate3d,
  type LucideIcon,
} from 'lucide-react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { MERDEKA_INDICES, MERDEKA_VERTS } from '../engine/merdekaTower';
import { WALL_COLOR_HEX } from '../engine/opticsAnalysis';
import {
  getEyePositionCm,
  getVirtualCubeSpec,
  type RenderedPanelBuffer,
} from '../engine/rayProjector';
import type {
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TilingPlan,
} from '../engine/types';
import { loadRoomAssets, type RoomAssets } from '../room/textureLibrary';
import { buildRoom, type RoomHandle } from '../room/RoomBuilder';
import { loadRealProps } from '../room/realProps';
import { loadRealFurniture } from '../room/realFurniture';
import {
  getCameraPose,
  InteriorOrbitController,
  type CameraPreset,
} from '../room/roomCamera';
import { PlayerController, type PlayerState, type SeatContext } from '../room/playerController';
import { ROOM } from '../room/roomSpec';

export type { CameraPreset } from '../room/roomCamera';

interface CornerRoomCanvasProps {
  config: RoomConfig;
  panels: Record<SurfaceId, PanelBoundsMm>;
  buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>>;
  tilingPlan: TilingPlan;
  cameraPreset: CameraPreset;
  presetNonce: number;
  showA4Grid: boolean;
  showProjectionRays: boolean;
  /** Third-person play is the primary mode; inspect keeps the exact presets. */
  playMode: boolean;
  onCameraPresetSync?: (preset: CameraPreset) => void;
}

type LoadStatus = 'loading' | 'ready' | 'error';

const isSoftwareGl = (() => {
  if (typeof document === 'undefined') return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
})();

interface SceneRuntime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controller: InteriorOrbitController;
  player: PlayerController;
  composer: EffectComposer | null;
  room: RoomHandle | null;
  assets: RoomAssets | null;
  decalGroup: THREE.Group;
  rayGroup: THREE.Group;
  maxAniso: number;
  requestRender: () => void;
}

function hash01(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Turns the projection buffer into a physical print. The silhouettes and the
 * pixel colour are untouched; only paper tooth, a whisper of sheet overlap and
 * a soft lighting gradient are laid over the calipered artwork.
 */
function buildPanelCanvasTexture(
  surface: SurfaceId,
  buffer: RenderedPanelBuffer,
  panel: PanelBoundsMm,
  plan: TilingPlan,
  showGrid: boolean,
  maxAniso: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = buffer.widthPx;
  canvas.height = buffer.heightPx;
  const ctx = canvas.getContext('2d')!;
  const image = new ImageData(
    new Uint8ClampedArray(buffer.rgba),
    buffer.widthPx,
    buffer.heightPx
  );
  ctx.putImageData(image, 0, 0);

  // Paper tooth: fine, deterministic grain that only touches printed pixels.
  const data = image.data;
  for (let y = 0; y < buffer.heightPx; y++) {
    for (let x = 0; x < buffer.widthPx; x++) {
      const p = (y * buffer.widthPx + x) * 4;
      if (data[p + 3] < 10) continue;
      const grain =
        (hash01(x * 0.91, y * 1.07) - 0.5) * 5.2 +
        (hash01(x * 0.11 + 7.3, y * 0.13 + 2.1) - 0.5) * 2.4;
      data[p] = Math.max(0, Math.min(255, data[p] + grain + 1));
      data[p + 1] = Math.max(0, Math.min(255, data[p + 1] + grain + 0.5));
      data[p + 2] = Math.max(0, Math.min(255, data[p + 2] + grain - 1.5));
    }
  }
  ctx.putImageData(image, 0, 0);

  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';

  // A gentle raking-light wash across the paper catches the sheen.
  const sheen = ctx.createLinearGradient(
    0,
    0,
    buffer.widthPx,
    buffer.heightPx
  );
  sheen.addColorStop(0, 'rgba(255,255,255,0.055)');
  sheen.addColorStop(0.48, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(48,44,36,0.05)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, buffer.widthPx, buffer.heightPx);

  const surfaceTiles = plan.tiles.filter((t) => t.surface === surface);
  if (showGrid) {
    ctx.strokeStyle = 'rgba(30, 32, 34, 0.34)';
    ctx.lineWidth = Math.max(1.2, buffer.widthPx * 0.0032);
    ctx.setLineDash([7, 6]);
    for (const t of surfaceTiles) {
      const rx = (t.panelRectMm.x / panel.widthMm) * buffer.widthPx;
      const ry = (t.panelRectMm.y / panel.heightMm) * buffer.heightPx;
      const rw = (t.panelRectMm.w / panel.widthMm) * buffer.widthPx;
      const rh = (t.panelRectMm.h / panel.heightMm) * buffer.heightPx;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = 'rgba(25, 25, 23, 0.62)';
      ctx.font = `600 ${Math.max(11, Math.round(buffer.widthPx * 0.032))}px monospace`;
      ctx.fillText(t.id, rx + 7, ry + Math.max(15, buffer.widthPx * 0.04));
    }
    ctx.setLineDash([]);
  } else {
    // Faint 80 gsm sheet joints. These are deliberately below the ink contrast
    // so the anamorphic silhouette still reads as one uninterrupted print.
    ctx.strokeStyle = 'rgba(94, 88, 76, 0.075)';
    ctx.lineWidth = Math.max(1, buffer.widthPx * 0.0016);
    for (const t of surfaceTiles) {
      const rx = (t.panelRectMm.x / panel.widthMm) * buffer.widthPx;
      const ry = (t.panelRectMm.y / panel.heightMm) * buffer.heightPx;
      const rw = (t.panelRectMm.w / panel.widthMm) * buffer.widthPx;
      const rh = (t.panelRectMm.h / panel.heightMm) * buffer.heightPx;
      ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
    }
  }
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAniso;
  texture.needsUpdate = true;
  return texture;
}

function disposeObject(object: THREE.Object3D, disposeMaps = false): void {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (!material) return;
    const materials = Array.isArray(material) ? material : [material];
    for (const item of materials) {
      if (disposeMaps && item.userData.ownMap) {
        const mapped = item as THREE.MeshStandardMaterial;
        mapped.map?.dispose();
      }
      item.dispose();
    }
  });
}

function clearGroup(group: THREE.Group, disposeMaps = false): void {
  const children = [...group.children];
  group.clear();
  for (const child of children) disposeObject(child, disposeMaps);
}

function addDecal(
  group: THREE.Group,
  surface: SurfaceId,
  props: Pick<
    CornerRoomCanvasProps,
    'buffers' | 'panels' | 'tilingPlan' | 'showA4Grid'
  >,
  maxAniso: number,
  bumpMap: THREE.Texture | null
): void {
  const panel = props.panels[surface];
  const buffer = props.buffers[surface];
  if (!panel.enabled || !buffer) return;

  const cm = 0.01;
  const widthM = (panel.widthMm / 10) * cm;
  const heightM = (panel.heightMm / 10) * cm;
  const offsetXM = (panel.offsetXMm / 10) * cm;
  const offsetYM = (panel.offsetYMm / 10) * cm;

  const texture = buildPanelCanvasTexture(
    surface,
    buffer,
    panel,
    props.tilingPlan,
    props.showA4Grid,
    maxAniso
  );
  const material = new THREE.MeshPhysicalMaterial({
    map: texture,
    bumpMap: bumpMap ?? undefined,
    bumpScale: 0.0016,
    transparent: true,
    alphaTest: 0.08,
    roughness: 0.84,
    metalness: 0,
    clearcoat: 0.09,
    clearcoatRoughness: 0.56,
    envMapIntensity: 0.36,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  material.userData.ownMap = true;

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(widthM, heightM), material);
  mesh.receiveShadow = true;
  if (surface === 'left') {
    // Left wall x=0.003; normal +X; u=0 is z=wM, u=1 is z=0.
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(0.003, -(offsetYM + heightM * 0.5), widthM * 0.5);
  } else if (surface === 'right') {
    // Right wall z=0.003; normal +Z; u=0 is x=0, u=1 is x=wM.
    mesh.position.set(widthM * 0.5, -(offsetYM + heightM * 0.5), 0.003);
  } else {
    // Ceiling y=-0.003; normal -Y; u along +X, v along +Z.
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(offsetXM + widthM * 0.5, -0.003, offsetYM + heightM * 0.5);
  }
  group.add(mesh);
}

function addProjectionRays(
  group: THREE.Group,
  config: RoomConfig
): void {
  const cm = 0.01;
  const [ex, ey, ez] = getEyePositionCm(config);
  const eyePos = new THREE.Vector3(ex * cm, ey * cm, ez * cm);
  const spec = getVirtualCubeSpec(config);

  const eyeMarker = new THREE.Group();
  const eyeSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 18, 16),
    new THREE.MeshStandardMaterial({
      color: '#191917',
      roughness: 0.32,
      metalness: 0.25,
    })
  );
  const poleLength = Math.max(0.2, eyePos.y - ROOM.floorY);
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.01, poleLength, 12),
    new THREE.MeshStandardMaterial({
      color: '#63615c',
      roughness: 0.45,
      metalness: 0.5,
    })
  );
  pole.position.y = -poleLength * 0.5;
  const baseRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.09, 0.015, 22),
    new THREE.MeshStandardMaterial({
      color: '#45433e',
      roughness: 0.5,
      metalness: 0.4,
    })
  );
  baseRing.position.y = ROOM.floorY - eyePos.y + 0.01;
  eyeMarker.add(eyeSphere, pole, baseRing);
  eyeMarker.position.copy(eyePos);
  group.add(eyeMarker);

  const wM = spec.halfWidth * 2 * cm;
  const hM = spec.halfHeight * 2 * cm;
  const wire = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(wM, hM, wM)),
    new THREE.LineBasicMaterial({
      color: '#2b5b6c',
      transparent: true,
      opacity: config.illusionModel === 'merdeka-tower' ? 0.34 : 0.72,
    })
  );
  wire.position.set(spec.centerX * cm, spec.centerY * cm, spec.centerZ * cm);
  group.add(wire);

  if (config.illusionModel === 'merdeka-tower') {
    const meshGeo = new THREE.BufferGeometry();
    meshGeo.setAttribute('position', new THREE.BufferAttribute(MERDEKA_VERTS, 3));
    meshGeo.setIndex(new THREE.BufferAttribute(MERDEKA_INDICES, 1));
    const towerWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(meshGeo, 14),
      new THREE.LineBasicMaterial({
        color: '#2b5b6c',
        transparent: true,
        opacity: 0.78,
      })
    );
    meshGeo.dispose();
    const scaleM = spec.halfWidth * cm;
    towerWire.scale.set(scaleM, scaleM, scaleM);
    towerWire.position.set(spec.centerX * cm, spec.centerY * cm, spec.centerZ * cm);
    group.add(towerWire);
  }

  const cornerOffsets = [
    [1, 1, 1],
    [-1, 1, 1],
    [1, -1, 1],
    [1, 1, -1],
  ] as const;
  const rayPoints: THREE.Vector3[] = [];
  for (const [sx, sy, sz] of cornerOffsets) {
    const cx = (spec.centerX + sx * spec.halfWidth) * cm;
    const cy = (spec.centerY + sy * spec.halfHeight) * cm;
    const cz = (spec.centerZ + sz * spec.halfWidth) * cm;
    const dir = new THREE.Vector3(cx - eyePos.x, cy - eyePos.y, cz - eyePos.z);
    const tLeft = dir.x < -1e-4 ? -eyePos.x / dir.x : Infinity;
    const tRight = dir.z < -1e-4 ? -eyePos.z / dir.z : Infinity;
    const tCeiling =
      config.ceilingType !== 'walls-only-plaster' && dir.y > 1e-4
        ? -eyePos.y / dir.y
        : Infinity;
    const hit = Math.min(tLeft, tRight, tCeiling);
    if (Number.isFinite(hit)) {
      rayPoints.push(eyePos.clone(), eyePos.clone().addScaledVector(dir, hit));
    }
  }
  const rayGeometry = new THREE.BufferGeometry().setFromPoints(rayPoints);
  const rayLines = new THREE.LineSegments(
    rayGeometry,
    new THREE.LineBasicMaterial({
      color: '#2b5b6c',
      transparent: true,
      opacity: 0.42,
    })
  );
  group.add(rayLines);
}

interface VirtualJoystickProps {
  label: string;
  icon: 'move' | 'look';
  onChange: (x: number, y: number) => void;
}

function applyDeadzone(value: number, deadzone = 0.14): number {
  const magnitude = Math.abs(value);
  if (magnitude <= deadzone) return 0;
  return (
    Math.sign(value) *
    Math.min(1, (magnitude - deadzone) / (1 - deadzone))
  );
}

function VirtualJoystick({ label, icon, onChange }: VirtualJoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const activePointer = useRef<number | null>(null);

  const applyPointer = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const base = baseRef.current;
    if (!base) return;
    const bounds = base.getBoundingClientRect();
    const radius = bounds.width * 0.27;
    let dx = event.clientX - (bounds.left + bounds.width / 2);
    let dy = event.clientY - (bounds.top + bounds.height / 2);
    const length = Math.hypot(dx, dy);
    if (length > radius) {
      dx = (dx / length) * radius;
      dy = (dy / length) * radius;
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }
    onChange(
      applyDeadzone(dx / radius),
      applyDeadzone(-dy / radius)
    );
  };

  const reset = (): void => {
    activePointer.current = null;
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    onChange(0, 0);
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>
  ): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    activePointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    applyPointer(event);
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>
  ): void => {
    if (activePointer.current !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    applyPointer(event);
  };

  const handlePointerEnd = (
    event: ReactPointerEvent<HTMLDivElement>
  ): void => {
    if (activePointer.current !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    reset();
  };

  const isMove = icon === 'move';

  return (
    <div className="flex select-none flex-col items-center gap-1.5">
      <div
        ref={baseRef}
        role="group"
        aria-label={`${label} joystick`}
        className={`relative flex h-[92px] w-[92px] touch-none items-center justify-center rounded-full border border-white/30 shadow-[inset_0_0_22px_rgba(255,255,255,0.1),0_8px_22px_rgba(16,20,24,0.24)] sm:h-[108px] sm:w-[108px] ${
          isMove ? 'bg-[#1d2a28]/75' : 'bg-[#1b2431]/75'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={reset}
      >
        <span className="pointer-events-none absolute inset-2 rounded-full border border-dashed border-white/20" />
        <span className="pointer-events-none absolute top-1.5 text-[9px] font-semibold tracking-[0.16em] text-white/50">
          {isMove ? 'FWD' : '360°'}
        </span>
        <span className="pointer-events-none absolute bottom-1.5 text-[9px] font-semibold tracking-[0.16em] text-white/50">
          {isMove ? 'BACK' : 'TILT'}
        </span>
        <span className="pointer-events-none absolute left-1.5 text-[11px] text-white/40">
          ‹
        </span>
        <span className="pointer-events-none absolute right-1.5 text-[11px] text-white/40">
          ›
        </span>
        <div
          ref={knobRef}
          data-joystick-knob=""
          className={`pointer-events-none flex h-10 w-10 items-center justify-center rounded-full border shadow-[0_5px_14px_rgba(8,10,12,0.3)] will-change-transform sm:h-11 sm:w-11 ${
            isMove
              ? 'border-white/80 bg-[#d8e8e1] text-[#224238]'
              : 'border-white/80 bg-[#dfe7f2] text-[#263a52]'
          }`}
          style={{ transform: 'translate3d(0px, 0px, 0)' }}
        >
          {isMove ? (
            <Move3d className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Rotate3d className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          )}
        </div>
      </div>
      <span className="rounded-full bg-[#191917]/75 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-white/85">
        {label}
      </span>
    </div>
  );
}

interface ActionButtonProps {
  label: string;
  ariaLabel: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}

function ActionButton({
  label,
  ariaLabel,
  icon: Icon,
  onClick,
  disabled = false,
  primary = false,
}: ActionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      title={ariaLabel}
      className="group flex select-none flex-col items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black/40 disabled:pointer-events-none disabled:opacity-35"
    >
      <span
        className={`flex items-center justify-center rounded-full border shadow-[0_7px_18px_rgba(8,10,12,0.32)] transition-transform active:scale-95 ${
          primary
            ? 'h-[54px] w-[54px] border-white/70 bg-[#f2e8d5] text-[#3d3326] group-hover:bg-[#fbf3e2]'
            : 'h-11 w-11 border-white/35 bg-[#1a2430]/80 text-white group-hover:bg-[#243242]/85'
        }`}
      >
        <Icon
          className={primary ? 'h-[23px] w-[23px]' : 'h-[19px] w-[19px]'}
          strokeWidth={2}
          aria-hidden="true"
        />
      </span>
      <span
        className={`rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] ${
          primary
            ? 'bg-[#191917]/78 text-white'
            : 'bg-[#191917]/75 text-white/85'
        }`}
      >
        {label}
      </span>
    </button>
  );
}

export function CornerRoomCanvas({
  config,
  panels,
  buffers,
  tilingPlan,
  cameraPreset,
  presetNonce,
  showA4Grid,
  showProjectionRays,
  playMode,
}: CornerRoomCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRefs = useRef<SceneRuntime | null>(null);
  const playModeRef = useRef(playMode);
  playModeRef.current = playMode;
  const latestProps = useRef({
    config,
    panels,
    buffers,
    tilingPlan,
    cameraPreset,
    presetNonce,
    showA4Grid,
    showProjectionRays,
  });
  latestProps.current = {
    config,
    panels,
    buffers,
    tilingPlan,
    cameraPreset,
    presetNonce,
    showA4Grid,
    showProjectionRays,
  };

  const [status, setStatus] = useState<LoadStatus>('loading');
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [playerState, setPlayerState] = useState<PlayerState>('standing');
  const [nearSeat, setNearSeat] = useState<SeatContext>(null);
  const [asleep, setAsleep] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fadeRef = useRef<HTMLDivElement | null>(null);
  const noticeTimer = useRef<number | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let frameHandle = 0;
    let frameTimer = 0;
    let loadedAssets: RoomAssets | null = null;
    let loadedRoom: RoomHandle | null = null;

    const width = Math.max(300, container.clientWidth);
    const height = Math.max(260, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.78;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#d9d6cf');
    scene.environmentIntensity = 0.62;

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.03, 40);
    const controller = new InteriorOrbitController(
      camera,
      renderer.domElement,
      () => scheduleFrame()
    );
    controller.setPose(
      getCameraPose(latestProps.current.cameraPreset, latestProps.current.config),
      false
    );

    const player = new PlayerController(camera, renderer.domElement, {
      onStateChange: (state) => setPlayerState(state),
      onAsleepChange: (value) => setAsleep(value),
      onSeatContextChange: (context) => setNearSeat(context),
      onFadeChange: (alpha) => {
        if (fadeRef.current) {
          fadeRef.current.style.opacity = alpha.toFixed(3);
        }
      },
      onNotice: (message) => {
        setNotice(message);
        if (noticeTimer.current !== null) {
          window.clearTimeout(noticeTimer.current);
        }
        noticeTimer.current = window.setTimeout(() => {
          setNotice(null);
          noticeTimer.current = null;
        }, 2800);
      },
      requestRender: () => scheduleFrame(),
    });
    scene.add(player.avatar.group);
    controller.setEnabled(!playModeRef.current);
    player.setActive(playModeRef.current);

    let composer: EffectComposer | null = null;
    let gtaoPass: GTAOPass | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let renderPass: RenderPass | null = null;
    let outputPass: OutputPass | null = null;

    if (!isSoftwareGl) {
      renderPass = new RenderPass(scene, camera);
      gtaoPass = new GTAOPass(scene, camera, width, height);
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.84;
      gtaoPass.updateGtaoMaterial({
        radius: 0.26,
        distanceExponent: 1.4,
        thickness: 0.9,
        scale: 1.0,
        samples: 16,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        radiusExponent: 1,
        rings: 2,
        samples: 16,
      });
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.2,
        0.55,
        0.94
      );
      outputPass = new OutputPass();
      composer = new EffectComposer(renderer);
      composer.addPass(renderPass);
      composer.addPass(gtaoPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);
    }

    const decalGroup = new THREE.Group();
    const rayGroup = new THREE.Group();
    decalGroup.name = 'calibrated-prints';
    rayGroup.name = 'calibration-sightlines';
    scene.add(decalGroup, rayGroup);

    const clock = new THREE.Clock();

    function afterDraw(cb: () => void): void {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        frameTimer = window.setTimeout(() => {
          frameTimer = 0;
          cb();
        }, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameTimer = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameTimer = window.setTimeout(() => {
            frameTimer = 0;
            cb();
          }, 80);
        }
      };
      frameTimer = window.setTimeout(poll, 5);
    }

    function renderFrame(): void {
      frameHandle = 0;
      frameTimer = 0;
      if (disposed) return;
      if (!runtime.room) return;
      const delta = clock.getDelta();
      const playing = playModeRef.current;
      const playerMoving = playing ? player.update(delta) : false;
      const inspectMoving = playing ? false : controller.update(delta);
      if (composer) composer.render(delta);
      else renderer.render(scene, camera);
      if (playerMoving || inspectMoving) {
        if (isSoftwareGl) afterDraw(scheduleFrame);
        else scheduleFrame();
      }
    }

    function scheduleFrame(): void {
      if (disposed || frameHandle !== 0 || frameTimer !== 0) return;
      frameHandle = requestAnimationFrame(renderFrame);
    }

    const runtime: SceneRuntime = {
      renderer,
      scene,
      camera,
      controller,
      player,
      composer,
      room: null,
      assets: null,
      decalGroup,
      rayGroup,
      maxAniso: renderer.capabilities.getMaxAnisotropy(),
      requestRender: scheduleFrame,
    };
    sceneRefs.current = runtime;

    const onResize = (): void => {
      if (disposed) return;
      const w = Math.max(300, container.clientWidth);
      const h = Math.max(260, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer?.setSize(w, h);
      scheduleFrame();
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    const onContextLost = (event: Event): void => {
      event.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    setStatus('loading');
    setProgress(0);
    setErrorMessage(null);

    void (async () => {
      try {
        const assets = await loadRoomAssets(renderer, (fraction) => {
          if (!disposed) setProgress(fraction);
        });
        loadedAssets = assets;
        if (disposed) {
          assets.dispose();
          return;
        }

        const room = buildRoom(assets, { shadows: !isSoftwareGl });
        loadedRoom = room;
        runtime.room = room;
        runtime.assets = assets;
        scene.add(room.group);
        void loadRealFurniture(room.group, { shadows: !isSoftwareGl }).catch(
          () => undefined
        );
        void loadRealProps(room.group, { shadows: !isSoftwareGl }).catch(
          () => undefined
        );

        scene.environment = assets.textures.environment;
        scene.background = assets.textures.background;
        scene.backgroundIntensity = 0.82;
        scene.backgroundBlurriness = 0;
        scene.environmentIntensity = 0.62;

        assets.textures.grime.repeat.set(7, 7);
        assets.textures.grime.needsUpdate = true;

        const latest = latestProps.current;
        room.setWallColor(WALL_COLOR_HEX[latest.config.wallColor]);
        room.setLightDirection(latest.config.lightDirection);
        room.setCeilingPanelActive(latest.panels.ceiling.enabled);

        clearGroup(decalGroup, true);
        addDecal(decalGroup, 'left', latest, runtime.maxAniso, assets.textures.grime);
        addDecal(decalGroup, 'right', latest, runtime.maxAniso, assets.textures.grime);
        addDecal(decalGroup, 'ceiling', latest, runtime.maxAniso, assets.textures.grime);

        clearGroup(rayGroup);
        if (latest.showProjectionRays) {
          addProjectionRays(rayGroup, latest.config);
        }

        if (!isSoftwareGl) {
          await renderer.compileAsync(scene, camera).catch(() => undefined);
        }
        if (disposed) return;

        scheduleFrame();
        setProgress(1);
        setStatus('ready');
      } catch (error) {
        if (disposed) return;
        console.error('CornerLab room failed to load', error);
        setStatus('error');
        setErrorMessage(
          error instanceof Error ? error.message : 'Unknown rendering error'
        );
      }
    })();

    scheduleFrame();

    return () => {
      disposed = true;
      if (frameHandle !== 0) cancelAnimationFrame(frameHandle);
      if (frameTimer !== 0) clearTimeout(frameTimer);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controller.dispose();
      player.dispose();
      if (noticeTimer.current !== null) {
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = null;
      }
      clearGroup(decalGroup, true);
      clearGroup(rayGroup);
      loadedRoom?.dispose();
      loadedAssets?.dispose();
      gtaoPass?.dispose();
      bloomPass?.dispose();
      renderPass?.dispose();
      outputPass?.dispose();
      composer?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      if (sceneRefs.current === runtime) sceneRefs.current = null;
    };
  }, []);

  // Wall colour, window-light direction and the calibrated tray state.
  useEffect(() => {
    const runtime = sceneRefs.current;
    if (!runtime?.room) return;
    runtime.room.setWallColor(WALL_COLOR_HEX[config.wallColor]);
    runtime.room.setLightDirection(config.lightDirection);
    runtime.room.setCeilingPanelActive(panels.ceiling.enabled);
    runtime.requestRender();
  }, [config.wallColor, config.lightDirection, panels.ceiling.enabled]);

  // Rebuild the printed artwork and sightlines whenever the calibration moves.
  useEffect(() => {
    const runtime = sceneRefs.current;
    if (!runtime?.room || !runtime.assets) return;
    const latest = latestProps.current;

    clearGroup(runtime.decalGroup, true);
    addDecal(
      runtime.decalGroup,
      'left',
      latest,
      runtime.maxAniso,
      runtime.assets.textures.grime
    );
    addDecal(
      runtime.decalGroup,
      'right',
      latest,
      runtime.maxAniso,
      runtime.assets.textures.grime
    );
    addDecal(
      runtime.decalGroup,
      'ceiling',
      latest,
      runtime.maxAniso,
      runtime.assets.textures.grime
    );

    clearGroup(runtime.rayGroup);
    if (showProjectionRays) {
      addProjectionRays(runtime.rayGroup, config);
    }
    runtime.requestRender();
  }, [
    config,
    panels,
    buffers,
    tilingPlan,
    showA4Grid,
    showProjectionRays,
  ]);

  // Hand the camera to the child or back to the calibrated inspector rig.
  useEffect(() => {
    const runtime = sceneRefs.current;
    if (!runtime) return;
    runtime.controller.setEnabled(!playMode);
    runtime.player.setActive(playMode);
    runtime.requestRender();
  }, [playMode]);

  // Smooth architectural camera transitions. The final pose is exact, even
  // though the rig eases there.
  useEffect(() => {
    const runtime = sceneRefs.current;
    if (!runtime) return;
    runtime.controller.setPose(getCameraPose(cameraPreset, config), true);
    runtime.requestRender();
  }, [
    cameraPreset,
    presetNonce,
    config.illusionModel,
    config.eyeDistanceCm,
    config.eyeHeightBelowCornerCm,
    config.eyeAzimuthDeg,
    config.cubeSizeCm,
    config.corniceDropCm,
    config.ceilingType,
    config.projectionMode,
  ]);

  const seated =
    playerState === 'sitting-chair' || playerState === 'sitting-bed';
  const lyingDown = playerState === 'lying' || playerState === 'asleep';
  const sitLabel =
    playerState === 'sitting-chair'
      ? 'Stand'
      : playerState === 'sitting-bed'
        ? 'Get up'
        : nearSeat === 'chair'
          ? 'Sit chair'
          : nearSeat === 'bed'
            ? 'Sit bed'
            : 'Sit';

  return (
    <div
      ref={mountRef}
      data-testid="corner-3d-canvas"
      className="w-full h-full relative select-none cursor-grab active:cursor-grabbing overflow-hidden"
    >
      {status === 'loading' && (
        <div
          className="absolute inset-0 z-10 flex items-center justify-center bg-[#eae8e3]/95 backdrop-blur-[2px]"
          role="status"
          aria-live="polite"
        >
          <div className="w-[min(320px,78%)] text-center">
            <div className="mx-auto mb-4 h-9 w-9 rounded-full border-2 border-[#c8c3b8] border-t-[#191917] animate-spin" />
            <p className="text-[13px] font-semibold tracking-tight text-[#191917]">
              Building the reference bedroom
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#63615c]">
              Loading scanned plaster, oak, linen and daylight.
            </p>
            <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-[#d9d5cc]">
              <div
                className="h-full rounded-full bg-[#191917] transition-[width] duration-300 ease-out"
                style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }}
              />
            </div>
            <p className="mt-2 font-mono-tabular text-[10px] text-[#8a867d]">
              {Math.round(progress * 100)}%
            </p>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#eae8e3] p-6">
          <div className="max-w-sm text-center">
            <p className="text-sm font-semibold text-[#191917]">
              The room could not be rendered
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#63615c]">
              {errorMessage ?? 'WebGL could not initialise the scanned materials.'}
            </p>
            <p className="mt-3 text-[11px] text-[#8a867d]">
              Try a hardware-accelerated browser, then reload the page.
            </p>
          </div>
        </div>
      )}

      {status === 'ready' && (
        <>
          <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2">
            <div className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#191917]/78 px-3 py-1.5 text-[10px] font-medium tracking-wide text-white/90 shadow-sm">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  playMode ? 'bg-[#a7d8c2]' : 'bg-[#efd9a8]'
                }`}
              />
              <span>{playMode ? 'Third-person play' : 'Interior-locked'}</span>
              <span className="text-white/35">·</span>
              <span className="hidden sm:inline">
                {playMode
                  ? 'Move stick walks · look stick spins 360° · drag to look'
                  : 'Sticks move & look · drag anywhere to orbit'}
              </span>
              <span className="sm:hidden">
                {playMode ? 'Sticks + actions' : 'Joysticks + drag'}
              </span>
            </div>
          </div>

          {playMode && notice && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute left-1/2 top-12 z-30 w-[min(300px,82%)] -translate-x-1/2 rounded-2xl border border-white/10 bg-[#121a22]/90 px-3.5 py-2.5 text-center text-[11px] leading-snug text-white/90 shadow-lg"
            >
              {notice}
            </div>
          )}

          <div className="absolute bottom-3 left-3 z-20 sm:left-4">
            <VirtualJoystick
              label="Move"
              icon="move"
              onChange={(x, y) => {
                const runtime = sceneRefs.current;
                if (!runtime) return;
                if (playModeRef.current) runtime.player.setMoveInput(x, y);
                else runtime.controller.setMoveInput(x, y);
              }}
            />
          </div>

          {playMode && (
            <div className="absolute bottom-[7rem] left-1/2 z-20 flex -translate-x-1/2 items-end gap-1.5 sm:bottom-3">
              <ActionButton
                label="Jump"
                ariaLabel="Jump in the air"
                icon={ArrowUp}
                primary
                disabled={playerState !== 'standing'}
                onClick={() => sceneRefs.current?.player.requestJump()}
              />
              <ActionButton
                label={sitLabel}
                ariaLabel={
                  seated
                    ? 'Stand up'
                    : 'Sit on the office chair or the bed'
                }
                icon={Armchair}
                disabled={lyingDown}
                onClick={() => sceneRefs.current?.player.requestSit()}
              />
              <ActionButton
                label="Sleep"
                ariaLabel="Lie on the bed and fall asleep"
                icon={Moon}
                disabled={lyingDown || playerState === 'sitting-chair'}
                onClick={() => sceneRefs.current?.player.requestSleep()}
              />
            </div>
          )}

          <div className="absolute bottom-3 right-3 z-20 sm:right-4">
            <VirtualJoystick
              label="Look 360°"
              icon="look"
              onChange={(x, y) => {
                const runtime = sceneRefs.current;
                if (!runtime) return;
                if (playModeRef.current) runtime.player.setLookInput(x, y);
                else runtime.controller.setLookInput(x, y);
              }}
            />
          </div>

          {playMode && (
            <div className="pointer-events-none absolute inset-0 z-40">
              <div
                ref={fadeRef}
                className="absolute inset-0 bg-[#04060a]"
                style={{ opacity: 0 }}
                aria-hidden="true"
              />
              {asleep && (
                <div className="pointer-events-auto absolute inset-0 flex items-center justify-center p-5">
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="sleep-title"
                    className="w-[min(350px,90%)] rounded-3xl border border-white/10 bg-[#0c1118]/88 px-6 py-7 text-center text-white shadow-[0_24px_70px_rgba(0,0,0,0.55)] backdrop-blur-md"
                  >
                    <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-white/5">
                      <Moon
                        className="h-5 w-5 text-[#cfe0ef]"
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                    </span>
                    <p
                      id="sleep-title"
                      className="font-display text-lg font-semibold tracking-tight"
                    >
                      Lights out…
                    </p>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-white/70">
                      You lost consciousness on the bed. Everything went soft
                      and black.
                    </p>
                    <p className="mt-3 animate-pulse text-[10px] font-semibold uppercase tracking-[0.22em] text-white/40">
                      Breathing slowly · zzz
                    </p>
                    <button
                      type="button"
                      onClick={() => sceneRefs.current?.player.requestWake()}
                      className="mt-5 inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#f2e8d5] px-5 text-xs font-semibold text-[#332a1d] transition-transform hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                    >
                      <Gamepad2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Wake up
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
