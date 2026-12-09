import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ROOM_CONFIG, type RoomConfig } from './types';
import {
  buildVoxelVolume,
  getLightVector,
  intersectVoxelVolume,
  shadeVoxelHit,
} from './voxelScene';
import {
  computePanelBoundsMm,
  getVirtualCubeSpec,
  renderSurfacePanel,
} from './rayProjector';
import {
  intersectMerdekaTower,
  MERDEKA_ASPECT,
  shadeMerdekaHit,
} from './merdekaTower';
import { analyzeRoomOptics } from './opticsAnalysis';
import {
  A4_LONG_MM,
  A4_SHORT_MM,
  buildA4TilingPlan,
  findInteriorSeamTicksMm,
  getTileJoinCoordsMm,
} from './a4Tiler';
import {
  buildAssemblyTimeline,
  orderTilesForWallMounting,
  sampleAssemblyState,
} from './assemblyAnimator';

test('voxel models build deterministic non-empty 3D volumes and valid DDA ray hits', () => {
  const models: RoomConfig['illusionModel'][] = [
    'maze-cube',
    'penrose-stairs',
    'voxel-shaft',
    'op-lattice',
  ];
  const light = getLightVector('left-window');

  for (const model of models) {
    const vol = buildVoxelVolume(model, 6, 42);
    assert.ok(vol.size >= 9);
    const solidCount = vol.data.reduce((acc, v) => acc + v, 0);
    assert.ok(solidCount > 0 && solidCount < vol.data.length, `${model} should have carved air and solid walls`);

    // Cast ray from (3, -2, 3) toward cube center (0, 0, 0)
    const len = Math.hypot(3, 2, 3);
    const hit = intersectVoxelVolume(vol, 3, -2, 3, -3 / len, 2 / len, -3 / len);
    assert.equal(hit.hit, true, `${model} should intersect ray aimed at origin`);
    const lum = shadeVoxelHit(vol, hit, light);
    assert.ok(lum >= 0.05 && lum <= 0.98, `Luminance out of range for ${model}: ${lum}`);
  }
});

test('walls-only plaster mode projects entire virtual cube below cornice without touching ceiling', () => {
  const config: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    ceilingType: 'walls-only-plaster',
    projectionMode: 'anamorphic-sweetspot',
    corniceDropCm: 14,
  };
  const panels = computePanelBoundsMm(config);
  assert.equal(panels.ceiling.enabled, false);
  assert.equal(panels.left.enabled, true);
  assert.equal(panels.right.enabled, true);
  assert.ok(
    panels.left.offsetYMm >= config.corniceDropCm * 10,
    `Left panel starts at ${panels.left.offsetYMm}mm, expected >= ${config.corniceDropCm * 10}mm`
  );
  assert.ok(
    panels.right.offsetYMm >= config.corniceDropCm * 10,
    `Right panel starts at ${panels.right.offsetYMm}mm, expected >= ${config.corniceDropCm * 10}mm`
  );

  const verdict = analyzeRoomOptics(config);
  assert.equal(verdict.status, 'walls-only-optimal');
  assert.equal(verdict.ceilingActive, false);
  assert.equal(verdict.occlusionLossPct, 0);
});

test('stepped L-box cornice analyzer flags occlusion when drop/depth obstructs ceiling rays', () => {
  const heavyCornice: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    ceilingType: 'stepped-lbox-detached',
    projectionMode: 'anamorphic-sweetspot',
    corniceDropCm: 22,
    corniceDepthCm: 28,
  };
  const verdictHeavy = analyzeRoomOptics(heavyCornice);
  assert.equal(verdictHeavy.ceilingActive, true);
  assert.ok(verdictHeavy.occlusionLossPct > 0);
  assert.equal(verdictHeavy.status, 'detached-compromised');

  const combinedSlab: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    ceilingType: 'flat-slab-combined',
    projectionMode: 'reverspective-wide',
  };
  const verdictSlab = analyzeRoomOptics(combinedSlab);
  assert.equal(verdictSlab.status, 'combined-optimal');
  assert.equal(verdictSlab.ceilingGapMm, 0);
});

