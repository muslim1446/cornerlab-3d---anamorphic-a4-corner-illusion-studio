/**
 * The measured footprint of the reference bedroom.
 *
 * World units are metres. The anamorphic install corner is the origin of the
 * two printed walls:
 *   left  wall: x = 0, facing +X
 *   right wall: z = 0, facing +Z
 * The ceiling datum is y = 0, exactly as the calibration engine expects.
 */
export const ROOM = {
  width: 4.6,
  depth: 4.2,
  height: 2.75,
  floorY: -2.75,
  ceilingY: 0,
  margin: 0.18,
  window: {
    x0: 0.58,
    x1: 2.48,
    sillY: -2.08,
    topY: -0.52,
    wallZ: 4.2,
  },
  bed: {
    x0: 1.8,
    x1: 3.5,
    z0: 0.02,
    z1: 2.17,
    headboardTopY: -1.1,
    headboardBottomY: -2.34,
    centerX: 2.65,
    mattressTopY: -2.16,
    duvetTopY: -2.02,
  },
  desk: {
    z0: 1.34,
    z1: 2.74,
    depth: 0.62,
    topY: -2.0,
  },
  shelf: {
    z0: 2.76,
    z1: 3.45,
    depth: 0.36,
    topY: -0.76,
  },
  door: {
    z0: 3.47,
    z1: 4.16,
    bottomY: -2.74,
    topY: -0.7,
  },
  wardrobe: {
    x0: 3.36,
    x1: 4.53,
    z0: 3.58,
    z1: 4.2,
    topY: -0.35,
  },
} as const;

export interface CollisionBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/**
 * Solid furniture volumes the camera may not fly through. These are
 * intentionally a little generous, so the lens never clips a duvet corner.
 */
export const ROOM_OBSTACLES: CollisionBox[] = [
  // Bed + headboard
  { minX: 1.72, maxX: 3.58, minY: -2.75, maxY: -1.02, minZ: -0.02, maxZ: 2.26 },
  // Built-in desk and wall cabinets
  { minX: -0.02, maxX: 0.7, minY: -2.75, maxY: -0.52, minZ: 1.28, maxZ: 2.8 },
  // Open bookcase
  { minX: -0.02, maxX: 0.42, minY: -2.75, maxY: -0.7, minZ: 2.7, maxZ: 3.5 },
  // Door slab / casing, kept shallow so the camera can stand in front of it
  { minX: -0.02, maxX: 0.12, minY: -2.75, maxY: -0.62, minZ: 3.38, maxZ: 4.2 },
  // Wardrobe
  { minX: 3.3, maxX: 4.58, minY: -2.75, maxY: -0.3, minZ: 3.5, maxZ: 4.2 },
  // Nightstand
  { minX: 3.55, maxX: 4.12, minY: -2.75, maxY: -2.1, minZ: 0.06, maxZ: 0.64 },
  // Office chair
  { minX: 0.72, maxX: 1.36, minY: -2.75, maxY: -1.55, minZ: 1.72, maxZ: 2.38 },
];

/**
 * Tighter walk volumes for the child avatar. The camera boxes are deliberately
 * generous; a small person still needs to squeeze through the aisle between
 * the office chair and the bed.
 */
export const PLAYER_OBSTACLES: CollisionBox[] = [
  // Bed base (the avatar sits on the edge, so the mattress is solid).
  { minX: 1.78, maxX: 3.54, minY: -2.75, maxY: -1.98, minZ: 0.0, maxZ: 2.2 },
  // Desk / cabinets.
  { minX: -0.02, maxX: 0.64, minY: -2.75, maxY: -0.5, minZ: 1.3, maxZ: 2.78 },
  // Bookcase.
  { minX: -0.02, maxX: 0.4, minY: -2.75, maxY: -0.7, minZ: 2.72, maxZ: 3.48 },
  // Wardrobe.
  { minX: 3.32, maxX: 4.58, minY: -2.75, maxY: -0.3, minZ: 3.52, maxZ: 4.2 },
  // Nightstand.
  { minX: 3.52, maxX: 4.15, minY: -2.75, maxY: -2.06, minZ: 0.04, maxZ: 0.66 },
  // Office chair — its five casters, not the generous camera bubble.
  { minX: 0.66, maxX: 1.3, minY: -2.75, maxY: -1.5, minZ: 1.72, maxZ: 2.34 },
];

/** Spots the avatar occupies for the chair and bed interactions. */
export const PLAYER_ANCHORS = {
  chairSeat: { x: 0.98, y: -3.0, z: 2.03, facing: -Math.PI / 2 },
  bedSit: { x: 1.9, y: -2.75, z: 1.3, facing: -Math.PI / 2 },
  bedLie: { x: 2.65, y: -1.935, z: 1.75 },
} as const;

export const CAMERA_PRESET_LABELS = {
  sweetspot: 'Sweet Spot',
  walkaround: 'Room View',
  closeup: 'Corner Seam',
  'side-angle': 'Angled View',
} as const;

export type RoomCameraPreset = keyof typeof CAMERA_PRESET_LABELS;
