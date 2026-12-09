import type { RenderedPanelBuffer } from './rayProjector';
import type {
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TileSpec,
  TilingPlan,
} from './types';

export type AssemblyWorkflow = 'sheet-by-sheet' | 'table-prejoin';

export type StepPhase =
  | 'overview'
  | 'measure'
  | 'prep-cut'
  | 'mount-wall'
  | 'reveal';

export interface SheetCutInstruction {
  trimOverlapJoinLeft: boolean;
  trimOverlapJoinTop: boolean;
  cutOuterSilhouette: boolean;
  tapeLoopsCount: number;
  summary: string;
}

export interface AssemblyStep {
  index: number;
  id: string;
  phase: StepPhase;
  surface: SurfaceId | 'all';
  tile: TileSpec | null;
  title: string;
  instruction: string;
  cutSpec: SheetCutInstruction | null;
  startSec: number;
  durationSec: number;
  /** Tiles already mounted on the 3D room corner BEFORE this step starts */
  mountedTileIdsBefore: string[];
}

export interface AssemblyTimeline {
  workflow: AssemblyWorkflow;
  steps: AssemblyStep[];
  totalDurationSec: number;
  orderedTiles: TileSpec[];
}

export interface SampledAssemblyFrame {
  step: AssemblyStep;
  stepLocalProgress: number; // 0..1 within current step
  globalProgress: number; // 0..1 across entire timeline
  timeSec: number;
}

/**
 * Orders A4 tiles in the safest physical mounting sequence:
 * Corner-seam anchor first (row 0, seam col), working downward and outward from the 90° corner.
 */
export function orderTilesForWallMounting(
  tiles: TileSpec[],
  surface: SurfaceId
): TileSpec[] {
  const surfaceTiles = tiles.filter((t) => t.surface === surface);
  return [...surfaceTiles].sort((a, b) => {
    if (a.row !== b.row) return a.row - b.row;
    if (surface === 'left') {
      // Left wall: rightmost column touches vertical corner seam -> mount high col first
      return b.col - a.col;
    }
    // Right wall & ceiling: col 0 touches corner seam / datum -> mount low col first
    return a.col - b.col;
  });
}

function buildCutInstruction(
  tile: TileSpec,
  _surface: SurfaceId,
  _workflow: AssemblyWorkflow
): SheetCutInstruction {
  const trimRight =
    tile.edgeRoles.right === 'trim-join' || tile.edgeRoles.right === 'corner-cut';
  const trimLeft =
    tile.edgeRoles.left === 'trim-join' || tile.edgeRoles.left === 'corner-cut';
  const trimOverlapJoinTop =
    tile.edgeRoles.top === 'trim-join' || tile.edgeRoles.top === 'corner-cut';
  const trimOverlapJoinLeft = trimLeft || trimRight;
  const cutOuterSilhouette = true;
  const tapeLoopsCount = tile.cornerEdgeHint.includes('Corner Seam') ? 6 : 5;

  const parts: string[] = [];
  if (tile.edgeRoles.right === 'corner-cut') {
    parts.push('Cut solid black right border flush (90° corner seam)');
  } else if (tile.edgeRoles.right === 'trim-join') {
    parts.push('Cut solid black right margin to overlap onto anchor tab');
  }
  if (tile.edgeRoles.left === 'corner-cut') {
    parts.push('Cut solid black left border flush (90° corner seam)');
  } else if (tile.edgeRoles.left === 'trim-join') {
    parts.push('Cut solid black left margin to overlap onto neighbor tab');
  }
  if (tile.edgeRoles.top === 'corner-cut') {
    parts.push('Cut solid black top border flush (90° ceiling crease)');
  } else if (tile.edgeRoles.top === 'trim-join') {
    parts.push('Cut solid black top margin to lock onto sheet above');
  }
  parts.push('Cut along outer dotted silhouette contour');
  parts.push(`Stick ${tapeLoopsCount} painter’s tape loops behind edges`);

  return {
    trimOverlapJoinLeft,
    trimOverlapJoinTop,
    cutOuterSilhouette,
    tapeLoopsCount,
    summary: parts.join(' · '),
  };
}

/**
 * Generates a deterministic, data-driven animation timeline tailored to the user's current config & A4 TilingPlan.
 */
