import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ROOM } from './roomSpec';

/**
 * Real scanned props, placed at their measured spot in the room.
 *
 * These are small dressing objects only: they never define the room, the
 * walkable floor or the calibrated illusion. Each one is scaled to a real
 * height and sits on a real surface, so the room reads as photographed set
 * dressing rather than as code-built primitives.
 */
export interface RealProp {
  url: string;
  /** World position of the prop's base centre, in metres. */
  x: number;
  y: number;
  z: number;
  /** Real height in metres. The model is scaled to exactly this. */
  height: number;
  rotationY?: number;
}

export const REAL_PROPS: RealProp[] = [
  {
    // Enamel alarm clock, standing on the nightstand top.
    url: '/assets/props/alarm_clock_01/alarm_clock_01_1k.gltf',
    x: 4.0,
    y: -2.0625,
    z: 0.16,
    height: 0.13,
    rotationY: -Math.PI * 0.5,
  },
  {
    // Row of cloth-bound encyclopedias on top of the open bookcase.
    url: '/assets/props/book_encyclopedia_set_01/book_encyclopedia_set_01_1k.gltf',
    x: 0.2,
    y: ROOM.shelf.topY,
    z: 2.98,
    height: 0.24,
    rotationY: Math.PI * 0.5,
  },
];

const loader = new GLTFLoader();

async function buildProp(spec: RealProp, shadows: boolean): Promise<THREE.Group> {
  const gltf = await loader.loadAsync(spec.url);
  const model = gltf.scene;

  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);
  const scale = spec.height / Math.max(1e-4, size.y);
  model.scale.setScalar(scale);
  model.updateMatrixWorld(true);

  const scaled = new THREE.Box3().setFromObject(model);
  const centre = new THREE.Vector3();
  scaled.getCenter(centre);
  // Put the base centre of the model on the holder's origin, so the holder
  // can be rotated in place without walking the prop off its surface.
  model.position.set(-centre.x, -scaled.min.y, -centre.z);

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
      if ('envMapIntensity' in standard) standard.envMapIntensity = 0.62;
    }
  });

  const holder = new THREE.Group();
  holder.add(model);
  holder.position.set(spec.x, spec.y, spec.z);
  holder.rotation.y = spec.rotationY ?? 0;
  return holder;
}

export async function loadRealProps(
  parent: THREE.Object3D,
  options: { shadows: boolean }
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = 'real-props';

  const built = await Promise.all(
    REAL_PROPS.map((spec) =>
      buildProp(spec, options.shadows).catch((error: unknown) => {
        console.warn('Real prop failed to load', spec.url, error);
        return null;
      })
    )
  );

  for (const prop of built) {
    if (prop) group.add(prop);
  }
  parent.add(group);
  return group;
}
