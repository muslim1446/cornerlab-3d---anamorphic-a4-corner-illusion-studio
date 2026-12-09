import type {
  PanelBoundsMm,
  PrinterMode,
  RoomConfig,
  SurfaceId,
  WallColor,
} from './types';
import {
  intersectMerdekaTower,
  MERDEKA_ASPECT,
  shadeMerdekaHit,
} from './merdekaTower';
import {
  buildVoxelVolume,
  getLightVector,
  intersectVoxelVolume,
  shadeVoxelHit,
  type VoxelVolume,
} from './voxelScene';

export interface VirtualCubeSpec {
  centerX: number;
  centerY: number;
  centerZ: number;
  halfSize: number;
  halfWidth: number;
  halfHeight: number;
  requestedHalfSize: number;
  opticalScaleClamped: boolean;
  eyeX: number;
  eyeY: number;
  eyeZ: number;
}

export interface RenderedPanelBuffer {
  surface: SurfaceId;
  widthPx: number;
  heightPx: number;
  /** RGBA image data (white background outside silhouette, alpha=0 outside cutout) */
  rgba: Uint8ClampedArray;
  /** Binary mask 1 = part of cut-out illusion silhouette, 0 = outside cut line */
  mask: Uint8Array;
  /** Mean ink coverage [0..1] inside printed area */
  inkCoverage: number;
}

export function getEyePositionCm(config: RoomConfig): [number, number, number] {
  const azDeg = Math.max(15, Math.min(75, config.eyeAzimuthDeg ?? 45));
  const rad = (azDeg * Math.PI) / 180;
  return [
    config.eyeDistanceCm * Math.cos(rad),
    -config.eyeHeightBelowCornerCm,
    config.eyeDistanceCm * Math.sin(rad),
  ];
}

function getEffectiveProjectionEyeCm(config: RoomConfig): [number, number, number] {
  const [ex, ey, ez] = getEyePositionCm(config);
  if (
    config.projectionMode === 'reverspective-wide' &&
    (config.ceilingType === 'walls-only-plaster' ||
      config.illusionModel === 'merdeka-tower')
  ) {
    // Wide-tolerance projection relaxes foreshortening while preserving realistic 3D proportions
    const azDeg = Math.max(15, Math.min(75, config.eyeAzimuthDeg ?? 45));
    const rad = (azDeg * Math.PI) / 180;
    const wideDist = Math.max(260, config.eyeDistanceCm * 1.32);
    const wideY =
      config.illusionModel === 'merdeka-tower'
        ? Math.min(ey, -(config.corniceDropCm + 85))
        : Math.min(ey, -(config.corniceDropCm + config.cubeSizeCm * 1.35));
    return [wideDist * Math.cos(rad), wideY, wideDist * Math.sin(rad)];
  }
  return [ex, ey, ez];
}

