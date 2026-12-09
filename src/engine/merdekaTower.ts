import {
  MERDEKA_ASPECT,
  MERDEKA_INDICES,
  MERDEKA_MATS,
  MERDEKA_VERTS,
} from './merdekaTowerData';

export { MERDEKA_ASPECT, MERDEKA_INDICES, MERDEKA_VERTS };

export interface MerdekaHit {
  hit: boolean;
  t: number;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  matCode: number;
  creaseDist: number;
}

const TRI_COUNT = MERDEKA_INDICES.length / 3;
const triNormals = new Float32Array(TRI_COUNT * 3);
const triBounds = new Float32Array(TRI_COUNT * 6);
const triCentroids = new Float32Array(TRI_COUNT * 3);
const triAltitudes = new Float32Array(TRI_COUNT * 3);
const triCreaseMask = new Uint8Array(TRI_COUNT);

// Precompute triangle normals, AABBs, altitudes, and true architectural crease edges
(() => {
  interface EdgeRef {
    tri: number;
    bit: number;
  }
  const edgeMap = new Map<string, EdgeRef[]>();

  for (let i = 0; i < TRI_COUNT; i++) {
    const i0 = MERDEKA_INDICES[i * 3];
    const i1 = MERDEKA_INDICES[i * 3 + 1];
    const i2 = MERDEKA_INDICES[i * 3 + 2];

    const x0 = MERDEKA_VERTS[i0 * 3];
    const y0 = MERDEKA_VERTS[i0 * 3 + 1];
    const z0 = MERDEKA_VERTS[i0 * 3 + 2];
    const x1 = MERDEKA_VERTS[i1 * 3];
    const y1 = MERDEKA_VERTS[i1 * 3 + 1];
    const z1 = MERDEKA_VERTS[i1 * 3 + 2];
    const x2 = MERDEKA_VERTS[i2 * 3];
    const y2 = MERDEKA_VERTS[i2 * 3 + 1];
    const z2 = MERDEKA_VERTS[i2 * 3 + 2];

    const e1x = x1 - x0;
    const e1y = y1 - y0;
    const e1z = z1 - z0;
    const e2x = x2 - x0;
    const e2y = y2 - y0;
    const e2z = z2 - z0;

    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const doubleArea = Math.hypot(cx, cy, cz);
    const invLen = doubleArea > 1e-10 ? 1 / doubleArea : 0;

    triNormals[i * 3] = cx * invLen;
    triNormals[i * 3 + 1] = cy * invLen;
    triNormals[i * 3 + 2] = cz * invLen;

    const len12 = Math.max(1e-6, Math.hypot(x2 - x1, y2 - y1, z2 - z1));
    const len20 = Math.max(1e-6, Math.hypot(x0 - x2, y0 - y2, z0 - z2));
    const len01 = Math.max(1e-6, Math.hypot(x1 - x0, y1 - y0, z1 - z0));
    triAltitudes[i * 3] = doubleArea / len12;
    triAltitudes[i * 3 + 1] = doubleArea / len20;
    triAltitudes[i * 3 + 2] = doubleArea / len01;

    const b = i * 6;
    triBounds[b] = Math.min(x0, x1, x2);
    triBounds[b + 1] = Math.min(y0, y1, y2);
    triBounds[b + 2] = Math.min(z0, z1, z2);
    triBounds[b + 3] = Math.max(x0, x1, x2);
    triBounds[b + 4] = Math.max(y0, y1, y2);
    triBounds[b + 5] = Math.max(z0, z1, z2);

    triCentroids[i * 3] = (x0 + x1 + x2) / 3;
    triCentroids[i * 3 + 1] = (y0 + y1 + y2) / 3;
    triCentroids[i * 3 + 2] = (z0 + z1 + z2) / 3;

    const pairs: Array<[number, number, number]> = [
      [i1, i2, 1], // bit 0: barycentric w0 = 1 - u - v = 0
      [i2, i0, 2], // bit 1: barycentric u = 0
      [i0, i1, 4], // bit 2: barycentric v = 0
    ];
    for (const [a, bVert, bit] of pairs) {
      const key = a < bVert ? `${a}_${bVert}` : `${bVert}_${a}`;
      let list = edgeMap.get(key);
      if (!list) {
        list = [];
        edgeMap.set(key, list);
      }
      list.push({ tri: i, bit });
    }
  }

  for (const refs of edgeMap.values()) {
    if (refs.length === 1) {
      triCreaseMask[refs[0].tri] |= refs[0].bit;
    } else if (refs.length >= 2) {
      const a = refs[0].tri;
      const b = refs[1].tri;
      const nDot = Math.abs(
        triNormals[a * 3] * triNormals[b * 3] +
          triNormals[a * 3 + 1] * triNormals[b * 3 + 1] +
          triNormals[a * 3 + 2] * triNormals[b * 3 + 2]
      );
      if (nDot < 0.965 || MERDEKA_MATS[a] !== MERDEKA_MATS[b] || refs.length > 2) {
        for (const r of refs) {
          triCreaseMask[r.tri] |= r.bit;
        }
      }
    }
  }
})();