test('A4 tiler slices wall panels within printable margins and prunes empty silhouette tiles', () => {
  const config: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    cubeSizeCm: 50,
    printerMarginMm: 8,
    overlapMm: 10,
  };
  const panels = computePanelBoundsMm(config);
  const leftBuf = renderSurfacePanel(config, 'left', panels, 3);
  const rightBuf = renderSurfacePanel(config, 'right', panels, 3);

  assert.ok(leftBuf.inkCoverage > 0.05 && leftBuf.inkCoverage < 0.95);
  assert.ok(rightBuf.inkCoverage > 0.05 && rightBuf.inkCoverage < 0.95);

  const plan = buildA4TilingPlan(config, panels, {
    left: leftBuf,
    right: rightBuf,
  });

  assert.ok(plan.totalSheets >= 2);
  for (const tile of plan.tiles) {
    assert.ok(
      tile.paperWidthMm === A4_SHORT_MM || tile.paperWidthMm === A4_LONG_MM
    );
    assert.ok(
      tile.paperHeightMm === A4_SHORT_MM || tile.paperHeightMm === A4_LONG_MM
    );
    assert.ok(tile.panelRectMm.w <= tile.printableWidthMm + 0.001);
    assert.ok(tile.panelRectMm.h <= tile.printableHeightMm + 0.001);
  }
});

test('B&W printer tone maps render valid grayscale outputs across all printer modes', () => {
  const modes: RoomConfig['printerMode'][] = [
    'bw-laser-grayscale',
    'bw-inkjet-plain',
    'bw-crosshatch',
    'bw-high-contrast',
  ];
  for (const mode of modes) {
    const cfg: RoomConfig = { ...DEFAULT_ROOM_CONFIG, printerMode: mode };
    const panels = computePanelBoundsMm(cfg);
    const buf = renderSurfacePanel(cfg, 'left', panels, 2);
    let opaqueCount = 0;
    for (let i = 0; i < buf.mask.length; i++) {
      if (buf.mask[i] === 1) {
        opaqueCount++;
        const r = buf.rgba[i * 4];
        const g = buf.rgba[i * 4 + 1];
        const b = buf.rgba[i * 4 + 2];
        assert.equal(r, g);
        assert.equal(g, b);
      }
    }
    assert.ok(opaqueCount > 100, `Printer mode ${mode} should render opaque silhouette pixels`);
  }
});

test('assembly timeline orders corner-seam anchor sheets first and covers all printed A4 tiles', () => {
  const panels = computePanelBoundsMm(DEFAULT_ROOM_CONFIG);
  const leftBuf = renderSurfacePanel(DEFAULT_ROOM_CONFIG, 'left', panels, 3);
  const rightBuf = renderSurfacePanel(DEFAULT_ROOM_CONFIG, 'right', panels, 3);
  const plan = buildA4TilingPlan(DEFAULT_ROOM_CONFIG, panels, {
    left: leftBuf,
    right: rightBuf,
  });

  const leftOrdered = orderTilesForWallMounting(plan.tiles, 'left');
  assert.ok(leftOrdered.length > 0);
  // Left wall corner seam is the rightmost column on row 0
  assert.ok(leftOrdered[0].col >= leftOrdered[leftOrdered.length - 1].col || leftOrdered[0].row === 0);

  const rightOrdered = orderTilesForWallMounting(plan.tiles, 'right');
  assert.ok(rightOrdered.length > 0);
  // Right wall corner seam is col 0
  assert.equal(rightOrdered[0].col, 0);

  const sheetTimeline = buildAssemblyTimeline(DEFAULT_ROOM_CONFIG, panels, plan, 'sheet-by-sheet');
  assert.equal(sheetTimeline.orderedTiles.length, plan.totalSheets);
  assert.equal(sheetTimeline.steps[0].phase, 'overview');
  assert.equal(sheetTimeline.steps[1].phase, 'measure');
  assert.equal(
    sheetTimeline.steps[sheetTimeline.steps.length - 1].phase,
    'reveal'
  );

  // Every tile gets both a prep-cut step and a mount-wall step in sheet-by-sheet mode
  const prepSteps = sheetTimeline.steps.filter((s) => s.phase === 'prep-cut');
  const mountSteps = sheetTimeline.steps.filter((s) => s.phase === 'mount-wall');
  assert.equal(prepSteps.length, plan.totalSheets);
  assert.equal(mountSteps.length, plan.totalSheets);

  const midFrame = sampleAssemblyState(
    sheetTimeline,
    sheetTimeline.totalDurationSec * 0.5
  );
  assert.ok(midFrame.stepLocalProgress >= 0 && midFrame.stepLocalProgress <= 1);
  assert.ok(midFrame.globalProgress > 0 && midFrame.globalProgress < 1);

  const tableTimeline = buildAssemblyTimeline(DEFAULT_ROOM_CONFIG, panels, plan, 'table-prejoin');
  assert.equal(tableTimeline.orderedTiles.length, plan.totalSheets);
  assert.ok(tableTimeline.steps.some((s) => s.phase === 'mount-wall'));
});

