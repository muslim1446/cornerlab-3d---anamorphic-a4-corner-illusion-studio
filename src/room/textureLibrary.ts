import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const BASE = '/textures';

type SetName = 'wall' | 'ceiling' | 'floor' | 'bedding' | 'leather' | 'linen';

const SETS: Record<SetName, { folder: SetName; prefix: string }> = {
  wall: { folder: 'wall', prefix: 'painted_plaster_wall' },
  ceiling: { folder: 'ceiling', prefix: 'plastered_wall_04' },
  floor: { folder: 'floor', prefix: 'wooden_floor_01' },
  bedding: { folder: 'bedding', prefix: 'jogging_melange' },
  leather: { folder: 'leather', prefix: 'leather_white' },
  linen: { folder: 'linen', prefix: 'rough_linen' },
};

function textureUrl(set: SetName, map: 'diff' | 'arm' | 'nor_gl'): string {
  const spec = SETS[set];
  return `${BASE}/${spec.folder}/${spec.prefix}_${map}_2k.jpg`;
}

function makeCanvasTexture(
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  paint(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The downloaded wall scan is warm beige. We neutralise its albedo while
 * retaining every pore, roller mark and trowel ridge, then let the true paint
 * colour multiply over it. This is exactly how a scanned white plaster would
 * be recoloured in a real-time PBR pipeline.
 */
function neutralisePaint(source: THREE.Texture, lift = 1.16): THREE.CanvasTexture {
  const image = source.image as HTMLImageElement | HTMLCanvasElement;
  const width = image.width;
  const height = image.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, width, height);
  const data = frame.data;

  let mean = 0;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    mean += lum;
  }
  mean /= data.length / 4;
  const gain = Math.min(1.18, 205 / Math.max(1, mean)) * lift;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Keep 6% of the original chroma (camera colour drift), then lift.
    data[i] = Math.max(0, Math.min(255, (lum * 0.94 + r * 0.06) * gain));
    data[i + 1] = Math.max(0, Math.min(255, (lum * 0.94 + g * 0.06) * gain));
    data[i + 2] = Math.max(0, Math.min(255, (lum * 0.94 + b * 0.06) * gain));
  }
  ctx.putImageData(frame, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = source.anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The scanned oak is quite saturated and dark under interior exposure. Real
 * reference floors are a softer honey oak, so keep the grain and pores but
 * pull the chroma back and lift the midtones.
 */
function rebalanceWood(
  source: THREE.Texture,
  chroma = 0.68,
  lift = 1.08
): THREE.CanvasTexture {
  const image = source.image as HTMLImageElement | HTMLCanvasElement;
  const width = image.width;
  const height = image.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, width, height);
  const data = frame.data;

  let mean = 0;
  for (let i = 0; i < data.length; i += 4) {
    mean += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }
  mean /= data.length / 4;
  const gain = Math.min(1.34, 186 / Math.max(1, mean)) * lift;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    data[i] = Math.max(0, Math.min(255, (lum + (r - lum) * chroma) * gain));
    data[i + 1] = Math.max(
      0,
      Math.min(255, (lum + (g - lum) * chroma) * gain)
    );
    data[i + 2] = Math.max(
      0,
      Math.min(255, (lum + (b - lum) * chroma) * gain)
    );
  }
  ctx.putImageData(frame, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = source.anisotropy;
  texture.needsUpdate = true;
  return texture;
}

function makePaperTexture(anisotropy: number): THREE.CanvasTexture {
  return makeCanvasTexture(512, 512, (ctx) => {
    const image = ctx.createImageData(512, 512);
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const i = (y * 512 + x) * 4;
        const fiber =
          Math.sin(x * 0.83 + Math.sin(y * 0.07) * 4) * 2.2 +
          Math.sin(y * 1.31 + Math.cos(x * 0.11) * 3) * 1.4;
        const speck = Math.random() * 4.5;
        const v = Math.max(232, Math.min(255, 247 + fiber + speck));
        image.data[i] = v;
        image.data[i + 1] = v - 1;
        image.data[i + 2] = v - 4;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = '#c8bda9';
    for (let i = 0; i < 170; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.random() * 12 - 6, y + Math.random() * 12 - 6);
      ctx.stroke();
    }
  });
}