// Flat BVH construction
const MAX_BVH_NODES = TRI_COUNT * 2 + 4;
const bvhBounds = new Float32Array(MAX_BVH_NODES * 6);
const bvhLeft = new Int32Array(MAX_BVH_NODES);
const bvhRight = new Int32Array(MAX_BVH_NODES);
const bvhTriOrder = new Uint16Array(TRI_COUNT);
for (let i = 0; i < TRI_COUNT; i++) bvhTriOrder[i] = i;

let nodeCursor = 0;

function buildBvhNode(start: number, count: number): number {
  const nodeIdx = nodeCursor++;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  let cMinX = Infinity;
  let cMinY = Infinity;
  let cMinZ = Infinity;
  let cMaxX = -Infinity;
  let cMaxY = -Infinity;
  let cMaxZ = -Infinity;

  for (let i = start; i < start + count; i++) {
    const t = bvhTriOrder[i];
    const b = t * 6;
    if (triBounds[b] < minX) minX = triBounds[b];
    if (triBounds[b + 1] < minY) minY = triBounds[b + 1];
    if (triBounds[b + 2] < minZ) minZ = triBounds[b + 2];
    if (triBounds[b + 3] > maxX) maxX = triBounds[b + 3];
    if (triBounds[b + 4] > maxY) maxY = triBounds[b + 4];
    if (triBounds[b + 5] > maxZ) maxZ = triBounds[b + 5];

    const cx = triCentroids[t * 3];
    const cy = triCentroids[t * 3 + 1];
    const cz = triCentroids[t * 3 + 2];
    if (cx < cMinX) cMinX = cx;
    if (cy < cMinY) cMinY = cy;
    if (cz < cMinZ) cMinZ = cz;
    if (cx > cMaxX) cMaxX = cx;
    if (cy > cMaxY) cMaxY = cy;
    if (cz > cMaxZ) cMaxZ = cz;
  }

  const nb = nodeIdx * 6;
  bvhBounds[nb] = minX - 1e-4;
  bvhBounds[nb + 1] = minY - 1e-4;
  bvhBounds[nb + 2] = minZ - 1e-4;
  bvhBounds[nb + 3] = maxX + 1e-4;
  bvhBounds[nb + 4] = maxY + 1e-4;
  bvhBounds[nb + 5] = maxZ + 1e-4;

  const spanX = cMaxX - cMinX;
  const spanY = cMaxY - cMinY;
  const spanZ = cMaxZ - cMinZ;
  const maxSpan = Math.max(spanX, spanY, spanZ);

  if (count <= 4 || maxSpan < 1e-5) {
    bvhLeft[nodeIdx] = -1 - start;
    bvhRight[nodeIdx] = count;
    return nodeIdx;
  }

  const axis = spanY >= spanX && spanY >= spanZ ? 1 : spanX >= spanZ ? 0 : 2;
  const midCoord =
    axis === 0
      ? (cMinX + cMaxX) * 0.5
      : axis === 1
        ? (cMinY + cMaxY) * 0.5
        : (cMinZ + cMaxZ) * 0.5;

  let left = start;
  let right = start + count - 1;
  while (left <= right) {
    const t = bvhTriOrder[left];
    const c = triCentroids[t * 3 + axis];
    if (c < midCoord) {
      left++;
    } else {
      const tmp = bvhTriOrder[left];
      bvhTriOrder[left] = bvhTriOrder[right];
      bvhTriOrder[right] = tmp;
      right--;
    }
  }

  let leftCount = left - start;
  if (leftCount === 0 || leftCount === count) {
    leftCount = count >> 1;
  }

  bvhLeft[nodeIdx] = buildBvhNode(start, leftCount);
  bvhRight[nodeIdx] = buildBvhNode(start + leftCount, count - leftCount);
  return nodeIdx;
}

