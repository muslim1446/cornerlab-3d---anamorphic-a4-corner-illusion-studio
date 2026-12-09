import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Video,
  Scissors,
  Layers,
} from 'lucide-react';
import {
  buildAssemblyTimeline,
  sampleAssemblyState,
  type AssemblyWorkflow,
  type SampledAssemblyFrame,
} from '../engine/assemblyAnimator';
import { WALL_COLOR_HEX } from '../engine/opticsAnalysis';
import { getEyePositionCm, type RenderedPanelBuffer } from '../engine/rayProjector';
import { drawA4TileToCanvas } from '../engine/sheetRenderer';
import type {
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TileSpec,
  TilingPlan,
} from '../engine/types';

interface AssemblyVideoPlayerProps {
  config: RoomConfig;
  panels: Record<SurfaceId, PanelBoundsMm>;
  buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>>;
  tilingPlan: TilingPlan;
}

interface Cam3D {
  ex: number;
  ey: number;
  ez: number;
  tx: number;
  ty: number;
  tz: number;
  fovScale: number;
}

function project3D(
  x: number,
  y: number,
  z: number,
  cam: Cam3D,
  cx: number,
  cy: number
): [number, number, number] | null {
  // Right-handed camera basis looking from (ex, ey, ez) toward (tx, ty, tz)
  const fx = cam.tx - cam.ex;
  const fy = cam.ty - cam.ey;
  const fz = cam.tz - cam.ez;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  const fwdX = fx / fLen;
  const fwdY = fy / fLen;
  const fwdZ = fLen ? fz / fLen : 0;

  // right = normalize(cross(fwd, (0, 1, 0)))
  let rx = fwdY * 0 - fwdZ * 1;
  let ry = fwdZ * 0 - fwdX * 0;
  let rz = fwdX * 1 - fwdY * 0;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // up = cross(right, fwd)
  const ux = ry * fwdZ - rz * fwdY;
  const uy = rz * fwdX - rx * fwdZ;
  const uz = rx * fwdY - ry * fwdX;

  const dx = x - cam.ex;
  const dy = y - cam.ey;
  const dz = z - cam.ez;

  const camZ = dx * fwdX + dy * fwdY + dz * fwdZ;
  if (camZ <= 5) return null;

  const camX = dx * rx + dy * ry + dz * rz;
  const camY = dx * ux + dy * uy + dz * uz;

  const sx = cx + (camX / camZ) * cam.fovScale;
  const sy = cy - (camY / camZ) * cam.fovScale;
  return [sx, sy, camZ];
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
}

function drawScissorBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.fillStyle = '#DC2626';
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Simple scissor blades icon
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-5, -3);
  ctx.lineTo(6, 3);
  ctx.moveTo(-5, 3);
  ctx.lineTo(6, -3);
  ctx.stroke();
  ctx.restore();
}

function drawTapeStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  angleRad = 0
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.fillStyle = 'rgba(43, 91, 108, 0.72)';
  ctx.strokeStyle = 'rgba(25, 25, 23, 0.78)';
  ctx.lineWidth = 1.2;
  ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
  ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
  ctx.restore();
}

/**
 * Draws a textured quad onto the 3D projected canvas using subdivided affine triangles for crisp perspective.
 */