export function buildAssemblyTimeline(
  config: RoomConfig,
  panels: Record<SurfaceId, PanelBoundsMm>,
  plan: TilingPlan,
  workflow: AssemblyWorkflow
): AssemblyTimeline {
  const steps: AssemblyStep[] = [];
  const mountedIds: string[] = [];
  const orderedTiles: TileSpec[] = [];
  let cursor = 0;

  const pushStep = (
    step: Omit<AssemblyStep, 'index' | 'startSec' | 'mountedTileIdsBefore'>
  ) => {
    const built: AssemblyStep = {
      ...step,
      index: steps.length,
      startSec: cursor,
      mountedTileIdsBefore: [...mountedIds],
    };
    steps.push(built);
    cursor += step.durationSec;
  };

  // Step 0: Printed A4 Stack Overview
  pushStep({
    id: 'overview',
    phase: 'overview',
    surface: 'all',
    tile: null,
    title: `Inspect All ${plan.totalSheets} Printed A4 Sheets`,
    instruction: `Verify the 100.0mm scale ruler on Page 1, then sort your ${plan.totalSheets} A4 sheets into Left Wall (${plan.sheetsBySurface.left}), Right Wall (${plan.sheetsBySurface.right})${
      plan.sheetsBySurface.ceiling > 0 ? `, and Ceiling (${plan.sheetsBySurface.ceiling})` : ''
    }.`,
    cutSpec: null,
    durationSec: 2.6,
  });

  // Step 1: Measure wall datum below plaster cornice
  const topDropCm = Math.round(panels.left.offsetYMm / 10);
  pushStep({
    id: 'measure-datum',
    phase: 'measure',
    surface: 'all',
    tile: null,
    title:
      config.ceilingType === 'walls-only-plaster'
        ? `Mark ${topDropCm} cm Below Ceiling (Clear of Plaster Cornice)`
        : `Mark Top Alignment Datum (${topDropCm} cm)`,
    instruction:
      config.ceilingType === 'walls-only-plaster'
        ? `Measure ${topDropCm} cm down along the vertical 90° corner seam and pencil a tiny tick mark. All sheets stay below your ${config.corniceDropCm} cm plaster cornice.`
        : `Measure ${topDropCm} cm down from the ceiling datum along the vertical wall corner to anchor the first sheet.`,
    cutSpec: null,
    durationSec: 2.8,
  });

  const activeSurfaces: SurfaceId[] = [];
  if (plan.sheetsBySurface.left > 0) activeSurfaces.push('left');
  if (plan.sheetsBySurface.right > 0) activeSurfaces.push('right');
  if (plan.panels.ceiling.enabled && plan.sheetsBySurface.ceiling > 0) {
    activeSurfaces.push('ceiling');
  }

  if (workflow === 'sheet-by-sheet') {
    for (const surface of activeSurfaces) {
      const surfaceOrdered = orderTilesForWallMounting(plan.tiles, surface);
      for (const tile of surfaceOrdered) {
        orderedTiles.push(tile);
        const cutSpec = buildCutInstruction(tile, surface, 'sheet-by-sheet');
        const isAnchor =
          (surface === 'left' && tile.row === 0 && tile.col === tile.totalCols - 1) ||
          (surface !== 'left' && tile.row === 0 && tile.col === 0);

        // Prep & Cut phase for this individual A4 sheet
        pushStep({
          id: `prep-${tile.id}`,
          phase: 'prep-cut',
          surface,
          tile,
          title: `Cut & Tape-Prep Sheet ${tile.id}`,
          instruction: cutSpec.summary,
          cutSpec,
          durationSec: 2.8,
        });

        // Mount phase onto the 3D corner wall
        pushStep({
          id: `mount-${tile.id}`,
          phase: 'mount-wall',
          surface,
          tile,
          title: isAnchor
            ? `Anchor ${tile.id} Flush at ${tile.surfaceLabel} Corner Seam`
            : `Align & Tape ${tile.id} onto ${tile.surfaceLabel}`,
          instruction: isAnchor
            ? `Press ${tile.id}’s corner edge flush into the 90° crease at the ${topDropCm} cm datum mark and smooth down the painter’s tape loops.`
            : `Align ${tile.id}’s "+" crosshairs directly over the adjacent 10mm overlap tab, then press firmly onto the wall.`,
          cutSpec,
          durationSec: 2.6,
        });

        mountedIds.push(tile.id);
      }
    }
  } else {
    // Table Pre-Join Workflow: cut/join each surface flat on a table, then mount full panel onto 3D corner
    for (const surface of activeSurfaces) {
      const surfaceOrdered = orderTilesForWallMounting(plan.tiles, surface);
      for (const tile of surfaceOrdered) {
        orderedTiles.push(tile);
        const cutSpec = buildCutInstruction(tile, surface, 'table-prejoin');
        pushStep({
          id: `prep-${tile.id}`,
          phase: 'prep-cut',
          surface,
          tile,
          title: `Table Prep & Cut ${tile.id} (${tile.surfaceLabel})`,
          instruction: `${cutSpec.summary}. Tape seams neatly from the back on a flat table.`,
          cutSpec,
          durationSec: 2.4,
        });
      }

      const label =
        surface === 'left'
          ? 'Left Wall Panel'
          : surface === 'right'
            ? 'Right Wall Panel'
            : 'Detached Ceiling Panel';
      const firstTile = surfaceOrdered[0] ?? null;
      pushStep({
        id: `mount-surface-${surface}`,
        phase: 'mount-wall',
        surface,
        tile: firstTile,
        title:
          surface === 'ceiling'
            ? `Mount Detached ${label} (${Math.round(panels.ceiling.offsetXMm / 10)} cm Out)`
            : `Mount Assembled ${label} into 90° Corner`,
        instruction:
          surface === 'ceiling'
            ? `Measure ${Math.round(panels.ceiling.offsetXMm / 10)} cm outward from both walls onto the flat plaster ceiling and tape the joined sheet lightly.`
            : `Hold the joined ${label} against the ${topDropCm} cm corner mark, tuck the seam edge flush into the 90° corner, and press tape loops flat.`,
        cutSpec: null,
        durationSec: 3.4,
      });

      for (const t of surfaceOrdered) {
        mountedIds.push(t.id);
      }
    }
  }

  // Final Step: Step Back to Calibrated Sweet Spot
  pushStep({
    id: 'sweetspot-reveal',
    phase: 'reveal',
    surface: 'all',
    tile: null,
    title: `Step Back ${config.eyeDistanceCm} cm to Sweet Spot — Illusion Locked`,
    instruction: `Stand ${config.eyeDistanceCm} cm from the corner at ${config.eyeAzimuthDeg ?? 45}° angle (eye level ${config.eyeHeightBelowCornerCm} cm below ceiling) to see the 3D illusion pop off the walls.`,
    cutSpec: null,
    durationSec: 3.8,
  });

  return {
    workflow,
    steps,
    totalDurationSec: cursor,
    orderedTiles,
  };
}