buildBvhNode(0, TRI_COUNT);

function rayAabbDist(
  nodeIdx: number,
  ox: number,
  oy: number,
  oz: number,
  invDx: number,
  invDy: number,
  invDz: number,
  maxT: number
): number {
  const b = nodeIdx * 6;
  const tx1 = (bvhBounds[b] - ox) * invDx;
  const tx2 = (bvhBounds[b + 3] - ox) * invDx;
  const ty1 = (bvhBounds[b + 1] - oy) * invDy;
  const ty2 = (bvhBounds[b + 4] - oy) * invDy;
  const tz1 = (bvhBounds[b + 2] - oz) * invDz;
  const tz2 = (bvhBounds[b + 5] - oz) * invDz;

  const tMin = Math.max(
    0,
    Math.min(tx1, tx2),
    Math.min(ty1, ty2),
    Math.min(tz1, tz2)
  );
  const tMax = Math.min(
    maxT,
    Math.max(tx1, tx2),
    Math.max(ty1, ty2),
    Math.max(tz1, tz2)
  );
  return tMax >= tMin ? tMin : Infinity;
}

const primaryStack = new Int32Array(64);
const shadowStack = new Int32Array(64);

const MISS_HIT: MerdekaHit = {
  hit: false,
  t: Infinity,
  px: 0,
  py: 0,
  pz: 0,
  nx: 0,
  ny: 0,
  nz: 0,
  matCode: 0,
  creaseDist: 1,
};

/**
 * Exact BVH ray-triangle intersection against the isotropic Merdeka 118 COLLADA mesh
 * in [-1, 1] x [-MERDEKA_ASPECT, MERDEKA_ASPECT] x [-1, 1].
 */
