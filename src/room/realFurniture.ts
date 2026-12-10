import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Replaces the code-built furniture with real scanned GLB models.
 *
 * Every model is fitted to the measured footprint in `roomSpec.ts`, so the
 * collision volumes, the camera sweep and the play anchors stay valid. The
 * procedural piece stays in the scene until its GLB has loaded, and is hidden
 * only on success.
 */
export interface FurnitureSpec {
  /** Name of the procedural group in RoomBuilder. */
  group: string;
  url: string;
  position: [number, number, number];
  scale: [number, number, number];
  rotationY?: number;
}

export const REAL_FURNITURE: FurnitureSpec[] = [
  {
    // Model bounds 1.5585 × 0.9192 × 1.8915 m. The model's sleep surface is
    // y = 0 and its base is y = −0.461, so a y scale of 0.73 / 0.461 puts the
    // base on the floor and the duvet at the old −2.02 m play surface.
    group: 'bed',
    url: '/assets/furniture/double-bed-with-headboard.glb',
    position: [2.65, -2.02, 1.1],
    scale: [1.0908, 1.5835, 1.1366],
  },
  {
    // Fitted into the 1.17 × 2.40 × 0.62 m wardrobe bay.
    group: 'wardrobe',
    url: '/assets/furniture/bedroom-wardrobe.glb',
    position: [3.945, -1.55, 3.89],
    scale: [1.0334, 1.2634, 1.2106],
    rotationY: Math.PI,
  },
  {
    // Uniform 0.6166 scale keeps the seat at −2.2475 m, the height the
    // seated avatar pose was tuned to.
    group: 'office-chair',
    url: '/assets/furniture/office-desk-chair.glb',
    position: [0.98, -2.164, 2.03],
    scale: [0.6166, 0.6166, 0.6166],
    rotationY: Math.PI / 2,
  },
  {
    // Sheers with their own rod, hung across the 2.46 m window bay.
    group: 'curtains',
    url: '/assets/furniture/white-sheer-curtains.glb',
    position: [1.53, -1.551, 4.01],
    scale: [1.3154, 1.2783, 0.45],
  },
];

const loader = new GLTFLoader();

function prepare(model: THREE.Object3D, shadows: boolean): void {
  model.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    for (const material of materials) {
      const standard = material as THREE.MeshStandardMaterial;
      if ('envMapIntensity' in standard) standard.envMapIntensity = 0.55;
      standard.side = THREE.FrontSide;
    }
  });
}

async function buildPiece(
  spec: FurnitureSpec,
  shadows: boolean
): Promise<THREE.Group> {
  const gltf = await loader.loadAsync(spec.url);
  const model = gltf.scene;
  prepare(model, shadows);

  const holder = new THREE.Group();
  holder.name = `real-${spec.group}`;
  holder.add(model);
  holder.position.set(...spec.position);
  holder.scale.set(...spec.scale);
  holder.rotation.y = spec.rotationY ?? 0;
  return holder;
}

export async function loadRealFurniture(
  root: THREE.Object3D,
  options: { shadows: boolean }
): Promise<void> {
  await Promise.all(
    REAL_FURNITURE.map(async (spec) => {
      try {
        const piece = await buildPiece(spec, options.shadows);
        root.add(piece);
        const procedural = root.getObjectByName(spec.group);
        if (procedural) procedural.visible = false;
      } catch (error) {
        console.warn('Real furniture failed to load', spec.url, error);
      }
    })
  );
}