export function getVirtualCubeSpec(config: RoomConfig): VirtualCubeSpec {
  const [eyeX, eyeY, eyeZ] = getEffectiveProjectionEyeCm(config);
  const minEyeHoriz = Math.max(20, Math.min(eyeX, eyeZ));

  if (config.illusionModel === 'merdeka-tower') {
    const requestedHeightCm = 115 + Math.max(0, config.cubeSizeCm - 30) * 1.9;
    const requestedHalfHeight = Math.max(45, requestedHeightCm * 0.5);
    const requestedHalfWidth = requestedHalfHeight / MERDEKA_ASPECT;

    const floatGap = Math.min(7, Math.max(2.5, minEyeHoriz * 0.065));
    const maxSafeFront = minEyeHoriz * 0.62;
    const maxSafeHalfW = Math.max(6, (maxSafeFront - floatGap) * 0.5);

    let halfWidth = Math.min(requestedHalfWidth, maxSafeHalfW);
    let halfHeight = halfWidth * MERDEKA_ASPECT;
    let centerX = halfWidth + floatGap;
    let centerZ = halfWidth + floatGap;

    if (config.ceilingType === 'walls-only-plaster') {
      const maxAllowedWallY = -(config.corniceDropCm + 4);
      const minWallFloorY = -232;

      const computeVerticalFit = (hw: number) => {
        const cx = hw + floatGap;
        const cz = hw + floatGap;
        const fx = cx + hw;
        const fz = cz + hw;
        const tMax = Math.max(
          eyeX / Math.max(8, eyeX - fx),
          eyeZ / Math.max(8, eyeZ - fz)
        );
        const yTop =
          eyeY < maxAllowedWallY
            ? eyeY + (maxAllowedWallY - eyeY) / tMax
            : maxAllowedWallY - 2;
        const minBot =
          eyeY > minWallFloorY
            ? eyeY + (minWallFloorY - eyeY) / Math.max(0.5, tMax)
            : minWallFloorY + 2;
        return { cx, cz, tMax, yTop, minBot };
      };

      let fit = computeVerticalFit(halfWidth);
      const availHalfH = Math.max(24, (fit.yTop - fit.minBot) * 0.5);
      if (availHalfH < halfHeight) {
        halfHeight = availHalfH;
        halfWidth = halfHeight / MERDEKA_ASPECT;
        fit = computeVerticalFit(halfWidth);
        const availHalfH2 = Math.max(24, (fit.yTop - fit.minBot) * 0.5);
        if (availHalfH2 > halfHeight && availHalfH2 <= requestedHalfHeight) {
          halfHeight = availHalfH2;
          halfWidth = halfHeight / MERDEKA_ASPECT;
          fit = computeVerticalFit(halfWidth);
        }
        centerX = fit.cx;
        centerZ = fit.cz;
      }

      const centerY = fit.yTop - halfHeight;
      return {
        centerX,
        centerY,
        centerZ,
        halfSize: halfWidth,
        halfWidth,
        halfHeight,
        requestedHalfSize: requestedHalfHeight,
        opticalScaleClamped: halfHeight < requestedHalfHeight - 0.5,
        eyeX,
        eyeY,
        eyeZ,
      };
    }

    // Ceiling-enabled modes: spire rises cleanly toward ceiling corner while base clears skirting
    const topOffset =
      config.ceilingType === 'flat-slab-combined'
        ? 3
        : Math.max(3, config.corniceDropCm * 0.3 + 2);
    const frontX = centerX + halfWidth;
    const frontZ = centerZ + halfWidth;
    const tMax = Math.max(
      eyeX / Math.max(8, eyeX - frontX),
      eyeZ / Math.max(8, eyeZ - frontZ)
    );
    const minWallFloorY = -234;
    if (eyeY > minWallFloorY && tMax > 0.5) {
      const minBot = eyeY + (minWallFloorY - eyeY) / tMax;
      const maxCeilHalfH = Math.max(28, (-topOffset - minBot) * 0.5);
      if (maxCeilHalfH < halfHeight) {
        halfHeight = maxCeilHalfH;
        halfWidth = halfHeight / MERDEKA_ASPECT;
        centerX = halfWidth + floatGap;
        centerZ = halfWidth + floatGap;
      }
    }

    const centerY = -(halfHeight + topOffset);
    return {
      centerX,
      centerY,
      centerZ,
      halfSize: halfWidth,
      halfWidth,
      halfHeight,
      requestedHalfSize: requestedHalfHeight,
      opticalScaleClamped: halfHeight < requestedHalfHeight - 0.5,
      eyeX,
      eyeY,
      eyeZ,
    };
  }

  const requestedHalfSize = Math.max(10, config.cubeSizeCm * 0.5);

  // Geometric Invariant 1: Keep frontmost cube vertex safely clear of viewer's eye across ALL distances & azimuths
  const floatGap = Math.min(8, Math.max(3, minEyeHoriz * 0.08));
  const maxSafeFront = minEyeHoriz * 0.62;
  const maxSafeHalf = Math.max(8, (maxSafeFront - floatGap) * 0.5);
  let halfSize = Math.min(requestedHalfSize, maxSafeHalf);

  let centerX = halfSize + floatGap;
  let centerZ = halfSize + floatGap;

  if (config.ceilingType === 'walls-only-plaster') {
    const frontX = centerX + halfSize;
    const frontZ = centerZ + halfSize;
    const tL = eyeX / Math.max(8, eyeX - frontX);
    const tR = eyeZ / Math.max(8, eyeZ - frontZ);
    const tFrontMax = Math.max(tL, tR);
    const maxAllowedWallY = -(config.corniceDropCm + 5);

    let yTop =
      eyeY < maxAllowedWallY
        ? eyeY + (maxAllowedWallY - eyeY) / tFrontMax
        : maxAllowedWallY - 2;

    // Geometric Invariant 2: Keep projected underside comfortably above floor skirting (-232 cm)
    const minWallFloorY = -232;
    const projectedBotY = eyeY + tFrontMax * (yTop - 2 * halfSize - eyeY);
    if (projectedBotY < minWallFloorY && tFrontMax > 0.5) {
      const minAllowedCubeBot = eyeY + (minWallFloorY - eyeY) / tFrontMax;
      const maxVerticalHalf = Math.max(8, (yTop - minAllowedCubeBot) * 0.5);
      if (maxVerticalHalf < halfSize) {
        halfSize = maxVerticalHalf;
        centerX = halfSize + floatGap;
        centerZ = halfSize + floatGap;
        const newFrontX = centerX + halfSize;
        const newFrontZ = centerZ + halfSize;
        const newTMax = Math.max(
          eyeX / Math.max(8, eyeX - newFrontX),
          eyeZ / Math.max(8, eyeZ - newFrontZ)
        );
        yTop =
          eyeY < maxAllowedWallY
            ? eyeY + (maxAllowedWallY - eyeY) / newTMax
            : maxAllowedWallY - 2;
      }
    }

    const centerY = yTop - halfSize;
    return {
      centerX,
      centerY,
      centerZ,
      halfSize,
      halfWidth: halfSize,
      halfHeight: halfSize,
      requestedHalfSize,
      opticalScaleClamped: halfSize < requestedHalfSize - 0.15,
      eyeX,
      eyeY,
      eyeZ,
    };
  }

  // Ceiling-enabled modes: position cube near ceiling corner while respecting floor & eye clearance
  const topOffset =
    config.ceilingType === 'flat-slab-combined'
      ? 4
      : Math.max(4, config.corniceDropCm * 0.35 + 3);
  const centerY = -(halfSize + topOffset);

  return {
    centerX,
    centerY,
    centerZ,
    halfSize,
    halfWidth: halfSize,
    halfHeight: halfSize,
    requestedHalfSize,
    opticalScaleClamped: halfSize < requestedHalfSize - 0.15,
    eyeX,
    eyeY,
    eyeZ,
  };
}

