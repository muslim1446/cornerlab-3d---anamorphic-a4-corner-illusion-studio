import type { RenderedPanelBuffer } from './rayProjector';
import type {
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TileSpec,
  TilingPlan,
} from './types';

export const A4_SHORT_MM = 210;
export const A4_LONG_MM = 297;

function chooseGridForOrientation(
  panelW: number,
  panelH: number,
  rawMarginMm: number,
  rawOverlapMm: number,
  orientation: 'portrait' | 'landscape'
) {
  const paperW = orientation === 'portrait' ? A4_SHORT_MM : A4_LONG_MM;
  const paperH = orientation === 'portrait' ? A4_LONG_MM : A4_SHORT_MM;
  const marginMm = Math.max(4, Math.min(24, rawMarginMm));
  // Budget inkjets have up to 14.5mm mechanical trailing-roller dead-zones on the bottom edge
  const bottomMarginMm = Math.max(marginMm, 19);
  const printW = Math.max(80, paperW - marginMm * 2);
  const printH = Math.max(80, paperH - marginMm - bottomMarginMm);
  const overlapMm = Math.max(0, Math.min(30, rawOverlapMm, Math.min(printW, printH) * 0.35));
  const stepW = Math.max(40, printW - overlapMm);
  const stepH = Math.max(40, printH - overlapMm);

  const cols = panelW <= printW ? 1 : Math.ceil((panelW - overlapMm) / stepW);
  const rows = panelH <= printH ? 1 : Math.ceil((panelH - overlapMm) / stepH);

  return {
    orientation,
    paperW,
    paperH,
    marginMm,
    bottomMarginMm,
    overlapMm,
    printW,
    printH,
    stepW,
    stepH,
    cols,
    rows,
    total: cols * rows,
  };
}

function surfaceLabel(surface: SurfaceId): string {
  if (surface === 'left') return 'Left Wall';
  if (surface === 'right') return 'Right Wall';
  return 'Ceiling';
}

function cornerHint(
  surface: SurfaceId,
  row: number,
  col: number,
  rows: number,
  cols: number
): string {
  if (surface === 'left' && col === cols - 1) return 'Right Edge = Corner Seam';
  if (surface === 'right' && col === 0) return 'Left Edge = Corner Seam';
  if (surface === 'ceiling' && row === 0 && col === 0) return 'Top-Left = Corner Datum';
  return 'Interior Tile';
}

function checkTileHasContent(
  panel: PanelBoundsMm,
  rect: { x: number; y: number; w: number; h: number },
  buffer?: RenderedPanelBuffer
): boolean {
  if (!buffer) return true;
  const x0 = Math.max(0, Math.floor((rect.x / panel.widthMm) * buffer.widthPx));
  const x1 = Math.min(
    buffer.widthPx,
    Math.ceil(((rect.x + rect.w) / panel.widthMm) * buffer.widthPx)
  );
  const y0 = Math.max(0, Math.floor((rect.y / panel.heightMm) * buffer.heightPx));
  const y1 = Math.min(
    buffer.heightPx,
    Math.ceil(((rect.y + rect.h) / panel.heightMm) * buffer.heightPx)
  );

  let active = 0;
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  for (let y = y0; y < y1; y++) {
    const rowOff = y * buffer.widthPx;
    for (let x = x0; x < x1; x++) {
      if (buffer.mask[rowOff + x] === 1) active++;
    }
  }
  return active >= 16 && active / area >= 0.0015;
}

/**
 * Slices each enabled wall/ceiling panel into calibrated A4 sheets with overlap glue tabs and registration marks.
 * Prunes blank border tiles outside cut-out silhouettes and cleanly disables zero-content panels.
 */
