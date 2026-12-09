import {
  intersectMerdekaTower,
  MERDEKA_ASPECT,
  shadeMerdekaHit,
} from './merdekaTower';
import {
  applyPrinterToneMap,
  computePanelBoundsMm,
  getVirtualCubeSpec,
} from './rayProjector';
import type { CeilingFeasibilityVerdict, RoomConfig, WallColor } from './types';
import {
  buildVoxelVolume,
  getLightVector,
  intersectVoxelVolume,
  shadeVoxelHit,
} from './voxelScene';

export const WALL_COLOR_HEX: Record<WallColor, string> = {
  'sky-blue': '#8FC3D4',
  white: '#F8FAFC',
  'warm-cream': '#EDE6D6',
  'light-gray': '#D7DBE0',
  'sage-beige': '#DCDFD3',
};

export const WALL_LRV_PCT: Record<WallColor, number> = {
  'sky-blue': 66,
  white: 88,
  'warm-cream': 76,
  'sage-beige': 72,
  'light-gray': 68,
};

/**
 * Simulates physical reflectance on a cheap B&W laser/inkjet printer with ~22% dot gain
 * on plain 80gsm office paper using the Murray-Davies ink-spread model.
 */
export function simulateBudgetPrinterGray(digitalGray: number, dotGain = 0.22): number {
  const nominalInk = Math.max(0, Math.min(1, 1 - digitalGray / 255));
  const physicalInk = Math.min(1, nominalInk + dotGain * Math.sin(Math.PI * nominalInk));
  return Math.round((1 - physicalInk) * 255);
}