export function intersectMerdekaTower(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number
): MerdekaHit {
  const invDx = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
  const invDy = Math.abs(dy) > 1e-8 ? 1 / dy : 1e8;
  const invDz = Math.abs(dz) > 1e-8 ? 1 / dz : 1e8;

  if (rayAabbDist(0, ox, oy, oz, invDx, invDy, invDz, Infinity) === Infinity) {
    return MISS_HIT;
  }

  let bestT = Infinity;
  let bestTri = -1;
  let bestU = 0;
  let bestV = 0;

  let sp = 0;
  primaryStack[sp++] = 0;

  while (sp > 0) {
    const node = primaryStack[--sp];
    const leftVal = bvhLeft[node];

    if (leftVal < 0) {
      const start = -leftVal - 1;
      const count = bvhRight[node];
      for (let i = start; i < start + count; i++) {
        const tri = bvhTriOrder[i];
        const i0 = MERDEKA_INDICES[tri * 3] * 3;
        const i1 = MERDEKA_INDICES[tri * 3 + 1] * 3;
        const i2 = MERDEKA_INDICES[tri * 3 + 2] * 3;

        const v0x = MERDEKA_VERTS[i0];
        const v0y = MERDEKA_VERTS[i0 + 1];
        const v0z = MERDEKA_VERTS[i0 + 2];

        const e1x = MERDEKA_VERTS[i1] - v0x;
        const e1y = MERDEKA_VERTS[i1 + 1] - v0y;
        const e1z = MERDEKA_VERTS[i1 + 2] - v0z;

        const e2x = MERDEKA_VERTS[i2] - v0x;
        const e2y = MERDEKA_VERTS[i2 + 1] - v0y;
        const e2z = MERDEKA_VERTS[i2 + 2] - v0z;

        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;

        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-8) continue;
        const invDet = 1 / det;

        const tx = ox - v0x;
        const ty = oy - v0y;
        const tz = oz - v0z;

        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < 0 || u > 1) continue;

        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;

        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;

        const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t > 1e-4 && t < bestT) {
          bestT = t;
          bestTri = tri;
          bestU = u;
          bestV = v;
        }
      }
    } else {
      const rightVal = bvhRight[node];
      const dL = rayAabbDist(leftVal, ox, oy, oz, invDx, invDy, invDz, bestT);
      const dR = rayAabbDist(rightVal, ox, oy, oz, invDx, invDy, invDz, bestT);
      if (dL < dR) {
        if (dR < bestT) primaryStack[sp++] = rightVal;
        if (dL < bestT) primaryStack[sp++] = leftVal;
      } else {
        if (dL < bestT) primaryStack[sp++] = leftVal;
        if (dR < bestT) primaryStack[sp++] = rightVal;
      }
    }
  }

  if (bestTri === -1) return MISS_HIT;

  let nx = triNormals[bestTri * 3];
  let ny = triNormals[bestTri * 3 + 1];
  let nz = triNormals[bestTri * 3 + 2];
  if (nx * dx + ny * dy + nz * dz > 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }

  const mask = triCreaseMask[bestTri];
  let creaseDist = 1.0;
  if (mask !== 0) {
    const w0 = Math.max(0, 1 - bestU - bestV);
    if (mask & 1) creaseDist = Math.min(creaseDist, w0 * triAltitudes[bestTri * 3]);
    if (mask & 2) creaseDist = Math.min(creaseDist, bestU * triAltitudes[bestTri * 3 + 1]);
    if (mask & 4) creaseDist = Math.min(creaseDist, bestV * triAltitudes[bestTri * 3 + 2]);
  }

  return {
    hit: true,
    t: bestT,
    px: ox + dx * bestT,
    py: oy + dy * bestT,
    pz: oz + dz * bestT,
    nx,
    ny,
    nz,
    matCode: MERDEKA_MATS[bestTri],
    creaseDist,
  };
}

