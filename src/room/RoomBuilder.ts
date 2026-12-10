import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type { LightDirection } from '../engine/types';
import { ROOM } from './roomSpec';
import {
  curtainGeometry,
  duvetGeometry,
  makeCableCurve,
  roundedBoxGeometry,
  softBoxGeometry,
} from './geometry';
import type { RoomAssets, RoomMaterials } from './textureLibrary';

const W = ROOM.width;
const D = ROOM.depth;
const H = ROOM.height;
const FLOOR = ROOM.floorY;
const WALL_TILE = 2.2;
const FLOOR_TILE = 2.05;

interface BoxOptions {
  radius?: number;
  cast?: boolean;
  receive?: boolean;
  rotation?: THREE.Euler;
}

export interface RoomHandle {
  group: THREE.Group;
  wallMaterial: THREE.MeshPhysicalMaterial;
  sun: THREE.DirectionalLight;
  setWallColor: (hex: string) => void;
  setLightDirection: (direction: LightDirection) => void;
  setCeilingPanelActive: (active: boolean) => void;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scaleUv(geometry: THREE.BufferGeometry, u: number, v: number): void {
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  }
  uv.needsUpdate = true;
}

class RoomAssembler {
  readonly group = new THREE.Group();
  readonly wallMaterial: THREE.MeshPhysicalMaterial;
  sun!: THREE.DirectionalLight;

  private readonly assets: RoomAssets;
  private readonly material: RoomMaterials;
  private readonly shadows: boolean;
  private readonly localMaterials: THREE.Material[] = [];
  private readonly trayGroup = new THREE.Group();
  private readonly downlightGroup = new THREE.Group();

  private paintWhite!: THREE.MeshPhysicalMaterial;
  private paintDoor!: THREE.MeshPhysicalMaterial;
  private paintWardrobe!: THREE.MeshPhysicalMaterial;
  private paintCeilingTrim!: THREE.MeshPhysicalMaterial;
  private linenNatural!: THREE.MeshPhysicalMaterial;
  private lampShade!: THREE.MeshPhysicalMaterial;
  private bulbGlow!: THREE.MeshBasicMaterial;
  private screenDark!: THREE.MeshStandardMaterial;
  private rubber!: THREE.MeshStandardMaterial;
  private soil!: THREE.MeshStandardMaterial;
  private curtainRod!: THREE.MeshStandardMaterial;

  constructor(assets: RoomAssets, shadows: boolean) {
    this.assets = assets;
    this.material = assets.materials;
    this.shadows = shadows;
    this.wallMaterial = assets.materials.wall;
    this.wallMaterial.shadowSide = THREE.DoubleSide;
    RectAreaLightUniformsLib.init();

    this.createLocalMaterials();
    this.buildShell();
    this.buildCeiling();
    this.buildCrownAndBaseboards();
    this.buildWindow();
    this.section('curtains', () => this.buildCurtains());
    this.buildDoor();
    this.buildRadiatorAndOutlet();
    this.section('bed', () => this.buildBed());
    this.section('nightstand', () => this.buildNightstand());
    this.buildDesk();
    this.buildBookshelf();
    this.section('wardrobe', () => this.buildWardrobe());
    this.section('office-chair', () => this.buildOfficeChair());
    this.buildLighting();
    this.group.add(this.trayGroup, this.downlightGroup);
  }

  /**
   * Builds one piece of furniture into its own named group. A scanned GLB can
   * then replace the whole piece in one step, without touching the shell.
   */
  private section(name: string, build: () => void): void {
    const group = new THREE.Group();
    group.name = name;
    const before = new Set(this.group.children);
    build();
    for (const child of [...this.group.children]) {
      if (!before.has(child)) group.add(child);
    }
    this.group.add(group);
  }

