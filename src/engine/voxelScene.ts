import type { IllusionModel, LightDirection } from './types';

export interface VoxelVolume {
  size: number;
  /** 1 = solid voxel, 0 = empty air */
  data: Uint8Array;
  /** Optional subtle material albedo per voxel [0..255] */
  shade: Uint8Array;
}

export interface RayHit {
  hit: boolean;
  t: number;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  gx: number;
  gy: number;
  gz: number;
  shade: number;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateFaceMaze(cells: number, rng: () => number): Uint8Array {
  const gSize = cells * 2 + 1;
  const grid = new Uint8Array(gSize * gSize); // 1 = wall, 0 = carved path
  grid.fill(1);

  const visited = new Uint8Array(cells * cells);
  const stack: Array<[number, number]> = [];
  const startX = Math.floor(rng() * cells);
  const startY = Math.floor(rng() * cells);
  visited[startY * cells + startX] = 1;
  grid[(startY * 2 + 1) * gSize + (startX * 2 + 1)] = 0;
  stack.push([startX, startY]);

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (stack.length > 0) {
    const [cx, cy] = stack[stack.length - 1];
    const neighbors: Array<[number, number, number, number]> = [];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= 0 && nx < cells && ny >= 0 && ny < cells && !visited[ny * cells + nx]) {
        neighbors.push([nx, ny, cx * 2 + 1 + dx, cy * 2 + 1 + dy]);
      }
    }
    if (neighbors.length === 0) {
      stack.pop();
    } else {
      const pick = neighbors[Math.floor(rng() * neighbors.length)];
      const [nx, ny, wx, wy] = pick;
      visited[ny * cells + nx] = 1;
      grid[wy * gSize + wx] = 0;
      grid[(ny * 2 + 1) * gSize + (nx * 2 + 1)] = 0;
      stack.push([nx, ny]);
    }
  }

  // Open 2 extra loops so the maze feels architectural and non-trivial
  for (let i = 0; i < Math.max(2, Math.floor(cells * 0.7)); i++) {
    const rx = 1 + Math.floor(rng() * (gSize - 2));
    const ry = 1 + Math.floor(rng() * (gSize - 2));
    if ((rx % 2 === 1) !== (ry % 2 === 1)) {
      grid[ry * gSize + rx] = 0;
    }
  }

  return grid;
}

