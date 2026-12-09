import { useEffect, useRef, useState } from 'react';
import { Download, Printer, PlaySquare } from 'lucide-react';
import { simulateBudgetPrinterGray } from '../engine/opticsAnalysis';
import { drawA4TileToCanvas } from '../engine/sheetRenderer';
import type { RenderedPanelBuffer } from '../engine/rayProjector';
import type {
  CeilingFeasibilityVerdict,
  PanelBoundsMm,
  RoomConfig,
  SurfaceId,
  TileSpec,
  TilingPlan,
} from '../engine/types';

const BUDGET_DOT_GAIN_LUT = (() => {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = simulateBudgetPrinterGray(i, 0.22);
  }
  return lut;
})();

interface TileSheetsViewProps {
  config: RoomConfig;
  verdict: CeilingFeasibilityVerdict;
  panels: Record<SurfaceId, PanelBoundsMm>;
  buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>>;
  tilingPlan: TilingPlan;
  isExporting: boolean;
  exportProgress: number;
  onExportPdf: () => void;
  onPrintSheets: () => void;
  onWatchAssembly: () => void;
}

function TilePreviewCanvas({
  tile,
  buffer,
  panel,
  config,
  pxPerMm,
  showRuler,
  simulateCheapPrint = false,
}: {
  tile: TileSpec;
  buffer?: RenderedPanelBuffer;
  panel: PanelBoundsMm;
  config: RoomConfig;
  pxPerMm: number;
  showRuler: boolean;
  simulateCheapPrint?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !buffer) return;
    drawA4TileToCanvas(canvas, tile, buffer, panel, config, pxPerMm, showRuler);
    if (simulateCheapPrint) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const g = BUDGET_DOT_GAIN_LUT[d[i]];
          d[i] = g;
          d[i + 1] = g;
          d[i + 2] = g;
        }
        ctx.putImageData(img, 0, 0);
      }
    }
  }, [tile, buffer, panel, config, pxPerMm, showRuler, simulateCheapPrint]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-auto block bg-white shadow-[0_1px_4px_rgba(25,25,23,0.16)] rounded-[2px]"
    />
  );
}

