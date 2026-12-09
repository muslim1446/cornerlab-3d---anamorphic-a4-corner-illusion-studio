import { AssemblyVideoPlayer } from './AssemblyVideoPlayer';
import type { RenderedPanelBuffer } from '../engine/rayProjector';
import type {
  CeilingFeasibilityVerdict,
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TilingPlan,
} from '../engine/types';

interface InstallGuideViewProps {
  config: RoomConfig;
  verdict: CeilingFeasibilityVerdict;
  panels: Record<SurfaceId, PanelBoundsMm>;
  buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>>;
  tilingPlan: TilingPlan;
}

export function InstallGuideView({
  config,
  verdict,
  panels,
  buffers,
  tilingPlan,
}: InstallGuideViewProps) {
  const topDropCm = Math.round(panels.left.offsetYMm / 10);

  const steps = [
    {
      num: '01',
      title: 'Print at 100% actual size and check the 100 mm bar on any page',
      detail: `Print all ${tilingPlan.totalSheets} B&W A4 sheets with scaling off ("Actual Size"). Every sheet includes the 100.0 mm scale bar above the 19 mm roller-safe bottom margin.`,
    },
    {
      num: '02',
      title: 'Cut only the black solid lines with a scissors start mark, then align onto gray dashed tabs',
      detail: `Mount corner-seam sheets first (Left: ${tilingPlan.sheetsBySurface.left}, Right: ${tilingPlan.sheetsBySurface.right}). Cut only solid black lines that carry a scissors mark at their start. Never cut the gray dashed under-tab lines — they mark where the next sheet overlaps. Lay each trimmed edge onto its dashed target so all "+" ticks match directly.`,
    },
    {
      num: '03',
      title: 'Cut along the outer dotted silhouette contour',
      detail:
        'The dotted silhouette is also a cut line. Trim away blank white paper outside it (interior "+" ticks survive along seams) so your wall paint forms clean negative space.',
    },
    {
      num: '04',
      title: verdict.ceilingActive
        ? 'Check plumb line, mount corner seam, then bridge ceiling'
        : `Mount ${topDropCm} cm below a plumb corner mark (no ceiling tape)`,
      detail: verdict.ceilingActive
        ? `Measure ${topDropCm} cm down along a vertical plumb line at the corner, mount Left and Right wall sheets flush, then tape ceiling sheet(s) ${Math.round(panels.ceiling.offsetXMm / 10)} cm out.`
        : `Use a vertical plumb reference ${topDropCm} cm below your ${config.corniceDropCm} cm cornice (real plaster corners often lean slightly). Loop painter’s tape behind each edge every 12 cm.`,
    },
    {
      num: '05',
      title: `Step back to ${config.eyeDistanceCm} cm at ${config.eyeAzimuthDeg ?? 45}°`,
      detail: `Align eye height roughly ${config.eyeHeightBelowCornerCm} cm below the ceiling corner so natural ${config.lightDirection.replace('-', ' ')} lighting locks the shaded 3D depth.`,
    },
  ];

  return (
    <div className="bg-[#FAF9F6] min-h-[calc(100vh-48px)]">
      <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 md:py-8 space-y-8">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#191917]">
            Cut &amp; Wall Assembly
          </h1>
          <p className="mt-1 text-sm text-[#63615C]">
            {tilingPlan.totalSheets} A4 sheets ({config.paperWeight}) ·{' '}
            {config.ceilingType.replace(/-/g, ' ')}
          </p>
        </div>

        {/* Integrated Cinema Sequencer */}
        <AssemblyVideoPlayer
          config={config}
          panels={panels}
          buffers={buffers}
          tilingPlan={tilingPlan}
        />

        {/* Hairline 5-Step Sequence */}
        <div className="space-y-3">
          <h2 className="text-xs font-semibold text-[#191917]">
            Installation steps
          </h2>
          <div className="border-y border-[#E4E1DA] divide-y divide-[#E4E1DA]">
            {steps.map((s) => (
              <div
                key={s.num}
                className="py-3.5 flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-6"
              >
                <div className="font-mono-tabular text-xs font-semibold text-[#63615C] w-8 shrink-0">
                  {s.num}
                </div>
                <div className="space-y-0.5 flex-1">
                  <h3 className="text-sm font-medium text-[#191917]">{s.title}</h3>
                  <p className="text-xs text-[#63615C] leading-relaxed">{s.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