export function evaluateBwDepthMetrics(config: RoomConfig): {
  depthReliabilityPct: number;
  planeSeparationGray: number;
  shadowSafeAfterDotGain: boolean;
  printerCalibrationNote: string;
} {
  const isMerdeka = config.illusionModel === 'merdeka-tower';
  const vol = isMerdeka
    ? null
    : buildVoxelVolume(config.illusionModel, Math.min(6, config.mazeDensity), config.mazeSeed);
  const lightDir = getLightVector(config.lightDirection);

  // Sample orthogonal faces (+X, +Z, -Y) and recessed interior hits from sweet-spot direction
  const probeRays: Array<{
    ox: number;
    oy: number;
    oz: number;
    dx: number;
    dy: number;
    dz: number;
  }> = [];

  if (isMerdeka) {
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const u = i * 0.22;
        const vY = -1.2 + j * 1.45; // Spans lower stepped shaft through upper crystalline crown
        probeRays.push({ ox: 2.6, oy: vY, oz: u, dx: -1, dy: 0, dz: 0 });
        probeRays.push({ ox: u, oy: vY, oz: 2.6, dx: 0, dy: 0, dz: -1 });
        probeRays.push({ ox: i * 0.18, oy: -6.5, oz: j * 0.18, dx: 0, dy: 1, dz: 0 });
      }
    }
  } else {
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const u = i * 0.34;
        const v = j * 0.34;
        // +X face probe
        probeRays.push({ ox: 2.2, oy: u, oz: v, dx: -1, dy: 0, dz: 0 });
        // +Z face probe
        probeRays.push({ ox: u, oy: v, oz: 2.2, dx: 0, dy: 0, dz: -1 });
        // -Y underside probe
        probeRays.push({ ox: u, oy: -2.2, oz: v, dx: 0, dy: 1, dz: 0 });
      }
    }
  }

  const faceAllX: number[] = [];
  const faceAllZ: number[] = [];
  const faceAllY: number[] = [];
  let minPrintedGray = 255;
  let maxPrintedGray = 0;

  for (let idx = 0; idx < probeRays.length; idx++) {
    const r = probeRays[idx];
    let hitOk = false;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let lum = 0.5;

    if (isMerdeka) {
      const mHit = intersectMerdekaTower(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz);
      if (mHit.hit) {
        hitOk = true;
        nx = mHit.nx;
        ny = mHit.ny;
        nz = mHit.nz;
        lum = shadeMerdekaHit(mHit, lightDir, config.mazeDensity, config.mazeSeed);
      }
    } else {
      const vHit = intersectVoxelVolume(vol!, r.ox, r.oy, r.oz, r.dx, r.dy, r.dz);
      if (vHit.hit) {
        hitOk = true;
        nx = vHit.nx;
        ny = vHit.ny;
        nz = vHit.nz;
        lum = shadeVoxelHit(vol!, vHit, lightDir);
      }
    }
    if (!hitOk) continue;

    let printedGraySum = 0;
    for (let sx = 0; sx < 3; sx++) {
      for (let sy = 0; sy < 3; sy++) {
        const xMm = 35 + (idx % 5) * 14 + sx * 0.65;
        const yMm = 35 + Math.floor(idx / 5) * 11 + sy * 0.65;
        const digitalGray = applyPrinterToneMap(
          lum,
          idx * 3 + sx,
          idx * 5 + sy,
          xMm,
          yMm,
          config.printerMode,
          config.wallColor
        );
        printedGraySum += simulateBudgetPrinterGray(digitalGray, 0.22);
      }
    }
    const printedGray = Math.round(printedGraySum / 9);

    minPrintedGray = Math.min(minPrintedGray, printedGray);
    maxPrintedGray = Math.max(maxPrintedGray, printedGray);

    if (isMerdeka) {
      if (ny < -0.45) faceAllY.push(printedGray);
      else if (nx > nz + 0.12) faceAllX.push(printedGray);
      else if (nz > nx + 0.12) faceAllZ.push(printedGray);
    } else {
      if (nx > 0.5) faceAllX.push(printedGray);
      else if (nz > 0.5) faceAllZ.push(printedGray);
      else if (ny < -0.5) faceAllY.push(printedGray);
    }
  }

  // Primary terrace/face luminance = mean of upper 50% samples on each orthogonal plane
  const dominantPlaneTone = (arr: number[]) => {
    if (arr.length === 0) return 128;
    const sorted = [...arr].sort((a, b) => b - a);
    const keep = Math.max(1, Math.ceil(sorted.length * 0.5));
    let sum = 0;
    for (let i = 0; i < keep; i++) sum += sorted[i];
    return sum / keep;
  };

  const gx = dominantPlaneTone(faceAllX);
  const gz = dominantPlaneTone(faceAllZ);
  const gy = dominantPlaneTone(faceAllY);

  // Measure minimum tonal separation across all 3 orthogonal plane sets (+X, +Z, -Y)
  const sepXZ = Math.abs(gx - gz);
  const sepXY = Math.abs(gx - gy);
  const sepZY = Math.abs(gz - gy);
  const planeSeparationGray = Math.round(Math.min(sepXZ, sepXY, sepZY));

  const dynamicRange = Math.max(0, maxPrintedGray - minPrintedGray);
  const shadowSafeAfterDotGain = minPrintedGray >= 28;
  const highlightSeparated = maxPrintedGray <= 232;

  let score = 60;
  if (shadowSafeAfterDotGain) score += 16;
  if (highlightSeparated) score += 8;
  if (planeSeparationGray >= 16) score += 10;
  else if (planeSeparationGray >= 10) score += 6;
  if (dynamicRange >= 110) score += 5;

  const depthReliabilityPct = Math.max(50, Math.min(99, score));

  const printerCalibrationNote =
    config.printerMode === 'bw-inkjet-plain'
      ? '80gsm ink-limit + 22% dot-gain lift preserves corridor shadows'
      : config.printerMode === 'bw-crosshatch'
        ? '1.8mm physical pen hatching prevents gray driver banding'
        : config.printerMode === 'bw-high-contrast'
          ? '4x4 Bayer micro-dither tuned for basic 1-bit B&W drivers'
          : 'Toner dot-gain curve keeps shadow floor above 28/255';

  return {
    depthReliabilityPct,
    planeSeparationGray,
    shadowSafeAfterDotGain,
    printerCalibrationNote,
  };
}

/**
 * Performs comprehensive geometric ray-clearance, cornice occlusion, viewing-angle cone,
 * underside visibility, and monochrome B&W print engineering analysis.
 */