export function sampleAssemblyState(
  timeline: AssemblyTimeline,
  timeSec: number
): SampledAssemblyFrame {
  const clamped = Math.max(0, Math.min(timeline.totalDurationSec, timeSec));
  for (const step of timeline.steps) {
    if (clamped <= step.startSec + step.durationSec + 1e-6) {
      const local =
        step.durationSec > 0
          ? Math.max(0, Math.min(1, (clamped - step.startSec) / step.durationSec))
          : 1;
      return {
        step,
        stepLocalProgress: local,
        globalProgress:
          timeline.totalDurationSec > 0 ? clamped / timeline.totalDurationSec : 1,
        timeSec: clamped,
      };
    }
  }
  const last = timeline.steps[timeline.steps.length - 1];
  return {
    step: last,
    stepLocalProgress: 1,
    globalProgress: 1,
    timeSec: timeline.totalDurationSec,
  };
}

/**
 * Extracts a simplified outer contour loop (normalized 0..1) from a RenderedPanelBuffer mask
 * for drawing crisp animated scissor trim paths in the assembly animation.
 */
export function extractPanelContourPoints(
  buffer: RenderedPanelBuffer | undefined,
  maxPoints = 48
): Array<[number, number]> {
  if (!buffer) return [];
  const { widthPx, heightPx, mask } = buffer;
  const pts: Array<[number, number]> = [];
  // Scan perimeter rays inward from bounding angles around center to trace outer silhouette reliably
  const cx = widthPx * 0.5;
  const cy = heightPx * 0.5;
  const maxR = Math.hypot(cx, cy);
  for (let i = 0; i < maxPoints; i++) {
    const theta = (i / maxPoints) * Math.PI * 2;
    const dx = Math.cos(theta);
    const dy = Math.sin(theta);
    for (let r = maxR; r >= 2; r -= 2) {
      const px = Math.round(cx + dx * r);
      const py = Math.round(cy + dy * r);
      if (px >= 0 && px < widthPx && py >= 0 && py < heightPx) {
        if (mask[py * widthPx + px] === 1) {
          pts.push([px / widthPx, py / heightPx]);
          break;
        }
      }
    }
  }
  return pts;
}