test('extreme parameter combinations never produce NaN, inverted rays, or runaway A4 sheet counts', () => {
  const models: RoomConfig['illusionModel'][] = [
    'maze-cube',
    'penrose-stairs',
    'voxel-shaft',
    'op-lattice',
  ];
  const projections: RoomConfig['projectionMode'][] = [
    'anamorphic-sweetspot',
    'reverspective-wide',
  ];
  const ceilings: RoomConfig['ceilingType'][] = [
    'walls-only-plaster',
    'stepped-lbox-detached',
    'smooth-plaster-detached',
    'flat-slab-combined',
  ];
  const extremeViews = [
    { cubeSizeCm: 80, eyeDistanceCm: 120, eyeHeightBelowCornerCm: 65, eyeAzimuthDeg: 20, corniceDropCm: 28, corniceDepthCm: 36 },
    { cubeSizeCm: 80, eyeDistanceCm: 320, eyeHeightBelowCornerCm: 155, eyeAzimuthDeg: 70, corniceDropCm: 0, corniceDepthCm: 0 },
    { cubeSizeCm: 30, eyeDistanceCm: 120, eyeHeightBelowCornerCm: 155, eyeAzimuthDeg: 45, corniceDropCm: 24, corniceDepthCm: 30 },
  ];

  let checked = 0;
  for (const model of models) {
    for (const projectionMode of projections) {
      for (const ceilingType of ceilings) {
        for (const view of extremeViews) {
          const cfg: RoomConfig = {
            ...DEFAULT_ROOM_CONFIG,
            illusionModel: model,
            projectionMode,
            ceilingType,
            ...view,
            printerMarginMm: view.eyeAzimuthDeg === 20 ? 18 : 5,
            overlapMm: view.eyeAzimuthDeg === 20 ? 20 : 6,
          };

          const panels = computePanelBoundsMm(cfg);
          const verdict = analyzeRoomOptics(cfg);
          const vol = buildVoxelVolume(cfg.illusionModel, cfg.mazeDensity, cfg.mazeSeed);
          const buffers: Partial<Record<'left' | 'right' | 'ceiling', ReturnType<typeof renderSurfacePanel>>> = {
            left: renderSurfacePanel(cfg, 'left', panels, 1.8, vol),
            right: renderSurfacePanel(cfg, 'right', panels, 1.8, vol),
          };
          if (panels.ceiling.enabled) {
            buffers.ceiling = renderSurfacePanel(cfg, 'ceiling', panels, 1.8, vol);
          }

          const plan = buildA4TilingPlan(cfg, panels, buffers);
          assert.ok(plan.totalSheets >= 2 && plan.totalSheets <= 240, `Unexpected sheet count ${plan.totalSheets}`);
          assert.ok(Number.isFinite(verdict.sweetSpotHalfAngleDeg) && verdict.sweetSpotHalfAngleDeg > 0);
          assert.ok(verdict.effectiveCubeSizeCm >= 16 && verdict.effectiveCubeSizeCm <= cfg.cubeSizeCm);

          if (ceilingType === 'walls-only-plaster') {
            assert.equal(plan.panels.ceiling.enabled, false);
            assert.ok(plan.panels.left.offsetYMm >= cfg.corniceDropCm * 10);
            assert.ok(plan.panels.right.offsetYMm >= cfg.corniceDropCm * 10);
          }

          const tl = buildAssemblyTimeline(cfg, plan.panels, plan, 'sheet-by-sheet');
          assert.ok(tl.totalDurationSec > 0 && Number.isFinite(tl.totalDurationSec));
          assert.equal(tl.orderedTiles.length, plan.totalSheets);
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 96);
});

test('3-plane reverspective mode aligns carved voxel seams continuously across Left, Right, and Ceiling corners', () => {
  const cfg: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    illusionModel: 'maze-cube',
    projectionMode: 'reverspective-wide',
    ceilingType: 'flat-slab-combined',
    cubeSizeCm: 40,
    mazeDensity: 5,
  };
  const panels = computePanelBoundsMm(cfg);
  const vol = buildVoxelVolume(cfg.illusionModel, cfg.mazeDensity, cfg.mazeSeed);
  const pxPerCm = 3;
  const left = renderSurfacePanel(cfg, 'left', panels, pxPerCm, vol);
  const right = renderSurfacePanel(cfg, 'right', panels, pxPerCm, vol);
  const ceil = renderSurfacePanel(cfg, 'ceiling', panels, pxPerCm, vol);

  // Check vertical corner seam: Left wall rightmost column (x = widthPx - 1) vs Right wall leftmost column (x = 0)
  let wallSeamMatches = 0;
  const rows = Math.min(left.heightPx, right.heightPx);
  for (let y = 0; y < rows; y++) {
    const mL = left.mask[y * left.widthPx + (left.widthPx - 1)];
    const mR = right.mask[y * right.widthPx + 0];
    if (mL === mR) wallSeamMatches++;
  }
  assert.ok(wallSeamMatches / rows >= 0.9, `Vertical corner seam match too low: ${wallSeamMatches}/${rows}`);

  // Check Left-Ceiling seam: Left top row (y = 0, x from right->left) vs Ceiling left column (x = 0, y from top->bottom)
  let leftCeilMatches = 0;
  const colsL = Math.min(left.widthPx, ceil.heightPx);
  for (let i = 0; i < colsL; i++) {
    const mL = left.mask[0 * left.widthPx + (left.widthPx - 1 - i)];
    const mC = ceil.mask[i * ceil.widthPx + 0];
    if (mL === mC) leftCeilMatches++;
  }
  assert.ok(leftCeilMatches / colsL >= 0.9, `Left-Ceiling seam match too low: ${leftCeilMatches}/${colsL}`);

  // Check Right-Ceiling seam: Right top row (y = 0, x from left->right) vs Ceiling top row (y = 0, x from left->right)
  let rightCeilMatches = 0;
  const colsR = Math.min(right.widthPx, ceil.widthPx);
  for (let i = 0; i < colsR; i++) {
    const mR = right.mask[0 * right.widthPx + i];
    const mC = ceil.mask[0 * ceil.widthPx + i];
    if (mR === mC) rightCeilMatches++;
  }
  assert.ok(rightCeilMatches / colsR >= 0.9, `Right-Ceiling seam match too low: ${rightCeilMatches}/${colsR}`);
});

test('cheap B&W printer simulation preserves shadow detail, highlight separation, and 3-plane depth across all models, modes & lights', () => {
  const models: RoomConfig['illusionModel'][] = [
    'maze-cube',
    'penrose-stairs',
    'voxel-shaft',
    'op-lattice',
  ];
  const modes: RoomConfig['printerMode'][] = [
    'bw-laser-grayscale',
    'bw-inkjet-plain',
    'bw-crosshatch',
    'bw-high-contrast',
  ];
  const lights: RoomConfig['lightDirection'][] = [
    'left-window',
    'right-window',
    'overhead',
  ];

  for (const illusionModel of models) {
    for (const printerMode of modes) {
      for (const lightDirection of lights) {
        const cfg: RoomConfig = {
          ...DEFAULT_ROOM_CONFIG,
          illusionModel,
          printerMode,
          lightDirection,
        };
        const verdict = analyzeRoomOptics(cfg);
        assert.equal(
          verdict.shadowSafeAfterDotGain,
          true,
          `Shadow crush detected on ${illusionModel} / ${printerMode} / ${lightDirection}`
        );
        assert.ok(
          verdict.depthReliabilityPct >= 90,
          `Low depth reliability (${verdict.depthReliabilityPct}%) for ${illusionModel} / ${printerMode} / ${lightDirection}`
        );
        assert.ok(
          verdict.planeSeparationGray >= 25,
          `Insufficient 3-plane separation (${verdict.planeSeparationGray}) for ${illusionModel} / ${printerMode} / ${lightDirection}`
        );

        if (illusionModel === 'maze-cube') {
          const panels = computePanelBoundsMm(cfg);
          const buf = renderSurfacePanel(cfg, 'left', panels, 3);
          let minGray = 255;
          let maxGray = 0;
          for (let i = 0; i < buf.mask.length; i++) {
            if (buf.mask[i] === 1) {
              const g = buf.rgba[i * 4];
              if (g < minGray) minGray = g;
              if (g > maxGray) maxGray = g;
            }
          }
          assert.ok(minGray >= 36, `Digital shadow floor too dark (${minGray}) for ${printerMode}`);
          assert.ok(maxGray <= 232, `Digital highlights risk wall fade (${maxGray}) for ${printerMode}`);
        }
      }
    }
  }
});

test('printer bottom roller margin guard, wall LRV calibration, binocular disparity, and seam shadow hints work together', () => {
  const plan = buildA4TilingPlan(DEFAULT_ROOM_CONFIG, computePanelBoundsMm(DEFAULT_ROOM_CONFIG));
  for (const tile of plan.tiles) {
    assert.ok(tile.bottomMarginMm >= 19, `Bottom margin ${tile.bottomMarginMm}mm risks HP/Canon trailing-edge cutoff`);
    assert.ok(
      tile.marginMm + tile.printableHeightMm + tile.bottomMarginMm <= tile.paperHeightMm + 0.001,
      'Printable vertical slice exceeds A4 paper height'
    );
  }

  // Wall LRV calibration keeps highlights lower on darker paint than pure white while preserving depth
  const whiteVerdict = analyzeRoomOptics({ ...DEFAULT_ROOM_CONFIG, wallColor: 'white' });
  const grayVerdict = analyzeRoomOptics({ ...DEFAULT_ROOM_CONFIG, wallColor: 'light-gray' });
  assert.ok(whiteVerdict.wallLrvPct > grayVerdict.wallLrvPct);
  assert.equal(grayVerdict.shadowSafeAfterDotGain, true);
  assert.ok(grayVerdict.planeSeparationGray >= 25);

  // Close-range binocular disparity warning triggers cleanly when eye distance < 145cm
  const closeVerdict = analyzeRoomOptics({ ...DEFAULT_ROOM_CONFIG, eyeDistanceCm: 120 });
  assert.ok(closeVerdict.binocularDisparityArcmin > 0);
  assert.ok(closeVerdict.warnings.some((w) => w.includes('stereopsis')));

  // Seam overlap hint flips cleanly with light direction
  const leftLit = analyzeRoomOptics({ ...DEFAULT_ROOM_CONFIG, lightDirection: 'left-window' });
  const rightLit = analyzeRoomOptics({ ...DEFAULT_ROOM_CONFIG, lightDirection: 'right-window' });
  assert.notEqual(leftLit.seamOverlapDirectionHint, rightLit.seamOverlapDirectionHint);
});

test('physical cut, overlap direction, and "+" registration crosshairs align at 0.0mm across all adjacent sheets', () => {
  const configs: RoomConfig[] = [
    { ...DEFAULT_ROOM_CONFIG, cubeSizeCm: 56, paperOrientation: 'portrait', overlapMm: 10 },
    { ...DEFAULT_ROOM_CONFIG, cubeSizeCm: 56, paperOrientation: 'landscape', overlapMm: 12 },
    {
      ...DEFAULT_ROOM_CONFIG,
      ceilingType: 'flat-slab-combined',
      projectionMode: 'reverspective-wide',
      cubeSizeCm: 52,
      paperOrientation: 'auto',
      overlapMm: 10,
    },
    { ...DEFAULT_ROOM_CONFIG, cubeSizeCm: 48, paperOrientation: 'portrait', overlapMm: 0 },
  ];

  for (const cfg of configs) {
    const panels = computePanelBoundsMm(cfg);
    const vol = buildVoxelVolume(cfg.illusionModel, cfg.mazeDensity, cfg.mazeSeed);
    const buffers: Partial<Record<'left' | 'right' | 'ceiling', ReturnType<typeof renderSurfacePanel>>> = {
      left: renderSurfacePanel(cfg, 'left', panels, 3, vol),
      right: renderSurfacePanel(cfg, 'right', panels, 3, vol),
    };
    if (panels.ceiling.enabled) {
      buffers.ceiling = renderSurfacePanel(cfg, 'ceiling', panels, 3, vol);
    }

    const plan = buildA4TilingPlan(cfg, panels, buffers);
    const byKey = new Map<string, typeof plan.tiles[number]>();
    for (const t of plan.tiles) {
      byKey.set(`${t.surface}:${t.row}:${t.col}`, t);
    }

    let verifiedJoins = 0;

    for (const tile of plan.tiles) {
      // Corner seam flush cut checks
      if (tile.surface === 'left' && tile.col === tile.totalCols - 1) {
        assert.equal(tile.edgeRoles.right, 'corner-cut');
      }
      if (tile.surface === 'right' && tile.col === 0) {
        assert.equal(tile.edgeRoles.left, 'corner-cut');
      }
      if (cfg.ceilingType === 'flat-slab-combined' && tile.surface === 'ceiling') {
        if (tile.col === 0) assert.equal(tile.edgeRoles.left, 'corner-cut');
        if (tile.row === 0) assert.equal(tile.edgeRoles.top, 'corner-cut');
      }

      // Horizontal neighbor join verification
      const rightNeighbor = byKey.get(`${tile.surface}:${tile.row}:${tile.col + 1}`);
      if (rightNeighbor) {
        const jL = getTileJoinCoordsMm(tile);
        const jR = getTileJoinCoordsMm(rightNeighbor);
        assert.ok(jL.rightJoinPanelX !== null && jR.leftJoinPanelX !== null);
        assert.ok(
          Math.abs(jL.rightJoinPanelX - jR.leftJoinPanelX) < 1e-4,
          `Horizontal seam mismatch on ${tile.id} -> ${rightNeighbor.id}: ${jL.rightJoinPanelX} vs ${jR.leftJoinPanelX}`
        );

        if (cfg.overlapMm > 0) {
          if (tile.surface === 'left') {
            assert.equal(tile.edgeRoles.right, 'trim-join');
            assert.equal(rightNeighbor.edgeRoles.left, 'under-tab');
            assert.equal(rightNeighbor.overlapLeftMm, cfg.overlapMm);
          } else {
            assert.equal(tile.edgeRoles.right, 'under-tab');
            assert.equal(tile.overlapRightMm, cfg.overlapMm);
            assert.equal(rightNeighbor.edgeRoles.left, 'trim-join');
          }
        } else {
          assert.equal(tile.edgeRoles.right, 'trim-join');
          assert.equal(rightNeighbor.edgeRoles.left, 'trim-join');
        }

        // Verify matching interior ink-span "+" registration ticks on both sheets
        const ticksL = findInteriorSeamTicksMm(
          'vertical',
          jL.rightJoinPanelX,
          tile.panelRectMm.y,
          tile.panelRectMm.h,
          panels[tile.surface],
          buffers[tile.surface]
        );
        const ticksR = findInteriorSeamTicksMm(
          'vertical',
          jR.leftJoinPanelX,
          rightNeighbor.panelRectMm.y,
          rightNeighbor.panelRectMm.h,
          panels[rightNeighbor.surface],
          buffers[rightNeighbor.surface]
        );
        assert.deepEqual(ticksL, ticksR);
        verifiedJoins++;
      }

      // Vertical neighbor join verification (Top-to-Bottom)
      const bottomNeighbor = byKey.get(`${tile.surface}:${tile.row + 1}:${tile.col}`);
      if (bottomNeighbor) {
        const jT = getTileJoinCoordsMm(tile);
        const jB = getTileJoinCoordsMm(bottomNeighbor);
        assert.ok(jT.bottomJoinPanelY !== null && jB.topJoinPanelY !== null);
        assert.ok(
          Math.abs(jT.bottomJoinPanelY - jB.topJoinPanelY) < 1e-4,
          `Vertical seam mismatch on ${tile.id} -> ${bottomNeighbor.id}: ${jT.bottomJoinPanelY} vs ${jB.topJoinPanelY}`
        );

        if (cfg.overlapMm > 0) {
          assert.equal(tile.edgeRoles.bottom, 'under-tab');
          assert.equal(tile.overlapBottomMm, cfg.overlapMm);
          assert.equal(bottomNeighbor.edgeRoles.top, 'trim-join');
        } else {
          assert.equal(tile.edgeRoles.bottom, 'trim-join');
          assert.equal(bottomNeighbor.edgeRoles.top, 'trim-join');
        }

        const ticksT = findInteriorSeamTicksMm(
          'horizontal',
          jT.bottomJoinPanelY,
          tile.panelRectMm.x,
          tile.panelRectMm.w,
          panels[tile.surface],
          buffers[tile.surface]
        );
        const ticksB = findInteriorSeamTicksMm(
          'horizontal',
          jB.topJoinPanelY,
          bottomNeighbor.panelRectMm.x,
          bottomNeighbor.panelRectMm.w,
          panels[bottomNeighbor.surface],
          buffers[bottomNeighbor.surface]
        );
        assert.deepEqual(ticksT, ticksB);
        verifiedJoins++;
      }
    }

    assert.ok(verifiedJoins >= 2, 'Expected multiple multi-sheet joins to verify');
  }
});

test('Merdeka 118 BVH mesh is tallest corner illusion with aligned corner seams and B&W dot-gain safety', () => {
  const light = getLightVector('left-window');

  // Verify direct BVH hits across stepped podium plinth, main faceted shaft, and asymmetric spire
  const targets: Array<[number, number, number]> = [
    [0, -4.2, 0],
    [0, -1.5, 0],
    [0, 1.2, 0],
    [0.53, 3.6, -0.2],
  ];
  for (const [tx, ty, tz] of targets) {
    const dx = tx - 2.4;
    const dz = tz - 2.4;
    const len = Math.hypot(dx, dz);
    const hit = intersectMerdekaTower(2.4, ty, 2.4, dx / len, 0, dz / len);
    assert.equal(hit.hit, true, `Expected Merdeka 118 BVH hit at y=${ty}`);
    const lum = shadeMerdekaHit(hit, light, 6, 42);
    assert.ok(lum >= 0.16 && lum <= 0.9, `Luminance out of bounds at y=${ty}: ${lum}`);
  }

  // Strictly largest corner illusion in both virtual height and physical printed wall span
  const cubePanels = computePanelBoundsMm({
    ...DEFAULT_ROOM_CONFIG,
    illusionModel: 'maze-cube',
    cubeSizeCm: 54,
  });
  const towerConfig: RoomConfig = {
    ...DEFAULT_ROOM_CONFIG,
    illusionModel: 'merdeka-tower',
    cubeSizeCm: 54,
    eyeDistanceCm: 225,
  };
  const towerSpec = getVirtualCubeSpec(towerConfig);
  const towerPanels = computePanelBoundsMm(towerConfig);
  const towerVerdict = analyzeRoomOptics(towerConfig);

  assert.ok(Math.abs(towerSpec.halfHeight / towerSpec.halfWidth - MERDEKA_ASPECT) < 0.01);
  assert.ok(towerVerdict.effectiveCubeSizeCm >= 130);
  assert.ok(
    towerPanels.left.heightMm > cubePanels.left.heightMm * 1.8,
    `Expected Merdeka wall height (${towerPanels.left.heightMm}mm) >> cube (${cubePanels.left.heightMm}mm)`
  );
  assert.ok(
    towerPanels.left.offsetYMm >= towerConfig.corniceDropCm * 10,
    'Walls-only Merdeka 118 must clear plaster cornice'
  );

  // Corner seam continuity check between Left Wall right edge and Right Wall left edge
  const leftBuf = renderSurfacePanel(towerConfig, 'left', towerPanels, 4);
  const rightBuf = renderSurfacePanel(towerConfig, 'right', towerPanels, 4);
  let seamSamples = 0;
  let seamMatches = 0;
  const minOffset = Math.max(towerPanels.left.offsetYMm, towerPanels.right.offsetYMm);
  const maxEnd = Math.min(
    towerPanels.left.offsetYMm + towerPanels.left.heightMm,
    towerPanels.right.offsetYMm + towerPanels.right.heightMm
  );
  for (let yMm = minOffset + 20; yMm < maxEnd - 20; yMm += 15) {
    const pyL = Math.round(((yMm - towerPanels.left.offsetYMm) / towerPanels.left.heightMm) * (leftBuf.heightPx - 1));
    const pyR = Math.round(((yMm - towerPanels.right.offsetYMm) / towerPanels.right.heightMm) * (rightBuf.heightPx - 1));
    const mL = leftBuf.mask[pyL * leftBuf.widthPx + (leftBuf.widthPx - 1)];
    const mR = rightBuf.mask[pyR * rightBuf.widthPx + 0];
    seamSamples++;
    if (mL === mR) seamMatches++;
  }
  assert.ok(seamMatches / Math.max(1, seamSamples) >= 0.92, `Tower vertical corner seam mismatch: ${seamMatches}/${seamSamples}`);

  // All printer modes & lights must preserve 3-plane depth and avoid shadow crush
  const modes: RoomConfig['printerMode'][] = [
    'bw-laser-grayscale',
    'bw-inkjet-plain',
    'bw-crosshatch',
    'bw-high-contrast',
  ];
  const lights: RoomConfig['lightDirection'][] = [
    'left-window',
    'right-window',
    'overhead',
  ];
  for (const printerMode of modes) {
    for (const lightDirection of lights) {
      const v = analyzeRoomOptics({ ...towerConfig, printerMode, lightDirection });
      assert.equal(v.shadowSafeAfterDotGain, true, `Shadow crush on ${printerMode}/${lightDirection}`);
      assert.ok(v.depthReliabilityPct >= 90, `Low depth reliability (${v.depthReliabilityPct}%) on ${printerMode}/${lightDirection}`);
      assert.ok(v.planeSeparationGray >= 25, `Low plane separation (${v.planeSeparationGray}) on ${printerMode}/${lightDirection}`);
    }
  }

  // All ceiling modes & projection modes tile cleanly into A4 sheets
  for (const ceilingType of [
    'walls-only-plaster',
    'stepped-lbox-detached',
    'smooth-plaster-detached',
    'flat-slab-combined',
  ] as const) {
    for (const projectionMode of ['anamorphic-sweetspot', 'reverspective-wide'] as const) {
      const cfg: RoomConfig = { ...towerConfig, ceilingType, projectionMode, cubeSizeCm: 64 };
      const panels = computePanelBoundsMm(cfg);
      const bL = renderSurfacePanel(cfg, 'left', panels, 3);
      const bR = renderSurfacePanel(cfg, 'right', panels, 3);
      const bufs: Partial<Record<'left' | 'right' | 'ceiling', typeof bL>> = { left: bL, right: bR };
      if (panels.ceiling.enabled) {
        bufs.ceiling = renderSurfacePanel(cfg, 'ceiling', panels, 3);
      }
      const plan = buildA4TilingPlan(cfg, panels, bufs);
      assert.ok(plan.totalSheets >= 4 && plan.totalSheets <= 160, `Unexpected Merdeka sheet count: ${plan.totalSheets}`);
    }
  }
});