export function analyzeRoomOptics(config: RoomConfig): CeilingFeasibilityVerdict {
  const spec = getVirtualCubeSpec(config);
  const panels = computePanelBoundsMm(config);
  const wallSurfaceHex = WALL_COLOR_HEX[config.wallColor];

  const isMerdeka = config.illusionModel === 'merdeka-tower';
  const effectiveCubeSizeCm = Math.round((isMerdeka ? spec.halfHeight : spec.halfSize) * 2);
  const opticalScaleClamped = spec.opticalScaleClamped;
  const undersideVisible = spec.centerY - spec.halfHeight > spec.eyeY + 3;
  const azDeg = Math.max(15, Math.min(75, config.eyeAzimuthDeg ?? 45));
  const warnings: string[] = [];

  if (opticalScaleClamped) {
    warnings.push(
      isMerdeka
        ? `Throw distance (${config.eyeDistanceCm}cm at ${azDeg}°) fits Merdeka 118 to ${effectiveCubeSizeCm}cm tall (~${Math.round(Math.max(panels.left.heightMm, panels.right.heightMm) / 10)}cm wall print) so spire and plinth clear cornice and floor.`
        : `Throw distance (${config.eyeDistanceCm}cm at ${azDeg}°) is tight for a ${config.cubeSizeCm}cm cube; cube depth was optically fitted to ${effectiveCubeSizeCm}cm so it clears your eye and room floor.`
    );
  }
  if (
    !isMerdeka &&
    !undersideVisible &&
    (config.ceilingType === 'walls-only-plaster' ||
      config.projectionMode === 'anamorphic-sweetspot')
  ) {
    warnings.push(
      `Eye height (${config.eyeHeightBelowCornerCm}cm below ceiling) is close to the cube’s bottom edge—increase Below Ceiling height or reduce Cornice Drop / Cube Edge to reveal all 3 cube faces.`
    );
  }
  if (Math.abs(azDeg - 45) > 18) {
    warnings.push(
      `Steep viewing angle (${azDeg}°) stretches one wall panel asymmetrically; standing closer to 45° minimizes A4 sheets.`
    );
  }

  let corniceClearsRay = true;
  let occlusionLossPct = 0;

  if (config.ceilingType === 'stepped-lbox-detached') {
    let totalHits = 0;
    let occludedHits = 0;
    const hw = spec.halfWidth;
    const hh = spec.halfHeight;
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const u = -1 + (2 * i) / steps;
        const v = -1 + (2 * j) / steps;
        const pts: Array<[number, number, number]> = [
          [spec.centerX + hw, spec.centerY + v * hh, spec.centerZ + u * hw],
          [spec.centerX + u * hw, spec.centerY + v * hh, spec.centerZ + hw],
          [spec.centerX + u * hw, spec.centerY + hh, spec.centerZ + v * hw],
        ];
        for (const [px, py, pz] of pts) {
          totalHits++;
          const dx = px - spec.eyeX;
          const dy = py - spec.eyeY;
          const dz = pz - spec.eyeZ;
          if (dy <= 1e-4) continue;
          const tCeil = -spec.eyeY / dy;
          const tWall = Math.min(
            dx < -1e-4 ? -spec.eyeX / dx : Infinity,
            dz < -1e-4 ? -spec.eyeZ / dz : Infinity
          );
          if (tCeil < tWall) {
            const cx = spec.eyeX + tCeil * dx;
            const cz = spec.eyeZ + tCeil * dz;
            const tDrop = (-config.corniceDropCm - spec.eyeY) / dy;
            const dxAtDrop = spec.eyeX + tDrop * dx;
            const dzAtDrop = spec.eyeZ + tDrop * dz;
            if (
              cx < config.corniceDepthCm ||
              cz < config.corniceDepthCm ||
              dxAtDrop < config.corniceDepthCm ||
              dzAtDrop < config.corniceDepthCm
            ) {
              occludedHits++;
            }
          }
        }
      }
    }
    occlusionLossPct = totalHits > 0 ? Math.round((occludedHits / totalHits) * 100) : 0;
    corniceClearsRay = occlusionLossPct <= 6;
    if (!corniceClearsRay) {
      warnings.push(
        `L-Box cornice (${config.corniceDropCm}cm × ${config.corniceDepthCm}cm) blocks ${occlusionLossPct}% of ceiling rays.`
      );
    }
  }

  const distToCube = Math.hypot(
    spec.eyeX - spec.centerX,
    spec.eyeY - spec.centerY,
    spec.eyeZ - spec.centerZ
  );
  const sweetSpotHalfAngleDeg =
    config.projectionMode === 'reverspective-wide'
      ? 42
      : Math.round(
          Math.max(
            4,
            Math.min(24, ((Math.atan(16 / Math.max(40, distToCube)) * 180) / Math.PI) * 2.2)
          )
        );

  const planSpanCm = isMerdeka
    ? Math.max(38, (spec.requestedHalfSize * 2) / MERDEKA_ASPECT + 12)
    : config.cubeSizeCm + 10;
  const minRecommendedDistanceCm = Math.round(
    planSpanCm / Math.max(0.28, Math.sin((Math.min(azDeg, 90 - azDeg) * Math.PI) / 180) * 0.62)
  );

  const baseDark =
    config.illusionModel === 'voxel-shaft'
      ? 0.42
      : config.illusionModel === 'penrose-stairs'
        ? 0.34
        : config.illusionModel === 'op-lattice'
          ? 0.31
          : config.illusionModel === 'merdeka-tower'
            ? 0.33
            : 0.35;
  const printerFactor =
    config.printerMode === 'bw-inkjet-plain'
      ? 0.78
      : config.printerMode === 'bw-crosshatch'
        ? 0.44
        : config.printerMode === 'bw-high-contrast'
          ? 0.86
          : 0.92;
  const estimatedInkCoveragePct = Math.round(baseDark * printerFactor * 100);

  let curlRisk: 'Low' | 'Moderate' | 'High' = 'Low';
  if (config.paperWeight === '80gsm-plain' && estimatedInkCoveragePct >= 34) {
    curlRisk = 'Moderate';
  }

  const bwMetrics = evaluateBwDepthMetrics(config);
  if (!bwMetrics.shadowSafeAfterDotGain) {
    warnings.push(
      'Current tone curve approaches cheap-printer shadow crush; switch to Inkjet Saver or Laser Gray for deeper corridor clarity.'
    );
  }
  if (config.printerMode === 'bw-laser-grayscale' && config.lightDirection === 'overhead') {
    warnings.push(
      'Laser toner sheen can reflect overhead ceiling lamps; tilt light angle away or choose Inkjet Saver / Cross-Hatch for matte contrast.'
    );
  }

  const distToFrontCm = Math.hypot(
    spec.eyeX - (spec.centerX + spec.halfWidth),
    spec.eyeY - spec.centerY,
    spec.eyeZ - (spec.centerZ + spec.halfWidth)
  );
  const ipdCm = 6.5;
  const wallDepthRad = 2 * Math.atan(ipdCm / (2 * Math.max(40, distToCube)));
  const frontDepthRad = 2 * Math.atan(ipdCm / (2 * Math.max(25, distToFrontCm)));
  const binocularDisparityArcmin = Math.round(
    Math.abs(frontDepthRad - wallDepthRad) * (180 / Math.PI) * 60
  );
  if (config.eyeDistanceCm < 145) {
    warnings.push(
      `Close range (<145 cm) yields strong two-eye stereopsis (~${binocularDisparityArcmin}′ disparity); step back or briefly close one eye to lock the 3D pop-out.`
    );
  }

  const wallLrvPct = WALL_LRV_PCT[config.wallColor] ?? 80;
  const seamOverlapDirectionHint =
    config.lightDirection === 'left-window'
      ? 'Tuck overlap tabs toward right / away from left window (or butt-tape behind) for zero ridge shadow'
      : config.lightDirection === 'right-window'
        ? 'Tuck overlap tabs toward left / away from right window (or butt-tape behind) for zero ridge shadow'
        : 'Butt-tape seams behind or tuck overlap flaps outward from the corner so overhead light hides edges';

  const recommendedTape =
    config.paperWeight === '160gsm-card'
      ? 'Double-sided removable mounting squares or folded Painter’s Tape loops every 10cm'
      : 'Low-tack Painter’s Masking Tape loops (placed every 12cm behind edges & seams to prevent curl)';

  const ceilingGapMm = panels.ceiling.enabled ? panels.ceiling.offsetXMm : 0;

  if (config.ceilingType === 'walls-only-plaster') {
    return {
      status: 'walls-only-optimal',
      ceilingActive: false,
      headline: 'Optimal for Plaster Ceilings: Zero Ceiling Contact Required',
      explanation:
        config.projectionMode === 'anamorphic-sweetspot'
          ? `Positioning the virtual cube below your ${config.corniceDropCm}cm plaster cornice lets rays from (${config.eyeDistanceCm}cm, ${azDeg}°) project all ${undersideVisible ? '3' : '2'} visible faces cleanly onto the Left and Right walls alone.`
          : `Wide-Tolerance 2-Wall mode relaxes perspective foreshortening below the ${config.corniceDropCm}cm plaster cornice so the floating illusion holds across a wide viewing arc with zero ceiling tape.`,
      corniceClearsRay: true,
      occlusionLossPct: 0,
      ceilingGapMm: 0,
      sweetSpotHalfAngleDeg,
      minRecommendedDistanceCm,
      effectiveCubeSizeCm,
      opticalScaleClamped,
      undersideVisible,
      warnings,
      estimatedInkCoveragePct,
      curlRisk,
      recommendedTape,
      wallSurfaceHex,
      ...bwMetrics,
      binocularDisparityArcmin,
      wallLrvPct,
      seamOverlapDirectionHint,
    };
  }

  if (config.ceilingType === 'flat-slab-combined') {
    return {
      status: 'combined-optimal',
      ceilingActive: panels.ceiling.enabled,
      headline: 'Full 3-Plane Corner Lock (Flat Concrete/Drywall Slab)',
      explanation:
        'All 3 planes meet flush at the 90° trihedral corner vertex. Because all three orthogonal room surfaces share exact seam coordinates, reverse-perspective depth holds across a wide viewing angle.',
      corniceClearsRay: true,
      occlusionLossPct: 0,
      ceilingGapMm: 0,
      sweetSpotHalfAngleDeg,
      minRecommendedDistanceCm,
      effectiveCubeSizeCm,
      opticalScaleClamped,
      undersideVisible,
      warnings,
      estimatedInkCoveragePct,
      curlRisk,
      recommendedTape,
      wallSurfaceHex,
      ...bwMetrics,
      binocularDisparityArcmin,
      wallLrvPct,
      seamOverlapDirectionHint,
    };
  }

  if (config.ceilingType === 'smooth-plaster-detached') {
    return {
      status: 'detached-feasible',
      ceilingActive: panels.ceiling.enabled,
      headline: 'Detached Plaster Ceiling Feasible (25mm Seam Clearance)',
      explanation:
        'Leaving a 25mm air gap around the plaster cove/cornice avoids creasing delicate plasterboard edges. From the calibrated viewing spot, the perspective rays bridge the gap cleanly.',
      corniceClearsRay: true,
      occlusionLossPct: 2,
      ceilingGapMm,
      sweetSpotHalfAngleDeg,
      minRecommendedDistanceCm,
      effectiveCubeSizeCm,
      opticalScaleClamped,
      undersideVisible,
      warnings,
      estimatedInkCoveragePct,
      curlRisk,
      recommendedTape,
      wallSurfaceHex,
      ...bwMetrics,
      binocularDisparityArcmin,
      wallLrvPct,
      seamOverlapDirectionHint,
    };
  }

  if (!corniceClearsRay) {
    return {
      status: 'detached-compromised',
      ceilingActive: panels.ceiling.enabled,
      headline: `Cornice Occlusion Warning (${occlusionLossPct}% Ray Breakup)`,
      explanation: `A ${config.corniceDropCm}cm drop × ${config.corniceDepthCm}cm L-box cornice creates an optical blind zone between the wall sheets and the inner flat ceiling, clipping ${occlusionLossPct}% of the cube. Switch to "Walls Only (Plaster Safe)" or reduce cornice drop/depth for an unbroken floating cube.`,
      corniceClearsRay: false,
      occlusionLossPct,
      ceilingGapMm,
      sweetSpotHalfAngleDeg,
      minRecommendedDistanceCm,
      effectiveCubeSizeCm,
      opticalScaleClamped,
      undersideVisible,
      warnings,
      estimatedInkCoveragePct,
      curlRisk,
      recommendedTape,
      wallSurfaceHex,
      ...bwMetrics,
      binocularDisparityArcmin,
      wallLrvPct,
      seamOverlapDirectionHint,
    };
  }

  return {
    status: 'detached-feasible',
    ceilingActive: panels.ceiling.enabled,
    headline: 'Detached L-Box Ceiling Viable (Low Occlusion)',
    explanation: `At ${config.eyeDistanceCm}cm viewing distance, only ${occlusionLossPct}% of rays graze the ${config.corniceDropCm}cm cornice lip. Tape the ceiling sheet onto the flat inner plaster starting ${config.corniceDepthCm}cm out from the corner.`,
    corniceClearsRay: true,
    occlusionLossPct,
    ceilingGapMm,
    sweetSpotHalfAngleDeg,
    minRecommendedDistanceCm,
    effectiveCubeSizeCm,
    opticalScaleClamped,
    undersideVisible,
    warnings,
    estimatedInkCoveragePct,
    curlRisk,
    recommendedTape,
    wallSurfaceHex,
    ...bwMetrics,
    binocularDisparityArcmin,
    wallLrvPct,
    seamOverlapDirectionHint,
  };
}