  private createLocalMaterials(): void {
    const add = <T extends THREE.Material>(material: T): T => {
      this.localMaterials.push(material);
      return material;
    };

    this.paintWhite = add(
      new THREE.MeshPhysicalMaterial({
        color: '#f6f2ea',
        roughness: 0.4,
        metalness: 0,
        clearcoat: 0.22,
        clearcoatRoughness: 0.38,
        envMapIntensity: 0.56,
      })
    );
    this.paintDoor = add(
      new THREE.MeshPhysicalMaterial({
        color: '#f7f3eb',
        roughness: 0.36,
        metalness: 0,
        clearcoat: 0.3,
        clearcoatRoughness: 0.34,
        envMapIntensity: 0.6,
      })
    );
    this.paintWardrobe = add(
      new THREE.MeshPhysicalMaterial({
        color: '#e9e3d7',
        roughness: 0.43,
        metalness: 0,
        clearcoat: 0.14,
        clearcoatRoughness: 0.5,
        envMapIntensity: 0.5,
      })
    );
    this.paintCeilingTrim = add(
      new THREE.MeshPhysicalMaterial({
        color: '#f7f5ef',
        roughness: 0.5,
        metalness: 0,
        clearcoat: 0.08,
        envMapIntensity: 0.4,
      })
    );
    this.linenNatural = add(
      this.material.sheet.clone() as THREE.MeshPhysicalMaterial
    );
    this.linenNatural.color.set('#ece2cf');
    this.linenNatural.roughness = 0.98;

    this.lampShade = add(
      new THREE.MeshPhysicalMaterial({
        color: '#f7e8c9',
        roughness: 0.82,
        metalness: 0,
        side: THREE.DoubleSide,
        emissive: new THREE.Color('#ffbd72'),
        emissiveIntensity: 0.18,
        transparent: true,
        opacity: 0.94,
      })
    );
    this.screenDark = add(
      new THREE.MeshStandardMaterial({
        color: '#101315',
        roughness: 0.32,
        metalness: 0.18,
      })
    );
    this.rubber = add(
      new THREE.MeshStandardMaterial({
        color: '#101112',
        roughness: 0.88,
        metalness: 0.02,
      })
    );
    this.soil = add(
      new THREE.MeshStandardMaterial({
        color: '#2e241b',
        roughness: 1,
        metalness: 0,
      })
    );
    this.curtainRod = add(
      new THREE.MeshStandardMaterial({
        color: '#6d6356',
        roughness: 0.36,
        metalness: 0.66,
        envMapIntensity: 0.8,
      })
    );
    this.bulbGlow = add(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffe1ad').multiplyScalar(2.7),
        toneMapped: false,
      })
    );
  }

  private box(
    width: number,
    height: number,
    depth: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    options: BoxOptions = {}
  ): THREE.Mesh {
    const geometry =
      options.radius && options.radius > 0
        ? roundedBoxGeometry(width, height, depth, options.radius, 3)
        : new THREE.BoxGeometry(width, height, depth);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    if (options.rotation) mesh.rotation.copy(options.rotation);
    this.addMesh(mesh, options.cast ?? true, options.receive ?? true);
    return mesh;
  }

  private cylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    radialSegments = 24
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments),
      material
    );
    mesh.position.set(x, y, z);
    this.addMesh(mesh, true, true);
    return mesh;
  }

  private plane(
    width: number,
    height: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number
  ): THREE.Mesh {
    const geometry = new THREE.PlaneGeometry(width, height);
    scaleUv(geometry, width / WALL_TILE, height / WALL_TILE);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    this.addMesh(mesh, false, true);
    return mesh;
  }

  private addMesh(object: THREE.Object3D, cast = true, receive = true): void {
    object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = cast && this.shadows;
        child.receiveShadow = receive;
      }
    });
    this.group.add(object);
  }

  private buildShell(): void {
    // Floor — reclaimed oak scan, metric UVs so boards keep their real width.
    const floorGeo = new THREE.PlaneGeometry(W, D);
    scaleUv(floorGeo, W / FLOOR_TILE, D / FLOOR_TILE);
    const floor = new THREE.Mesh(floorGeo, this.material.floor);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(W / 2, FLOOR, D / 2);
    this.addMesh(floor, false, true);

    // Left and right illusion walls, then the far bedroom walls.
    const left = this.plane(D, H, this.wallMaterial, 0, FLOOR + H / 2, D / 2);
    left.rotation.y = Math.PI / 2;
    left.castShadow = this.shadows;
    left.receiveShadow = true;

    const right = this.plane(W, H, this.wallMaterial, W / 2, FLOOR + H / 2, 0);
    right.castShadow = this.shadows;
    right.receiveShadow = true;

    const far = this.plane(D, H, this.wallMaterial, W, FLOOR + H / 2, D / 2);
    far.rotation.y = -Math.PI / 2;
    far.castShadow = this.shadows;
    far.receiveShadow = true;

    // The back wall carries a real window aperture.
    const shape = new THREE.Shape();
    shape.moveTo(0, -H);
    shape.lineTo(W, -H);
    shape.lineTo(W, 0);
    shape.lineTo(0, 0);
    shape.closePath();

    // Shape is mirrored by the y=π rotation: local x = W - world x.
    const hole = new THREE.Path();
    const localX0 = W - ROOM.window.x1;
    const localX1 = W - ROOM.window.x0;
    hole.moveTo(localX0, ROOM.window.sillY);
    hole.lineTo(localX0, ROOM.window.topY);
    hole.lineTo(localX1, ROOM.window.topY);
    hole.lineTo(localX1, ROOM.window.sillY);
    hole.closePath();
    shape.holes.push(hole);

    const backGeo = new THREE.ShapeGeometry(shape);
    scaleUv(backGeo, 1 / WALL_TILE, 1 / WALL_TILE);
    const back = new THREE.Mesh(backGeo, this.wallMaterial);
    back.rotation.y = Math.PI;
    back.position.set(W, 0, D);
    back.castShadow = this.shadows;
    back.receiveShadow = true;
    this.group.add(back);

    // A white ceiling canvas.
    const ceilingGeo = new THREE.PlaneGeometry(W, D);
    scaleUv(ceilingGeo, W / WALL_TILE, D / WALL_TILE);
    const ceiling = new THREE.Mesh(ceilingGeo, this.material.ceiling);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(W / 2, 0, D / 2);
    this.addMesh(ceiling, false, true);
  }

  private buildCeiling(): void {
    // Applied tray border: reads as a raised tray without cutting the datum
    // plane that the ceiling illusion is calibrated against.
    const addFrame = (
      outerX0: number,
      outerX1: number,
      outerZ0: number,
      outerZ1: number,
      width: number,
      drop: number,
      y: number
    ) => {
      const cx = (outerX0 + outerX1) / 2;
      const cz = (outerZ0 + outerZ1) / 2;
      const innerX0 = outerX0 + width;
      const innerX1 = outerX1 - width;
      const innerZ0 = outerZ0 + width;
      const innerZ1 = outerZ1 - width;
      this.trayGroup.add(
        this.box(
          outerX1 - outerX0,
          drop,
          width,
          this.paintCeilingTrim,
          cx,
          y,
          outerZ0 + width / 2
        )
      );
      this.trayGroup.add(
        this.box(
          outerX1 - outerX0,
          drop,
          width,
          this.paintCeilingTrim,
          cx,
          y,
          outerZ1 - width / 2
        )
      );
      this.trayGroup.add(
        this.box(
          width,
          drop,
          innerZ1 - innerZ0,
          this.paintCeilingTrim,
          outerX0 + width / 2,
          y,
          cz
        )
      );
      this.trayGroup.add(
        this.box(
          width,
          drop,
          innerZ1 - innerZ0,
          this.paintCeilingTrim,
          outerX1 - width / 2,
          y,
          cz
        )
      );
      void innerX0;
      void innerX1;
    };

    addFrame(0.62, 3.98, 0.6, 3.6, 0.16, 0.03, -0.016);
    addFrame(0.78, 3.82, 0.76, 3.44, 0.078, 0.042, -0.023);

    // Two recessed warm downlights inside the tray field.
    const positions: Array<[number, number]> = [
      [1.55, 2.05],
      [3.05, 2.05],
    ];
    for (const [x, z] of positions) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.078, 0.078, 0.01, 32),
        this.material.darkPlastic
      );
      ring.position.set(x, -0.008, z);
      this.downlightGroup.add(ring);

      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(0.056, 32),
        this.bulbGlow
      );
      disc.rotation.x = Math.PI / 2;
      disc.position.set(x, -0.0135, z);
      this.downlightGroup.add(disc);

      const spot = new THREE.SpotLight('#ffe0b0', 7.5, 5.5, 0.9, 0.86, 1.7);
      spot.position.set(x, -0.03, z);
      spot.target.position.set(x, FLOOR, z);
      this.group.add(spot, spot.target);

      // A subtle halo on the ceiling around the fitting.
      const haloMaterial = new THREE.MeshBasicMaterial({
        color: '#ffdfaa',
        transparent: true,
        opacity: 0.05,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      this.localMaterials.push(haloMaterial);
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.09, 0.18, 32),
        haloMaterial
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.set(x, -0.002, z);
      this.downlightGroup.add(halo);
    }
    this.trayGroup.traverse((child) => {
      if ((child as THREE.Object3D).parent === this.trayGroup) {
        child.traverse((nested) => {
          if ((nested as THREE.Mesh).isMesh) {
            nested.castShadow = false;
            nested.receiveShadow = true;
          }
        });
      }
    });
  }

  private buildCrownAndBaseboards(): void {
    const crown = (
      width: number,
      height: number,
      depth: number,
      y: number
    ): void => {
      for (const side of ['left', 'right', 'back', 'far'] as const) {
        if (side === 'left') {
          this.box(depth, height, D - 0.02, this.paintWhite, depth / 2, y, D / 2);
        } else if (side === 'right') {
          this.box(W - 0.02, height, depth, this.paintWhite, W / 2, y, depth / 2);
        } else if (side === 'back') {
          this.box(W - 0.02, height, depth, this.paintWhite, W / 2, y, D - depth / 2);
        } else {
          this.box(depth, height, D - 0.02, this.paintWhite, W - depth / 2, y, D / 2);
        }
      }
    };
    crown(0.016, 0.07, 0.016, -0.035);
    crown(0.032, 0.042, 0.032, -0.021);
    crown(0.05, 0.016, 0.05, -0.008);

    // The left wall run stops at the door casing; the casing masks the cut.
    const leftRun = 3.43;
    this.box(0.016, 0.096, leftRun, this.paintWhite, 0.008, FLOOR + 0.048, leftRun / 2);
    this.box(0.022, 0.018, leftRun, this.paintWhite, 0.011, FLOOR + 0.105, leftRun / 2);

    this.box(W - 0.02, 0.096, 0.016, this.paintWhite, W / 2, FLOOR + 0.048, 0.008);
    this.box(W - 0.02, 0.018, 0.022, this.paintWhite, W / 2, FLOOR + 0.105, 0.011);

    this.box(W - 0.02, 0.096, 0.016, this.paintWhite, W / 2, FLOOR + 0.048, D - 0.008);
    this.box(W - 0.02, 0.018, 0.022, this.paintWhite, W / 2, FLOOR + 0.105, D - 0.011);

    this.box(0.016, 0.096, D - 0.02, this.paintWhite, W - 0.008, FLOOR + 0.048, D / 2 - 0.01);
    this.box(0.022, 0.018, D - 0.02, this.paintWhite, W - 0.011, FLOOR + 0.105, D / 2 - 0.01);

    // Painted door casing, laid over the opening in the left wall.
    this.box(0.02, 2.07, 0.07, this.paintDoor, 0.012, -1.68, 3.45);
    this.box(0.02, 2.07, 0.07, this.paintDoor, 0.012, -1.68, 4.18);
    this.box(0.02, 0.07, 0.8, this.paintDoor, 0.012, -0.68, 3.815);
  }

  private buildWindow(): void {
    // Interior casing, sill and apron.
    this.box(0.1, 1.72, 0.024, this.paintDoor, 0.53, -1.3, D - 0.018);
    this.box(0.1, 1.72, 0.024, this.paintDoor, 2.53, -1.3, D - 0.018);
    this.box(2.1, 0.1, 0.024, this.paintDoor, 1.53, -0.39, D - 0.018);
    this.box(2.14, 0.06, 0.1, this.paintDoor, 1.53, -2.05, D - 0.06);
    this.box(1.98, 0.08, 0.022, this.paintDoor, 1.53, -2.15, D - 0.019);

    // Reveal jamb, head and sill in the wall thickness.
    this.box(0.05, 1.6, 0.16, this.paintWhite, 0.605, -1.3, D - 0.06);
    this.box(0.05, 1.6, 0.16, this.paintWhite, 2.455, -1.3, D - 0.06);
    this.box(1.9, 0.05, 0.16, this.paintWhite, 1.53, -0.545, D - 0.06);
    this.box(1.9, 0.06, 0.18, this.paintWhite, 1.53, -2.075, D - 0.05);

    // Sash frame and mullions sit just inside the opening.
    const frameZ = D - 0.025;
    this.box(0.055, 1.56, 0.05, this.paintDoor, 0.6075, -1.3, frameZ);
    this.box(0.055, 1.56, 0.05, this.paintDoor, 2.4525, -1.3, frameZ);
    this.box(1.9, 0.055, 0.05, this.paintDoor, 1.53, -0.5475, frameZ);
    this.box(1.9, 0.055, 0.05, this.paintDoor, 1.53, -2.0525, frameZ);
    this.box(0.036, 1.5, 0.042, this.paintDoor, 1.53, -1.3, frameZ - 0.005);
    this.box(1.845, 0.036, 0.042, this.paintDoor, 1.53, -1.3, frameZ - 0.005);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1.845, 1.5),
      this.material.glass
    );
    glass.position.set(1.53, -1.3, D - 0.002);
    glass.rotation.y = Math.PI;
    this.addMesh(glass, false, false);

  }

  private buildCurtains(): void {
    // Curtain rod and two gathered linen sheers.
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 2.5, 20),
      this.curtainRod
    );
    rod.rotation.z = Math.PI / 2;
    rod.position.set(1.53, -0.335, D - 0.11);
    this.addMesh(rod, true, true);
    for (const x of [0.3, 2.76]) {
      const finial = new THREE.Mesh(
        new THREE.SphereGeometry(0.032, 16, 12),
        this.curtainRod
      );
      finial.position.set(x, -0.335, D - 0.11);
      this.addMesh(finial);
      const bracket = new THREE.Mesh(
        new THREE.CylinderGeometry(0.009, 0.009, 0.13, 10),
        this.curtainRod
      );
      bracket.rotation.x = Math.PI / 2;
      bracket.position.set(x, -0.335, D - 0.045);
      this.addMesh(bracket);
    }

    const curtainMat = this.material.curtain;
    for (const [centerX, mirror] of [
      [0.67, 1],
      [2.39, -1],
    ] as const) {
      const geo = curtainGeometry(0.67, 2.36, 5, 0.042);
      const curtain = new THREE.Mesh(geo, curtainMat);
      curtain.position.set(centerX, -1.54, D - 0.12);
      curtain.scale.x = mirror;
      curtain.castShadow = false;
      curtain.receiveShadow = true;
      this.group.add(curtain);

      for (let i = 0; i < 6; i++) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.026, 0.0045, 8, 16),
          this.curtainRod
        );
        ring.rotation.y = Math.PI / 2;
        ring.position.set(
          centerX + (i - 2.5) * 0.098,
          -0.34,
          D - 0.11
        );
        this.addMesh(ring);
      }
    }
  }

  private buildDoor(): void {
    // Four-panel cottage door set into the left wall.
    const doorZ = 3.815;
    const door = this.box(0.045, 2.02, 0.66, this.paintDoor, 0.028, -1.72, doorZ, {
      radius: 0.008,
    });
    door.receiveShadow = true;

    const panels: Array<[number, number]> = [
      [-2.32, 0.76],
      [-1.45, 0.72],
    ];
    for (const [centerY, height] of panels) {
      for (const side of [-1, 1]) {
        const panelZ = doorZ + side * 0.165;
        this.box(0.014, height, 0.24, this.paintDoor, 0.053, centerY, panelZ, {
          radius: 0.004,
        });
        const border = 0.014;
        this.box(0.018, border, 0.27, this.paintDoor, 0.052, centerY + height / 2, panelZ);
        this.box(0.018, border, 0.27, this.paintDoor, 0.052, centerY - height / 2, panelZ);
        this.box(0.018, height + border, 0.018, this.paintDoor, 0.052, centerY, panelZ - 0.128);
        this.box(0.018, height + border, 0.018, this.paintDoor, 0.052, centerY, panelZ + 0.128);
      }
    }

    // Lever handle on a nickel rose.
    const rose = new THREE.Mesh(
      new THREE.CylinderGeometry(0.033, 0.033, 0.014, 24),
      this.material.metal
    );
    rose.rotation.z = Math.PI / 2;
    rose.position.set(0.058, -1.62, 4.02);
    this.addMesh(rose);
    const lever = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.011, 0.1, 6, 12),
      this.material.metal
    );
    lever.rotation.x = Math.PI / 2;
    lever.position.set(0.075, -1.62, 3.97);
    this.addMesh(lever);

    for (const y of [-2.55, -1.7, -0.83]) {
      this.box(0.012, 0.08, 0.016, this.material.brass, 0.047, y, 3.5);
    }
  }

  private buildRadiatorAndOutlet(): void {
    // Slim period radiator below the window.
    const radiatorX0 = 0.82;
    const radiatorX1 = 2.24;
    this.box(radiatorX1 - radiatorX0, 0.36, 0.09, this.paintWhite, (radiatorX0 + radiatorX1) / 2, -2.4, D - 0.1, {
      radius: 0.02,
    });
    for (let i = 0; i < 14; i++) {
      const x = radiatorX0 + 0.04 + i * 0.095;
      this.box(0.055, 0.31, 0.06, this.paintWhite, x, -2.4, D - 0.12, {
        radius: 0.012,
      });
    }
    this.box(0.035, 0.07, 0.05, this.material.metal, 0.9, -2.7, D - 0.12);
    this.box(0.035, 0.07, 0.05, this.material.metal, 2.16, -2.7, D - 0.12);

    // Wall outlet by the nightstand, with a loose lamp cable.
    const plate = this.box(0.086, 0.125, 0.012, this.paintWhite, 3.86, -1.92, 0.009, {
      radius: 0.006,
    });
    plate.receiveShadow = true;
    for (const offset of [-0.022, 0.022]) {
      this.box(0.026, 0.034, 0.004, this.material.darkPlastic, 3.86 + offset, -1.92, 0.017);
    }
    const cable = new THREE.Mesh(
      makeCableCurve([
        new THREE.Vector3(3.86, -1.98, 0.014),
        new THREE.Vector3(3.86, -2.07, 0.03),
        new THREE.Vector3(3.84, -2.055, 0.13),
        new THREE.Vector3(3.83, -2.06, 0.28),
        new THREE.Vector3(3.84, -2.075, 0.35),
      ]),
      this.rubber
    );
    this.addMesh(cable, true, true);

    // Light switch beside the door on the back wall.
    this.box(0.082, 0.122, 0.012, this.paintWhite, 0.36, -1.86, D - 0.008, {
      radius: 0.005,
    });
    this.box(0.018, 0.048, 0.012, this.paintWhite, 0.36, -1.86, D - 0.016, {
      radius: 0.006,
    });
  }

  private buildBed(): void {
    const bed = ROOM.bed;
    const centerX = (bed.x0 + bed.x1) / 2;
    const width = bed.x1 - bed.x0;

    // Upholstered channel headboard against the right-hand illusion wall.
    this.box(width + 0.02, 1.28, 0.06, this.material.leather, centerX, -1.72, 0.055, {
      radius: 0.02,
    });
    const channels = 12;
    const channelWidth = (width - 0.04) / channels;
    for (let i = 0; i < channels; i++) {
      const x = bed.x0 + 0.02 + channelWidth * (i + 0.5);
      const channel = this.box(
        channelWidth - 0.007,
        1.2,
        0.095,
        this.material.leather,
        x,
        -1.72,
        0.1,
        { radius: 0.036 }
      );
      channel.receiveShadow = true;
    }

    // Bed base, mattress, duvet and folded top sheet.
    this.box(width, 0.39, 1.96, this.material.sheet, centerX, -2.555, 1.14, {
      radius: 0.028,
    });
    this.box(width - 0.035, 0.24, 1.93, this.material.sheet, centerX, -2.27, 1.13, {
      radius: 0.04,
    });

    const duvet = new THREE.Mesh(
      duvetGeometry(width + 0.09, 0.175, 1.63),
      this.material.bedding
    );
    duvet.position.set(centerX, -2.1, 1.35);
    duvet.castShadow = this.shadows;
    duvet.receiveShadow = true;
    this.group.add(duvet);

    const fold = new THREE.Mesh(
      softBoxGeometry(width + 0.1, 0.06, 0.24, 0.03, 0.01),
      this.material.sheet
    );
    fold.position.set(centerX, -2.005, 0.58);
    fold.castShadow = this.shadows;
    fold.receiveShadow = true;
    this.group.add(fold);

    for (const x of [centerX - 0.42, centerX + 0.42]) {
      const pillow = new THREE.Mesh(
        softBoxGeometry(0.68, 0.18, 0.46, 0.075, 0.014),
        this.material.sheet
      );
      pillow.position.set(x, -1.99, 0.37);
      pillow.rotation.x = -0.52;
      pillow.rotation.z = x < centerX ? 0.025 : -0.025;
      pillow.castShadow = this.shadows;
      pillow.receiveShadow = true;
      this.group.add(pillow);
    }

    const accent = new THREE.Mesh(
      softBoxGeometry(0.44, 0.13, 0.3, 0.06, 0.008),
      this.material.redFabric
    );
    accent.position.set(centerX, -1.925, 0.62);
    accent.rotation.x = -0.38;
    accent.castShadow = this.shadows;
    accent.receiveShadow = true;
    this.group.add(accent);

    const throwBlanket = new THREE.Mesh(
      softBoxGeometry(width + 0.04, 0.035, 0.32, 0.016, 0.008),
      this.linenNatural
    );
    throwBlanket.position.set(centerX, -2.005, 2.0);
    throwBlanket.castShadow = this.shadows;
    throwBlanket.receiveShadow = true;
    this.group.add(throwBlanket);

    // A slim shadow gap under the base.
    this.box(width - 0.04, 0.025, 1.9, this.material.darkPlastic, centerX, -2.735, 1.14);
  }

  private buildNightstand(): void {
    const x0 = 3.55;
    const x1 = 4.12;
    const z0 = 0.08;
    const z1 = 0.64;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;

    this.box(x1 - x0, 0.6, z1 - z0 - 0.04, this.paintWhite, cx, -2.4, cz, {
      radius: 0.012,
    });
    this.box(x1 - x0 + 0.03, 0.035, z1 - z0 + 0.02, this.paintWhite, cx, -2.08, cz, {
      radius: 0.008,
    });
    for (const y of [-2.21, -2.49]) {
      this.box(0.5, 0.22, 0.02, this.paintDoor, cx, y, z1 - 0.008, {
        radius: 0.006,
      });
      const knob = new THREE.Mesh(
        new THREE.SphereGeometry(0.018, 16, 12),
        this.material.brass
      );
      knob.position.set(cx, y, z1 + 0.025);
      this.addMesh(knob);
    }
    for (const x of [x0 + 0.035, x1 - 0.035]) {
      for (const z of [z0 + 0.035, z1 - 0.035]) {
        this.cylinder(0.016, 0.011, 0.12, this.paintWhite, x, -2.69, z, 12);
      }
    }

    // Ceramic lamp with a warm linen shade.
    this.cylinder(0.045, 0.065, 0.055, this.material.ceramic, 3.86, -2.045, 0.3, 24);
    this.cylinder(0.062, 0.075, 0.2, this.material.ceramic, 3.86, -1.93, 0.3, 24);
    this.cylinder(0.014, 0.014, 0.07, this.material.brass, 3.86, -1.79, 0.3, 12);

    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.155, 0.2, 28, 1, true),
      this.lampShade
    );
    shade.position.set(3.86, -1.7, 0.3);
    shade.castShadow = false;
    shade.receiveShadow = false;
    this.group.add(shade);

    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), this.bulbGlow);
    bulb.position.set(3.86, -1.72, 0.3);
    this.addMesh(bulb, false, false);

    const lampLight = new THREE.PointLight('#ffc27e', 1.4, 3.1, 2);
    lampLight.position.set(3.86, -1.73, 0.3);
    this.group.add(lampLight);

    this.box(0.2, 0.05, 0.24, this.material.paper, 3.66, -2.037, 0.46, {
      radius: 0.004,
      rotation: new THREE.Euler(0, 0.08, 0),
    });
    this.box(0.17, 0.045, 0.21, this.material.greenFabric, 3.65, -1.989, 0.47, {
      radius: 0.004,
      rotation: new THREE.Euler(0, -0.12, 0),
    });
  }

  private buildDesk(): void {
    const desk = ROOM.desk;
    const depth = desk.depth;
    const xFront = depth;

    this.box(depth - 0.02, 0.045, desk.z1 - desk.z0, this.paintDoor, depth / 2 + 0.01, desk.topY, (desk.z0 + desk.z1) / 2, {
      radius: 0.01,
    });

    // Two drawer stacks with a kneehole between.
    const stacks: Array<[number, number]> = [
      [desk.z0 + 0.035, desk.z0 + 0.44],
      [desk.z1 - 0.44, desk.z1 - 0.035],
    ];
    for (const [z0, z1] of stacks) {
      const cz = (z0 + z1) / 2;
      this.box(depth - 0.08, 0.68, z1 - z0, this.paintWhite, depth / 2 - 0.015, -2.4, cz, {
        radius: 0.008,
      });
      for (let i = 0; i < 3; i++) {
        const y = -2.13 - i * 0.2;
        this.box(0.018, 0.17, z1 - z0 - 0.04, this.paintDoor, xFront - 0.035, y, cz, {
          radius: 0.004,
        });
        const pull = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.006, 0.08, 4, 8),
          this.material.metal
        );
        pull.rotation.x = Math.PI / 2;
        pull.position.set(xFront - 0.025, y, cz);
        this.addMesh(pull);
      }
    }
    this.box(0.03, 0.36, 0.55, this.paintWhite, 0.08, -2.27, (desk.z0 + desk.z1) / 2);

    // Wall cabinet with two doors and a dimmable LED under-strip.
    const cabinetZ0 = desk.z0 + 0.02;
    const cabinetZ1 = desk.z1 - 0.02;
    const cabinetCz = (cabinetZ0 + cabinetZ1) / 2;
    const cabinetX = 0.18;
    this.box(0.36, 0.7, cabinetZ1 - cabinetZ0, this.paintWhite, 0.18, -1.08, cabinetCz, {
      radius: 0.012,
    });
    for (const side of [-1, 1]) {
      const doorZ = cabinetCz + side * (cabinetZ1 - cabinetZ0) / 4;
      this.box(0.018, 0.64, 0.63, this.paintDoor, 0.37, -1.07, doorZ, {
        radius: 0.004,
      });
      this.box(0.02, 0.5, 0.5, this.paintDoor, 0.379, -1.07, doorZ, {
        radius: 0.003,
      });
      const knob = new THREE.Mesh(
        new THREE.SphereGeometry(0.014, 14, 10),
        this.material.brass
      );
      knob.position.set(0.4, -1.06, doorZ + side * 0.27);
      this.addMesh(knob);
    }
    this.box(0.07, 0.012, cabinetZ1 - cabinetZ0 - 0.08, this.bulbGlow, 0.31, -1.44, cabinetCz);
    const underLight = new THREE.PointLight('#ffd29a', 0.9, 1.8, 2);
    underLight.position.set(0.52, -1.5, cabinetCz);
    this.group.add(underLight);

    // Desk lamp.
    const lampX = 0.2;
    const lampZ = 1.57;
    this.cylinder(0.065, 0.075, 0.022, this.material.blackMetal, lampX, -1.974, lampZ, 24);
    this.cylinder(0.008, 0.008, 0.33, this.material.blackMetal, lampX, -1.82, lampZ, 12);
    this.box(0.015, 0.02, 0.3, this.material.blackMetal, lampX, -1.655, lampZ + 0.12, {
      rotation: new THREE.Euler(-0.28, 0, 0),
    });
    const deskShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.095, 0.12, 24, 1, true),
      this.lampShade
    );
    deskShade.position.set(lampX, -1.63, lampZ + 0.27);
    deskShade.rotation.x = -0.28;
    deskShade.castShadow = false;
    this.group.add(deskShade);
    const deskBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.028, 14, 10),
      this.bulbGlow
    );
    deskBulb.position.set(lampX, -1.67, lampZ + 0.27);
    this.addMesh(deskBulb, false, false);
    const deskLight = new THREE.PointLight('#ffd09a', 1.2, 2.4, 2);
    deskLight.position.set(lampX + 0.02, -1.7, lampZ + 0.27);
    this.group.add(deskLight);

    // Paperwork, notebook, pen cup and loose pens — all real desk clutter.
    const paperZ = 2.12;
    for (let i = 0; i < 5; i++) {
      this.box(0.21, 0.0035, 0.295, this.material.paper, 0.32, -1.976 + i * 0.004, paperZ, {
        radius: 0.001,
        rotation: new THREE.Euler(0, (i - 2) * 0.025, 0),
      });
    }
    this.box(0.17, 0.016, 0.23, this.material.greenFabric, 0.47, -1.99, 2.32, {
      radius: 0.004,
      rotation: new THREE.Euler(0, -0.14, 0),
    });
    this.cylinder(0.032, 0.028, 0.085, this.material.ceramic, 0.5, -1.952, 2.6, 20);
    for (let i = 0; i < 4; i++) {
      const pencil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0032, 0.0032, 0.2, 7),
        i === 0 ? this.material.brass : this.material.blackMetal
      );
      pencil.position.set(0.5 + Math.cos(i * 1.7) * 0.016, -1.89, 2.6 + Math.sin(i * 1.7) * 0.016);
      pencil.rotation.z = 0.12 + i * 0.06;
      pencil.rotation.x = 0.1 * i;
      this.addMesh(pencil);
    }
    const pen = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.004, 0.12, 4, 8),
      this.material.blackMetal
    );
    pen.rotation.z = Math.PI / 2;
    pen.rotation.y = 0.5;
    pen.position.set(0.34, -1.966, 2.01);
    this.addMesh(pen);

    // A small plant at the far end of the desk.
    this.buildPlant(0.52, -2.0, 1.76, 0.075, 0.22);
  }

  private buildPlant(x: number, y: number, z: number, potRadius: number, height: number): void {
    this.cylinder(potRadius, potRadius * 0.82, height * 0.38, this.material.ceramic, x, y + height * 0.19, z, 20);
    this.cylinder(potRadius * 0.78, potRadius * 0.78, 0.008, this.soil, x, y + height * 0.37, z, 20);
    const rng = mulberry32(7741);
    for (let i = 0; i < 9; i++) {
      const angle = (i / 9) * Math.PI * 2 + rng() * 0.3;
      const length = height * (0.48 + rng() * 0.3);
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(0.04 + rng() * 0.02, 10, 7),
        this.material.greenFabric
      );
      leaf.scale.set(0.55, 1.1, 0.28);
      leaf.position.set(
        x + Math.cos(angle) * potRadius * 0.55,
        y + height * 0.42 + length * 0.42,
        z + Math.sin(angle) * potRadius * 0.55
      );
      leaf.rotation.z = Math.cos(angle) * 0.42;
      leaf.rotation.x = Math.sin(angle) * 0.42;
      leaf.castShadow = this.shadows;
      leaf.receiveShadow = true;
      this.group.add(leaf);
    }
  }

  private buildBookshelf(): void {
    const shelf = ROOM.shelf;
    const z0 = shelf.z0;
    const z1 = shelf.z1;
    const depth = shelf.depth;
    const bottom = FLOOR;
    const top = shelf.topY;
    const innerZ0 = z0 + 0.028;
    const innerZ1 = z1 - 0.028;
    const backX = 0.022;
    const frontX = depth;

    this.box(0.026, top - bottom, z1 - z0, this.paintWhite, backX, (bottom + top) / 2, (z0 + z1) / 2);
    this.box(0.012, top - bottom, z1 - z0 - 0.03, this.paintWhite, backX + 0.01, (bottom + top) / 2, (z0 + z1) / 2);
    this.box(depth - 0.015, 0.034, z1 - z0, this.paintWhite, depth / 2 + 0.008, top - 0.017, (z0 + z1) / 2);
    this.box(depth - 0.015, 0.034, z1 - z0, this.paintWhite, depth / 2 + 0.008, bottom + 0.017, (z0 + z1) / 2);
    for (const z of [z0 + 0.014, z1 - 0.014]) {
      this.box(depth, top - bottom, 0.028, this.paintWhite, depth / 2, (bottom + top) / 2, z);
    }

    const shelfYs = [-2.33, -1.9, -1.47, -1.04];
    for (const y of shelfYs) {
      this.box(depth - 0.02, 0.022, innerZ1 - innerZ0, this.paintWhite, depth / 2 + 0.005, y, (innerZ0 + innerZ1) / 2);
      this.box(0.02, 0.05, innerZ1 - innerZ0, this.paintWhite, frontX - 0.01, y - 0.013, (innerZ0 + innerZ1) / 2);
    }

    const compartmentBottoms = [
      bottom + 0.034,
      ...shelfYs.map((y) => y + 0.011),
    ];
    const compartmentTops = [
      ...shelfYs.map((y) => y - 0.011),
      top - 0.034,
    ];

    const rng = mulberry32(19081);
    const bookDepthMin = 0.17;
    const bookDepthMax = 0.235;
    for (let compartment = 0; compartment < compartmentBottoms.length; compartment++) {
      const yBottom = compartmentBottoms[compartment];
      const yTop = compartmentTops[compartment];
      const maxHeight = yTop - yBottom - 0.012;
      const hasStack = compartment === 1 || compartment === 3;
      const fillEnd = hasStack ? innerZ1 - 0.33 : innerZ1 - 0.03;
      let z = innerZ0 + 0.014;
      let count = 0;
      const targetBooks = (hasStack ? 7 : 9) + Math.floor(rng() * 5);
      while (z < fillEnd && count < targetBooks) {
        const thickness = 0.018 + rng() * 0.036;
        if (z + thickness > fillEnd) break;
        const bookDepth = bookDepthMin + rng() * (bookDepthMax - bookDepthMin);
        const bookHeight = Math.min(maxHeight, 0.2 + rng() * 0.11);
        const cloth = this.material.bookCloth[Math.floor(rng() * this.material.bookCloth.length)];
        const book = this.box(
          bookDepth,
          bookHeight,
          thickness - 0.003,
          cloth,
          backX + 0.018 + bookDepth / 2,
          yBottom + bookHeight / 2,
          z + thickness / 2,
          { radius: 0.002 }
        );
        book.rotation.x = rng() > 0.82 ? (rng() - 0.5) * 0.13 : 0;
        if (rng() > 0.64) {
          this.box(
            0.0025,
            0.009,
            (thickness - 0.003) * (0.52 + rng() * 0.24),
            this.material.paper,
            backX + 0.018 + bookDepth + 0.001,
            yBottom + bookHeight * (0.55 + rng() * 0.2),
            z + thickness / 2,
            { radius: 0.0006, rotation: new THREE.Euler(0, 0, 0) }
          );
        }
        z += thickness + rng() * 0.004;
        count++;
      }

      if (compartment === 1 || compartment === 3) {
        const stackX = backX + 0.018 + 0.115;
        const stackY = yBottom + 0.014;
        let stackZ = innerZ1 - 0.14;
        for (let i = 0; i < 3; i++) {
          const thickness = 0.024 + rng() * 0.012;
          const cloth = this.material.bookCloth[Math.floor(rng() * this.material.bookCloth.length)];
          this.box(0.17 - i * 0.012, thickness, 0.23, cloth, stackX, stackY + 0.012 + i * 0.032, stackZ, {
            radius: 0.002,
            rotation: new THREE.Euler(0, (rng() - 0.5) * 0.12, 0),
          });
          stackZ += 0.002;
        }
      }
    }

    // A quiet ceramic object on the top of the open bookcase.
    this.cylinder(0.052, 0.068, 0.14, this.material.ceramic, backX + 0.14, top + 0.07, 3.33, 24);
    this.cylinder(0.025, 0.03, 0.03, this.material.ceramic, backX + 0.14, top + 0.155, 3.33, 20);
  }

  private buildWardrobe(): void {
    const w = ROOM.wardrobe;
    const cx = (w.x0 + w.x1) / 2;
    const cz = (w.z0 + w.z1) / 2;
    const width = w.x1 - w.x0;
    const depth = w.z1 - w.z0;
    const bottom = FLOOR;
    const top = w.topY;

    this.box(width, top - bottom - 0.04, depth - 0.02, this.paintWardrobe, cx, (bottom + top) / 2, cz, {
      radius: 0.01,
    });
    this.box(width + 0.04, 0.06, depth + 0.02, this.paintWardrobe, cx, top - 0.03, cz, {
      radius: 0.008,
    });
    this.box(width - 0.04, 0.08, 0.04, this.paintWardrobe, cx, bottom + 0.04, w.z0 + 0.01);

    const doorWidth = (width - 0.06) / 2;
    for (const side of [-1, 1]) {
      const doorX = cx + side * (doorWidth / 2 + 0.012);
      this.box(doorWidth - 0.005, top - bottom - 0.22, 0.03, this.paintWardrobe, doorX, (top + bottom) / 2 - 0.02, w.z0 - 0.012, {
        radius: 0.004,
      });
      // Fine routed border, not a chunky applied panel.
      const borderY = (top + bottom) / 2 - 0.02;
      this.box(doorWidth - 0.1, 0.012, 0.012, this.paintWhite, doorX, borderY + 0.98, w.z0 - 0.03);
      this.box(doorWidth - 0.1, 0.012, 0.012, this.paintWhite, doorX, borderY - 0.98, w.z0 - 0.03);
      this.box(0.012, 1.96, 0.012, this.paintWhite, doorX - doorWidth / 2 + 0.045, borderY, w.z0 - 0.03);
      this.box(0.012, 1.96, 0.012, this.paintWhite, doorX + doorWidth / 2 - 0.045, borderY, w.z0 - 0.03);
    }

    for (const side of [-1, 1]) {
      const handleX = cx + side * 0.045;
      const bar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.006, 0.006, 0.48, 12),
        this.material.metal
      );
      bar.position.set(handleX, -1.65, w.z0 - 0.055);
      this.addMesh(bar);
      for (const y of [-1.86, -1.44]) {
        const mount = new THREE.Mesh(
          new THREE.CylinderGeometry(0.005, 0.005, 0.045, 8),
          this.material.metal
        );
        mount.rotation.x = Math.PI / 2;
        mount.position.set(handleX, y, w.z0 - 0.035);
        this.addMesh(mount);
      }
    }
  }

  private buildOfficeChair(): void {
    const cx = 0.98;
    const cz = 2.03;
    const baseY = FLOOR + 0.06;

    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2 + 0.2;
      const arm = this.box(0.29, 0.028, 0.045, this.material.blackMetal, cx + Math.cos(angle) * 0.145, baseY, cz + Math.sin(angle) * 0.145, {
        radius: 0.012,
        rotation: new THREE.Euler(0, -angle, 0),
      });
      arm.receiveShadow = true;
      const caster = new THREE.Mesh(
        new THREE.SphereGeometry(0.032, 12, 10),
        this.rubber
      );
      caster.scale.set(1, 0.75, 1);
      caster.position.set(cx + Math.cos(angle) * 0.29, baseY - 0.025, cz + Math.sin(angle) * 0.29);
      this.addMesh(caster);
    }
    this.cylinder(0.026, 0.03, 0.3, this.material.blackMetal, cx, -2.54, cz, 16);
    this.cylinder(0.052, 0.052, 0.035, this.material.blackMetal, cx, -2.36, cz, 16);

    this.box(0.5, 0.075, 0.48, this.material.blackFabric, cx, -2.285, cz, {
      radius: 0.035,
    });
    this.box(0.08, 0.6, 0.46, this.material.blackFabric, cx + 0.24, -1.99, cz, {
      radius: 0.04,
      rotation: new THREE.Euler(0, 0, -0.12),
    });
    this.box(0.05, 0.12, 0.38, this.material.blackFabric, cx + 0.26, -1.75, cz, {
      radius: 0.025,
      rotation: new THREE.Euler(0, 0, -0.12),
    });

    for (const side of [-1, 1]) {
      const z = cz + side * 0.27;
      this.cylinder(0.013, 0.013, 0.16, this.material.blackMetal, cx + 0.01, -2.13, z, 10);
      this.box(0.28, 0.04, 0.07, this.rubber, cx - 0.03, -2.045, z, {
        radius: 0.01,
      });
    }
  }

  private buildLighting(): void {
    // Daylight comes through the real window aperture.
    const sun = new THREE.DirectionalLight('#fff0d2', 1.9);
    sun.position.set(1.0, -0.42, 6.6);
    sun.target.position.set(2.5, -1.65, 1.45);
    sun.castShadow = this.shadows;
    if (this.shadows) {
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.left = -4.5;
      sun.shadow.camera.right = 4.5;
      sun.shadow.camera.top = 3.4;
      sun.shadow.camera.bottom = -3.2;
      sun.shadow.camera.near = 0.1;
      sun.shadow.camera.far = 14;
      sun.shadow.bias = -0.00035;
      sun.shadow.normalBias = 0.022;
      sun.shadow.radius = 2.2;
    }
    this.group.add(sun, sun.target);
    this.sun = sun;

    const windowFill = new THREE.RectAreaLight('#e9f0ff', 2.2, 1.9, 1.52);
    windowFill.position.set(1.53, -1.3, D - 0.05);
    windowFill.lookAt(1.75, -1.15, 1.15);
    this.group.add(windowFill);

    const hemi = new THREE.HemisphereLight('#e8f0ff', '#b7a58d', 0.18);
    this.group.add(hemi);

    // Soft bounce just inside the window, low and warm like a real floor.
    const bounce = new THREE.PointLight('#ffe0ba', 1.0, 4.2, 2);
    bounce.position.set(2.0, -2.3, 3.5);
    this.group.add(bounce);
  }

  setWallColor(hex: string): void {
    this.wallMaterial.color.set(hex);
  }

  setLightDirection(direction: LightDirection): void {
    if (direction === 'right-window') {
      this.sun.position.set(3.3, -0.42, 6.5);
    } else if (direction === 'overhead') {
      this.sun.position.set(2.28, 0.32, 6.2);
    } else {
      this.sun.position.set(1.0, -0.42, 6.6);
    }
  }

  setCeilingPanelActive(active: boolean): void {
    this.trayGroup.visible = !active;
  }

  dispose(): void {
    this.group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
      }
    });
    this.localMaterials.forEach((material) => material.dispose());
  }
}

export function buildRoom(
  assets: RoomAssets,
  options: { shadows: boolean }
): RoomHandle {
  const assembler = new RoomAssembler(assets, options.shadows);
  return {
    group: assembler.group,
    wallMaterial: assembler.wallMaterial,
    sun: assembler.sun,
    setWallColor: (hex) => assembler.setWallColor(hex),
    setLightDirection: (direction) => assembler.setLightDirection(direction),
    setCeilingPanelActive: (active) => assembler.setCeilingPanelActive(active),
    dispose: () => assembler.dispose(),
  };
}