export function buildA4TilingPlan(
  config: RoomConfig,
  panels: Record<SurfaceId, PanelBoundsMm>,
  renderedBuffers?: Partial<Record<SurfaceId, RenderedPanelBuffer>>
): TilingPlan {
  const resolvedPanels: Record<SurfaceId, PanelBoundsMm> = {
    left: { ...panels.left },
    right: { ...panels.right },
    ceiling: { ...panels.ceiling },
  };
  const tiles: TileSpec[] = [];
  const sheetsBySurface: Record<SurfaceId, number> = { left: 0, right: 0, ceiling: 0 };
  const chosenOrientationBySurface: Record<SurfaceId, 'portrait' | 'landscape'> = {
    left: 'portrait',
    right: 'portrait',
    ceiling: 'portrait',
  };

  let skippedBlankSheets = 0;

  for (const surface of ['left', 'right', 'ceiling'] as SurfaceId[]) {
    const panel = resolvedPanels[surface];
    if (!panel.enabled || panel.widthMm <= 0 || panel.heightMm <= 0) {
      resolvedPanels[surface].enabled = false;
      continue;
    }

    const portrait = chooseGridForOrientation(
      panel.widthMm,
      panel.heightMm,
      config.printerMarginMm,
      config.overlapMm,
      'portrait'
    );
    const landscape = chooseGridForOrientation(
      panel.widthMm,
      panel.heightMm,
      config.printerMarginMm,
      config.overlapMm,
      'landscape'
    );

    const chosen =
      config.paperOrientation === 'portrait'
        ? portrait
        : config.paperOrientation === 'landscape'
          ? landscape
          : landscape.total < portrait.total
            ? landscape
            : portrait;

    chosenOrientationBySurface[surface] = chosen.orientation;
    const prefix = surface === 'left' ? 'L' : surface === 'right' ? 'R' : 'C';

    const surfaceCandidates: TileSpec[] = [];
    const keptGrid = new Set<string>();

    for (let r = 0; r < chosen.rows; r++) {
      for (let c = 0; c < chosen.cols; c++) {
        const startX = c * chosen.stepW;
        const startY = r * chosen.stepH;
        const rectW = Math.min(chosen.printW, panel.widthMm - startX);
        const rectH = Math.min(chosen.printH, panel.heightMm - startY);
        const panelRectMm = {
          x: Math.max(0, startX),
          y: Math.max(0, startY),
          w: Math.max(1, rectW),
          h: Math.max(1, rectH),
        };

        const hasContent = checkTileHasContent(
          panel,
          panelRectMm,
          renderedBuffers?.[surface]
        );

        if (!hasContent) {
          skippedBlankSheets++;
          continue;
        }

        keptGrid.add(`${r}:${c}`);
        surfaceCandidates.push({
          id: `${prefix}-R${r + 1}C${c + 1}`,
          surface,
          surfaceLabel: surfaceLabel(surface),
          row: r,
          col: c,
          totalRows: chosen.rows,
          totalCols: chosen.cols,
          orientation: chosen.orientation,
          paperWidthMm: chosen.paperW,
          paperHeightMm: chosen.paperH,
          marginMm: chosen.marginMm,
          bottomMarginMm: chosen.bottomMarginMm,
          printableWidthMm: chosen.printW,
          printableHeightMm: chosen.printH,
          overlapLeftMm: 0,
          overlapRightMm: 0,
          overlapBottomMm: 0,
          edgeRoles: { left: 'outer', right: 'outer', top: 'outer', bottom: 'outer' },
          panelRectMm,
          cornerEdgeHint: cornerHint(surface, r, c, chosen.rows, chosen.cols),
          hasContent: true,
        });
      }
    }

    const isCombinedCeiling = surface === 'ceiling' && panel.offsetXMm <= 1 && panel.offsetYMm <= 1;

    for (const tile of surfaceCandidates) {
      const hasLeft = keptGrid.has(`${tile.row}:${tile.col - 1}`);
      const hasRight = keptGrid.has(`${tile.row}:${tile.col + 1}`);
      const hasTop = keptGrid.has(`${tile.row - 1}:${tile.col}`);
      const hasBottom = keptGrid.has(`${tile.row + 1}:${tile.col}`);

      const ov = chosen.overlapMm;

      // Vertical seam role (all surfaces mount top-to-bottom: row r keeps bottom under-tab, row r+1 trims top)
      const topRole =
        hasTop
          ? 'trim-join'
          : isCombinedCeiling && tile.row === 0
            ? 'corner-cut'
            : 'outer';
      const bottomRole = hasBottom && ov > 0 ? 'under-tab' : hasBottom ? 'trim-join' : 'outer';
      const overlapBottomMm = bottomRole === 'under-tab' ? ov : 0;

      // Horizontal seam role follows corner-outward mounting:
      // Left Wall: Right-to-Left (col cols-1 = 90° corner cut; col c+1 keeps left under-tab; col c trims right)
      // Right Wall / Ceiling: Left-to-Right (col 0 = 90° corner cut; col c keeps right under-tab; col c+1 trims left)
      let leftRole: TileSpec['edgeRoles']['left'] = 'outer';
      let rightRole: TileSpec['edgeRoles']['right'] = 'outer';
      let overlapLeftMm = 0;
      let overlapRightMm = 0;

      if (surface === 'left') {
        rightRole =
          tile.col === chosen.cols - 1
            ? 'corner-cut'
            : hasRight
              ? 'trim-join'
              : 'outer';
        leftRole = hasLeft && ov > 0 ? 'under-tab' : hasLeft ? 'trim-join' : 'outer';
        overlapLeftMm = leftRole === 'under-tab' ? ov : 0;
      } else {
        leftRole =
          tile.col === 0 && (surface === 'right' || isCombinedCeiling)
            ? 'corner-cut'
            : hasLeft
              ? 'trim-join'
              : 'outer';
        rightRole = hasRight && ov > 0 ? 'under-tab' : hasRight ? 'trim-join' : 'outer';
        overlapRightMm = rightRole === 'under-tab' ? ov : 0;
      }

      tile.overlapLeftMm = overlapLeftMm;
      tile.overlapRightMm = overlapRightMm;
      tile.overlapBottomMm = overlapBottomMm;
      tile.edgeRoles = {
        left: leftRole,
        right: rightRole,
        top: topRole,
        bottom: bottomRole,
      };

      tiles.push(tile);
      sheetsBySurface[surface]++;
    }

    if (sheetsBySurface[surface] === 0) {
      resolvedPanels[surface].enabled = false;
    }
  }

  return {
    panels: resolvedPanels,
    tiles,
    totalSheets: tiles.length,
    skippedBlankSheets,
    sheetsBySurface,
    chosenOrientationBySurface,
  };
}