export function buildVoxelVolume(
  model: IllusionModel,
  density: number,
  seed: number
): VoxelVolume {
  const clampedDensity = Math.max(4, Math.min(8, Math.round(density)));
  const size = clampedDensity * 2 + 1;
  const data = new Uint8Array(size * size * size);
  const shade = new Uint8Array(size * size * size);
  shade.fill(238);

  const idx = (x: number, y: number, z: number) => (z * size + y) * size + x;
  const rng = mulberry32(seed + clampedDensity * 97);

  if (model === 'merdeka-tower') {
    data.fill(1);
    return { size, data, shade };
  }

  if (model === 'maze-cube') {
    data.fill(1);
    const depth = Math.max(2, Math.min(3, Math.floor(size / 5)));

    // Carve distinct deterministic mazes into all 6 faces
    const carveFace = (
      faceGrid: Uint8Array,
      mapper: (u: number, v: number, d: number) => [number, number, number]
    ) => {
      for (let v = 0; v < size; v++) {
        for (let u = 0; u < size; u++) {
          if (faceGrid[v * size + u] === 0) {
            for (let d = 0; d < depth; d++) {
              const [x, y, z] = mapper(u, v, d);
              data[idx(x, y, z)] = 0;
            }
          }
        }
      }
    };

    const gPlusX = generateFaceMaze(clampedDensity, rng);
    const gMinusX = generateFaceMaze(clampedDensity, rng);
    const gPlusZ = generateFaceMaze(clampedDensity, rng);
    const gMinusZ = generateFaceMaze(clampedDensity, rng);
    const gPlusY = generateFaceMaze(clampedDensity, rng);
    const gMinusY = generateFaceMaze(clampedDensity, rng);

    carveFace(gPlusX, (u, v, d) => [size - 1 - d, v, u]);
    carveFace(gMinusX, (u, v, d) => [d, v, u]);
    carveFace(gPlusZ, (u, v, d) => [u, v, size - 1 - d]);
    carveFace(gMinusZ, (u, v, d) => [u, v, d]);
    carveFace(gPlusY, (u, v, d) => [u, size - 1 - d, v]);
    carveFace(gMinusY, (u, v, d) => [u, d, v]);

    // Slightly darken inner floor of carved channels for crisp depth separation
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const distEdge = Math.min(
            x,
            size - 1 - x,
            y,
            size - 1 - y,
            z,
            size - 1 - z
          );
          if (distEdge >= depth) {
            shade[idx(x, y, z)] = 212;
          }
        }
      }
    }
    return { size, data, shade };
  }

  if (model === 'penrose-stairs') {
    // Architectural recessed stepped courtyard & ascending flights
    data.fill(1);
    const mid = Math.floor(size / 2);
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          // Outer chamfered cubic frame + carved cascading stair flights
          const bx = x === 0 || x === size - 1;
          const by = y === 0 || y === size - 1;
          const bz = z === 0 || z === size - 1;
          const borderEdges = (bx ? 1 : 0) + (by ? 1 : 0) + (bz ? 1 : 0);
          if (borderEdges >= 2) {
            data[idx(x, y, z)] = 1;
            shade[idx(x, y, z)] = 242;
            continue;
          }

          // Carve stepped spiral terraces into +X, +Z, -Y, +Y faces
          const stepSum = Math.floor((x + z) / 2);
          const stairA = y > stepSum && x > 1 && z > 1;
          const stairB =
            x + y + z > Math.floor(size * 1.45) &&
            (x % 2 === 0 || y % 2 === 0) &&
            x > 2 &&
            z > 2;
          const innerShaft =
            Math.abs(x - mid) <= 1 && Math.abs(z - mid) <= 1 && y >= 2 && y <= size - 3;

          if (innerShaft || (stairA && !stairB && y < size - 2)) {
            data[idx(x, y, z)] = 0;
          } else {
            // Stepped terrace recesses on +X, +Z, and -Y
            const onStepX = x >= size - 4 && y > 1 && y < size - 2 && z > 1 && z < size - 2;
            const stepLimitX = size - 1 - ((y + z) % 4);
            const onStepZ = z >= size - 4 && y > 1 && y < size - 2 && x > 1 && x < size - 2;
            const stepLimitZ = size - 1 - ((x + y) % 4);
            const onStepBottom = y <= 3 && x > 1 && x < size - 2 && z > 1 && z < size - 2;
            const stepLimitY = (x + z) % 4;

            if (
              (onStepX && x > stepLimitX) ||
              (onStepZ && z > stepLimitZ) ||
              (onStepBottom && y < stepLimitY)
            ) {
              data[idx(x, y, z)] = 0;
            } else {
              shade[idx(x, y, z)] = (x + y + z) % 2 === 0 ? 236 : 220;
            }
          }
        }
      }
    }
    return { size, data, shade };
  }

  if (model === 'voxel-shaft') {
    // Menger-inspired hollow brutalist cavern with cross-bridges
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const nx = Math.floor((x / size) * 3);
          const ny = Math.floor((y / size) * 3);
          const nz = Math.floor((z / size) * 3);
          const centerCount1 =
            (nx === 1 ? 1 : 0) + (ny === 1 ? 1 : 0) + (nz === 1 ? 1 : 0);

          const subBlock = Math.max(3, Math.round(size / 3));
          const mx = Math.floor(((x % subBlock) / subBlock) * 3);
          const my = Math.floor(((y % subBlock) / subBlock) * 3);
          const mz = Math.floor(((z % subBlock) / subBlock) * 3);
          const centerCount2 =
            (mx === 1 ? 1 : 0) + (my === 1 ? 1 : 0) + (mz === 1 ? 1 : 0);

          const isSolid = centerCount1 < 2 && centerCount2 < 2;
          data[idx(x, y, z)] = isSolid ? 1 : 0;
          const depthTint = Math.min(x, size - 1 - x, y, size - 1 - y, z, size - 1 - z);
          shade[idx(x, y, z)] = Math.max(175, 240 - depthTint * 14);
        }
      }
    }
    return { size, data, shade };
  }

  // 'op-lattice': Cantilevered stepped architectural blocks
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const bx = Math.floor(x / 2);
        const by = Math.floor(y / 2);
        const bz = Math.floor(z / 2);
        const hVal = ((bx * 37 + by * 73 + bz * 19 + seed) & 7) / 7;
        const rim =
          x === 0 ||
          y === 0 ||
          z === 0 ||
          x === size - 1 ||
          y === size - 1 ||
          z === size - 1;
        const core =
          x >= 2 &&
          x <= size - 3 &&
          y >= 2 &&
          y <= size - 3 &&
          z >= 2 &&
          z <= size - 3;

        if (core) {
          data[idx(x, y, z)] = 1;
          shade[idx(x, y, z)] = 205;
        } else if (rim) {
          // Deterministic architectural relief islands
          const pattern = ((bx + by + bz) % 2 === 0 && hVal > 0.32) || hVal > 0.68;
          data[idx(x, y, z)] = pattern ? 1 : 0;
          shade[idx(x, y, z)] = 244;
        } else {
          const midPattern = hVal > 0.42;
          data[idx(x, y, z)] = midPattern ? 1 : 0;
          shade[idx(x, y, z)] = 226;
        }
      }
    }
  }
  return { size, data, shade };
}