export function TileSheetsView({
  config,
  verdict,
  panels,
  buffers,
  tilingPlan,
  isExporting,
  exportProgress,
  onExportPdf,
  onPrintSheets,
  onWatchAssembly,
}: TileSheetsViewProps) {
  const [selectedTileId, setSelectedTileId] = useState<string>(
    tilingPlan.tiles[Math.floor(tilingPlan.tiles.length / 3)]?.id ??
      tilingPlan.tiles[0]?.id ??
      ''
  );
  const [simulateCheapPrint, setSimulateCheapPrint] = useState(false);

  const selectedTile =
    tilingPlan.tiles.find((t) => t.id === selectedTileId) ?? tilingPlan.tiles[0];

  const handleDownloadSinglePng = (tile: TileSpec) => {
    const buf = buffers[tile.surface];
    if (!buf) return;
    const exportCanvas = document.createElement('canvas');
    drawA4TileToCanvas(
      exportCanvas,
      tile,
      buf,
      panels[tile.surface],
      config,
      5.5,
      true
    );
    const link = document.createElement('a');
    link.download = `CornerLab3D_${tile.id}_A4.png`;
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="flex flex-col lg:flex-row lg:min-h-[calc(100vh-48px)]">
      {/* Left: Warm Drafting Mat */}
      <div className="flex-1 bg-[#E8E5DD] p-4 md:p-6 space-y-6">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-[#D5D1C7]">
          <div>
            <h1 className="font-display text-lg font-semibold text-[#191917]">
              {tilingPlan.totalSheets} A4 Print Sheets
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#63615C] font-mono-tabular">
              <span>Left {tilingPlan.sheetsBySurface.left} ({tilingPlan.chosenOrientationBySurface.left})</span>
              <span aria-hidden="true">·</span>
              <span>Right {tilingPlan.sheetsBySurface.right} ({tilingPlan.chosenOrientationBySurface.right})</span>
              <span aria-hidden="true">·</span>
              <span>
                {panels.ceiling.enabled
                  ? `Ceiling ${tilingPlan.sheetsBySurface.ceiling}`
                  : 'Ceiling omitted'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onWatchAssembly}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-medium text-[#191917] bg-[#FAF9F6] border border-[#D5D1C7] rounded-full hover:bg-[#FFFFFF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlaySquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Assembly Video</span>
            </button>
            <button
              type="button"
              onClick={onPrintSheets}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-medium text-[#191917] bg-[#FAF9F6] border border-[#D5D1C7] rounded-full hover:bg-[#FFFFFF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>System Print</span>
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={onExportPdf}
              className="inline-flex items-center gap-1.5 px-4 h-8 text-xs font-semibold text-[#FAF9F6] bg-[#191917] rounded-full hover:bg-[#31302C] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isExporting
                  ? `Rendering (${exportProgress}%)`
                  : 'Download PDF'}
              </span>
            </button>
          </div>
        </div>

        <div className="space-y-6">
          {(['left', 'right', 'ceiling'] as SurfaceId[]).map((surface) => {
            const surfaceTiles = tilingPlan.tiles.filter((t) => t.surface === surface);
            const panel = panels[surface];
            if (!panel.enabled) {
              if (surface === 'ceiling') {
                return (
                  <p key={surface} className="text-xs text-[#63615C] pt-2 border-t border-[#D5D1C7]">
                    Ceiling omitted — 2-wall projection mounts below the {config.corniceDropCm} cm cornice.
                  </p>
                );
              }
              return null;
            }

            return (
              <section key={surface} className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-xs font-semibold text-[#191917]">
                    {surface === 'left'
                      ? 'Left wall'
                      : surface === 'right'
                        ? 'Right wall'
                        : 'Detached ceiling'}
                  </h2>
                  <span className="font-mono-tabular text-[11px] text-[#63615C]">
                    {Math.round(panel.widthMm)} × {Math.round(panel.heightMm)} mm ·{' '}
                    {surface === 'ceiling'
                      ? `Offset ${Math.round(panel.offsetXMm)}mm`
                      : `Datum -${Math.round(panel.offsetYMm)}mm`}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                  {surfaceTiles.map((tile) => {
                    const active = selectedTile?.id === tile.id;
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        onClick={() => setSelectedTileId(tile.id)}
                        className={`text-left p-2 rounded-xl transition-all cursor-pointer ${
                          active
                            ? 'bg-[#D9D5CC] ring-2 ring-[#191917]'
                            : 'hover:bg-[#DFDCD3]'
                        }`}
                      >
                        <TilePreviewCanvas
                          tile={tile}
                          buffer={buffers[tile.surface]}
                          panel={panel}
                          config={config}
                          pxPerMm={1.4}
                          showRuler={false}
                        />
                        <div className="mt-2 flex items-center justify-between text-[11px] px-0.5">
                          <span className="font-mono-tabular font-semibold text-[#191917]">
                            {tile.id}
                          </span>
                          <span className="text-[#63615C] capitalize">
                            {tile.orientation}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {/* Right: Pinned Proof Inspector */}
      {selectedTile && (
        <aside className="w-full lg:w-[420px] xl:w-[460px] shrink-0 bg-[#FAF9F6] border-t lg:border-t-0 lg:border-l border-[#E4E1DA] p-5 space-y-4 lg:sticky lg:top-12 lg:h-[calc(100vh-48px)] lg:overflow-y-auto studio-scroll">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EAE7E0]">
            <div>
              <h3 className="font-display text-base font-semibold text-[#191917] font-mono-tabular">
                Sheet {selectedTile.id}
              </h3>
              <p className="text-xs text-[#63615C]">
                {selectedTile.surfaceLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleDownloadSinglePng(selectedTile)}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-medium text-[#191917] bg-[#EFECE6] rounded-full hover:bg-[#E2DFD6] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export PNG</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#63615C]">Proof render</span>
            <div className="inline-flex bg-[#EFECE6] p-0.5 rounded-full">
              <button
                type="button"
                onClick={() => setSimulateCheapPrint(false)}
                className={`px-3 h-7 text-[11px] font-medium rounded-full transition-colors cursor-pointer ${
                  !simulateCheapPrint
                    ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                    : 'text-[#63615C] hover:text-[#191917]'
                }`}
              >
                Clean PDF
              </button>
              <button
                type="button"
                onClick={() => setSimulateCheapPrint(true)}
                className={`px-3 h-7 text-[11px] font-medium rounded-full transition-colors cursor-pointer ${
                  simulateCheapPrint
                    ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                    : 'text-[#63615C] hover:text-[#191917]'
                }`}
              >
                80gsm B&amp;W Sim
              </button>
            </div>
          </div>

          <div className="p-3 bg-[#EFECE6] rounded-lg">
            <TilePreviewCanvas
              tile={selectedTile}
              buffer={buffers[selectedTile.surface]}
              panel={panels[selectedTile.surface]}
              config={config}
              pxPerMm={2.6}
              showRuler={true}
              simulateCheapPrint={simulateCheapPrint}
            />
          </div>

          <dl className="divide-y divide-[#EAE7E0] border-y border-[#EAE7E0] text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#63615C]">Alignment seam</dt>
              <dd className="font-medium text-[#191917] text-right">{selectedTile.cornerEdgeHint}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#63615C]">Cut vs. no-cut lines</dt>
              <dd className="text-[#191917] text-right">
                {[
                  selectedTile.edgeRoles.left === 'corner-cut'
                    ? 'Left solid = CUT 90° corner seam'
                    : selectedTile.edgeRoles.left === 'trim-join'
                      ? 'Left solid = CUT trim margin'
                      : selectedTile.edgeRoles.left === 'under-tab'
                        ? `Left gray dash = DO NOT CUT · ${selectedTile.overlapLeftMm}mm tab`
                        : null,
                  selectedTile.edgeRoles.right === 'corner-cut'
                    ? 'Right solid = CUT 90° corner seam'
                    : selectedTile.edgeRoles.right === 'trim-join'
                      ? 'Right solid = CUT trim margin'
                      : selectedTile.edgeRoles.right === 'under-tab'
                        ? `Right gray dash = DO NOT CUT · ${selectedTile.overlapRightMm}mm tab`
                        : null,
                  selectedTile.edgeRoles.top === 'corner-cut'
                    ? 'Top solid = CUT ceiling crease'
                    : selectedTile.edgeRoles.top === 'trim-join'
                      ? 'Top solid = CUT trim margin'
                      : null,
                  selectedTile.edgeRoles.bottom === 'under-tab'
                    ? `Bottom gray dash = DO NOT CUT · ${selectedTile.overlapBottomMm}mm tab`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Outer silhouette trim only'}
              </dd>
            </div>
            <div className="py-2.5">
              <dt className="text-[#63615C]">Cut-line legend</dt>
              <dd className="mt-1 text-[11px] leading-relaxed text-[#63615C]">
                Scissors mark the start of each black solid cut line. Gray dashed
                lines are alignment targets only — never cut them. The dotted
                silhouette contour is a cut line.
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#63615C]">B&amp;W depth check</dt>
              <dd className="font-mono-tabular text-[#191917] text-right">
                {verdict.depthReliabilityPct}% verified · Gap {verdict.planeSeparationGray} lvls
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#63615C]">Scale verification</dt>
              <dd className="font-mono-tabular text-[#191917] text-right">100.0 mm bar · 19 mm roller-safe bottom</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#63615C]">Silhouette trim</dt>
              <dd className="text-[#191917] text-right">Cut dotted contour on {config.wallColor.replace('-', ' ')}</dd>
            </div>
          </dl>
        </aside>
      )}
    </div>
  );
}