function drawPerspectiveTexturedRect(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  corners3D: Array<[number, number, number]>, // TL, TR, BR, BL in world cm
  cam: Cam3D,
  vpX: number,
  vpY: number,
  alpha = 1
) {
  const [p00, p10, p11, p01] = corners3D;
  const steps = 4;
  ctx.save();
  ctx.globalAlpha = alpha;

  const lerp3 = (
    a: [number, number, number],
    b: [number, number, number],
    t: number
  ): [number, number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];

  for (let iy = 0; iy < steps; iy++) {
    const v0 = iy / steps;
    const v1 = (iy + 1) / steps;
    const left0 = lerp3(p00, p01, v0);
    const right0 = lerp3(p10, p11, v0);
    const left1 = lerp3(p00, p01, v1);
    const right1 = lerp3(p10, p11, v1);

    for (let ix = 0; ix < steps; ix++) {
      const u0 = ix / steps;
      const u1 = (ix + 1) / steps;

      const w00 = lerp3(left0, right0, u0);
      const w10 = lerp3(left0, right0, u1);
      const w11 = lerp3(left1, right1, u1);
      const w01 = lerp3(left1, right1, u0);

      const s00 = project3D(w00[0], w00[1], w00[2], cam, vpX, vpY);
      const s10 = project3D(w10[0], w10[1], w10[2], cam, vpX, vpY);
      const s11 = project3D(w11[0], w11[1], w11[2], cam, vpX, vpY);
      const s01 = project3D(w01[0], w01[1], w01[2], cam, vpX, vpY);

      if (!s00 || !s10 || !s11 || !s01) continue;

      const sx0 = u0 * img.width;
      const sy0 = v0 * img.height;
      const sx1 = u1 * img.width;
      const sy1 = v1 * img.height;

      const drawTri = (
        x0: number,
        y0: number,
        uA: number,
        vA: number,
        x1: number,
        y1: number,
        uB: number,
        vB: number,
        x2: number,
        y2: number,
        uC: number,
        vC: number
      ) => {
        ctx.save();
        // Expand triangle by ~0.7px around centroid to eliminate subpixel seams between subdivided quads
        const mx = (x0 + x1 + x2) / 3;
        const my = (y0 + y1 + y2) / 3;
        const expand = (px: number, py: number): [number, number] => {
          const vx = px - mx;
          const vy = py - my;
          const len = Math.hypot(vx, vy) || 1;
          return [px + (vx / len) * 0.7, py + (vy / len) * 0.7];
        };
        const [ex0, ey0] = expand(x0, y0);
        const [ex1, ey1] = expand(x1, y1);
        const [ex2, ey2] = expand(x2, y2);
        ctx.beginPath();
        ctx.moveTo(ex0, ey0);
        ctx.lineTo(ex1, ey1);
        ctx.lineTo(ex2, ey2);
        ctx.closePath();
        ctx.clip();

        const denom = uA * (vB - vC) + uB * (vC - vA) + uC * (vA - vB);
        if (Math.abs(denom) > 1e-4) {
          const a = (x0 * (vB - vC) + x1 * (vC - vA) + x2 * (vA - vB)) / denom;
          const b = (y0 * (vB - vC) + y1 * (vC - vA) + y2 * (vA - vB)) / denom;
          const c = (x0 * (uC - uB) + x1 * (uA - uC) + x2 * (uB - uA)) / denom;
          const d = (y0 * (uC - uB) + y1 * (uA - uC) + y2 * (uB - uA)) / denom;
          const e =
            (x0 * (uB * vC - uC * vB) +
              x1 * (uC * vA - uA * vC) +
              x2 * (uA * vB - uB * vA)) /
            denom;
          const f =
            (y0 * (uB * vC - uC * vB) +
              y1 * (uC * vA - uA * vC) +
              y2 * (uA * vB - uB * vA)) /
            denom;
          ctx.transform(a, b, c, d, e, f);
          ctx.drawImage(img, 0, 0);
        }
        ctx.restore();
      };

      drawTri(
        s00[0],
        s00[1],
        sx0,
        sy0,
        s10[0],
        s10[1],
        sx1,
        sy0,
        s11[0],
        s11[1],
        sx1,
        sy1
      );
      drawTri(
        s00[0],
        s00[1],
        sx0,
        sy0,
        s11[0],
        s11[1],
        sx1,
        sy1,
        s01[0],
        s01[1],
        sx0,
        sy1
      );
    }
  }
  ctx.restore();
}

function getTileWorldQuadCm(
  tile: TileSpec,
  panel: PanelBoundsMm,
  liftCm: number
): Array<[number, number, number]> {
  const x0Cm = tile.panelRectMm.x / 10;
  const x1Cm = (tile.panelRectMm.x + tile.panelRectMm.w) / 10;
  const y0Cm = tile.panelRectMm.y / 10;
  const y1Cm = (tile.panelRectMm.y + tile.panelRectMm.h) / 10;
  const wPanelCm = panel.widthMm / 10;
  const offXCm = panel.offsetXMm / 10;
  const offYCm = panel.offsetYMm / 10;

  if (tile.surface === 'left') {
    const zLeft = wPanelCm - x0Cm;
    const zRight = wPanelCm - x1Cm;
    const yTop = -(offYCm + y0Cm);
    const yBot = -(offYCm + y1Cm);
    const xPos = 0.5 + liftCm;
    return [
      [xPos, yTop, zLeft],
      [xPos, yTop, zRight],
      [xPos, yBot, zRight],
      [xPos, yBot, zLeft],
    ];
  }

  if (tile.surface === 'right') {
    const xLeft = x0Cm;
    const xRight = x1Cm;
    const yTop = -(offYCm + y0Cm);
    const yBot = -(offYCm + y1Cm);
    const zPos = 0.5 + liftCm;
    return [
      [xLeft, yTop, zPos],
      [xRight, yTop, zPos],
      [xRight, yBot, zPos],
      [xLeft, yBot, zPos],
    ];
  }

  // Ceiling
  const xL = offXCm + x0Cm;
  const xR = offXCm + x1Cm;
  const zT = offYCm + y0Cm;
  const zB = offYCm + y1Cm;
  const yPos = -0.5 - liftCm;
  return [
    [xL, yPos, zT],
    [xR, yPos, zT],
    [xR, yPos, zB],
    [xL, yPos, zB],
  ];
}