function makeGrimeTexture(anisotropy: number): THREE.CanvasTexture {
  const texture = makeCanvasTexture(512, 512, (ctx) => {
    const image = ctx.createImageData(512, 512);
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const i = (y * 512 + x) * 4;
        const n =
          Math.sin(x * 0.07 + Math.sin(y * 0.05) * 2.4) * 4 +
          Math.sin(y * 0.12 + x * 0.03) * 3 +
          Math.random() * 3;
        const v = Math.max(222, Math.min(255, 244 + n));
        image.data[i] = v;
        image.data[i + 1] = v;
        image.data[i + 2] = v;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  texture.anisotropy = anisotropy;
  return texture;
}

function configure(
  texture: THREE.Texture,
  anisotropy: number,
  colorSpace: THREE.ColorSpace | null,
  repeatX = 1,
  repeatY = 1
): THREE.Texture {
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = anisotropy;
  if (colorSpace) texture.colorSpace = colorSpace;
  texture.needsUpdate = true;
  return texture;
}

export interface RoomTextures {
  wallPaint: THREE.Texture;
  ceilingPaint: THREE.Texture;
  wallNormal: THREE.Texture;
  wallRough: THREE.Texture;
  floorDiffuse: THREE.Texture;
  floorNormal: THREE.Texture;
  floorRough: THREE.Texture;
  beddingDiffuse: THREE.Texture;
  beddingNormal: THREE.Texture;
  leatherDiffuse: THREE.Texture;
  leatherNormal: THREE.Texture;
  linenDiffuse: THREE.Texture;
  linenNormal: THREE.Texture;
  paper: THREE.Texture;
  grime: THREE.Texture;
  environment: THREE.Texture;
  background: THREE.Texture;
}

export interface RoomMaterials {
  wall: THREE.MeshPhysicalMaterial;
  ceiling: THREE.MeshPhysicalMaterial;
  floor: THREE.MeshPhysicalMaterial;
  trim: THREE.MeshPhysicalMaterial;
  doorPaint: THREE.MeshPhysicalMaterial;
  bedding: THREE.MeshPhysicalMaterial;
  sheet: THREE.MeshPhysicalMaterial;
  leather: THREE.MeshPhysicalMaterial;
  redFabric: THREE.MeshPhysicalMaterial;
  blackFabric: THREE.MeshPhysicalMaterial;
  blackMetal: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  paper: THREE.MeshStandardMaterial;
  curtain: THREE.MeshPhysicalMaterial;
  bookCloth: THREE.MeshStandardMaterial[];
  bookPages: THREE.MeshStandardMaterial;
  ceramic: THREE.MeshPhysicalMaterial;
  darkPlastic: THREE.MeshStandardMaterial;
  greenFabric: THREE.MeshPhysicalMaterial;
}

export interface RoomAssets {
  textures: RoomTextures;
  materials: RoomMaterials;
  dispose: () => void;
}

function standardCloth(
  map: THREE.Texture,
  color: string,
  roughness = 0.92,
  normalMap?: THREE.Texture
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    map,
    color,
    roughness,
    metalness: 0,
    normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    sheen: 0.65,
    sheenRoughness: 0.9,
    sheenColor: new THREE.Color(color).offsetHSL(0, 0, 0.08),
    envMapIntensity: 0.5,
  });
}