/**
 * Exact Amanatides-Woo 3D DDA ray intersection against the voxel cube in [-1, 1]^3.
 */
export function intersectVoxelVolume(
  vol: VoxelVolume,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number
): RayHit {
  const miss: RayHit = {
    hit: false,
    t: Infinity,
    px: 0,
    py: 0,
    pz: 0,
    nx: 0,
    ny: 0,
    nz: 0,
    gx: 0,
    gy: 0,
    gz: 0,
    shade: 0,
  };

  const eps = 1e-8;
  const invDx = Math.abs(dx) > eps ? 1 / dx : 1e8;
  const invDy = Math.abs(dy) > eps ? 1 / dy : 1e8;
  const invDz = Math.abs(dz) > eps ? 1 / dz : 1e8;

  const t1x = (-1 - ox) * invDx;
  const t2x = (1 - ox) * invDx;
  const t1y = (-1 - oy) * invDy;
  const t2y = (1 - oy) * invDy;
  const t1z = (-1 - oz) * invDz;
  const t2z = (1 - oz) * invDz;

  const tMinX = Math.min(t1x, t2x);
  const tMaxX = Math.max(t1x, t2x);
  const tMinY = Math.min(t1y, t2y);
  const tMaxY = Math.max(t1y, t2y);
  const tMinZ = Math.min(t1z, t2z);
  const tMaxZ = Math.max(t1z, t2z);

  const tEnter = Math.max(tMinX, tMinY, tMinZ, 0);
  const tExit = Math.min(tMaxX, tMaxY, tMaxZ);

  if (tExit <= tEnter + 1e-6) return miss;

  const N = vol.size;
  const startT = tEnter + 1e-5;
  const sx = ox + dx * startT;
  const sy = oy + dy * startT;
  const sz = oz + dz * startT;

  let ix = Math.min(N - 1, Math.max(0, Math.floor(((sx + 1) * 0.5) * N)));
  let iy = Math.min(N - 1, Math.max(0, Math.floor(((sy + 1) * 0.5) * N)));
  let iz = Math.min(N - 1, Math.max(0, Math.floor(((sz + 1) * 0.5) * N)));

  let lastAxis = 0;
  let lastSign = 1;
  if (tEnter > 0) {
    if (tMinX >= tMinY && tMinX >= tMinZ) {
      lastAxis = 0;
      lastSign = dx > 0 ? -1 : 1;
    } else if (tMinY >= tMinX && tMinY >= tMinZ) {
      lastAxis = 1;
      lastSign = dy > 0 ? -1 : 1;
    } else {
      lastAxis = 2;
      lastSign = dz > 0 ? -1 : 1;
    }
  }

  const voxelSize = 2 / N;
  const stepX = dx >= 0 ? 1 : -1;
  const stepY = dy >= 0 ? 1 : -1;
  const stepZ = dz >= 0 ? 1 : -1;

  const nextBoundaryX = -1 + (ix + (stepX > 0 ? 1 : 0)) * voxelSize;
  const nextBoundaryY = -1 + (iy + (stepY > 0 ? 1 : 0)) * voxelSize;
  const nextBoundaryZ = -1 + (iz + (stepZ > 0 ? 1 : 0)) * voxelSize;

  let tMaxGridX = Math.abs(dx) > eps ? (nextBoundaryX - ox) * invDx : Infinity;
  let tMaxGridY = Math.abs(dy) > eps ? (nextBoundaryY - oy) * invDy : Infinity;
  let tMaxGridZ = Math.abs(dz) > eps ? (nextBoundaryZ - oz) * invDz : Infinity;

  const tDeltaX = Math.abs(dx) > eps ? voxelSize * Math.abs(invDx) : Infinity;
  const tDeltaY = Math.abs(dy) > eps ? voxelSize * Math.abs(invDy) : Infinity;
  const tDeltaZ = Math.abs(dz) > eps ? voxelSize * Math.abs(invDz) : Infinity;

  let currentT = startT;
  const maxSteps = N * 3 + 4;

  for (let s = 0; s < maxSteps; s++) {
    if (ix < 0 || ix >= N || iy < 0 || iy >= N || iz < 0 || iz >= N) {
      return miss;
    }
    const cellIdx = (iz * N + iy) * N + ix;
    if (vol.data[cellIdx] === 1) {
      const hitT = s === 0 ? tEnter : currentT;
      const nx = lastAxis === 0 ? lastSign : 0;
      const ny = lastAxis === 1 ? lastSign : 0;
      const nz = lastAxis === 2 ? lastSign : 0;
      return {
        hit: true,
        t: hitT,
        px: ox + dx * hitT,
        py: oy + dy * hitT,
        pz: oz + dz * hitT,
        nx,
        ny,
        nz,
        gx: ix,
        gy: iy,
        gz: iz,
        shade: vol.shade[cellIdx],
      };
    }

    if (tMaxGridX < tMaxGridY && tMaxGridX < tMaxGridZ) {
      currentT = tMaxGridX;
      tMaxGridX += tDeltaX;
      ix += stepX;
      lastAxis = 0;
      lastSign = -stepX;
    } else if (tMaxGridY < tMaxGridZ) {
      currentT = tMaxGridY;
      tMaxGridY += tDeltaY;
      iy += stepY;
      lastAxis = 1;
      lastSign = -stepY;
    } else {
      currentT = tMaxGridZ;
      tMaxGridZ += tDeltaZ;
      iz += stepZ;
      lastAxis = 2;
      lastSign = -stepZ;
    }

    if (currentT > tExit + 1e-4) return miss;
  }

  return miss;
}