export interface TileJoinCoordsMm {
  /** Sheet-local X offset (from left edge of printable artwork, in mm) for left seam target or cut */
  leftSeamLocalX: number | null;
  /** Sheet-local X offset (from left edge of printable artwork, in mm) for right seam target or cut */
  rightSeamLocalX: number | null;
  /** Sheet-local Y offset (from top edge of printable artwork, in mm) for top seam target or cut */
  topSeamLocalY: number | null;
  /** Sheet-local Y offset (from top edge of printable artwork, in mm) for bottom seam target or cut */
  bottomSeamLocalY: number | null;
  /** Panel-space X (in mm) of the left active join line, if this tile connects left */
  leftJoinPanelX: number | null;
  /** Panel-space X (in mm) of the right active join line, if this tile connects right */
  rightJoinPanelX: number | null;
  /** Panel-space Y (in mm) of the top active join line, if this tile connects top */
  topJoinPanelY: number | null;
  /** Panel-space Y (in mm) of the bottom active join line, if this tile connects bottom */
  bottomJoinPanelY: number | null;
}

/**
 * Computes exact sheet-local and panel-space seam alignment coordinates so adjacent sheets
 * share identical 0.0mm registration crosshair positions on BOTH under-tabs and cut edges.
 */
export function getTileJoinCoordsMm(tile: TileSpec): TileJoinCoordsMm {
  const hasLeftJoin =
    tile.edgeRoles.left === 'under-tab' || tile.edgeRoles.left === 'trim-join';
  const hasRightJoin =
    tile.edgeRoles.right === 'under-tab' || tile.edgeRoles.right === 'trim-join';
  const hasTopJoin =
    tile.edgeRoles.top === 'under-tab' || tile.edgeRoles.top === 'trim-join';
  const hasBottomJoin =
    tile.edgeRoles.bottom === 'under-tab' || tile.edgeRoles.bottom === 'trim-join';

  const leftSeamLocalX = hasLeftJoin
    ? tile.edgeRoles.left === 'under-tab'
      ? tile.overlapLeftMm
      : 0
    : null;
  const rightSeamLocalX = hasRightJoin
    ? tile.edgeRoles.right === 'under-tab'
      ? tile.panelRectMm.w - tile.overlapRightMm
      : tile.panelRectMm.w
    : null;
  const topSeamLocalY = hasTopJoin ? 0 : null;
  const bottomSeamLocalY = hasBottomJoin
    ? tile.edgeRoles.bottom === 'under-tab'
      ? tile.panelRectMm.h - tile.overlapBottomMm
      : tile.panelRectMm.h
    : null;

  return {
    leftSeamLocalX,
    rightSeamLocalX,
    topSeamLocalY,
    bottomSeamLocalY,
    leftJoinPanelX: leftSeamLocalX !== null ? tile.panelRectMm.x + leftSeamLocalX : null,
    rightJoinPanelX: rightSeamLocalX !== null ? tile.panelRectMm.x + rightSeamLocalX : null,
    topJoinPanelY: topSeamLocalY !== null ? tile.panelRectMm.y + topSeamLocalY : null,
    bottomJoinPanelY:
      bottomSeamLocalY !== null ? tile.panelRectMm.y + bottomSeamLocalY : null,
  };
}