function intersectMerdekaShadow(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number
): boolean {
  const invDx = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
  const invDy = Math.abs(dy) > 1e-8 ? 1 / dy : 1e8;
  const invDz = Math.abs(dz) > 1e-8 ? 1 / dz : 1e8;
  const maxT = 18;

  if (rayAabbDist(0, ox, oy, oz, invDx, invDy, invDz, maxT) === Infinity) {
    return false;
  }

  let sp = 0;
  shadowStack[sp++] = 0;

  while (sp > 0) {
    const node = shadowStack[--sp];
    const leftVal = bvhLeft[node];

    if (leftVal < 0) {
      const start = -leftVal - 1;
      const count = bvhRight[node];
      for (let i = start; i < start + count; i++) {
        const tri = bvhTriOrder[i];
        const i0 = MERDEKA_INDICES[tri * 3] * 3;
        const i1 = MERDEKA_INDICES[tri * 3 + 1] * 3;
        const i2 = MERDEKA_INDICES[tri * 3 + 2] * 3;

        const v0x = MERDEKA_VERTS[i0];
        const v0y = MERDEKA_VERTS[i0 + 1];
        const v0z = MERDEKA_VERTS[i0 + 2];

        const e1x = MERDEKA_VERTS[i1] - v0x;
        const e1y = MERDEKA_VERTS[i1 + 1] - v0y;
        const e1z = MERDEKA_VERTS[i1 + 2] - v0z;

        const e2x = MERDEKA_VERTS[i2] - v0x;
        const e2y = MERDEKA_VERTS[i2 + 1] - v0y;
        const e2z = MERDEKA_VERTS[i2 + 2] - v0z;

        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;

        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-8) continue;
        const invDet = 1 / det;

        const tx = ox - v0x;
        const ty = oy - v0y;
        const tz = oz - v0z;

        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < 0 || u > 1) continue;

        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;

        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;

        const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t > 1e-3 && t < maxT) return true;
      }
    } else {
      const rightVal = bvhRight[node];
      if (rayAabbDist(leftVal, ox, oy, oz, invDx, invDy, invDz, maxT) < maxT) {
        shadowStack[sp++] = leftVal;
      }
      if (rayAabbDist(rightVal, ox, oy, oz, invDx, invDy, invDz, maxT) < maxT) {
        shadowStack[sp++] = rightVal;
      }
    }
  }

  return false;
}