export function getLightVector(dir: LightDirection): [number, number, number] {
  if (dir === 'left-window') {
    // Window shining from left-front-above onto corner with strong +X/+Z asymmetry
    const v: [number, number, number] = [0.64, 0.68, 0.35];
    const len = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / len, v[1] / len, v[2] / len];
  }
  if (dir === 'right-window') {
    const v: [number, number, number] = [0.35, 0.68, 0.64];
    const len = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / len, v[1] / len, v[2] / len];
  }
  // Overhead ceiling fixture offset slightly left so +X and +Z planes stay distinct
  const v: [number, number, number] = [0.46, 0.84, 0.28];
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

function isVoxelSolid(vol: VoxelVolume, x: number, y: number, z: number): number {
  const N = vol.size;
  if (x < 0 || x >= N || y < 0 || y >= N || z < 0 || z >= N) return 0;
  return vol.data[(z * N + y) * N + x];
}

/**
 * Computes monochrome shading tuned for physical A4 paper and cheap B&W printers:
 * lifts deep shadow floors above dot-gain crush, preserves cast shadows and crevice AO,
 * and enforces clear luminance separation across +X, +Z, and -Y cube planes.
 */
export function shadeVoxelHit(
  vol: VoxelVolume,
  hit: RayHit,
  lightDir: [number, number, number]
): number {
  const [lx, ly, lz] = lightDir;
  const ndotl = Math.max(0, hit.nx * lx + hit.ny * ly + hit.nz * lz);

  // Cast crisp shadow ray from slightly offset surface point
  let shadowFactor = 1.0;
  if (ndotl > 0.01) {
    const eps = 0.004;
    const shadowHit = intersectVoxelVolume(
      vol,
      hit.px + hit.nx * eps,
      hit.py + hit.ny * eps,
      hit.pz + hit.nz * eps,
      lx,
      ly,
      lz
    );
    if (shadowHit.hit) {
      // Preserve cast-shadow edge without crushing recessed floors into solid black mud
      shadowFactor = Math.min(0.46, 0.26 + shadowHit.t * 0.11);
    }
  } else {
    shadowFactor = 0.36;
  }

  // Smooth crevice ambient occlusion using fractional position inside the voxel face
  const N = vol.size;
  const fx = ((hit.px + 1) * 0.5) * N - hit.gx;
  const fy = ((hit.py + 1) * 0.5) * N - hit.gy;
  const fz = ((hit.pz + 1) * 0.5) * N - hit.gz;

  const ax = hit.gx + hit.nx;
  const ay = hit.gy + hit.ny;
  const az = hit.gz + hit.nz;

  let u = 0.5;
  let v = 0.5;
  let uAxis: [number, number, number] = [1, 0, 0];
  let vAxis: [number, number, number] = [0, 1, 0];

  if (Math.abs(hit.nx) > 0.5) {
    u = fy;
    v = fz;
    uAxis = [0, 1, 0];
    vAxis = [0, 0, 1];
  } else if (Math.abs(hit.ny) > 0.5) {
    u = fx;
    v = fz;
    uAxis = [1, 0, 0];
    vAxis = [0, 0, 1];
  } else {
    u = fx;
    v = fy;
    uAxis = [1, 0, 0];
    vAxis = [0, 1, 0];
  }

  u = Math.max(0, Math.min(1, u));
  v = Math.max(0, Math.min(1, v));

  const occ = (du: number, dv: number) =>
    isVoxelSolid(
      vol,
      ax + uAxis[0] * du + vAxis[0] * dv,
      ay + uAxis[1] * du + vAxis[1] * dv,
      az + uAxis[2] * du + vAxis[2] * dv
    );

  // Bilinear edge & corner crease occlusion
  const occU0 = occ(-1, 0);
  const occU1 = occ(1, 0);
  const occV0 = occ(0, -1);
  const occV1 = occ(0, 1);

  const edgeCrease =
    occU0 * Math.pow(1 - u, 1.8) +
    occU1 * Math.pow(u, 1.8) +
    occV0 * Math.pow(1 - v, 1.8) +
    occV1 * Math.pow(v, 1.8);

  const ao = Math.max(0.42, 1.0 - edgeCrease * 0.34);

  // Subtle convex bevel lift on unoccluded outer edges so maze/step geometry reads crisply at 2m
  const edgeDist = Math.min(u, 1 - u, v, 1 - v);
  const convexLift =
    edgeDist < 0.14 && edgeCrease < 0.15 ? 0.045 * (1 - edgeDist / 0.14) : 0;

  const baseAlbedo = hit.shade / 255;
  const keyTerm = ndotl * shadowFactor * 0.62;
  const hemiTerm = (0.31 + 0.12 * (hit.ny * 0.5 + 0.5)) * ao;

  // Enforce clean light-aligned 3-plane tonal separation across +X, +Z, and -Y so cheap printers never flatten faces
  const xIsKeySide = lx >= lz;
  const faceBias =
    hit.nx > 0.5
      ? xIsKeySide
        ? 1.07
        : 0.89
      : hit.nz > 0.5
        ? xIsKeySide
          ? 0.89
          : 1.07
        : hit.ny < -0.5
          ? 0.58
          : hit.ny > 0.5
            ? 1.12
            : 0.92;

  const luminance = baseAlbedo * (hemiTerm + keyTerm) * faceBias + convexLift;
  return Math.max(0.16, Math.min(0.9, luminance));
}
