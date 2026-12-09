import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export const UP = new THREE.Vector3(0, 1, 0);

/** Small deterministic value-noise used for bedding wrinkles and paint flecks. */
export function hashNoise(x: number, y: number, z = 0): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function smoothNoise(x: number, y: number, z = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const n = (a: number, b: number, c: number) => hashNoise(xi + a, yi + b, zi + c);
  const x00 = n(0, 0, 0) * (1 - u) + n(1, 0, 0) * u;
  const x10 = n(0, 1, 0) * (1 - u) + n(1, 1, 0) * u;
  const x01 = n(0, 0, 1) * (1 - u) + n(1, 0, 1) * u;
  const x11 = n(0, 1, 1) * (1 - u) + n(1, 1, 1) * u;
  const y0 = x00 * (1 - v) + x10 * v;
  const y1 = x01 * (1 - v) + x11 * v;
  return y0 * (1 - w) + y1 * w;
}

export function roundedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  radius = 0.01,
  segments = 4
): THREE.BufferGeometry {
  const safeRadius = Math.max(
    0.0005,
    Math.min(radius, Math.min(width, height, depth) * 0.48)
  );
  return new RoundedBoxGeometry(width, height, depth, segments, safeRadius);
}

export function scalePlaneUV(
  geometry: THREE.BufferGeometry,
  width: number,
  height: number,
  metresPerTile: number
): THREE.BufferGeometry {
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const uScale = width / metresPerTile;
  const vScale = height / metresPerTile;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  }
  uv.needsUpdate = true;
  return geometry;
}

/** A soft, slightly irregular pillow / cushion volume. */
export function softBoxGeometry(
  width: number,
  height: number,
  depth: number,
  radius = 0.055,
  noise = 0.012
): THREE.BufferGeometry {
  const geometry = roundedBoxGeometry(width, height, depth, radius, 7);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = x / Math.max(0.001, width * 0.5);
    const nz = z / Math.max(0.001, depth * 0.5);
    const edge = Math.min(1, Math.abs(nx) * 0.65 + Math.abs(nz) * 0.65);
    const puff =
      (smoothNoise(x * 7.2 + 1.3, z * 6.4 + 2.1, y * 5.3) - 0.5) *
      noise *
      (0.35 + edge);
    pos.setY(i, y + puff);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Wrinkled top cover for the duvet. */
export function duvetGeometry(
  width: number,
  thickness: number,
  depth: number
): THREE.BufferGeometry {
  const geometry = roundedBoxGeometry(width, thickness, depth, 0.055, 10);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y < 0) continue;
    const roll =
      Math.sin(z * 3.1 + 0.4) * 0.008 +
      Math.sin(x * 4.4 - z * 1.2) * 0.007 +
      (smoothNoise(x * 4.2, z * 3.8) - 0.5) * 0.014;
    pos.setY(i, y + roll);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A hanging fabric panel running along local X, falling down local -Y.
 * Folds are strongest at the hem, which is where real curtains and duvet
 * skirts gather.
 */
export function drapeGeometry(
  length: number,
  height: number,
  folds = 7,
  amplitude = 0.025,
  segX = 48,
  segY = 10
): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(length, height, segX, segY);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const hem = Math.pow(1 - v, 1.35);
    const fold =
      Math.sin(u * Math.PI * folds * 2 + 0.3) * amplitude * (0.16 + hem) +
      (smoothNoise(u * 14, v * 6) - 0.5) * amplitude * 0.4;
    pos.setZ(i, fold);
    // Curtains and duvet skirts fall slightly inward/outward at the bottom.
    pos.setX(i, pos.getX(i) + Math.sin(u * Math.PI * 2) * 0.0025 * hem);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Curtain panel with deeper, softer folds than a duvet skirt. */
export function curtainGeometry(
  width: number,
  height: number,
  folds = 5,
  amplitude = 0.045
): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(width, height, 40, 32);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const hem = 0.45 + Math.pow(1 - v, 0.7) * 0.55;
    const fold =
      Math.sin(u * Math.PI * 2 * folds + 0.15) * amplitude * hem +
      Math.sin(u * Math.PI * 6 + 1.3) * amplitude * 0.22 +
      (smoothNoise(u * 12, v * 10) - 0.5) * 0.012;
    pos.setZ(i, fold);
    // A curtain narrows a touch at the top where the rings gather it.
    const gather = 0.988 + (1 - v) * 0.012;
    pos.setX(i, pos.getX(i) * gather);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

export function makeCableCurve(points: THREE.Vector3[]): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.4);
  return new THREE.TubeGeometry(curve, 28, 0.0034, 5, false);
}

export function addShadowFlags(object: THREE.Object3D, cast = true, receive = true): void {
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}