function hash2d(a: number, b: number, seed: number): number {
  let h = (a * 374761393 + b * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Calibrated monochrome architectural shader for Merdeka 118:
 * renders crystal facet folds, 118-story floor slab mullions, diagrid curtain-wall glazing,
 * sky-terrace louvers, stepped podium reveals, BVH cast shadows, and 3-plane tonal separation.
 */
export function shadeMerdekaHit(
  hit: MerdekaHit,
  lightDir: [number, number, number],
  density = 6,
  seed = 42
): number {
  const [lx, ly, lz] = lightDir;
  const ndotl = Math.max(0, hit.nx * lx + hit.ny * ly + hit.nz * lz);

  let shadowFactor = 1.0;
  if (ndotl > 0.02) {
    const shadowed = intersectMerdekaShadow(
      hit.px + hit.nx * 0.0025,
      hit.py + hit.ny * 0.0025,
      hit.pz + hit.nz * 0.0025,
      lx,
      ly,
      lz
    );
    if (shadowed) {
      shadowFactor = 0.42;
    }
  } else {
    shadowFactor = 0.38;
  }

  // Material base albedo calibrated for monochrome contrast
  let baseAlbedo = 0.72;
  if (hit.matCode === 0) baseAlbedo = 0.88; // Brushed aluminum mullions & spire cladding
  else if (hit.matCode === 1) baseAlbedo = 0.65; // Deep sapphire curtain glass
  else if (hit.matCode === 2) baseAlbedo = 0.80; // Ice crystalline glass panels
  else if (hit.matCode === 3) baseAlbedo = 0.50; // Sky-terrace setback louvers
  else baseAlbedo = 0.68; // Precast concrete core & stepped podium plinth

  // Architectural floor-slab & diagrid curtain-wall detail across the shaft (-4.90 to +3.37)
  const clampedDensity = Math.max(4, Math.min(8, Math.round(density)));
  const horizStrength = Math.abs(hit.ny) < 0.88 ? 1.0 : 0.25;

  if ((hit.matCode === 1 || hit.matCode === 2) && hit.py < 3.45 && hit.py > -4.95) {
    // Scale story count subtly with Detail slider (96 to 130 floors; 118 at density=6)
    const floorCount = 82 + clampedDensity * 6;
    const floorU = ((hit.py + 4.92) / 8.3) * floorCount;
    const floorFrac = floorU - Math.floor(floorU);
    const floorIdx = Math.floor(floorU);

    // Thin dark spandrel shadow + crisp sill highlight every story
    if (floorFrac < 0.14) {
      baseAlbedo -= 0.11 * horizStrength;
    } else if (floorFrac < 0.23) {
      baseAlbedo += 0.05 * horizStrength;
    }

    // Mechanical double-band refuge levels every 20 floors
    if (floorIdx % 20 === 0 && floorFrac < 0.52) {
      baseAlbedo -= 0.13 * horizStrength;
    }

    // Exoskeletal crystal diagrid lines wrapped continuously around tower perimeter
    const diagScale = 5.5 + clampedDensity * 0.75;
    const periCoord = (hit.px * 1.15 + hit.pz * 0.95) * diagScale;
    const dA = Math.abs((periCoord + floorU * 0.34) % 2 - 1);
    const dB = Math.abs((periCoord - floorU * 0.34 + 200) % 2 - 1);
    if (dA < 0.075 || dB < 0.075) {
      baseAlbedo += 0.08 * horizStrength;
    }

    // Subtle deterministic glass-pane sky reflection variation
    const bayIdx = Math.floor((hit.px * 11 + hit.pz * 9) + 50);
    const paneNoise = hash2d(bayIdx, floorIdx, seed);
    baseAlbedo += (paneNoise - 0.5) * 0.065;
  } else if (hit.matCode === 3) {
    // Dense horizontal mechanical louvers
    const louverFrac = ((hit.py + 5.2) * 32) % 1;
    if (louverFrac < 0.45) baseAlbedo -= 0.12;
  } else if (hit.matCode === 4 && hit.py < -2.6) {
    // Stepped podium horizontal courses & vertical structural fins
    const stepFrac = ((hit.py + 5.2) * 14) % 1;
    if (stepFrac < 0.16) baseAlbedo -= 0.1;
    const colCoord = ((hit.px * 1.4 - hit.pz * 1.1 + 20) * 6) % 1;
    if (colCoord < 0.12) baseAlbedo -= 0.07;
  } else if (hit.matCode === 0 && hit.py >= 2.2) {
    // Metallic spire rings
    const ringFrac = ((hit.py - 2.2) * 12) % 1;
    if (ringFrac < 0.14) baseAlbedo -= 0.1;
  }

  // Highlight true crystal facet folds so origami triangles separate crisply on B&W paper
  const creaseLift =
    hit.creaseDist < 0.028
      ? (1 - hit.creaseDist / 0.028) * (shadowFactor > 0.7 ? 0.095 : 0.04)
      : 0;

  // Height gradient gives subtle soaring architectural sky illumination toward crown/spire
  const skyLift = 0.94 + Math.max(0, (hit.py + 5.124) / (2 * MERDEKA_ASPECT)) * 0.08;

  // Light-aligned 3-plane tonal bias (keeps Left Wall, Right Wall, and Soffit/Crown unmistakably distinct)
  const xIsKeySide = lx >= lz;
  const horizSum = Math.abs(hit.nx) + Math.abs(hit.nz);
  let planeBias = 0.98;
  if (hit.ny < -0.45) {
    planeBias = 0.54; // Underside plinth & overhangs clearly darker than side towers
  } else if (hit.ny > 0.48) {
    planeBias = 1.15; // Sky-facing setback terraces & roof crowns brightest
  } else if (horizSum > 0.2) {
    const dirPref = xIsKeySide ? hit.nx - hit.nz : hit.nz - hit.nx;
    const tSide = Math.max(-1, Math.min(1, dirPref / Math.max(0.35, horizSum * 0.7)));
    planeBias = 0.98 + tSide * 0.19;
  }

  const keyTerm = ndotl * shadowFactor * 0.56;
  const hemiTerm = 0.34 + 0.12 * (hit.ny * 0.5 + 0.5);

  const luminance = baseAlbedo * skyLift * (hemiTerm + keyTerm) * planeBias + creaseLift;
  return Math.max(0.16, Math.min(0.9, luminance));
}