export function AssemblyVideoPlayer({
  config,
  panels,
  buffers,
  tilingPlan,
}: AssemblyVideoPlayerProps) {
  const [workflow, setWorkflow] = useState<AssemblyWorkflow>('sheet-by-sheet');
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [timeSec, setTimeSec] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [recordPct, setRecordPct] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeline = useMemo(
    () => buildAssemblyTimeline(config, panels, tilingPlan, workflow),
    [config, panels, tilingPlan, workflow]
  );

  // Cache cropped printable A4 tile artwork canvases + full tile sheets
  const tileCache = useMemo(() => {
    const map = new Map<
      string,
      { sheetCanvas: HTMLCanvasElement; cropCanvas: HTMLCanvasElement }
    >();
    for (const tile of tilingPlan.tiles) {
      const buf = buffers[tile.surface];
      const panel = panels[tile.surface];
      if (!buf || !panel.enabled) continue;

      const sheetCanvas = document.createElement('canvas');
      drawA4TileToCanvas(sheetCanvas, tile, buf, panel, config, 1.8, false);

      const cropCanvas = document.createElement('canvas');
      const fullPanelCanvas = document.createElement('canvas');
      fullPanelCanvas.width = buf.widthPx;
      fullPanelCanvas.height = buf.heightPx;
      const fCtx = fullPanelCanvas.getContext('2d');
      if (fCtx) {
        fCtx.putImageData(
          new ImageData(new Uint8ClampedArray(buf.rgba), buf.widthPx, buf.heightPx),
          0,
          0
        );
        const sx = (tile.panelRectMm.x / panel.widthMm) * buf.widthPx;
        const sy = (tile.panelRectMm.y / panel.heightMm) * buf.heightPx;
        const sw = Math.max(2, (tile.panelRectMm.w / panel.widthMm) * buf.widthPx);
        const sh = Math.max(2, (tile.panelRectMm.h / panel.heightMm) * buf.heightPx);
        cropCanvas.width = Math.min(280, Math.round(sw));
        cropCanvas.height = Math.min(280, Math.round(sh));
        const cCtx = cropCanvas.getContext('2d');
        cCtx?.drawImage(
          fullPanelCanvas,
          sx,
          sy,
          sw,
          sh,
          0,
          0,
          cropCanvas.width,
          cropCanvas.height
        );
      }

      map.set(tile.id, { sheetCanvas, cropCanvas });
    }
    return map;
  }, [tilingPlan.tiles, buffers, panels, config]);

  const timeRef = useRef(0);
  const renderFrameRef = useRef<
    ((canvas: HTMLCanvasElement, f: SampledAssemblyFrame) => void) | null
  >(null);

  // Keep timeRef synchronized when user scrubs or jumps steps
  const setSyncedTimeSec = (nextSec: number) => {
    timeRef.current = nextSec;
    setTimeSec(nextSec);
  };

  // Reset timeline when configuration or workflow changes
  useEffect(() => {
    timeRef.current = 0;
    setTimeSec(0);
  }, [timeline]);

  // Smooth playback clock: draws canvas directly at ~30fps and syncs React controls at ~8fps
  useEffect(() => {
    if (!isPlaying || isRecording) return;
    let raf = 0;
    let lastTick = performance.now();
    let lastDraw = 0;
    let lastUi = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.08, (now - lastTick) / 1000);
      lastTick = now;

      let next = timeRef.current + dt * speed;
      if (next >= timeline.totalDurationSec) {
        next = 0;
      }
      timeRef.current = next;

      if (now - lastDraw >= 32) {
        lastDraw = now;
        const canvas = canvasRef.current;
        if (canvas && renderFrameRef.current) {
          renderFrameRef.current(canvas, sampleAssemblyState(timeline, next));
        }
      }

      if (now - lastUi >= 120) {
        lastUi = now;
        setTimeSec(next);
      }

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, isRecording, speed, timeline]);

  const frame: SampledAssemblyFrame = useMemo(
    () => sampleAssemblyState(timeline, timeSec),
    [timeline, timeSec]
  );

  // Render current frame onto the dual-stage assembly canvas
  const renderFrame = (
    canvas: HTMLCanvasElement,
    f: SampledAssemblyFrame
  ) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;

    ctx.fillStyle = '#FAF9F6';
    ctx.fillRect(0, 0, W, H);

    const splitX = Math.round(W * 0.39);

    // =========================================================================
    // LEFT PANE: Sheet Prep, Scissors Cut & Backside Painter's Tape Workbench
    // =========================================================================
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, splitX, H);
    ctx.strokeStyle = '#E4E1DA';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(splitX, 0);
    ctx.lineTo(splitX, H);
    ctx.stroke();

    ctx.fillStyle = '#63615C';
    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('SHEET PREP & CUTTING', 22, 32);

    const activeTile = f.step.tile;
    if (f.step.phase === 'overview') {
      // Show fanned stack of printed A4 sheets
      const count = Math.min(8, tilingPlan.tiles.length);
      for (let i = count - 1; i >= 0; i--) {
        const t = tilingPlan.tiles[i];
        const cached = tileCache.get(t.id);
        const ox = 48 + i * 16;
        const oy = 68 + i * 12;
        ctx.fillStyle = '#E4E1DA';
        ctx.fillRect(ox + 3, oy + 3, 165, 220);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(ox, oy, 165, 220);
        if (cached) {
          ctx.drawImage(cached.sheetCanvas, ox, oy, 165, 220);
        }
        ctx.strokeStyle = i === 0 ? '#191917' : '#D5D1C7';
        ctx.lineWidth = i === 0 ? 2 : 1;
        ctx.strokeRect(ox, oy, 165, 220);
      }
      ctx.fillStyle = '#191917';
      ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${tilingPlan.totalSheets} Printed A4 Sheets`, 22, H - 52);
      ctx.fillStyle = '#63615C';
      ctx.font = '500 13px "DM Sans", sans-serif';
      ctx.fillText('Sorted: Left wall, right wall, corner seam first', 22, H - 28);
    } else if (activeTile) {
      const cached = tileCache.get(activeTile.id);
      const pad = 28;
      const boxW = splitX - pad * 2;
      const boxH = H - 150;
      const aspect = activeTile.paperWidthMm / activeTile.paperHeightMm;
      let drawW = boxW;
      let drawH = drawW / aspect;
      if (drawH > boxH) {
        drawH = boxH;
        drawW = drawH * aspect;
      }
      const dx = (splitX - drawW) * 0.5;
      const dy = 52 + (boxH - drawH) * 0.5;

      // Clean tonal sheet backdrop & white paper
      ctx.fillStyle = '#E4E1DA';
      ctx.fillRect(dx + 4, dy + 4, drawW, drawH);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(dx, dy, drawW, drawH);

      if (cached) {
        ctx.drawImage(cached.sheetCanvas, dx, dy, drawW, drawH);
      }
      ctx.strokeStyle = '#A8A39A';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(dx, dy, drawW, drawH);

      // Highlight trim lines & animated scissors during prep-cut
      const p = f.step.phase === 'prep-cut' ? f.stepLocalProgress : 1;
      const mFracX = (activeTile.marginMm / activeTile.paperWidthMm) * drawW;
      const mFracY = (activeTile.marginMm / activeTile.paperHeightMm) * drawH;
      const artW = (activeTile.panelRectMm.w / activeTile.paperWidthMm) * drawW;
      const artH = (activeTile.panelRectMm.h / activeTile.paperHeightMm) * drawH;

      // 1. Margin trim highlights driven strictly by physical edgeRoles
      const cutRight =
        activeTile.edgeRoles.right === 'trim-join' ||
        activeTile.edgeRoles.right === 'corner-cut';
      const cutLeft =
        activeTile.edgeRoles.left === 'trim-join' ||
        activeTile.edgeRoles.left === 'corner-cut';
      const cutTop =
        activeTile.edgeRoles.top === 'trim-join' ||
        activeTile.edgeRoles.top === 'corner-cut';

      if (cutRight || cutLeft) {
        const trimX = cutRight ? dx + mFracX + artW : dx + mFracX;
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(trimX, dy + mFracY);
        ctx.lineTo(trimX, dy + mFracY + artH);
        ctx.stroke();
        ctx.setLineDash([]);
        if (f.step.phase === 'prep-cut' && p < 0.55) {
          const sy = dy + mFracY + (p / 0.55) * artH;
          drawScissorBadge(ctx, trimX, sy, Math.PI / 2);
        }
      }

      if (cutTop) {
        const trimY = dy + mFracY;
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(dx + mFracX, trimY);
        ctx.lineTo(dx + mFracX + artW, trimY);
        ctx.stroke();
        ctx.setLineDash([]);
        if (f.step.phase === 'prep-cut' && p < 0.55) {
          const sx = dx + mFracX + (p / 0.55) * artW;
          drawScissorBadge(ctx, sx, trimY, 0);
        }
      }

      // 2. Animated backside painter's tape loops in second half of prep-cut
      if (p >= 0.45 || f.step.phase === 'mount-wall') {
        const tapeAlpha =
          f.step.phase === 'mount-wall' ? 1 : easeOutCubic((p - 0.45) / 0.45);
        ctx.save();
        ctx.globalAlpha = tapeAlpha;
        const loopPositions: Array<[number, number, number]> = [
          [dx + drawW * 0.25, dy + mFracY + 10, 0],
          [dx + drawW * 0.75, dy + mFracY + 10, 0],
          [dx + drawW - mFracX - 10, dy + drawH * 0.5, Math.PI / 2],
          [dx + mFracX + 10, dy + drawH * 0.5, Math.PI / 2],
          [dx + drawW * 0.5, dy + drawH - mFracY - 12, 0],
        ];
        for (const [lx, ly, ang] of loopPositions) {
          drawTapeStrip(ctx, lx, ly, 26, 9, ang);
        }
        ctx.restore();
      }

      // Bottom Sheet Label Strip
      ctx.fillStyle = '#191917';
      ctx.font = '700 16px "IBM Plex Mono", monospace';
      ctx.fillText(`Sheet ${activeTile.id}`, 22, H - 56);
      ctx.fillStyle = '#63615C';
      ctx.font = '500 13px "DM Sans", sans-serif';
      ctx.fillText(
        `${activeTile.surfaceLabel} · ${activeTile.cornerEdgeHint}`,
        22,
        H - 34
      );
      ctx.fillStyle = '#2B5B6C';
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.fillText(
        f.step.phase === 'prep-cut'
          ? 'Red overlay = cut line · Teal = tape loops · Gray printed dashes = do not cut'
          : 'Align "+" ticks on overlap dashed target line',
        22,
        H - 14
      );
    } else {
      // Rich workbench card for 'measure' and 'reveal' steps
      const isMeasure = f.step.phase === 'measure';
      ctx.fillStyle = '#FAF9F6';
      ctx.strokeStyle = '#DFDCD4';
      ctx.lineWidth = 1.5;
      ctx.fillRect(22, 54, splitX - 44, H - 120);
      ctx.strokeRect(22, 54, splitX - 44, H - 120);

      ctx.fillStyle = '#191917';
      ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        isMeasure ? 'Corner Datum Drop' : 'Sweet Spot Viewpoint',
        40,
        92
      );

      ctx.fillStyle = '#2B5B6C';
      ctx.font = '700 34px "IBM Plex Mono", monospace';
      ctx.fillText(
        isMeasure
          ? `${Math.round(panels.left.offsetYMm / 10)} cm`
          : `${config.eyeDistanceCm} cm`,
        40,
        142
      );

      ctx.fillStyle = '#63615C';
      ctx.font = '500 14px "DM Sans", sans-serif';
      if (isMeasure) {
        ctx.fillText('Down from ceiling corner', 40, 174);
        ctx.fillText(
          `Clears ${config.corniceDropCm} cm cornice`,
          40,
          198
        );
      } else {
        ctx.fillText('Distance from room corner', 40, 174);
        ctx.fillText(
          `Eye height: -${config.eyeHeightBelowCornerCm} cm`,
          40,
          198
        );
        ctx.fillText(
          `${tilingPlan.totalSheets} A4 sheets mounted`,
          40,
          228
        );
      }
    }

    // =========================================================================
    // RIGHT PANE: 3D Room Corner Wall Mounting Simulation
    // =========================================================================
    const rightW = W - splitX;
    const vpX = splitX + rightW * 0.5;
    const vpY = H * 0.44;

    ctx.save();
    ctx.beginPath();
    ctx.rect(splitX, 0, rightW, H);
    ctx.clip();

    // Compute animated 3D Camera (glides upward for ceiling steps, and glides to exact Sweet Spot in Reveal)
    const [sweetEx, sweetEy, sweetEz] = getEyePositionCm(config);
    const panelMidY = -(panels.left.offsetYMm / 10 + panels.left.heightMm / 20);
    const isCeilingStep = f.step.surface === 'ceiling';
    const closeCam: Cam3D = {
      ex: 165,
      ey: isCeilingStep ? -85 : panelMidY - 24,
      ez: 165,
      tx: isCeilingStep ? 24 : 10,
      ty: isCeilingStep ? -12 : panelMidY + 8,
      tz: isCeilingStep ? 24 : 10,
      fovScale: Math.min(rightW, H) * 0.86,
    };
    const sweetCam: Cam3D = {
      ex: sweetEx,
      ey: sweetEy,
      ez: sweetEz,
      tx: 12,
      ty: Math.min(-18, panelMidY + 8),
      tz: 12,
      fovScale: Math.min(rightW, H) * 0.94,
    };

    const revealT =
      f.step.phase === 'reveal' ? easeOutCubic(f.stepLocalProgress) : 0;
    const cam: Cam3D = {
      ex: closeCam.ex + (sweetCam.ex - closeCam.ex) * revealT,
      ey: closeCam.ey + (sweetCam.ey - closeCam.ey) * revealT,
      ez: closeCam.ez + (sweetCam.ez - closeCam.ez) * revealT,
      tx: closeCam.tx + (sweetCam.tx - closeCam.tx) * revealT,
      ty: closeCam.ty + (sweetCam.ty - closeCam.ty) * revealT,
      tz: closeCam.tz + (sweetCam.tz - closeCam.tz) * revealT,
      fovScale: closeCam.fovScale + (sweetCam.fovScale - closeCam.fovScale) * revealT,
    };

    // Draw Left Wall, Right Wall, and Ceiling polygons
    const wallSpan = 280;
    const wallBot = -265;
    const wallHex = WALL_COLOR_HEX[config.wallColor];
    const rightWallTint: Record<RoomConfig['wallColor'], string> = {
      'sky-blue': '#77B4C9',
      white: '#EEF2F6',
      'warm-cream': '#E4DDD0',
      'light-gray': '#CBD1D8',
      'sage-beige': '#D1D5C8',
    };

    const drawPoly3D = (
      pts: Array<[number, number, number]>,
      fill: string,
      stroke?: string
    ) => {
      const projected = pts.map((p) => project3D(p[0], p[1], p[2], cam, vpX, vpY));
      if (projected.some((p) => p === null)) return;
      ctx.beginPath();
      ctx.moveTo(projected[0]![0], projected[0]![1]);
      for (let i = 1; i < projected.length; i++) {
        ctx.lineTo(projected[i]![0], projected[i]![1]);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    };

    // Left Wall (x=0)
    drawPoly3D(
      [
        [0, 0, wallSpan],
        [0, 0, 0],
        [0, wallBot, 0],
        [0, wallBot, wallSpan],
      ],
      wallHex,
      '#CBD5E1'
    );
    // Right Wall (z=0)
    drawPoly3D(
      [
        [0, 0, 0],
        [wallSpan, 0, 0],
        [wallSpan, wallBot, 0],
        [0, wallBot, 0],
      ],
      rightWallTint[config.wallColor],
      '#CBD5E1'
    );
    // Ceiling (y=0)
    drawPoly3D(
      [
        [0, 0, 0],
        [wallSpan, 0, 0],
        [wallSpan, 0, wallSpan],
        [0, 0, wallSpan],
      ],
      '#F8FAFC',
      '#CBD5E1'
    );

    // Draw Plaster L-Box Cornice if enabled
    if (
      config.ceilingType === 'walls-only-plaster' ||
      config.ceilingType === 'stepped-lbox-detached'
    ) {
      const drop = config.corniceDropCm;
      const depth = config.corniceDepthCm;
      drawPoly3D(
        [
          [depth, 0, wallSpan],
          [depth, 0, depth],
          [depth, -drop, depth],
          [depth, -drop, wallSpan],
        ],
        '#FFFFFF',
        '#CBD5E1'
      );
      drawPoly3D(
        [
          [depth, 0, depth],
          [wallSpan, 0, depth],
          [wallSpan, -drop, depth],
          [depth, -drop, depth],
        ],
        '#F1F5F9',
        '#CBD5E1'
      );
      drawPoly3D(
        [
          [0, -drop, wallSpan],
          [depth, -drop, wallSpan],
          [depth, -drop, depth],
          [0, -drop, depth],
        ],
        '#E2E8F0',
        '#CBD5E1'
      );
      drawPoly3D(
        [
          [0, -drop, depth],
          [wallSpan, -drop, depth],
          [wallSpan, -drop, 0],
          [0, -drop, 0],
        ],
        '#E2E8F0',
        '#CBD5E1'
      );
    }

    // Draw Ghost Target A4 Grid on Walls so user sees the full landing zones
    for (const tile of tilingPlan.tiles) {
      const quad = getTileWorldQuadCm(tile, panels[tile.surface], 0);
      const pts = quad.map((p) => project3D(p[0], p[1], p[2], cam, vpX, vpY));
      if (pts.some((p) => p === null)) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pts[0]![0], pts[0]![1]);
      ctx.lineTo(pts[1]![0], pts[1]![1]);
      ctx.lineTo(pts[2]![0], pts[2]![1]);
      ctx.lineTo(pts[3]![0], pts[3]![1]);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // Draw Measuring Tape Animation during 'measure' step
    if (f.step.phase === 'measure') {
      const dropCm = Math.round(panels.left.offsetYMm / 10);
      const animDrop = easeOutCubic(f.stepLocalProgress) * dropCm;
      const topPt = project3D(1, 0, 1, cam, vpX, vpY);
      const botPt = project3D(1, -animDrop, 1, cam, vpX, vpY);
      if (topPt && botPt) {
        ctx.strokeStyle = '#EAB308';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(topPt[0], topPt[1]);
        ctx.lineTo(botPt[0], botPt[1]);
        ctx.stroke();

        ctx.fillStyle = '#2B5B6C';
        ctx.beginPath();
        ctx.arc(botPt[0], botPt[1], 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#191917';
        ctx.font = '700 12px "IBM Plex Mono", monospace';
        ctx.fillText(`Datum: ${Math.round(animDrop)} cm`, botPt[0] + 12, botPt[1] + 4);
      }
    }

    // Draw Already Mounted Tiles
    for (const mountedId of f.step.mountedTileIdsBefore) {
      const tile = tilingPlan.tiles.find((t) => t.id === mountedId);
      const cached = tileCache.get(mountedId);
      if (!tile || !cached) continue;
      const quad = getTileWorldQuadCm(tile, panels[tile.surface], 0);
      drawPerspectiveTexturedRect(ctx, cached.cropCanvas, quad, cam, vpX, vpY, 1);
    }

    // Draw Currently Mounting Tile(s) flying onto the wall!
    if (f.step.phase === 'mount-wall') {
      const mountTiles =
        workflow === 'sheet-by-sheet' && activeTile
          ? [activeTile]
          : tilingPlan.tiles.filter((t) => t.surface === f.step.surface);

      const flyT = easeOutCubic(Math.min(1, f.stepLocalProgress * 1.25));
      const liftCm = (1 - flyT) * 32;

      for (const mt of mountTiles) {
        const cached = tileCache.get(mt.id);
        if (!cached) continue;
        const quad = getTileWorldQuadCm(mt, panels[mt.surface], liftCm);
        drawPerspectiveTexturedRect(
          ctx,
          cached.cropCanvas,
          quad,
          cam,
          vpX,
          vpY,
          0.35 + 0.65 * flyT
        );

        // Highlight active tile outline & tape press rings when landing
        const pts = quad.map((p) => project3D(p[0], p[1], p[2], cam, vpX, vpY));
        if (!pts.some((p) => p === null)) {
          ctx.strokeStyle = '#2B5B6C';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pts[0]![0], pts[0]![1]);
          ctx.lineTo(pts[1]![0], pts[1]![1]);
          ctx.lineTo(pts[2]![0], pts[2]![1]);
          ctx.lineTo(pts[3]![0], pts[3]![1]);
          ctx.closePath();
          ctx.stroke();

          if (flyT > 0.85) {
            const pulse = 6 + (1 - (f.stepLocalProgress - 0.7) * 3) * 8;
            for (const pt of pts) {
              ctx.strokeStyle = 'rgba(43, 91, 108, 0.75)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(pt![0], pt![1], Math.max(4, pulse), 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }
      }
    }

    // Top Header on 3D Stage
    ctx.fillStyle = '#191917';
    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('3D WALL MOUNTING STAGE', splitX + 20, 32);

    // Step Banner Overlay at Bottom of 3D Pane
    ctx.fillStyle = 'rgba(250, 249, 246, 0.94)';
    ctx.fillRect(splitX + 16, H - 64, rightW - 32, 48);
    ctx.strokeStyle = '#DEDAD0';
    ctx.lineWidth = 1;
    ctx.strokeRect(splitX + 16, H - 64, rightW - 32, 48);
    ctx.fillStyle = '#191917';
    ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(f.step.title, splitX + 28, H - 41);
    ctx.fillStyle = '#63615C';
    ctx.font = '400 12px "DM Sans", sans-serif';
    ctx.fillText(
      f.step.instruction.slice(0, 88) +
        (f.step.instruction.length > 88 ? '…' : ''),
      splitX + 28,
      H - 22
    );

    ctx.restore();
  };

  renderFrameRef.current = renderFrame;

  useEffect(() => {
    if (isPlaying && !isRecording) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderFrame(canvas, frame);
  }, [frame, tileCache, isPlaying, isRecording]);

  const handleRecordWebm = async () => {
    const canvas = canvasRef.current;
    if (!canvas || isRecording) return;

    if (
      typeof MediaRecorder === 'undefined' ||
      typeof canvas.captureStream !== 'function'
    ) {
      setRecordError(
        'Video recording is not supported in this browser; use the interactive player above.'
      );
      return;
    }

    setRecordError(null);
    setIsRecording(true);
    setIsPlaying(false);
    setRecordPct(0);

    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType }));
        };
      });

      recorder.start();

      // Render at 2x speed (15 fps real-time intervals) so full video captures crisply in seconds
      const total = timeline.totalDurationSec;
      const stepDt = 1 / 15;
      for (let t = 0; t <= total; t += stepDt) {
        const sampled = sampleAssemblyState(timeline, t);
        renderFrame(canvas, sampled);
        setTimeSec(t);
        setRecordPct(Math.min(99, Math.round((t / total) * 100)));
        await new Promise((r) => setTimeout(r, 28));
      }

      recorder.stop();
      const blob = await donePromise;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CornerLab3D_Assembly_${config.illusionModel}_${tilingPlan.totalSheets}xA4.webm`;
      a.click();
      URL.revokeObjectURL(url);
      setRecordPct(100);
    } catch {
      setRecordError('Unable to encode WebM video in this browser session.');
    } finally {
      setIsRecording(false);
    }
  };

  const stepIndex = frame.step.index;
  const jumpToStep = (idx: number) => {
    const target = timeline.steps[Math.max(0, Math.min(timeline.steps.length - 1, idx))];
    if (target) setSyncedTimeSec(target.startSec + target.durationSec * 0.55);
  };

  const scrubberPct =
    timeline.totalDurationSec > 0
      ? Math.max(0, Math.min(100, (timeSec / timeline.totalDurationSec) * 100))
      : 0;

  const phaseAnchors = useMemo(() => {
    const anchors: Array<{ label: string; stepIndex: number }> = [];
    const seen = new Set<string>();
    for (const st of timeline.steps) {
      const key =
        st.phase === 'overview'
          ? 'Stack'
          : st.phase === 'measure'
            ? 'Datum'
            : st.phase === 'reveal'
              ? 'Sweet Spot'
              : st.surface === 'left'
                ? 'Left Wall'
                : st.surface === 'right'
                  ? 'Right Wall'
                  : 'Ceiling';
      if (!seen.has(key)) {
        seen.add(key);
        anchors.push({ label: key, stepIndex: st.index });
      }
    }
    return anchors;
  }, [timeline]);

  return (
    <section
      aria-label="Procedural Step-by-Step Assembly Video"
      className="border border-[#E4E1DA] rounded-2xl overflow-hidden bg-[#FFFFFF]"
    >
      {/* Clean Sequencer Top Bar */}
      <div className="px-4 py-3 bg-[#F3F1EC] border-b border-[#E4E1DA] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-0.5 p-0.5 bg-[#E6E3DA] rounded-full">
          <button
            type="button"
            onClick={() => setWorkflow('sheet-by-sheet')}
            className={`px-3 h-7 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              workflow === 'sheet-by-sheet'
                ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                : 'text-[#63615C] hover:text-[#191917]'
            }`}
          >
            Sheet-by-Sheet
          </button>
          <button
            type="button"
            onClick={() => setWorkflow('table-prejoin')}
            className={`px-3 h-7 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              workflow === 'table-prejoin'
                ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                : 'text-[#63615C] hover:text-[#191917]'
            }`}
          >
            Pre-Join Panel
          </button>
        </div>

        <button
          type="button"
          disabled={isRecording}
          onClick={handleRecordWebm}
          className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-[#FAF9F6] bg-[#191917] rounded-full hover:bg-[#31302C] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Video className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            {isRecording
              ? `Recording (${recordPct}%)`
              : 'Export .webm'}
          </span>
        </button>
      </div>

      {recordError && (
        <div className="px-4 py-2 bg-[#F5E6CC] text-xs text-[#7A4B00]">
          {recordError}
        </div>
      )}

      {/* Edge-to-Edge Procedural Cinema Canvas */}
      <canvas
        ref={canvasRef}
        width={980}
        height={410}
        data-testid="assembly-video-canvas"
        className="w-full h-auto bg-white block"
      />

      {/* Integrated Native Transport Controls */}
      <div className="px-4 py-3 bg-[#FAF9F6] border-t border-[#E4E1DA] space-y-2.5">
        <input
          type="range"
          aria-label="Animation timeline scrubber"
          min={0}
          max={timeline.totalDurationSec}
          step={0.05}
          value={timeSec}
          style={{ '--slider-pct': `${scrubberPct.toFixed(1)}%` } as React.CSSProperties}
          onChange={(e) => {
            setIsPlaying(false);
            setSyncedTimeSec(Number(e.target.value));
          }}
          className="studio-slider"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={isPlaying ? 'Pause animation' : 'Play animation'}
              onClick={() => setIsPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-[#FAF9F6] bg-[#191917] rounded-full hover:bg-[#31302C] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              aria-label="Previous assembly step"
              onClick={() => {
                setIsPlaying(false);
                jumpToStep(stepIndex - 1);
              }}
              className="w-8 h-8 flex items-center justify-center text-[#191917] bg-[#EFECE6] rounded-full hover:bg-[#E2DFD6] cursor-pointer transition-colors"
            >
              <SkipBack className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Next assembly step"
              onClick={() => {
                setIsPlaying(false);
                jumpToStep(stepIndex + 1);
              }}
              className="w-8 h-8 flex items-center justify-center text-[#191917] bg-[#EFECE6] rounded-full hover:bg-[#E2DFD6] cursor-pointer transition-colors"
            >
              <SkipForward className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Restart animation"
              onClick={() => {
                setSyncedTimeSec(0);
                setIsPlaying(true);
              }}
              className="w-8 h-8 flex items-center justify-center text-[#191917] bg-[#EFECE6] rounded-full hover:bg-[#E2DFD6] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>

            <span className="ml-2 font-mono-tabular text-xs text-[#63615C]">
              Step {stepIndex + 1}/{timeline.steps.length} ·{' '}
              {timeSec.toFixed(1)}s / {timeline.totalDurationSec.toFixed(1)}s
            </span>
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-[#EFECE6] rounded-full">
            {[0.75, 1, 1.5, 2].map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSpeed(sp)}
                className={`px-2.5 h-6 text-[11px] font-mono-tabular rounded-full cursor-pointer transition-colors ${
                  speed === sp
                    ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                    : 'text-[#63615C] hover:text-[#191917]'
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>
        </div>

        {/* Integrated Instruction & Clean Phase Anchors */}
        <div className="pt-2.5 border-t border-[#EAE7E0] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs text-[#191917]">
            {frame.step.phase === 'prep-cut' ? (
              <Scissors className="w-3.5 h-3.5 text-[#A15C07] shrink-0" aria-hidden="true" />
            ) : (
              <Layers className="w-3.5 h-3.5 text-[#2B5B6C] shrink-0" aria-hidden="true" />
            )}
            <span className="font-medium">{frame.step.title}</span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {phaseAnchors.map((a) => (
              <button
                key={a.label}
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  jumpToStep(a.stepIndex);
                }}
                className="px-2.5 h-6 text-[11px] font-medium text-[#63615C] bg-[#EFECE6] hover:bg-[#E2DFD6] hover:text-[#191917] rounded-full whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
