import { jsPDF } from 'jspdf';
import {
  findInteriorSeamTicksMm,
  getTileJoinCoordsMm,
} from './a4Tiler';
import {
  computePanelBoundsMm,
  renderSurfacePanel,
  type RenderedPanelBuffer,
} from './rayProjector';
import type {
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TileSpec,
  TilingPlan,
} from './types';
import { buildVoxelVolume } from './voxelScene';

/**
 * Draws a single calibrated A4 tile onto an HTMLCanvasElement at the requested pixels-per-mm scale.
 */
export function drawA4TileToCanvas(
  canvas: HTMLCanvasElement,
  tile: TileSpec,
  panelBuffer: RenderedPanelBuffer,
  panelBounds: PanelBoundsMm,
  config: RoomConfig,
  pxPerMm: number,
  includeCalibrationRuler: boolean
): void {
  const wPx = Math.round(tile.paperWidthMm * pxPerMm);
  const hPx = Math.round(tile.paperHeightMm * pxPerMm);
  canvas.width = wPx;
  canvas.height = hPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Pure white A4 paper
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, wPx, hPx);

  const mPx = tile.marginMm * pxPerMm;
  const printWPx = tile.printableWidthMm * pxPerMm;
  const printHPx = tile.printableHeightMm * pxPerMm;
  const rw = tile.panelRectMm.w * pxPerMm;
  const rh = tile.panelRectMm.h * pxPerMm;
  const xL = mPx;
  const xR = mPx + rw;
  const yT = mPx;
  const yB = mPx + rh;

  // Draw the rendered panel slice into a temporary canvas so we can crop cleanly
  const offCanvas = document.createElement('canvas');
  offCanvas.width = panelBuffer.widthPx;
  offCanvas.height = panelBuffer.heightPx;
  const offCtx = offCanvas.getContext('2d');
  if (offCtx) {
    const imgData = new ImageData(
      new Uint8ClampedArray(panelBuffer.rgba),
      panelBuffer.widthPx,
      panelBuffer.heightPx
    );
    offCtx.putImageData(imgData, 0, 0);

    const sx = (tile.panelRectMm.x / panelBounds.widthMm) * panelBuffer.widthPx;
    const sy = (tile.panelRectMm.y / panelBounds.heightMm) * panelBuffer.heightPx;
    const sw = (tile.panelRectMm.w / panelBounds.widthMm) * panelBuffer.widthPx;
    const sh = (tile.panelRectMm.h / panelBounds.heightMm) * panelBuffer.heightPx;

    ctx.save();
    ctx.beginPath();
    ctx.rect(mPx, mPx, printWPx, printHPx);
    ctx.clip();
    ctx.drawImage(offCanvas, sx, sy, sw, sh, mPx, mPx, rw, rh);

    // Draw crisp dashed scissor cut-line along outer silhouette edges (closed loop up to tile edges)
    const x0 = Math.max(0, Math.floor(sx));
    const x1 = Math.min(panelBuffer.widthPx - 1, Math.ceil(sx + sw));
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(panelBuffer.heightPx - 1, Math.ceil(sy + sh));

    ctx.fillStyle = '#191917';
    const dotSize = Math.max(1.4, pxPerMm * 0.48);
    const stepSample = Math.max(1, Math.floor((x1 - x0) / 420));
    for (let py = y0; py <= y1; py += stepSample) {
      const row = py * panelBuffer.widthPx;
      for (let px = x0; px <= x1; px += stepSample) {
        const m = panelBuffer.mask[row + px];
        if (m === 0) {
          const leftM = px - stepSample >= 0 ? panelBuffer.mask[row + px - stepSample] : 0;
          const rightM = px + stepSample < panelBuffer.widthPx ? panelBuffer.mask[row + px + stepSample] : 0;
          const topM = py - stepSample >= 0 ? panelBuffer.mask[(py - stepSample) * panelBuffer.widthPx + px] : 0;
          const botM = py + stepSample < panelBuffer.heightPx ? panelBuffer.mask[(py + stepSample) * panelBuffer.widthPx + px] : 0;
          if (
            (leftM === 1 || rightM === 1 || topM === 1 || botM === 1) &&
            ((px + py) % (stepSample * 5) < stepSample * 3)
          ) {
            const dx = mPx + ((px - sx) / sw) * rw;
            const dy = mPx + ((py - sy) / sh) * rh;
            ctx.fillRect(dx - dotSize * 0.5, dy - dotSize * 0.5, dotSize, dotSize);
          }
        }
      }
    }
    ctx.restore();
  }

  // Faint non-cut outer printable boundary guide
  ctx.strokeStyle = '#B8B4AA';
  ctx.lineWidth = Math.max(1, pxPerMm * 0.22);
  ctx.setLineDash([3.5 * pxPerMm, 3 * pxPerMm]);
  ctx.strokeRect(xL, yT, rw, rh);
  ctx.setLineDash([]);

  // Vector scissors mark, drawn once at the start of a genuine cut line.
  // Using a vector glyph keeps it consistent in the preview, PNG export and PDF.
  const drawScissorGlyph = (
    cx: number,
    cy: number,
    angleRad: number,
    sizeMm = 5.8
  ) => {
    const u = sizeMm * pxPerMm;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const traceGlyph = () => {
      // Crossed blades with open tips pointing along the cut line.
      ctx.beginPath();
      ctx.moveTo(-0.12 * u, -0.08 * u);
      ctx.lineTo(0.5 * u, 0.18 * u);
      ctx.moveTo(-0.12 * u, 0.08 * u);
      ctx.lineTo(0.5 * u, -0.18 * u);
      ctx.stroke();

      // Finger loops and their short stems.
      ctx.beginPath();
      ctx.arc(-0.27 * u, -0.18 * u, 0.12 * u, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-0.27 * u, 0.18 * u, 0.12 * u, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-0.17 * u, -0.13 * u);
      ctx.lineTo(-0.12 * u, -0.08 * u);
      ctx.moveTo(-0.17 * u, 0.13 * u);
      ctx.lineTo(-0.12 * u, 0.08 * u);
      ctx.stroke();

      // Pivot.
      ctx.beginPath();
      ctx.arc(0, 0, 0.05 * u, 0, Math.PI * 2);
      ctx.stroke();
    };

    // White halo keeps the mark legible over dark printed artwork.
    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineWidth = Math.max(3, pxPerMm * 1.1);
    traceGlyph();

    ctx.strokeStyle = '#191917';
    ctx.lineWidth = Math.max(1.5, pxPerMm * 0.38);
    traceGlyph();
    ctx.restore();
  };

  // Gray dashed lines are alignment targets only: they are never cut.
  const drawNoCutDash = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.save();
    ctx.setLineDash([2.4 * pxPerMm, 1.8 * pxPerMm]);
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = Math.max(2.4, pxPerMm * 0.78);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = '#66635C';
    ctx.lineWidth = Math.max(1.25, pxPerMm * 0.4);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };

  // Crisp SOLID black cut lines for 'corner-cut' and 'trim-join' edges so white margins never trap stripes
  const hasTopCut =
    tile.edgeRoles.top === 'corner-cut' || tile.edgeRoles.top === 'trim-join';

  const drawSolidCutEdge = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    outDx: number,
    outDy: number,
    label: string,
    alignRightOnTop = false
  ) => {
    ctx.strokeStyle = '#191917';
    ctx.lineWidth = Math.max(1.8, pxPerMm * 0.52);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const midX = (x1 + x2) * 0.5;
    const midY = (y1 + y2) * 0.5;
    const isVert = Math.abs(x1 - x2) < 1;

    // Scissors sit just inside the print area, next to the start of this cut line.
    if (isVert) {
      drawScissorGlyph(
        x1 - outDx * 2.8 * pxPerMm,
        y1 + 8.4 * pxPerMm,
        Math.PI / 2
      );
    } else {
      drawScissorGlyph(x1 + 3.4 * pxPerMm, y1 + 1.6 * pxPerMm, 0);
    }

    ctx.save();
    ctx.fillStyle = '#191917';
    ctx.font = `700 ${Math.round(2.4 * pxPerMm)}px sans-serif`;
    if (isVert) {
      ctx.textAlign = 'center';
      ctx.translate(midX + outDx * 2.5 * pxPerMm, midY);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(label, 0, 0, Math.max(20, rh - 12 * pxPerMm));
    } else if (alignRightOnTop) {
      ctx.textAlign = 'right';
      const maxTopCutW = Math.max(18, rw * 0.44);
      const compactLabel = rw < 85 * pxPerMm ? 'CUT TOP' : label;
      ctx.fillText(
        compactLabel,
        xR,
        Math.max(4.2 * pxPerMm, y1 + outDy * 2.3 * pxPerMm),
        maxTopCutW
      );
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(label, midX, midY + outDy * 2.3 * pxPerMm, Math.max(20, rw - 8 * pxPerMm));
    }
    ctx.restore();
  };

  if (tile.edgeRoles.left === 'corner-cut') {
    drawSolidCutEdge(xL, yT, xL, yB, -1, 0, 'CUT FLUSH · 90° CORNER SEAM');
  } else if (tile.edgeRoles.left === 'trim-join') {
    drawSolidCutEdge(xL, yT, xL, yB, -1, 0, 'CUT MARGIN · LAY OVER TAB');
  }

  if (tile.edgeRoles.right === 'corner-cut') {
    drawSolidCutEdge(xR, yT, xR, yB, 1, 0, 'CUT FLUSH · 90° CORNER SEAM');
  } else if (tile.edgeRoles.right === 'trim-join') {
    drawSolidCutEdge(xR, yT, xR, yB, 1, 0, 'CUT MARGIN · LAY OVER TAB');
  }

  if (tile.edgeRoles.top === 'corner-cut') {
    drawSolidCutEdge(xL, yT, xR, yT, 0, -1, 'CUT TOP · 90° CEILING CREASE', true);
  } else if (tile.edgeRoles.top === 'trim-join') {
    drawSolidCutEdge(xL, yT, xR, yT, 0, -1, 'CUT TOP · LAY OVER ABOVE', true);
  }

  // Exact seam coordinates shared 0.0mm across neighbor sheets
  const joins = getTileJoinCoordsMm(tile);

  const drawHaloText = (
    text: string,
    tx: number,
    ty: number,
    maxWidth: number,
    fill = '#191917'
  ) => {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(2, pxPerMm * 0.75);
    ctx.strokeText(text, tx, ty, maxWidth);
    ctx.fillStyle = fill;
    ctx.fillText(text, tx, ty, maxWidth);
  };

  // Draw DASHED overlap target lines on UNDER-TAB edges
  if (tile.edgeRoles.left === 'under-tab' && joins.leftSeamLocalX !== null) {
    const ovX = xL + joins.leftSeamLocalX * pxPerMm;
    drawNoCutDash(ovX, yT, ovX, yB);

    ctx.save();
    ctx.translate(xL + (joins.leftSeamLocalX * 0.5) * pxPerMm, yT + rh * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `600 ${Math.round(2.3 * pxPerMm)}px sans-serif`;
    ctx.textAlign = 'center';
    drawHaloText(
      `DO NOT CUT · ${tile.overlapLeftMm}mm TAB · ALIGN NEXT SHEET TO DASH`,
      0,
      0.8 * pxPerMm,
      Math.max(24, rh - 14 * pxPerMm),
      '#57544D'
    );
    ctx.restore();
  }

  if (tile.edgeRoles.right === 'under-tab' && joins.rightSeamLocalX !== null) {
    const ovX = xL + joins.rightSeamLocalX * pxPerMm;
    drawNoCutDash(ovX, yT, ovX, yB);

    ctx.save();
    ctx.translate(ovX + (tile.overlapRightMm * 0.5) * pxPerMm, yT + rh * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `600 ${Math.round(2.3 * pxPerMm)}px sans-serif`;
    ctx.textAlign = 'center';
    drawHaloText(
      `DO NOT CUT · ${tile.overlapRightMm}mm TAB · ALIGN NEXT SHEET TO DASH`,
      0,
      0.8 * pxPerMm,
      Math.max(24, rh - 14 * pxPerMm),
      '#57544D'
    );
    ctx.restore();
  }

  if (tile.edgeRoles.bottom === 'under-tab' && joins.bottomSeamLocalY !== null) {
    const ovY = yT + joins.bottomSeamLocalY * pxPerMm;
    drawNoCutDash(xL, ovY, xR, ovY);

    ctx.save();
    ctx.font = `600 ${Math.round(2.3 * pxPerMm)}px sans-serif`;
    ctx.textAlign = 'center';
    const tabLabel =
      rw < 95 * pxPerMm
        ? `${tile.overlapBottomMm}mm TAB · DO NOT CUT`
        : `DO NOT CUT · ${tile.overlapBottomMm}mm TAB · ALIGN NEXT SHEET TO DASH`;
    drawHaloText(
      tabLabel,
      xL + rw * 0.5,
      ovY + (tile.overlapBottomMm * 0.62) * pxPerMm,
      Math.max(16, rw - 8 * pxPerMm),
      '#57544D'
    );
    ctx.restore();
  }

  // Exact matching registration crosshair (+) helper with crisp contrast halo so marks read over dark/light shading
  const drawCross = (cx: number, cy: number, radiusMm = 2.8) => {
    const r = radiusMm * pxPerMm;
    ctx.save();
    // Subtle white halo behind cross so it never vanishes on black corridors
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = Math.max(2, pxPerMm * 0.65);
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    ctx.strokeStyle = '#191917';
    ctx.lineWidth = Math.max(1, pxPerMm * 0.28);
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  // Draw corner crosshairs AT THE EXACT JOIN INTERSECTION COORDINATES (never 10mm offset!)
  const cornerXCoords = [
    joins.leftSeamLocalX !== null ? xL + joins.leftSeamLocalX * pxPerMm : xL,
    joins.rightSeamLocalX !== null ? xL + joins.rightSeamLocalX * pxPerMm : xR,
  ];
  const cornerYCoords = [
    joins.topSeamLocalY !== null ? yT + joins.topSeamLocalY * pxPerMm : yT,
    joins.bottomSeamLocalY !== null ? yT + joins.bottomSeamLocalY * pxPerMm : yB,
  ];

  for (const cx of cornerXCoords) {
    for (const cy of cornerYCoords) {
      drawCross(cx, cy, 2.8);
    }
  }

  // Draw surviving interior micro-crosshairs along every active join edge inside the ink silhouette
  if (joins.leftSeamLocalX !== null && joins.leftJoinPanelX !== null) {
    const ticks = findInteriorSeamTicksMm(
      'vertical',
      joins.leftJoinPanelX,
      tile.panelRectMm.y,
      tile.panelRectMm.h,
      panelBounds,
      panelBuffer
    );
    for (const ty of ticks) {
      drawCross(xL + joins.leftSeamLocalX * pxPerMm, yT + ty * pxPerMm, 2.0);
    }
  }
  if (joins.rightSeamLocalX !== null && joins.rightJoinPanelX !== null) {
    const ticks = findInteriorSeamTicksMm(
      'vertical',
      joins.rightJoinPanelX,
      tile.panelRectMm.y,
      tile.panelRectMm.h,
      panelBounds,
      panelBuffer
    );
    for (const ty of ticks) {
      drawCross(xL + joins.rightSeamLocalX * pxPerMm, yT + ty * pxPerMm, 2.0);
    }
  }
  if (joins.topSeamLocalY !== null && joins.topJoinPanelY !== null) {
    const ticks = findInteriorSeamTicksMm(
      'horizontal',
      joins.topJoinPanelY,
      tile.panelRectMm.x,
      tile.panelRectMm.w,
      panelBounds,
      panelBuffer
    );
    for (const tx of ticks) {
      drawCross(xL + tx * pxPerMm, yT + joins.topSeamLocalY * pxPerMm, 2.0);
    }
  }
  if (joins.bottomSeamLocalY !== null && joins.bottomJoinPanelY !== null) {
    const ticks = findInteriorSeamTicksMm(
      'horizontal',
      joins.bottomJoinPanelY,
      tile.panelRectMm.x,
      tile.panelRectMm.w,
      panelBounds,
      panelBuffer
    );
    for (const tx of ticks) {
      drawCross(xL + tx * pxPerMm, yT + joins.bottomSeamLocalY * pxPerMm, 2.0);
    }
  }

  // Header metadata printed neatly in top margin (bounded away from any right-aligned top cut label)
  ctx.fillStyle = '#191917';
  ctx.font = `600 ${Math.round(2.85 * pxPerMm)}px monospace`;
  ctx.textAlign = 'left';
  const maxHeaderW = hasTopCut ? Math.max(18, rw * 0.52) : printWPx;
  const headerText =
    rw < 85 * pxPerMm
      ? `${tile.id} · R${tile.row + 1}C${tile.col + 1}`
      : `${tile.id}  |  ${tile.surfaceLabel.toUpperCase()}  |  R${tile.row + 1}/${tile.totalRows} C${tile.col + 1}/${tile.totalCols}`;
  ctx.fillText(
    headerText,
    mPx,
    Math.max(4.2 * pxPerMm, mPx - 2.3 * pxPerMm),
    maxHeaderW
  );

  // 100.0mm Scale Verification Bar kept safely above 14.5mm cheap-inkjet bottom roller dead-zone
  if (includeCalibrationRuler) {
    const safeBotMm = Math.max(16.2, (tile.bottomMarginMm ?? 19) - 2.4);
    const barY = hPx - safeBotMm * pxPerMm;
    const barX = mPx;
    const barLen = Math.min(100 * pxPerMm, wPx - mPx * 2);
    ctx.strokeStyle = '#191917';
    ctx.lineWidth = Math.max(1.2, pxPerMm * 0.35);
    ctx.beginPath();
    ctx.moveTo(barX, barY);
    ctx.lineTo(barX + barLen, barY);
    for (let mm = 0; mm <= 100; mm += 10) {
      const tx = barX + mm * pxPerMm;
      if (tx <= barX + barLen + 0.5) {
        const tickH = mm % 50 === 0 ? 1.8 * pxPerMm : 1.1 * pxPerMm;
        ctx.moveTo(tx, barY - tickH);
        ctx.lineTo(tx, barY + tickH * 0.35);
      }
    }
    ctx.stroke();

    ctx.fillStyle = '#191917';
    ctx.font = `600 ${Math.round(2.35 * pxPerMm)}px monospace`;
    ctx.textAlign = 'left';
    const availTextW = Math.max(20, wPx - mPx - (barX + barLen + 3 * pxPerMm));
    ctx.fillText(
      `100.0mm SCALE (PRINT 100%) · ${config.printerMode}`,
      barX + barLen + 3 * pxPerMm,
      barY + 0.75 * pxPerMm,
      availTextW
    );
  }
}

/**
 * Generates and downloads a calibrated multi-page A4 PDF pack using high-resolution raytraced tiles.
 */
export async function exportTilingPlanToPdf(
  config: RoomConfig,
  plan: TilingPlan,
  onProgress?: (pct: number) => void
): Promise<void> {
  if (plan.tiles.length === 0) return;

  const panels = computePanelBoundsMm(config);
  const vol =
    config.illusionModel === 'merdeka-tower'
      ? undefined
      : buildVoxelVolume(config.illusionModel, config.mazeDensity, config.mazeSeed);

  const maxPanelCm = Math.max(
    panels.left.enabled ? Math.max(panels.left.widthMm, panels.left.heightMm) / 10 : 0,
    panels.right.enabled ? Math.max(panels.right.widthMm, panels.right.heightMm) / 10 : 0,
    panels.ceiling.enabled ? Math.max(panels.ceiling.widthMm, panels.ceiling.heightMm) / 10 : 0,
    1
  );
  // High-DPI panel buffers (up to 38 px/cm, bounded cleanly to <=4200px for 2m+ towers)
  const exportPxPerCm = Math.max(18, Math.min(38, Math.floor(4200 / maxPanelCm)));
  const buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>> = {};
  const surfacesToRender: SurfaceId[] = ['left', 'right'];
  if (panels.ceiling.enabled) surfacesToRender.push('ceiling');

  for (let i = 0; i < surfacesToRender.length; i++) {
    const s = surfacesToRender[i];
    buffers[s] = renderSurfacePanel(config, s, panels, exportPxPerCm, vol);
    onProgress?.(Math.round(((i + 1) / (surfacesToRender.length + plan.tiles.length)) * 100));
    await new Promise((r) => setTimeout(r, 0));
  }

  const first = plan.tiles[0];
  const pdf = new jsPDF({
    orientation: first.orientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const tempCanvas = document.createElement('canvas');
  const pxPerMm = 5.8; // ~147 DPI calibrated A4 canvas output

  for (let i = 0; i < plan.tiles.length; i++) {
    const tile = plan.tiles[i];
    const buf = buffers[tile.surface];
    if (!buf) continue;

    if (i > 0) {
      pdf.addPage('a4', tile.orientation);
    }

    drawA4TileToCanvas(
      tempCanvas,
      tile,
      buf,
      panels[tile.surface],
      config,
      pxPerMm,
      true
    );

    const dataUrl = tempCanvas.toDataURL('image/png');
    pdf.addImage(
      dataUrl,
      'PNG',
      0,
      0,
      tile.paperWidthMm,
      tile.paperHeightMm,
      undefined,
      'FAST'
    );
    onProgress?.(
      Math.round(
        ((surfacesToRender.length + i + 1) /
          (surfacesToRender.length + plan.tiles.length)) *
          100
      )
    );
    await new Promise((r) => setTimeout(r, 0));
  }

  pdf.save(`CornerLab3D_${config.illusionModel}_${plan.totalSheets}xA4.pdf`);
}
