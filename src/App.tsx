import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Compass,
  Eye,
  FileSpreadsheet,
  Gamepad2,
  Grid,
  PlaySquare,
  Printer,
  RotateCcw,
} from 'lucide-react';
import { buildA4TilingPlan } from './engine/a4Tiler';
import { analyzeRoomOptics } from './engine/opticsAnalysis';
import {
  computePanelBoundsMm,
  renderSurfacePanel,
  type RenderedPanelBuffer,
} from './engine/rayProjector';
import {
  drawA4TileToCanvas,
  exportTilingPlanToPdf,
} from './engine/sheetRenderer';
import {
  DEFAULT_ROOM_CONFIG,
  type RoomConfig,
  type SurfaceId,
} from './engine/types';
import { buildVoxelVolume } from './engine/voxelScene';
import {
  CornerRoomCanvas,
  type CameraPreset,
} from './components/CornerRoomCanvas';
import { ControlPanel } from './components/ControlPanel';
import { TileSheetsView } from './components/TileSheetsView';
import { OpticalAnalysisView } from './components/OpticalAnalysisView';
import { InstallGuideView } from './components/InstallGuideView';

type ActiveTab = 'simulator' | 'sheets' | 'analysis' | 'guide';

function PrintPackHidden({
  config,
  tilingPlan,
  panels,
  buffers,
}: {
  config: RoomConfig;
  tilingPlan: ReturnType<typeof buildA4TilingPlan>;
  panels: ReturnType<typeof computePanelBoundsMm>;
  buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>>;
}) {
  return (
    <div className="hidden print-only-pack">
      {tilingPlan.tiles.map((tile) => (
        <PrintSinglePage
          key={tile.id}
          tile={tile}
          buffer={buffers[tile.surface]}
          panel={panels[tile.surface]}
          config={config}
        />
      ))}
    </div>
  );
}

function PrintSinglePage({
  tile,
  buffer,
  panel,
  config,
}: {
  tile: ReturnType<typeof buildA4TilingPlan>['tiles'][number];
  buffer?: RenderedPanelBuffer;
  panel: ReturnType<typeof computePanelBoundsMm>[SurfaceId];
  config: RoomConfig;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!ref.current || !buffer) return;
    drawA4TileToCanvas(ref.current, tile, buffer, panel, config, 5.2, true);
  }, [tile, buffer, panel, config]);

  return (
    <div className={`print-a4-page ${tile.orientation}`}>
      <canvas ref={ref} className="w-full h-full block" />
    </div>
  );
}