/**
 * Computes exact physical panel bounding boxes in millimeters on Left Wall, Right Wall, and Ceiling.
 */
export function computePanelBoundsMm(config: RoomConfig): Record<SurfaceId, PanelBoundsMm> {
  if (
    config.projectionMode === 'reverspective-wide' &&
    config.ceilingType !== 'walls-only-plaster' &&
    config.illusionModel !== 'merdeka-tower'
  ) {
    const sMm = Math.min(800, Math.max(240, config.cubeSizeCm * 10));
    const dropMm =
      config.ceilingType === 'stepped-lbox-detached'
        ? (config.corniceDropCm + 1) * 10
        : 0;
    const ceilingGapMm =
      config.ceilingType === 'flat-slab-combined'
        ? 0
        : config.ceilingType === 'smooth-plaster-detached'
          ? 25
          : Math.max(30, config.corniceDepthCm * 10);

    return {
      left: {
        surface: 'left',
        enabled: true,
        widthMm: sMm,
        heightMm: sMm,
        offsetXMm: 0,
        offsetYMm: dropMm,
      },
      right: {
        surface: 'right',
        enabled: true,
        widthMm: sMm,
        heightMm: sMm,
        offsetXMm: 0,
        offsetYMm: dropMm,
      },
      ceiling: {
        surface: 'ceiling',
        enabled: true,
        widthMm: sMm,
        heightMm: sMm,
        offsetXMm: ceilingGapMm,
        offsetYMm: ceilingGapMm,
      },
    };
  }

  // Ray-Projected Bounding Box: densely sample all 6 faces of the virtual cube
  // and accumulate bounds ONLY on the surface each ray hits FIRST (prevents ceiling/wall cross-bleed).
  const spec = getVirtualCubeSpec(config);
  const ceilingEnabled = config.ceilingType !== 'walls-only-plaster';
  const dropCm =
    config.ceilingType === 'walls-only-plaster' ||
    config.ceilingType === 'stepped-lbox-detached'
      ? config.corniceDropCm
      : 0;
  const ceilingGapCm =
    config.ceilingType === 'flat-slab-combined'
      ? 0
      : config.ceilingType === 'smooth-plaster-detached'
        ? 2.5
        : config.corniceDepthCm;

  let leftMaxZ = 0;
  let leftMinY = Infinity;
  let leftMaxY = -Infinity;
  let leftHasHits = false;

  let rightMaxX = 0;
  let rightMinY = Infinity;
  let rightMaxY = -Infinity;
  let rightHasHits = false;

  let ceilMaxX = 0;
  let ceilMaxZ = 0;
  let hasCeilingHits = false;

  const sampleGridU = config.illusionModel === 'merdeka-tower' ? 8 : 5;
  const sampleGridV = config.illusionModel === 'merdeka-tower' ? 16 : 5;
  const sampleFace = (mapper: (u: number, v: number) => [number, number, number]) => {
    for (let i = 0; i <= sampleGridU; i++) {
      const u = -1 + (2 * i) / sampleGridU;
      for (let j = 0; j <= sampleGridV; j++) {
        const v = -1 + (2 * j) / sampleGridV;
        const [px, py, pz] = mapper(u, v);
        const dx = px - spec.eyeX;
        const dy = py - spec.eyeY;
        const dz = pz - spec.eyeZ;

        const tL = dx < -1e-4 ? -spec.eyeX / dx : Infinity;
        const tR = dz < -1e-4 ? -spec.eyeZ / dz : Infinity;
        const tC = ceilingEnabled && dy > 1e-4 ? -spec.eyeY / dy : Infinity;

        const tHit = Math.min(tL, tR, tC);
        if (!Number.isFinite(tHit)) continue;

        if (tC <= Math.min(tL, tR) + 1e-4) {
          const hx = spec.eyeX + tC * dx;
          const hz = spec.eyeZ + tC * dz;
          if (hx >= 0 && hz >= 0) {
            hasCeilingHits = true;
            ceilMaxX = Math.max(ceilMaxX, hx);
            ceilMaxZ = Math.max(ceilMaxZ, hz);
          }
        }
        if (tL <= Math.min(tR, tC) + 1e-4) {
          const hz = Math.max(0, spec.eyeZ + tL * dz);
          const hy = Math.min(-dropCm, spec.eyeY + tL * dy);
          leftHasHits = true;
          leftMaxZ = Math.max(leftMaxZ, hz);
          leftMinY = Math.min(leftMinY, hy);
          leftMaxY = Math.max(leftMaxY, hy);
        }
        if (tR <= Math.min(tL, tC) + 1e-4) {
          const hx = Math.max(0, spec.eyeX + tR * dx);
          const hy = Math.min(-dropCm, spec.eyeY + tR * dy);
          rightHasHits = true;
          rightMaxX = Math.max(rightMaxX, hx);
          rightMinY = Math.min(rightMinY, hy);
          rightMaxY = Math.max(rightMaxY, hy);
        }
      }
    }
  };

  const hw = spec.halfWidth;
  const hh = spec.halfHeight;
  sampleFace((u, v) => [spec.centerX + hw, spec.centerY + v * hh, spec.centerZ + u * hw]);
  sampleFace((u, v) => [spec.centerX - hw, spec.centerY + v * hh, spec.centerZ + u * hw]);
  sampleFace((u, v) => [spec.centerX + u * hw, spec.centerY + hh, spec.centerZ + v * hw]);
  sampleFace((u, v) => [spec.centerX + u * hw, spec.centerY - hh, spec.centerZ + v * hw]);
  sampleFace((u, v) => [spec.centerX + u * hw, spec.centerY + v * hh, spec.centerZ + hw]);
  sampleFace((u, v) => [spec.centerX + u * hw, spec.centerY + v * hh, spec.centerZ - hw]);

  const padMm = 8;
  const maxRoomSpanMm = 2350;

  const leftTopY = leftHasHits ? leftMaxY : -dropCm - 10;
  const leftBotY = leftHasHits ? leftMinY : leftTopY - config.cubeSizeCm;
  const leftOffsetYMm = Math.max(dropCm * 10, Math.floor(-leftTopY * 10 - padMm));
  const leftHeightMm = Math.min(
    maxRoomSpanMm,
    Math.max(180, Math.ceil(-leftBotY * 10 - leftOffsetYMm + padMm))
  );
  const leftWidthMm = Math.min(
    maxRoomSpanMm,
    Math.max(180, Math.ceil(leftMaxZ * 10 + padMm))
  );

  const rightTopY = rightHasHits ? rightMaxY : -dropCm - 10;
  const rightBotY = rightHasHits ? rightMinY : rightTopY - config.cubeSizeCm;
  const rightOffsetYMm = Math.max(dropCm * 10, Math.floor(-rightTopY * 10 - padMm));
  const rightHeightMm = Math.min(
    maxRoomSpanMm,
    Math.max(180, Math.ceil(-rightBotY * 10 - rightOffsetYMm + padMm))
  );
  const rightWidthMm = Math.min(
    maxRoomSpanMm,
    Math.max(180, Math.ceil(rightMaxX * 10 + padMm))
  );

  const ceilStartMm = ceilingGapCm * 10;
  const rawCeilW = Math.ceil(ceilMaxX * 10 - ceilStartMm + padMm);
  const rawCeilH = Math.ceil(ceilMaxZ * 10 - ceilStartMm + padMm);
  const ceilValid = ceilingEnabled && hasCeilingHits && rawCeilW > 20 && rawCeilH > 20;

  return {
    left: {
      surface: 'left',
      enabled: leftHasHits,
      widthMm: leftWidthMm,
      heightMm: leftHeightMm,
      offsetXMm: 0,
      offsetYMm: leftOffsetYMm,
    },
    right: {
      surface: 'right',
      enabled: rightHasHits,
      widthMm: rightWidthMm,
      heightMm: rightHeightMm,
      offsetXMm: 0,
      offsetYMm: rightOffsetYMm,
    },
    ceiling: {
      surface: 'ceiling',
      enabled: ceilValid,
      widthMm: ceilValid ? Math.min(maxRoomSpanMm, Math.max(160, rawCeilW)) : 0,
      heightMm: ceilValid ? Math.min(maxRoomSpanMm, Math.max(160, rawCeilH)) : 0,
      offsetXMm: ceilStartMm,
      offsetYMm: ceilStartMm,
    },
  };
}