/**
 * Finds deterministic 25% / 50% / 75% registration crosshair positions along the ink-active span
 * of an internal seam line so silhouette corner cutouts never discard all alignment marks.
 */
export function findInteriorSeamTicksMm(
  axis: 'vertical' | 'horizontal',
  fixedPanelCoordMm: number,
  rangeStartMm: number,
  rangeLengthMm: number,
  panelBounds: PanelBoundsMm,
  buffer?: RenderedPanelBuffer
): number[] {
  if (!buffer || rangeLengthMm <= 12) return [];

  if (axis === 'vertical') {
    const px = Math.max(
      0,
      Math.min(
        buffer.widthPx - 1,
        Math.round((fixedPanelCoordMm / panelBounds.widthMm) * (buffer.widthPx - 1))
      )
    );
    const y0 = Math.max(
      0,
      Math.floor((rangeStartMm / panelBounds.heightMm) * (buffer.heightPx - 1))
    );
    const y1 = Math.min(
      buffer.heightPx - 1,
      Math.ceil(((rangeStartMm + rangeLengthMm) / panelBounds.heightMm) * (buffer.heightPx - 1))
    );
    let firstActive = -1;
    let lastActive = -1;
    for (let y = y0; y <= y1; y++) {
      if (buffer.mask[y * buffer.widthPx + px] === 1) {
        if (firstActive === -1) firstActive = y;
        lastActive = y;
      }
    }
    if (firstActive === -1 || lastActive <= firstActive) return [];
    const minMm = (firstActive / Math.max(1, buffer.heightPx - 1)) * panelBounds.heightMm - rangeStartMm;
    const maxMm = (lastActive / Math.max(1, buffer.heightPx - 1)) * panelBounds.heightMm - rangeStartMm;
    const span = maxMm - minMm;
    if (span < 16) return [];
    const fractions = span >= 95 ? [0.25, 0.5, 0.75] : [0.5];
    return fractions.map((f) => minMm + span * f);
  }

  const py = Math.max(
    0,
    Math.min(
      buffer.heightPx - 1,
      Math.round((fixedPanelCoordMm / panelBounds.heightMm) * (buffer.heightPx - 1))
    )
  );
  const x0 = Math.max(
    0,
    Math.floor((rangeStartMm / panelBounds.widthMm) * (buffer.widthPx - 1))
  );
  const x1 = Math.min(
    buffer.widthPx - 1,
    Math.ceil(((rangeStartMm + rangeLengthMm) / panelBounds.widthMm) * (buffer.widthPx - 1))
  );
  let firstActive = -1;
  let lastActive = -1;
  const rowOff = py * buffer.widthPx;
  for (let x = x0; x <= x1; x++) {
    if (buffer.mask[rowOff + x] === 1) {
      if (firstActive === -1) firstActive = x;
      lastActive = x;
    }
  }
  if (firstActive === -1 || lastActive <= firstActive) return [];
  const minMm = (firstActive / Math.max(1, buffer.widthPx - 1)) * panelBounds.widthMm - rangeStartMm;
  const maxMm = (lastActive / Math.max(1, buffer.widthPx - 1)) * panelBounds.widthMm - rangeStartMm;
  const span = maxMm - minMm;
  if (span < 16) return [];
  const fractions = span >= 95 ? [0.25, 0.5, 0.75] : [0.5];
  return fractions.map((f) => minMm + span * f);
}
