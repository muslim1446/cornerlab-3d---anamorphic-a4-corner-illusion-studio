import { SlidersHorizontal } from 'lucide-react';
import { getEyePositionCm, getVirtualCubeSpec } from '../engine/rayProjector';
import type {
  CeilingFeasibilityVerdict,
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TilingPlan,
} from '../engine/types';

interface OpticalAnalysisViewProps {
  config: RoomConfig;
  verdict: CeilingFeasibilityVerdict;
  panels: Record<SurfaceId, PanelBoundsMm>;
  tilingPlan: TilingPlan;
  onApplyRecommendation: (patch: Partial<RoomConfig>) => void;
}

export function OpticalAnalysisView({
  config,
  verdict,
  panels,
  tilingPlan,
  onApplyRecommendation,
}: OpticalAnalysisViewProps) {
  const spec = getVirtualCubeSpec(config);
  const [eyeXCm, , eyeZCm] = getEyePositionCm(config);

  const mapSideX = (distCm: number) => 36 + (Math.min(350, distCm) / 350) * 390;
  const mapSideY = (yCm: number) => 34 + (Math.min(250, Math.max(0, -yCm)) / 250) * 208;

  const cornerX = mapSideX(0);
  const cornerY = mapSideY(0);
  const eyeDiag = config.eyeDistanceCm;
  const eyeSvgX = mapSideX(eyeDiag);
  const eyeSvgY = mapSideY(-config.eyeHeightBelowCornerCm);

  const cubeDiag = Math.hypot(spec.centerX, spec.centerZ);
  const cubeTopY = mapSideY(spec.centerY + spec.halfHeight);
  const cubeBotY = mapSideY(spec.centerY - spec.halfHeight);
  const cubeNearX = mapSideX(cubeDiag + spec.halfWidth * Math.SQRT2 * 0.7);
  const cubeFarX = mapSideX(Math.max(2, cubeDiag - spec.halfWidth * Math.SQRT2 * 0.7));

  const corniceDropY = mapSideY(-config.corniceDropCm);
  const corniceDepthX = mapSideX(config.corniceDepthCm * Math.SQRT2);

  const wallTopY = mapSideY(-(panels.left.offsetYMm / 10));
  const wallBotY = mapSideY(-((panels.left.offsetYMm + panels.left.heightMm) / 10));

  const planScale = 0.62;
  const mapPlan = (rxCm: number, rzCm: number): [number, number] => [
    230 + (rxCm - rzCm) * Math.SQRT1_2 * planScale,
    30 + (rxCm + rzCm) * Math.SQRT1_2 * planScale,
  ];

  const [eyePlanX, eyePlanY] = mapPlan(eyeXCm, eyeZCm);
  const [leftWallEndX, leftWallEndY] = mapPlan(0, Math.min(240, panels.left.widthMm / 10));
  const [rightWallEndX, rightWallEndY] = mapPlan(Math.min(240, panels.right.widthMm / 10), 0);

  const cPts = [
    mapPlan(spec.centerX - spec.halfWidth, spec.centerZ - spec.halfWidth),
    mapPlan(spec.centerX + spec.halfWidth, spec.centerZ - spec.halfWidth),
    mapPlan(spec.centerX + spec.halfWidth, spec.centerZ + spec.halfWidth),
    mapPlan(spec.centerX - spec.halfWidth, spec.centerZ + spec.halfWidth),
  ];
  const cubePolyPts = cPts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

  const coneRad = (verdict.sweetSpotHalfAngleDeg * Math.PI) / 180;
  const dirToCornerX = 230 - eyePlanX;
  const dirToCornerY = 30 - eyePlanY;
  const coneLen = Math.hypot(dirToCornerX, dirToCornerY) * 0.85;
  const baseAng = Math.atan2(dirToCornerY, dirToCornerX);
  const coneLeftX = eyePlanX + Math.cos(baseAng - coneRad) * coneLen;
  const coneLeftY = eyePlanY + Math.sin(baseAng - coneRad) * coneLen;
  const coneRightX = eyePlanX + Math.cos(baseAng + coneRad) * coneLen;
  const coneRightY = eyePlanY + Math.sin(baseAng + coneRad) * coneLen;

  const isWarning = verdict.status === 'detached-compromised' || verdict.warnings.length > 0;
  const cubeLabelX = Math.max(cubeNearX + 10, cubeFarX + 44);
  const cubeLabelY = Math.min(225, (cubeTopY + cubeBotY) * 0.5 + 3);

  return (
    <div className="bg-[#FAF9F6] min-h-[calc(100vh-48px)]">
      <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 md:py-8 space-y-8">
        {/* Concise Technical Header */}
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#63615C]">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  isWarning ? 'bg-[#A15C07]' : 'bg-[#2B5B6C]'
                }`}
              />
              <span className={isWarning ? 'text-[#7A4B00]' : 'text-[#191917]'}>
                {verdict.status === 'detached-compromised'
                  ? 'Ceiling occlusion detected'
                  : verdict.warnings.length > 0
                    ? 'Fitted with tolerance note'
                    : 'Projection geometry clear'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {config.projectionMode === 'anamorphic-sweetspot'
                  ? 'Anamorphic raycast'
                  : 'Wide reverspective'}
              </span>
            </div>

            <h1 className="font-display text-2xl font-semibold text-[#191917]">
              {config.ceilingType === 'walls-only-plaster'
                ? '2-wall plaster-safe projection'
                : config.ceilingType === 'flat-slab-combined'
                  ? '3-plane flush corner projection'
                  : 'Detached ceiling projection'}
            </h1>
            <p className="text-sm text-[#63615C] leading-relaxed">
              {verdict.explanation}
            </p>

            {verdict.warnings.length > 0 && (
              <ul className="mt-2 border-l-2 border-[#A15C07] pl-3 py-0.5 space-y-1 text-xs text-[#7A4B00] list-none">
                {verdict.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </div>

          {isWarning && (
            <button
              type="button"
              onClick={() =>
                onApplyRecommendation({
                  ceilingType:
                    verdict.status === 'detached-compromised'
                      ? 'walls-only-plaster'
                      : config.ceilingType,
                  projectionMode: 'anamorphic-sweetspot',
                  eyeDistanceCm: Math.min(320, Math.max(config.eyeDistanceCm, verdict.minRecommendedDistanceCm)),
                  eyeHeightBelowCornerCm: Math.min(
                    155,
                    Math.max(
                      config.eyeHeightBelowCornerCm,
                      config.illusionModel === 'merdeka-tower'
                        ? 130
                        : config.corniceDropCm + config.cubeSizeCm + 38
                    )
                  ),
                  eyeAzimuthDeg: 45,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold text-[#FAF9F6] bg-[#191917] rounded-full hover:bg-[#31302C] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Optimize Setup</span>
            </button>
          )}
        </div>

        {/* Flush 4-Column Hairline Telemetry Table */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-[#E4E1DA]">
          <div className="py-4 pr-4 lg:pr-6 border-b border-r border-[#E4E1DA] lg:border-b-0">
            <div className="text-xs text-[#63615C]">
              Cornice clearance
            </div>
            <div className="mt-1 text-xl font-semibold font-mono-tabular text-[#191917]">
              {verdict.corniceClearsRay
                ? '100%'
                : `${100 - verdict.occlusionLossPct}%`}
            </div>
            <div className="text-xs text-[#63615C] font-mono-tabular mt-0.5">
              {verdict.occlusionLossPct}% blind zone
            </div>
          </div>

          <div className="py-4 pl-4 lg:px-6 border-b border-[#E4E1DA] lg:border-b-0 lg:border-r">
            <div className="text-xs text-[#63615C]">
              Viewing cone
            </div>
            <div className="mt-1 text-xl font-semibold font-mono-tabular text-[#191917]">
              ±{verdict.sweetSpotHalfAngleDeg}°
            </div>
            <div className="text-xs text-[#63615C] font-mono-tabular mt-0.5">
              {config.eyeDistanceCm} cm @ {config.eyeAzimuthDeg ?? 45}°
            </div>
          </div>

          <div className="py-4 pr-4 lg:px-6 border-r border-[#E4E1DA]">
            <div className="text-xs text-[#63615C]">
              B&amp;W depth check
            </div>
            <div className="mt-1 text-xl font-semibold font-mono-tabular text-[#191917]">
              {verdict.depthReliabilityPct}%
            </div>
            <div className="text-xs text-[#63615C] font-mono-tabular mt-0.5">
              Plane gap {verdict.planeSeparationGray} lvls · Ink {verdict.estimatedInkCoveragePct}%
            </div>
          </div>

          <div className="py-4 pl-4 lg:pl-6">
            <div className="text-xs text-[#63615C]">
              Effective 3D size
            </div>
            <div className="mt-1 text-xl font-semibold font-mono-tabular text-[#191917]">
              {verdict.effectiveCubeSizeCm} cm
            </div>
            <div className="text-xs text-[#63615C] font-mono-tabular mt-0.5">
              {tilingPlan.totalSheets} A4 sheets
            </div>
          </div>
        </div>

        {/* Live Scaled CAD Ray-Tracing Schematics */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#191917]">
                Side-elevation ray path
              </h2>
              <span className="font-mono-tabular text-[11px] text-[#63615C] whitespace-nowrap">
                Scale (cm)
              </span>
            </div>

            <svg
              viewBox="0 0 460 270"
              className="w-full h-auto bg-[#F3F1EC] border border-[#E4E1DA] rounded-xl"
              role="img"
              aria-label="Side elevation ray projection diagram showing viewer eye, virtual cube, and plaster cornice clearance"
            >
              <defs>
                <pattern id="cad-grid-side" width="24" height="24" patternUnits="userSpaceOnUse">
                  <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#E7E4DC" strokeWidth="0.8" />
                </pattern>
              </defs>
              <rect width="460" height="270" fill="url(#cad-grid-side)" />
              <line x1={cornerX} y1={cornerY} x2={430} y2={cornerY} stroke="#191917" strokeWidth="2.5" />
              <line x1={cornerX} y1={cornerY} x2={cornerX} y2={245} stroke="#191917" strokeWidth="2.5" />

              {(config.ceilingType === 'walls-only-plaster' ||
                config.ceilingType === 'stepped-lbox-detached') && (
                <rect
                  x={cornerX}
                  y={cornerY}
                  width={Math.max(4, corniceDepthX - cornerX)}
                  height={Math.max(4, corniceDropY - cornerY)}
                  fill="#D6D3CB"
                  stroke="#63615C"
                  strokeWidth="1.2"
                />
              )}

              <line
                x1={cornerX + 4}
                y1={Math.max(cornerY, Math.min(240, wallTopY))}
                x2={cornerX + 4}
                y2={Math.max(cornerY + 6, Math.min(242, wallBotY))}
                stroke="#2B5B6C"
                strokeWidth="4"
              />

              <rect
                x={cubeFarX}
                y={cubeTopY}
                width={Math.max(12, cubeNearX - cubeFarX)}
                height={Math.max(12, cubeBotY - cubeTopY)}
                fill="rgba(43, 91, 108, 0.14)"
                stroke="#2B5B6C"
                strokeWidth="1.6"
                strokeDasharray="4 3"
              />

              <line
                x1={eyeSvgX}
                y1={eyeSvgY}
                x2={cornerX + 4}
                y2={Math.max(cornerY, Math.min(240, wallTopY))}
                stroke="#2B5B6C"
                strokeWidth="1.1"
                strokeDasharray="5 3"
              />
              <line
                x1={eyeSvgX}
                y1={eyeSvgY}
                x2={cornerX + 4}
                y2={Math.max(cornerY + 6, Math.min(242, wallBotY))}
                stroke="#2B5B6C"
                strokeWidth="1.1"
                strokeDasharray="5 3"
              />

              <circle cx={eyeSvgX} cy={eyeSvgY} r="5" fill="#191917" />
              <text
                x={eyeSvgX > 340 ? Math.min(444, eyeSvgX) : eyeSvgX}
                y={eyeSvgY > 215 ? eyeSvgY - 12 : eyeSvgY + 18}
                fontSize="10"
                fontFamily="monospace"
                fill="#191917"
                textAnchor={eyeSvgX > 340 ? 'end' : 'middle'}
              >
                Eye ({config.eyeDistanceCm}cm, -{config.eyeHeightBelowCornerCm}cm)
              </text>

              <text x={cornerX + 10} y={22} fontSize="10" fontFamily="monospace" fill="#63615C">
                Plaster ceiling &amp; cornice
              </text>
              <text
                x={Math.min(340, cubeLabelX)}
                y={cubeLabelY}
                fontSize="10"
                fontFamily="sans-serif"
                fill="#191917"
                textAnchor="start"
              >
                {config.illusionModel === 'merdeka-tower'
                  ? `Merdeka 118 (${verdict.effectiveCubeSizeCm}cm)`
                  : `Cube (${verdict.effectiveCubeSizeCm}cm)`}
              </text>
            </svg>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#191917]">
                Top-down plan &amp; viewing angle
              </h2>
              <span className="font-mono-tabular text-[11px] text-[#63615C] whitespace-nowrap">
                {config.eyeAzimuthDeg ?? 45}° angle
              </span>
            </div>

            <svg
              viewBox="0 0 460 270"
              className="w-full h-auto bg-[#F3F1EC] border border-[#E4E1DA] rounded-xl"
              role="img"
              aria-label="Top-down room corner diagram showing left wall, right wall, virtual cube footprint, and dynamic eye angle"
            >
              <defs>
                <pattern id="cad-grid-plan" width="24" height="24" patternUnits="userSpaceOnUse">
                  <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#E7E4DC" strokeWidth="0.8" />
                </pattern>
              </defs>
              <rect width="460" height="270" fill="url(#cad-grid-plan)" />
              <line x1={230} y1={30} x2={60} y2={200} stroke="#191917" strokeWidth="3" />
              <line x1={230} y1={30} x2={400} y2={200} stroke="#191917" strokeWidth="3" />

              <line x1={230} y1={30} x2={leftWallEndX} y2={leftWallEndY} stroke="#2B5B6C" strokeWidth="5" />
              <line x1={230} y1={30} x2={rightWallEndX} y2={rightWallEndY} stroke="#2B5B6C" strokeWidth="5" />

              <polygon
                points={`${eyePlanX.toFixed(1)},${eyePlanY.toFixed(1)} ${coneLeftX.toFixed(1)},${coneLeftY.toFixed(1)} ${coneRightX.toFixed(1)},${coneRightY.toFixed(1)}`}
                fill="rgba(43, 91, 108, 0.1)"
                stroke="#2B5B6C"
                strokeWidth="1"
                strokeDasharray="3 3"
              />

              <polygon
                points={cubePolyPts}
                fill="rgba(43, 91, 108, 0.2)"
                stroke="#191917"
                strokeWidth="1.5"
              />

              <circle cx={eyePlanX} cy={eyePlanY} r="5" fill="#191917" />
              <text
                x={230}
                y={254}
                fontSize="10"
                fontFamily="monospace"
                fill="#191917"
                textAnchor="middle"
              >
                Standpoint: {config.eyeDistanceCm}cm @ {config.eyeAzimuthDeg ?? 45}° (±{verdict.sweetSpotHalfAngleDeg}°)
              </text>
              <text x={24} y={120} fontSize="10" fontFamily="sans-serif" fill="#63615C" textAnchor="start">
                Left ({Math.round(panels.left.widthMm / 10)}cm)
              </text>
              <text x={436} y={120} fontSize="10" fontFamily="sans-serif" fill="#63615C" textAnchor="end">
                Right ({Math.round(panels.right.widthMm / 10)}cm)
              </text>
            </svg>
          </div>
        </div>

        {/* Clean Engineering Specification Ledger */}
        <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-10 border-t border-[#E4E1DA] text-xs">
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Datum drop from ceiling</dt>
            <dd className="font-mono-tabular font-medium text-[#191917]">
              {Math.round(panels.left.offsetYMm / 10)} cm
            </dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Ceiling contact</dt>
            <dd className="font-medium text-[#191917]">
              {verdict.ceilingActive ? `Detached (+${verdict.ceilingGapMm} mm gap)` : 'None (walls only)'}
            </dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Recommended adhesive</dt>
            <dd className="font-medium text-[#191917] text-right">{verdict.recommendedTape}</dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Window shading match</dt>
            <dd className="font-medium text-[#191917] capitalize">
              {config.lightDirection.replace('-', ' ')}
            </dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Dot-gain shadow safety</dt>
            <dd className="font-medium text-[#191917] text-right">
              {verdict.shadowSafeAfterDotGain
                ? 'Protected (>= 28/255 after 22% spread)'
                : 'Shadow crush risk'}
            </dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">B&amp;W tone calibration</dt>
            <dd className="font-medium text-[#191917] text-right">
              {verdict.printerCalibrationNote} · Curl risk: {verdict.curlRisk}
            </dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Wall LRV &amp; stereopsis</dt>
            <dd className="font-medium text-[#191917] text-right">
              Paint LRV {verdict.wallLrvPct}% matched · {verdict.binocularDisparityArcmin}′ binocular depth cue
            </dd>
          </div>
          <div className="py-3.5 border-b border-[#EAE7E0] flex justify-between gap-4">
            <dt className="text-[#63615C]">Seam &amp; roller guard</dt>
            <dd className="font-medium text-[#191917] text-right">
              {verdict.seamOverlapDirectionHint} · 19mm bottom margin
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