const BAYER_4X4 = [
  0 / 16, 8 / 16, 2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16, 6 / 16,
  3 / 16, 11 / 16, 1 / 16, 9 / 16,
  15 / 16, 7 / 16, 13 / 16, 5 / 16,
];

const WALL_HIGHLIGHT_CAP: Record<WallColor, number> = {
  'sky-blue': 220,
  white: 228,
  'warm-cream': 222,
  'sage-beige': 218,
  'light-gray': 214,
};

/**
 * Converts physical surface luminance [0.16..0.90] to dot-gain compensated 8-bit grayscale.
 * Prevents shadow-crush mud and calibrates highlights to the room's wall paint LRV.
 */
export function applyPrinterToneMap(
  luminance: number,
  px: number,
  py: number,
  xMm: number,
  yMm: number,
  mode: PrinterMode,
  wallColor: WallColor = 'white'
): number {
  const norm = Math.max(0, Math.min(1, (luminance - 0.16) / (0.9 - 0.16)));
  const maxHighlight = WALL_HIGHLIGHT_CAP[wallColor] ?? 226;

  if (mode === 'bw-laser-grayscale') {
    // Budget toner spreads ~22% into shadows: floor at 74/255 prints at ~30/255 physical reflectance
    const dotGainCompensated = Math.pow(norm, 0.72);
    return Math.round(74 + dotGainCompensated * (maxHighlight - 74));
  }

  if (mode === 'bw-inkjet-plain') {
    // Plain 80gsm copy paper absorbs dye ink heavily: floor at 78/255 prevents wet curl & black mud
    const dotGainCompensated = Math.pow(norm, 0.68);
    return Math.round(78 + dotGainCompensated * (maxHighlight - 78));
  }

  if (mode === 'bw-high-contrast') {
    // Calibrated 4x4 ordered Bayer halftone + 5-level stepped ramp for basic 1-bit B&W drivers
    const cellX = Math.floor(xMm / 0.85) & 3;
    const cellY = Math.floor(yMm / 0.85) & 3;
    const threshold = BAYER_4X4[cellY * 4 + cellX];
    const level = Math.pow(norm, 0.74);
    const quantized = Math.floor(level * 4 + threshold) / 4;
    return Math.round(74 + Math.max(0, Math.min(1, quantized)) * (maxHighlight - 74));
  }

  // 'bw-crosshatch': DPI-invariant 1.8mm physical architectural pen hatching + continuous tonal wash
  const pitchMm = 1.8;
  const d1 = Math.abs((((xMm + yMm) % pitchMm) + pitchMm) % pitchMm - pitchMm * 0.5);
  const d2 = Math.abs((((xMm - yMm + 1000) % pitchMm) + pitchMm) % pitchMm - pitchMm * 0.5);
  const paperWash = Math.round(132 + Math.pow(norm, 0.72) * (maxHighlight - 132));
  const inkTone = Math.round(74 + norm * 42);

  if (norm < 0.14) {
    return d1 < 0.34 || d2 < 0.34 ? inkTone : paperWash;
  }
  if (norm < 0.48) {
    return d1 < 0.25 ? inkTone : paperWash;
  }
  if (norm < 0.8) {
    const dash = (((xMm - yMm + 1000) % 3.6) + 3.6) % 3.6 < 2.2;
    return d1 < 0.21 && dash ? inkTone : paperWash;
  }
  return paperWash;
}