export async function loadRoomAssets(
  renderer: THREE.WebGLRenderer,
  onProgress?: (fraction: number) => void
): Promise<RoomAssets> {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const manager = new THREE.LoadingManager();
  const textureLoader = new THREE.TextureLoader(manager);
  const rgbeLoader = new RGBELoader(manager);

  if (onProgress) {
    manager.onProgress = (_url, loaded, total) => {
      onProgress(Math.min(1, loaded / Math.max(1, total)));
    };
  }

  const loadTexture = (set: SetName, map: 'diff' | 'arm' | 'nor_gl') =>
    textureLoader.loadAsync(textureUrl(set, map));

  const [
    wallDiffuse,
    wallArm,
    wallNormalRaw,
    ceilingDiffuse,
    ceilingNormalRaw,
    floorDiffuse,
    floorArm,
    floorNormalRaw,
    beddingDiffuse,
    beddingNormalRaw,
    leatherDiffuse,
    leatherNormalRaw,
    linenDiffuse,
    linenNormalRaw,
    studioHdr,
    parkHdr,
  ] = await Promise.all([
    loadTexture('wall', 'diff'),
    loadTexture('wall', 'arm'),
    loadTexture('wall', 'nor_gl'),
    loadTexture('ceiling', 'diff'),
    loadTexture('ceiling', 'nor_gl'),
    loadTexture('floor', 'diff'),
    loadTexture('floor', 'arm'),
    loadTexture('floor', 'nor_gl'),
    loadTexture('bedding', 'diff'),
    loadTexture('bedding', 'nor_gl'),
    loadTexture('leather', 'diff'),
    loadTexture('leather', 'nor_gl'),
    loadTexture('linen', 'diff'),
    loadTexture('linen', 'nor_gl'),
    rgbeLoader.loadAsync(`${BASE}/hdri/studio_small_08_1k.hdr`),
    rgbeLoader.loadAsync(`${BASE}/hdri/autumn_park_2k.hdr`),
  ]);

  const wallPaint = neutralisePaint(wallDiffuse, 1.12);
  wallPaint.anisotropy = anisotropy;
  wallPaint.needsUpdate = true;

  const ceilingPaint = neutralisePaint(ceilingDiffuse, 1.17);
  ceilingPaint.colorSpace = THREE.SRGBColorSpace;
  ceilingPaint.wrapS = THREE.RepeatWrapping;
  ceilingPaint.wrapT = THREE.RepeatWrapping;
  ceilingPaint.anisotropy = anisotropy;
  ceilingPaint.needsUpdate = true;

  const wallNormal = configure(wallNormalRaw, anisotropy, null);
  const wallRough = configure(wallArm, anisotropy, null);
  const floorNormal = configure(floorNormalRaw, anisotropy, null);
  const floorRough = configure(floorArm, anisotropy, null);
  const floorMap = configure(
    rebalanceWood(floorDiffuse),
    anisotropy,
    THREE.SRGBColorSpace
  );

  // The CC0 fabric scans are neutral grey. Lift them to the warm whites of the
  // reference bedding while keeping every woven thread and slub intact.
  const beddingMap = configure(
    neutralisePaint(beddingDiffuse, 1.52),
    anisotropy,
    THREE.SRGBColorSpace,
    2.4,
    2.4
  );
  const beddingNormal = configure(beddingNormalRaw, anisotropy, null, 2.4, 2.4);
  const leatherMap = configure(
    neutralisePaint(leatherDiffuse, 1.62),
    anisotropy,
    THREE.SRGBColorSpace,
    2.2,
    2.2
  );
  const leatherNormal = configure(leatherNormalRaw, anisotropy, null, 2.2, 2.2);
  const linenMap = configure(
    neutralisePaint(linenDiffuse, 1.36),
    anisotropy,
    THREE.SRGBColorSpace,
    2.6,
    2.6
  );
  const linenNormal = configure(linenNormalRaw, anisotropy, null, 2.6, 2.6);

  const paper = makePaperTexture(anisotropy);
  paper.repeat.set(4, 4);
  const grime = makeGrimeTexture(anisotropy);
  grime.repeat.set(2, 2);

  studioHdr.mapping = THREE.EquirectangularReflectionMapping;
  parkHdr.mapping = THREE.EquirectangularReflectionMapping;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromEquirectangular(studioHdr);
  pmrem.dispose();

  const wall = new THREE.MeshPhysicalMaterial({
    map: wallPaint,
    color: new THREE.Color('#8fc3d4'),
    roughness: 1,
    roughnessMap: wallRough,
    metalness: 0,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.24, 0.24),
    clearcoat: 0.06,
    clearcoatRoughness: 0.72,
    envMapIntensity: 0.52,
  });

  const ceiling = new THREE.MeshPhysicalMaterial({
    map: ceilingPaint,
    color: new THREE.Color('#f5f4ef'),
    roughness: 0.94,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.1, 0.1),
    metalness: 0,
    envMapIntensity: 0.38,
  });

  const floor = new THREE.MeshPhysicalMaterial({
    map: floorMap,
    roughness: 1,
    roughnessMap: floorRough,
    normalMap: floorNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    metalness: 0,
    clearcoat: 0.12,
    clearcoatRoughness: 0.62,
    envMapIntensity: 0.65,
  });

  const trim = new THREE.MeshPhysicalMaterial({
    map: ceilingPaint,
    color: new THREE.Color('#f5f2ea'),
    roughness: 0.28,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.025, 0.025),
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.5,
    envMapIntensity: 0.7,
  });

  const doorPaint = trim.clone();
  doorPaint.color.set('#f7f4ed');
  doorPaint.roughness = 0.3;

  const bedding = standardCloth(
    beddingMap,
    '#e9e2d5',
    0.98,
    beddingNormal
  );
  bedding.normalScale.set(0.52, 0.52);
  bedding.sheen = 0.85;
  bedding.sheenRoughness = 0.78;
  bedding.envMapIntensity = 0.35;

  const sheet = bedding.clone();
  sheet.color.set('#eee8dc');

  const leather = new THREE.MeshPhysicalMaterial({
    map: leatherMap,
    color: new THREE.Color('#f1ece1'),
    roughness: 0.46,
    metalness: 0,
    normalMap: leatherNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    clearcoat: 0.1,
    clearcoatRoughness: 0.6,
    envMapIntensity: 0.55,
  });

  const redFabric = standardCloth(beddingMap, '#a7362e', 0.95, beddingNormal);
  redFabric.sheenColor.set('#c66255');

  const blackFabric = standardCloth(beddingMap, '#16181a', 0.98, beddingNormal);
  blackFabric.sheen = 0.15;
  blackFabric.envMapIntensity = 0.24;

  const greenFabric = standardCloth(linenMap, '#2e4b42', 0.94, linenNormal);
  greenFabric.sheenColor.set('#557c6d');

  const blackMetal = new THREE.MeshStandardMaterial({
    color: '#151718',
    roughness: 0.3,
    metalness: 0.82,
    envMapIntensity: 0.8,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: '#9fa4a4',
    roughness: 0.28,
    metalness: 0.92,
    envMapIntensity: 1.0,
  });
  const brass = new THREE.MeshStandardMaterial({
    color: '#b39a6b',
    roughness: 0.33,
    metalness: 0.9,
    envMapIntensity: 0.9,
  });

  const glass = new THREE.MeshPhysicalMaterial({
    color: '#eef6f7',
    roughness: 0.03,
    metalness: 0,
    transparent: true,
    opacity: 0.12,
    side: THREE.DoubleSide,
    envMapIntensity: 1.4,
    depthWrite: false,
  });

  const paperMat = new THREE.MeshStandardMaterial({
    map: paper,
    color: '#ffffff',
    roughness: 0.84,
    metalness: 0,
  });

  const curtain = new THREE.MeshPhysicalMaterial({
    map: beddingMap,
    color: '#fbf8f1',
    roughness: 0.9,
    metalness: 0,
    normalMap: beddingNormal,
    normalScale: new THREE.Vector2(0.2, 0.2),
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
    depthWrite: false,
    sheen: 1,
    sheenRoughness: 0.8,
    sheenColor: new THREE.Color('#fffaf0'),
    envMapIntensity: 0.35,
  });

  const bookPalette = [
    '#6f2f2a',
    '#2f4858',
    '#4f5d3a',
    '#9a7b4f',
    '#d4c9b5',
    '#3e3a37',
    '#7c4b35',
    '#5d6e74',
    '#aa8b43',
    '#8f3f37',
    '#344b43',
  ];
  const bookCloth = bookPalette.map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0 })
  );

  const bookPages = new THREE.MeshStandardMaterial({
    map: paper,
    color: '#f5eedc',
    roughness: 0.9,
    metalness: 0,
  });

  const ceramic = new THREE.MeshPhysicalMaterial({
    color: '#ded8cb',
    roughness: 0.22,
    metalness: 0,
    clearcoat: 0.5,
    clearcoatRoughness: 0.24,
    envMapIntensity: 0.9,
  });

  const darkPlastic = new THREE.MeshStandardMaterial({
    color: '#232628',
    roughness: 0.48,
    metalness: 0.1,
  });

  const materials: RoomMaterials = {
    wall,
    ceiling,
    floor,
    trim,
    doorPaint,
    bedding,
    sheet,
    leather,
    redFabric,
    blackFabric,
    blackMetal,
    metal,
    brass,
    glass,
    paper: paperMat,
    curtain,
    bookCloth,
    bookPages,
    ceramic,
    darkPlastic,
    greenFabric,
  };

  const allTextures: THREE.Texture[] = [
    wallDiffuse,
    wallArm,
    wallNormalRaw,
    ceilingDiffuse,
    ceilingNormalRaw,
    floorDiffuse,
    floorArm,
    floorNormalRaw,
    beddingDiffuse,
    beddingNormalRaw,
    leatherDiffuse,
    leatherNormalRaw,
    linenDiffuse,
    linenNormalRaw,
    wallPaint,
    ceilingPaint,
    floorMap,
    beddingMap,
    leatherMap,
    linenMap,
    paper,
    grime,
    studioHdr,
    parkHdr,
    envTarget.texture,
  ];

  return {
    textures: {
      wallPaint,
      ceilingPaint,
      wallNormal,
      wallRough,
      floorDiffuse: floorMap,
      floorNormal,
      floorRough,
      beddingDiffuse: beddingMap,
      beddingNormal,
      leatherDiffuse: leatherMap,
      leatherNormal,
      linenDiffuse: linenMap,
      linenNormal,
      paper,
      grime,
      environment: envTarget.texture,
      background: parkHdr,
    },
    materials,
    dispose: () => {
      allTextures.forEach((texture) => texture.dispose());
      Object.values(materials).forEach((value) => {
        if (Array.isArray(value)) {
          value.forEach((material) => material.dispose());
        } else if ((value as THREE.Material).isMaterial) {
          (value as THREE.Material).dispose();
        }
      });
    },
  };
}
