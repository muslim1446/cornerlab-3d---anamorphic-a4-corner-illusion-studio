export type IllusionModel =
  | 'maze-cube'
  | 'penrose-stairs'
  | 'voxel-shaft'
  | 'op-lattice'
  | 'merdeka-tower';

export type ProjectionMode = 'anamorphic-sweetspot' | 'reverspective-wide';

export type CeilingType =
  | 'walls-only-plaster'
  | 'stepped-lbox-detached'
  | 'smooth-plaster-detached'
  | 'flat-slab-combined';

export type PaperWeight = '80gsm-plain' | '120gsm-matte' | '160gsm-card';

export type PrinterMode =
  | 'bw-laser-grayscale'
  | 'bw-inkjet-plain'
  | 'bw-crosshatch'
  | 'bw-high-contrast';

export type WallColor =
  | 'sky-blue'
  | 'white'
  | 'warm-cream'
  | 'light-gray'
  | 'sage-beige';

export type LightDirection = 'left-window' | 'right-window' | 'overhead';

export type PaperOrientation = 'auto' | 'portrait' | 'landscape';

export interface RoomConfig {
  illusionModel: IllusionModel;
  projectionMode: ProjectionMode;
  ceilingType: CeilingType;
  cubeSizeCm: number;
  corniceDropCm: number;
  corniceDepthCm: number;
  eyeDistanceCm: number;
  eyeHeightBelowCornerCm: number;
  eyeAzimuthDeg: number;
  mazeDensity: number;
  mazeSeed: number;
  paperOrientation: PaperOrientation;
  printerMarginMm: number;
  overlapMm: number;
  paperWeight: PaperWeight;
  printerMode: PrinterMode;
  wallColor: WallColor;
  lightDirection: LightDirection;
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  illusionModel: 'maze-cube',
  projectionMode: 'anamorphic-sweetspot',
  ceilingType: 'walls-only-plaster',
  cubeSizeCm: 38,
  corniceDropCm: 10,
  corniceDepthCm: 14,
  eyeDistanceCm: 195,
  eyeHeightBelowCornerCm: 130,
  eyeAzimuthDeg: 45,
  mazeDensity: 6,
  mazeSeed: 42,
  paperOrientation: 'auto',
  printerMarginMm: 8,
  overlapMm: 10,
  paperWeight: '80gsm-plain',
  printerMode: 'bw-laser-grayscale',
  wallColor: 'sky-blue',
  lightDirection: 'left-window',
};

export type SurfaceId = 'left' | 'right' | 'ceiling';

export interface PanelBoundsMm {
  surface: SurfaceId;
  enabled: boolean;
  /** Physical width of the panel in mm */
  widthMm: number;
  /** Physical height of the panel in mm */
  heightMm: number;
  /** Offset from the vertical corner seam (for left/right) or from corner along X (ceiling) in mm */
  offsetXMm: number;
  /** Distance below nominal ceiling datum y=0 (for walls) or along Z from corner (ceiling) in mm */
  offsetYMm: number;
}

export type TileEdgeRole = 'corner-cut' | 'trim-join' | 'under-tab' | 'outer';

export interface TileSpec {
  id: string;
  surface: SurfaceId;
  surfaceLabel: string;
  row: number;
  col: number;
  totalRows: number;
  totalCols: number;
  orientation: 'portrait' | 'landscape';
  paperWidthMm: number;
  paperHeightMm: number;
  marginMm: number;
  bottomMarginMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
  overlapLeftMm: number;
  overlapRightMm: number;
  overlapBottomMm: number;
  edgeRoles: {
    left: TileEdgeRole;
    right: TileEdgeRole;
    top: TileEdgeRole;
    bottom: TileEdgeRole;
  };
  /** Region inside the panel (in mm, 0..panelWidthMm / 0..panelHeightMm) that prints on this sheet */
  panelRectMm: {
    x: number;
    y: number;
    w: number;
    h: number;
  };
  /** Edge that aligns against the room corner seam or ceiling datum */
  cornerEdgeHint: string;
  hasContent: boolean;
}

export interface TilingPlan {
  panels: Record<SurfaceId, PanelBoundsMm>;
  tiles: TileSpec[];
  totalSheets: number;
  skippedBlankSheets: number;
  sheetsBySurface: Record<SurfaceId, number>;
  chosenOrientationBySurface: Record<SurfaceId, 'portrait' | 'landscape'>;
}

export interface CeilingFeasibilityVerdict {
  status:
    | 'walls-only-optimal'
    | 'detached-feasible'
    | 'detached-compromised'
    | 'combined-optimal';
  ceilingActive: boolean;
  headline: string;
  explanation: string;
  corniceClearsRay: boolean;
  occlusionLossPct: number;
  ceilingGapMm: number;
  sweetSpotHalfAngleDeg: number;
  minRecommendedDistanceCm: number;
  effectiveCubeSizeCm: number;
  opticalScaleClamped: boolean;
  undersideVisible: boolean;
  warnings: string[];
  estimatedInkCoveragePct: number;
  curlRisk: 'Low' | 'Moderate' | 'High';
  recommendedTape: string;
  wallSurfaceHex: string;
  depthReliabilityPct: number;
  planeSeparationGray: number;
  shadowSafeAfterDotGain: boolean;
  printerCalibrationNote: string;
  binocularDisparityArcmin: number;
  wallLrvPct: number;
  seamOverlapDirectionHint: string;
}