export default function App() {
  const [config, setConfig] = useState<RoomConfig>(DEFAULT_ROOM_CONFIG);
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('sweetspot');
  const [presetNonce, setPresetNonce] = useState(0);
  const [playMode, setPlayMode] = useState(true);
  const [showA4Grid, setShowA4Grid] = useState(true);
  const [showProjectionRays, setShowProjectionRays] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const handlePatchConfig = useCallback((patch: Partial<RoomConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const computed = useMemo(() => {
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
    const previewPxPerCm = Math.max(7, Math.min(15, 1450 / maxPanelCm));
    const buffers: Partial<Record<SurfaceId, RenderedPanelBuffer>> = {
      left: renderSurfacePanel(config, 'left', panels, previewPxPerCm, vol),
      right: renderSurfacePanel(config, 'right', panels, previewPxPerCm, vol),
    };
    if (panels.ceiling.enabled) {
      buffers.ceiling = renderSurfacePanel(
        config,
        'ceiling',
        panels,
        previewPxPerCm,
        vol
      );
    }
    const tilingPlan = buildA4TilingPlan(config, panels, buffers);
    const verdict = analyzeRoomOptics(config);
    return { panels: tilingPlan.panels, buffers, tilingPlan, verdict };
  }, [config]);

  const handleExportPdf = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportProgress(0);
    try {
      await exportTilingPlanToPdf(config, computed.tilingPlan, (pct) => {
        setExportProgress(pct);
      });
    } finally {
      setIsExporting(false);
    }
  }, [config, computed.tilingPlan, isExporting]);

  const handlePrintSheets = useCallback(() => {
    window.print();
  }, []);

  const triggerPreset = (preset: CameraPreset) => {
    setPlayMode(false);
    setCameraPreset(preset);
    setPresetNonce((n) => n + 1);
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    contextTitle: string;
    icon: typeof Box;
  }> = [
    { id: 'simulator', label: 'Simulator', contextTitle: 'Spatial Corner Studio', icon: Box },
    { id: 'sheets', label: 'A4 Sheets', contextTitle: 'Calibrated A4 Tile Pack', icon: FileSpreadsheet },
    { id: 'analysis', label: 'Analysis', contextTitle: 'Ray & Cornice Optics', icon: Compass },
    { id: 'guide', label: 'Install', contextTitle: 'Cut & Tape Assembly', icon: PlaySquare },
  ];

  const activeContextTitle =
    navItems.find((item) => item.id === activeTab)?.contextTitle ?? '';

  return (
    <>
      <div className="no-print min-h-screen flex bg-[#FAF9F6] text-[#191917]">
        {/* Native Desktop Left Navigation Rail */}
        <aside
          aria-label="Workspace navigation"
          className="hidden md:flex flex-col items-center w-[72px] bg-[#F3F1EC] border-r border-[#E4E1DA] py-3.5 shrink-0 sticky top-0 h-screen z-30"
        >
          <a
            href="#simulator"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('simulator');
            }}
            aria-label="CornerLab 3D Home"
            className="w-10 h-10 rounded-2xl bg-[#191917] text-[#FAF9F6] flex items-center justify-center mb-6"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 3L20 7.5V16.5L12 21L4 16.5V7.5L12 3Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              <path d="M12 12L20 7.5M12 12L4 7.5M12 12V21" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
          </a>

          <nav aria-label="Primary sections" className="flex flex-col items-center gap-3 w-full px-1.5">
            {navItems.map((tab) => {
              const active = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="w-full flex flex-col items-center justify-center py-0.5 gap-1 cursor-pointer group"
                >
                  <span
                    className={`w-13 h-8 rounded-full flex items-center justify-center transition-colors ${
                      active
                        ? 'bg-[#E2DFD6] text-[#191917]'
                        : 'text-[#63615C] group-hover:bg-[#E9E6DE]'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.15 : 1.75} aria-hidden="true" />
                  </span>
                  <span
                    className={`text-[11px] leading-tight tracking-tight ${
                      active ? 'font-semibold text-[#191917]' : 'font-medium text-[#63615C]'
                    }`}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Application Shell */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Calm Top Utility Bar */}
          <header className="h-12 bg-[#FAF9F6] border-b border-[#E4E1DA] px-4 md:px-5 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-20">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="md:hidden w-7 h-7 rounded-xl bg-[#191917] text-[#FAF9F6] flex items-center justify-center shrink-0">
                <Box className="w-3.5 h-3.5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="font-display text-[15px] font-semibold tracking-tight text-[#191917] whitespace-nowrap">
                CornerLab 3D
              </span>
              <span className="hidden sm:inline-block text-xs text-[#63615C] truncate">
                {activeContextTitle}
              </span>
            </div>

            <button
              type="button"
              disabled={isExporting}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-4 h-8 text-xs font-semibold text-[#FAF9F6] bg-[#191917] rounded-full hover:bg-[#31302C] active:scale-[0.98] disabled:opacity-60 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isExporting
                  ? `Exporting (${exportProgress}%)`
                  : `Export ${computed.tilingPlan.totalSheets} A4 PDF`}
              </span>
            </button>
          </header>

          {/* Main Workspace */}
          <main className="flex-1 pb-20 md:pb-0">
            {activeTab === 'simulator' && (
              <div className="flex flex-col lg:flex-row lg:h-[calc(100vh-48px)]">
                {/* Left Unobstructed 3D Viewport + Flush Camera Toolbar */}
                <div className="flex-1 min-w-0 flex flex-col">
                  <div className="relative h-[44vh] min-h-[280px] lg:h-auto lg:flex-1 bg-[#EAE8E3] overflow-hidden">
                    <CornerRoomCanvas
                      config={config}
                      panels={computed.panels}
                      buffers={computed.buffers}
                      tilingPlan={computed.tilingPlan}
                      cameraPreset={cameraPreset}
                      presetNonce={presetNonce}
                      showA4Grid={showA4Grid}
                      showProjectionRays={showProjectionRays}
                      playMode={playMode}
                    />
                  </div>

                  {/* Flush Studio Camera Strip */}
                  <div className="bg-[#FAF9F6] border-t border-[#E4E1DA] px-3 py-2 flex items-center justify-between gap-2 overflow-x-auto shrink-0">
                    <div className="flex items-center gap-0.5 bg-[#EFECE6] p-0.5 rounded-full shrink-0">
                      <button
                        type="button"
                        onClick={() => setPlayMode(true)}
                        aria-pressed={playMode}
                        className={`inline-flex items-center gap-1 px-3 h-7 text-xs rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          playMode
                            ? 'bg-[#191917] text-[#FAF9F6] font-semibold shadow-2xs'
                            : 'text-[#63615C] hover:text-[#191917]'
                        }`}
                      >
                        <Gamepad2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Play
                      </button>
                      <span
                        className="mx-0.5 h-4 w-px bg-[#DDD8CE]"
                        aria-hidden="true"
                      />
                      {(
                        [
                          { id: 'sweetspot', label: 'Sweet Spot' },
                          { id: 'walkaround', label: 'Room View' },
                          { id: 'closeup', label: 'Corner Seam' },
                          { id: 'side-angle', label: 'Angled View' },
                        ] as Array<{ id: CameraPreset; label: string }>
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => triggerPreset(p.id)}
                          className={`px-3 h-7 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            !playMode && cameraPreset === p.id
                              ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                              : 'text-[#63615C] hover:text-[#191917]'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="hidden xl:inline-block font-mono-tabular text-[11px] text-[#63615C] mr-1.5">
                        {config.eyeDistanceCm} cm · {config.eyeAzimuthDeg}°
                      </span>

                      <button
                        type="button"
                        onClick={() => setShowA4Grid((v) => !v)}
                        aria-pressed={showA4Grid}
                        className={`inline-flex items-center gap-1.5 px-3 h-7 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          showA4Grid
                            ? 'bg-[#E2DFD6] text-[#191917] font-semibold'
                            : 'text-[#63615C] hover:bg-[#EFECE6] hover:text-[#191917]'
                        }`}
                      >
                        <Grid className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>A4 Grid</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowProjectionRays((v) => !v)}
                        aria-pressed={showProjectionRays}
                        className={`inline-flex items-center gap-1.5 px-3 h-7 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          showProjectionRays
                            ? 'bg-[#E2DFD6] text-[#191917] font-semibold'
                            : 'text-[#63615C] hover:bg-[#EFECE6] hover:text-[#191917]'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Sightlines</span>
                      </button>

                      <button
                        type="button"
                        aria-label="Reset parameters to defaults"
                        onClick={() => {
                          setConfig(DEFAULT_ROOM_CONFIG);
                          triggerPreset('sweetspot');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 h-7 text-xs font-medium text-[#63615C] hover:text-[#191917] hover:bg-[#EFECE6] rounded-full whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Studio Property Inspector */}
                <div className="w-full lg:w-[372px] xl:w-[388px] shrink-0 lg:h-full">
                  <ControlPanel
                    config={config}
                    verdict={computed.verdict}
                    tilingPlan={computed.tilingPlan}
                    onChange={handlePatchConfig}
                  />
                </div>
              </div>
            )}

            {activeTab === 'sheets' && (
              <TileSheetsView
                config={config}
                verdict={computed.verdict}
                panels={computed.panels}
                buffers={computed.buffers}
                tilingPlan={computed.tilingPlan}
                isExporting={isExporting}
                exportProgress={exportProgress}
                onExportPdf={handleExportPdf}
                onPrintSheets={handlePrintSheets}
                onWatchAssembly={() => setActiveTab('guide')}
              />
            )}

            {activeTab === 'analysis' && (
              <OpticalAnalysisView
                config={config}
                verdict={computed.verdict}
                panels={computed.panels}
                tilingPlan={computed.tilingPlan}
                onApplyRecommendation={(patch) => {
                  handlePatchConfig(patch);
                  setActiveTab('simulator');
                  triggerPreset('sweetspot');
                }}
              />
            )}

            {activeTab === 'guide' && (
              <InstallGuideView
                config={config}
                verdict={computed.verdict}
                panels={computed.panels}
                buffers={computed.buffers}
                tilingPlan={computed.tilingPlan}
              />
            )}
          </main>
        </div>

        {/* Native Fixed Mobile Bottom Navigation Bar (<768px) */}
        <nav
          aria-label="Mobile sections"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#F3F1EC] border-t border-[#E4E1DA] grid grid-cols-4 items-center px-2"
        >
          {navItems.map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className="flex flex-col items-center justify-center min-h-[48px] gap-1 cursor-pointer"
              >
                <span
                  className={`w-14 h-7 rounded-full flex items-center justify-center transition-colors ${
                    active ? 'bg-[#E2DFD6] text-[#191917]' : 'text-[#63615C]'
                  }`}
                >
                  <Icon className="w-4 h-4" strokeWidth={active ? 2.15 : 1.75} aria-hidden="true" />
                </span>
                <span
                  className={`text-[11px] leading-none tracking-tight ${
                    active ? 'font-semibold text-[#191917]' : 'font-medium text-[#63615C]'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Exact 1:1 Print-Only Multi-Page A4 Layout */}
      <PrintPackHidden
        config={config}
        tilingPlan={computed.tilingPlan}
        panels={computed.panels}
        buffers={computed.buffers}
      />
    </>
  );
}