/**
 * Renders an exact wall/ceiling surface panel buffer at the requested pixel resolution.
 */
export function renderSurfacePanel(
  config: RoomConfig,
  surface: SurfaceId,
  panels: Record<SurfaceId, PanelBoundsMm>,
  pixelsPerCm: number,
  sharedVolume?: VoxelVolume
): RenderedPanelBuffer {
  const panel = panels[surface];
  const widthPx = Math.max(32, Math.round((panel.widthMm / 10) * pixelsPerCm));
  const heightPx = Math.max(32, Math.round((panel.heightMm / 10) * pixelsPerCm));
  const rgba = new Uint8ClampedArray(widthPx * heightPx * 4);
  const mask = new Uint8Array(widthPx * heightPx);

  if (!panel.enabled || panel.widthMm <= 0 || panel.heightMm <= 0) {
    return { surface, widthPx, heightPx, rgba, mask, inkCoverage: 0 };
  }

  const isMerdeka = config.illusionModel === 'merdeka-tower';
  const vol = isMerdeka
    ? null
    : sharedVolume ?? buildVoxelVolume(config.illusionModel, config.mazeDensity, config.mazeSeed);
  const lightDir = getLightVector(config.lightDirection);
  const spec = getVirtualCubeSpec(config);

  let inkSum = 0;
  let inkPixels = 0;

  const wCm = panel.widthMm / 10;
  const hCm = panel.heightMm / 10;
  const offXCm = panel.offsetXMm / 10;
  const offYCm = panel.offsetYMm / 10;

  const use3PlaneReverspective =
    !isMerdeka &&
    config.projectionMode === 'reverspective-wide' &&
    config.ceilingType !== 'walls-only-plaster';

  const sampleRay = (uNorm: number, vNorm: number): { hitValid: boolean; lum: number } => {
    if (!use3PlaneReverspective) {
      let wx = 0;
      let wy = 0;
      let wz = 0;

      if (surface === 'left') {
        wx = 0;
        wz = (1 - uNorm) * wCm;
        wy = -(offYCm + vNorm * hCm);
      } else if (surface === 'right') {
        wx = uNorm * wCm;
        wz = 0;
        wy = -(offYCm + vNorm * hCm);
      } else {
        wx = offXCm + uNorm * wCm;
        wz = offYCm + vNorm * hCm;
        wy = 0;
      }

      const rdx = wx - spec.eyeX;
      const rdy = wy - spec.eyeY;
      const rdz = wz - spec.eyeZ;
      const rLen = Math.hypot(rdx, rdy, rdz);
      const ux = rdx / rLen;
      const uy = rdy / rLen;
      const uz = rdz / rLen;

      if (isMerdeka) {
        const ox = (spec.eyeX - spec.centerX) / spec.halfWidth;
        const oy = (spec.eyeY - spec.centerY) / spec.halfWidth;
        const oz = (spec.eyeZ - spec.centerZ) / spec.halfWidth;
        const hit = intersectMerdekaTower(ox, oy, oz, ux, uy, uz);
        if (hit.hit) {
          const hitWorldDist = hit.t * spec.halfWidth;
          if (hitWorldDist <= rLen + 0.5) {
            return {
              hitValid: true,
              lum: shadeMerdekaHit(hit, lightDir, config.mazeDensity, config.mazeSeed),
            };
          }
        }
        return { hitValid: false, lum: 1.0 };
      }

      const ox = (spec.eyeX - spec.centerX) / spec.halfSize;
      const oy = (spec.eyeY - spec.centerY) / spec.halfSize;
      const oz = (spec.eyeZ - spec.centerZ) / spec.halfSize;

      const hit = intersectVoxelVolume(vol!, ox, oy, oz, ux, uy, uz);
      if (hit.hit) {
        const hitWorldDist = hit.t * spec.halfSize;
        if (hitWorldDist <= rLen + 0.5) {
          return { hitValid: true, lum: shadeVoxelHit(vol!, hit, lightDir) };
        }
      }
      return { hitValid: false, lum: 1.0 };
    }

    // 3-Plane Reverse-Perspective Corner Cube with exact shared trihedral seam at (+1, +1, +1)
    let ox = 0;
    let oy = 0;
    let oz = 0;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    const persp = 0.14;

    if (surface === 'left') {
      const dCorner = 1 - uNorm;
      const vx = (1 - 2 * dCorner) * 0.996;
      const vy = (1 - 2 * vNorm) * 0.996;
      ox = vx;
      oy = vy;
      oz = 1.05;
      dx = -vx * persp;
      dy = -vy * persp;
      dz = -1.0;
    } else if (surface === 'right') {
      const dCorner = uNorm;
      const vz = (1 - 2 * dCorner) * 0.996;
      const vy = (1 - 2 * vNorm) * 0.996;
      ox = 1.05;
      oy = vy;
      oz = vz;
      dx = -1.0;
      dy = -vy * persp;
      dz = -vz * persp;
    } else {
      const vz = (1 - 2 * uNorm) * 0.996;
      const vx = (1 - 2 * vNorm) * 0.996;
      ox = vx;
      oy = 1.05;
      oz = vz;
      dx = -vx * persp;
      dy = -1.0;
      dz = -vz * persp;
    }

    const dLen = Math.hypot(dx, dy, dz);
    const hit = intersectVoxelVolume(vol!, ox, oy, oz, dx / dLen, dy / dLen, dz / dLen);
    if (hit.hit) {
      return { hitValid: true, lum: shadeVoxelHit(vol!, hit, lightDir) };
    }
    return { hitValid: false, lum: 1.0 };
  };

  const lumBuf = new Float32Array(widthPx * heightPx);

  for (let py = 0; py < heightPx; py++) {
    const vNorm = (py + 0.5) / heightPx;
    for (let px = 0; px < widthPx; px++) {
      const uNorm = (px + 0.5) / widthPx;
      const idx = py * widthPx + px;
      const res = sampleRay(uNorm, vNorm);
      mask[idx] = res.hitValid ? 1 : 0;
      lumBuf[idx] = res.lum;
    }
  }

  // Adaptive 2x2 sub-pixel anti-aliasing on high-contrast voxel seams and outer silhouette borders
  for (let py = 0; py < heightPx; py++) {
    for (let px = 0; px < widthPx; px++) {
      const idx = py * widthPx + px;
      const m = mask[idx];
      const baseLum = lumBuf[idx];

      let needsAA = false;
      if (px > 0 && px < widthPx - 1 && py > 0 && py < heightPx - 1) {
        const mL = mask[idx - 1];
        const mR = mask[idx + 1];
        const mU = mask[idx - widthPx];
        const mD = mask[idx + widthPx];
        if (mL !== m || mR !== m || mU !== m || mD !== m) {
          needsAA = true;
        } else if (m === 1) {
          const dMax = Math.max(
            Math.abs(lumBuf[idx - 1] - baseLum),
            Math.abs(lumBuf[idx + 1] - baseLum),
            Math.abs(lumBuf[idx - widthPx] - baseLum),
            Math.abs(lumBuf[idx + widthPx] - baseLum)
          );
          if (dMax > 0.16) needsAA = true;
        }
      }

      let finalMask = m;
      let finalLum = baseLum;

      if (needsAA) {
        let hitSum = 0;
        let lumSum = 0;
        const offsets = [-0.25, 0.25];
        for (const oy of offsets) {
          const vv = (py + 0.5 + oy) / heightPx;
          for (const ox of offsets) {
            const uu = (px + 0.5 + ox) / widthPx;
            const s = sampleRay(uu, vv);
            if (s.hitValid) {
              hitSum++;
              lumSum += s.lum;
            }
          }
        }
        if (hitSum >= 2) {
          finalMask = 1;
          finalLum = lumSum / hitSum;
        } else {
          finalMask = 0;
        }
      }

      mask[idx] = finalMask;
      const p4 = idx * 4;
      if (finalMask === 1) {
        const xMm = ((px + 0.5) / widthPx) * panel.widthMm;
        const yMm = ((py + 0.5) / heightPx) * panel.heightMm;
        const gray = applyPrinterToneMap(
          finalLum,
          px,
          py,
          xMm,
          yMm,
          config.printerMode,
          config.wallColor
        );
        rgba[p4] = gray;
        rgba[p4 + 1] = gray;
        rgba[p4 + 2] = gray;
        rgba[p4 + 3] = 255;
        inkSum += 1 - gray / 255;
        inkPixels++;
      } else {
        rgba[p4] = 255;
        rgba[p4 + 1] = 255;
        rgba[p4 + 2] = 255;
        rgba[p4 + 3] = 0;
      }
    }
  }

  return {
    surface,
    widthPx,
    heightPx,
    rgba,
    mask,
    inkCoverage: inkPixels > 0 ? inkSum / inkPixels : 0,
  };
}
