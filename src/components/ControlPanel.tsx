import type { CSSProperties } from 'react';
import { Minus, Plus, Shuffle, SlidersHorizontal } from 'lucide-react';
import type {
  CeilingFeasibilityVerdict,
  CeilingType,
  IllusionModel,
  LightDirection,
  PaperOrientation,
  PaperWeight,
  PrinterMode,
  ProjectionMode,
  RoomConfig,
  TilingPlan,
  WallColor,
} from '../engine/types';
import { WALL_COLOR_HEX } from '../engine/opticsAnalysis';

interface ControlPanelProps {
  config: RoomConfig;
  verdict: CeilingFeasibilityVerdict;
  tilingPlan: TilingPlan;
  onChange: (patch: Partial<RoomConfig>) => void;
}

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { '--slider-pct': `${pct.toFixed(1)}%` } as CSSProperties;
}

function ModelGlyph({ model }: { model: IllusionModel }) {
  if (model === 'maze-cube') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <path d="M12 2.5L20 7V17L12 21.5L4 17V7L12 2.5Z" stroke="currentColor" strokeWidth="1.5" />
        <path d="M12 12L20 7M12 12L4 7M12 12V21.5" stroke="currentColor" strokeWidth="1.3" />
        <path d="M8 9.7V15L10.5 16.5M16 9.7V14.5L13.8 15.8" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (model === 'penrose-stairs') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <path d="M4 16H9V12H14V8H20V18H4V16Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M9 16V18M14 12V18" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (model === 'voxel-shaft') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <rect x="3.5" y="3.5" width="17" height="17" stroke="currentColor" strokeWidth="1.5" />
        <rect x="8.5" y="8.5" width="7" height="7" stroke="currentColor" strokeWidth="1.5" />
        <path d="M3.5 3.5L8.5 8.5M20.5 3.5L15.5 8.5M3.5 20.5L8.5 15.5M20.5 20.5L15.5 15.5" stroke="currentColor" strokeWidth="1.1" />
      </svg>
    );
  }
  if (model === 'merdeka-tower') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <path d="M12.5 1.8V7.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M9.5 7.5L12.5 5.5L15 8.5L16.5 19.5H7.5L9.5 7.5Z" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
        <path d="M9.5 7.5L12 19.5M15 8.5L12 19.5M8.4 13.5H15.8" stroke="currentColor" strokeWidth="1.1" />
        <path d="M5.5 21.5H18.5V19.5H5.5V21.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      <rect x="4" y="5" width="7" height="6" stroke="currentColor" strokeWidth="1.5" />
      <rect x="11" y="9" width="9" height="6" stroke="currentColor" strokeWidth="1.5" />
      <rect x="6" y="13" width="8" height="6" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

const ILLUSION_OPTIONS: Array<{ value: IllusionModel; label: string; sub?: string }> = [
  { value: 'maze-cube', label: 'Labyrinth' },
  { value: 'penrose-stairs', label: 'Stairwell' },
  { value: 'voxel-shaft', label: 'Menger' },
  { value: 'op-lattice', label: 'Relief' },
  { value: 'merdeka-tower', label: 'Merdeka 118', sub: 'Tallest · 215cm wall spire' },
];

const CEILING_OPTIONS: Array<{ value: CeilingType; label: string; sub: string }> = [
  { value: 'walls-only-plaster', label: 'Walls Only', sub: 'Plaster safe' },
  { value: 'stepped-lbox-detached', label: 'Stepped L-Box', sub: 'Detached' },
  { value: 'smooth-plaster-detached', label: 'Smooth Cove', sub: '25mm gap' },
  { value: 'flat-slab-combined', label: 'Flat Slab', sub: '3-plane flush' },
];

const PRINTER_MODES: Array<{ value: PrinterMode; label: string }> = [
  { value: 'bw-laser-grayscale', label: 'Laser Gray' },
  { value: 'bw-inkjet-plain', label: 'Inkjet Saver' },
  { value: 'bw-crosshatch', label: 'Cross-Hatch' },
  { value: 'bw-high-contrast', label: 'High Contrast' },
];

export function ControlPanel({
  config,
  verdict,
  tilingPlan,
  onChange,
}: ControlPanelProps) {
  const showCorniceSliders =
    config.ceilingType === 'walls-only-plaster' ||
    config.ceilingType === 'stepped-lbox-detached';

  const hasWarning = verdict.warnings.length > 0;

  return (
    <aside
      aria-label="Illusion and Room Parameters"
      className="h-full bg-[#FAF9F6] lg:border-l border-t lg:border-t-0 border-[#E4E1DA] flex flex-col overflow-hidden"
    >
      {/* Compact Live Sheet & Clearance Bar */}
      <div className="px-4 py-3 bg-[#F3F1EC] border-b border-[#E4E1DA] shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <span className="font-mono-tabular text-sm font-bold text-[#191917]">
              {tilingPlan.totalSheets} sheets
            </span>
            <span className="text-xs text-[#63615C]">
              {config.ceilingType === 'walls-only-plaster'
                ? 'Plaster-safe 2-wall'
                : config.ceilingType === 'flat-slab-combined'
                  ? 'Flush 3-plane'
                  : 'Detached ceiling'}
            </span>
          </div>
          <span
            className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
              hasWarning
                ? 'bg-[#F5E6CC] text-[#7A4B00]'
                : 'bg-[#E2DFD6] text-[#191917]'
            }`}
          >
            {verdict.corniceClearsRay && !hasWarning ? 'Clear' : 'Check angle'}
          </span>
        </div>

        {hasWarning && (
          <div className="mt-2 pt-2 border-t border-[#DEDAD0] flex items-center justify-between gap-3">
            <p className="text-[11px] text-[#7A4B00] leading-snug line-clamp-2">
              {verdict.warnings[0]}
            </p>
            <button
              type="button"
              onClick={() =>
                onChange({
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
                  ...(verdict.status === 'detached-compromised'
                    ? { ceilingType: 'walls-only-plaster' }
                    : {}),
                })
              }
              className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full bg-[#191917] text-[11px] font-semibold text-[#FAF9F6] hover:bg-[#31302C] shrink-0 whitespace-nowrap cursor-pointer transition-colors"
            >
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              <span>Optimize</span>
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-[#EAE7E0]">
        {/* Section 1: Geometry & Projection */}
        <section className="p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#191917]">
              Illusion model
            </h2>
            <button
              type="button"
              onClick={() => onChange({ mazeSeed: Math.floor(Math.random() * 9000) + 100 })}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#63615C] hover:text-[#191917] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="w-3 h-3" aria-hidden="true" />
              <span>Randomize</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {ILLUSION_OPTIONS.map((opt) => {
              const active = config.illusionModel === opt.value;
              const isTallTower = opt.value === 'merdeka-tower';
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    if (isTallTower && config.illusionModel !== 'merdeka-tower') {
                      onChange({
                        illusionModel: opt.value,
                        cubeSizeCm: Math.max(config.cubeSizeCm, 54),
                        eyeDistanceCm: Math.max(config.eyeDistanceCm, 225),
                      });
                    } else {
                      onChange({ illusionModel: opt.value });
                    }
                  }}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                    isTallTower ? 'col-span-2 justify-between' : ''
                  } ${
                    active
                      ? 'bg-[#191917] text-[#FAF9F6]'
                      : 'bg-[#EFECE6] text-[#191917] hover:bg-[#E5E2DA]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <ModelGlyph model={opt.value} />
                    <span className="text-xs font-medium leading-tight">
                      {opt.label}
                    </span>
                  </span>
                  {opt.sub && (
                    <span
                      className={`text-[11px] font-normal ${
                        active ? 'text-[#D6D3CB]' : 'text-[#63615C]'
                      }`}
                    >
                      {opt.sub}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#EFECE6] rounded-full">
            {(
              [
                { id: 'anamorphic-sweetspot', label: 'Anamorphic' },
                { id: 'reverspective-wide', label: 'Wide Perspective' },
              ] as Array<{ id: ProjectionMode; label: string }>
            ).map((m) => {
              const active = config.projectionMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChange({ projectionMode: m.id })}
                  className={`px-2 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                      : 'text-[#63615C] hover:text-[#191917]'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-4 pt-0.5">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="cube-size" className="text-[#63615C]">
                  {config.illusionModel === 'merdeka-tower' ? 'Tower height' : 'Cube edge'}
                </label>
                <span className="font-mono-tabular font-semibold text-[#191917]">
                  {config.illusionModel === 'merdeka-tower'
                    ? `${Math.round(115 + (config.cubeSizeCm - 30) * 1.9)} cm`
                    : `${config.cubeSizeCm} cm`}
                </span>
              </div>
              <input
                id="cube-size"
                type="range"
                min={30}
                max={80}
                step={2}
                value={config.cubeSizeCm}
                style={sliderStyle(config.cubeSizeCm, 30, 80)}
                onChange={(e) => onChange({ cubeSizeCm: Number(e.target.value) })}
                className="studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="maze-density" className="text-[#63615C]">
                  {config.illusionModel === 'merdeka-tower' ? 'Diagrid' : 'Detail'}
                </label>
                <span className="font-mono-tabular font-semibold text-[#191917]">
                  {config.illusionModel === 'merdeka-tower'
                    ? `${82 + config.mazeDensity * 6}F`
                    : `${config.mazeDensity}×${config.mazeDensity}`}
                </span>
              </div>
              <input
                id="maze-density"
                type="range"
                min={4}
                max={8}
                step={1}
                value={config.mazeDensity}
                style={sliderStyle(config.mazeDensity, 4, 8)}
                onChange={(e) => onChange({ mazeDensity: Number(e.target.value) })}
                className="studio-slider"
              />
            </div>
          </div>
        </section>

        {/* Section 2: Room & Cornice */}
        <section className="p-4 space-y-3.5">
          <h2 className="text-xs font-semibold text-[#191917]">
            Room &amp; ceiling
          </h2>

          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Ceiling Construction">
            {CEILING_OPTIONS.map((c) => {
              const active = config.ceilingType === c.value;
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => onChange({ ceilingType: c.value })}
                  className={`px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#191917] text-[#FAF9F6]'
                      : 'bg-[#EFECE6] text-[#191917] hover:bg-[#E5E2DA]'
                  }`}
                >
                  <div className="text-xs font-medium leading-tight">{c.label}</div>
                  <div className={`text-[11px] mt-0.5 ${active ? 'text-[#D6D3CB]' : 'text-[#63615C]'}`}>
                    {c.sub}
                  </div>
                </button>
              );
            })}
          </div>

          {showCorniceSliders && (
            <div className="grid grid-cols-2 gap-4 pt-0.5">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="cornice-drop" className="text-[#63615C]">
                    Cornice drop
                  </label>
                  <span className="font-mono-tabular font-semibold text-[#191917]">
                    {config.corniceDropCm} cm
                  </span>
                </div>
                <input
                  id="cornice-drop"
                  type="range"
                  min={0}
                  max={28}
                  step={1}
                  value={config.corniceDropCm}
                  style={sliderStyle(config.corniceDropCm, 0, 28)}
                  onChange={(e) =>
                    onChange({ corniceDropCm: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="cornice-depth" className="text-[#63615C]">
                    L-box depth
                  </label>
                  <span className="font-mono-tabular font-semibold text-[#191917]">
                    {config.corniceDepthCm} cm
                  </span>
                </div>
                <input
                  id="cornice-depth"
                  type="range"
                  min={0}
                  max={36}
                  step={1}
                  value={config.corniceDepthCm}
                  style={sliderStyle(config.corniceDepthCm, 0, 36)}
                  onChange={(e) =>
                    onChange({ corniceDepthCm: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-0.5">
            <span className="text-xs text-[#63615C]">Wall paint</span>
            <div className="flex items-center gap-2">
              {(Object.keys(WALL_COLOR_HEX) as WallColor[]).map((wc) => (
                <button
                  key={wc}
                  type="button"
                  aria-label={`Wall color ${wc}`}
                  onClick={() => onChange({ wallColor: wc })}
                  className={`w-6 h-6 rounded-full border transition-transform cursor-pointer ${
                    config.wallColor === wc
                      ? 'border-[#191917] ring-2 ring-[#191917]/25 scale-110'
                      : 'border-[#C9C5BC]'
                  }`}
                  style={{ backgroundColor: WALL_COLOR_HEX[wc] }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[#63615C]">Window light</span>
            <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#EFECE6] rounded-full w-44">
              {(
                [
                  { id: 'left-window', label: 'Left' },
                  { id: 'overhead', label: 'Top' },
                  { id: 'right-window', label: 'Right' },
                ] as Array<{ id: LightDirection; label: string }>
              ).map((ld) => (
                <button
                  key={ld.id}
                  type="button"
                  onClick={() => onChange({ lightDirection: ld.id })}
                  className={`py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                    config.lightDirection === ld.id
                      ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                      : 'text-[#63615C] hover:text-[#191917]'
                  }`}
                >
                  {ld.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Section 3: Viewing Spot */}
        <section className="p-4 space-y-3">
          <h2 className="text-xs font-semibold text-[#191917]">
            Viewing spot
          </h2>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="eye-dist" className="text-[#63615C]">
                  Distance
                </label>
                <span className="font-mono-tabular font-semibold text-[#191917]">
                  {config.eyeDistanceCm} cm
                </span>
              </div>
              <input
                id="eye-dist"
                type="range"
                min={120}
                max={320}
                step={5}
                value={config.eyeDistanceCm}
                style={sliderStyle(config.eyeDistanceCm, 120, 320)}
                onChange={(e) =>
                  onChange({ eyeDistanceCm: Number(e.target.value) })
                }
                className="studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="eye-height" className="text-[#63615C]">
                  Below ceiling
                </label>
                <span className="font-mono-tabular font-semibold text-[#191917]">
                  {config.eyeHeightBelowCornerCm} cm
                </span>
              </div>
              <input
                id="eye-height"
                type="range"
                min={65}
                max={155}
                step={5}
                value={config.eyeHeightBelowCornerCm}
                style={sliderStyle(config.eyeHeightBelowCornerCm, 65, 155)}
                onChange={(e) =>
                  onChange({ eyeHeightBelowCornerCm: Number(e.target.value) })
                }
                className="studio-slider"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <label htmlFor="eye-azimuth" className="text-[#63615C]">
                Horizontal angle (45° center)
              </label>
              <span className="font-mono-tabular font-semibold text-[#191917]">
                {config.eyeAzimuthDeg}°
              </span>
            </div>
            <input
              id="eye-azimuth"
              type="range"
              min={20}
              max={70}
              step={5}
              value={config.eyeAzimuthDeg}
              style={sliderStyle(config.eyeAzimuthDeg, 20, 70)}
              onChange={(e) =>
                onChange({ eyeAzimuthDeg: Number(e.target.value) })
              }
              className="studio-slider"
            />
          </div>
        </section>

        {/* Section 4: A4 Paper & Monochrome Print */}
        <section className="p-4 space-y-3.5">
          <h2 className="text-xs font-semibold text-[#191917]">
            A4 paper &amp; monochrome print
          </h2>

          <div className="grid grid-cols-2 gap-1.5">
            {PRINTER_MODES.map((pm) => {
              const active = config.printerMode === pm.value;
              return (
                <button
                  key={pm.value}
                  type="button"
                  onClick={() => onChange({ printerMode: pm.value })}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#191917] text-[#FAF9F6]'
                      : 'bg-[#EFECE6] text-[#191917] hover:bg-[#E5E2DA]'
                  }`}
                >
                  {pm.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="block text-xs text-[#63615C] mb-1">
                Paper stock
              </span>
              <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#EFECE6] rounded-full">
                {(
                  [
                    { id: '80gsm-plain', label: '80g' },
                    { id: '120gsm-matte', label: '120g' },
                    { id: '160gsm-card', label: '160g' },
                  ] as Array<{ id: PaperWeight; label: string }>
                ).map((pw) => (
                  <button
                    key={pw.id}
                    type="button"
                    onClick={() => onChange({ paperWeight: pw.id })}
                    className={`py-1 text-[11px] font-mono-tabular font-medium rounded-full transition-colors cursor-pointer ${
                      config.paperWeight === pw.id
                        ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                        : 'text-[#63615C] hover:text-[#191917]'
                    }`}
                  >
                    {pw.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs text-[#63615C] mb-1">
                Orientation
              </span>
              <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#EFECE6] rounded-full">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'portrait', label: 'Port' },
                    { id: 'landscape', label: 'Land' },
                  ] as Array<{ id: PaperOrientation; label: string }>
                ).map((po) => (
                  <button
                    key={po.id}
                    type="button"
                    onClick={() => onChange({ paperOrientation: po.id })}
                    className={`py-1 text-[11px] font-medium rounded-full transition-colors cursor-pointer ${
                      config.paperOrientation === po.id
                        ? 'bg-[#FFFFFF] text-[#191917] font-semibold shadow-2xs'
                        : 'text-[#63615C] hover:text-[#191917]'
                    }`}
                  >
                    {po.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-0.5">
            <div className="flex items-center justify-between px-2.5 h-8 bg-[#EFECE6] rounded-full text-xs">
              <span className="text-[#63615C] pl-1">Margin</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease printer margin"
                  onClick={() =>
                    onChange({ printerMarginMm: Math.max(5, config.printerMarginMm - 1) })
                  }
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[#191917] hover:bg-[#DFDCD3] cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="font-mono-tabular font-semibold text-[#191917] w-9 text-center">
                  {config.printerMarginMm}mm
                </span>
                <button
                  type="button"
                  aria-label="Increase printer margin"
                  onClick={() =>
                    onChange({ printerMarginMm: Math.min(18, config.printerMarginMm + 1) })
                  }
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[#191917] hover:bg-[#DFDCD3] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between px-2.5 h-8 bg-[#EFECE6] rounded-full text-xs">
              <span className="text-[#63615C] pl-1">Overlap</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease sheet overlap"
                  onClick={() =>
                    onChange({ overlapMm: Math.max(6, config.overlapMm - 1) })
                  }
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[#191917] hover:bg-[#DFDCD3] cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="font-mono-tabular font-semibold text-[#191917] w-9 text-center">
                  {config.overlapMm}mm
                </span>
                <button
                  type="button"
                  aria-label="Increase sheet overlap"
                  onClick={() =>
                    onChange({ overlapMm: Math.min(20, config.overlapMm + 1) })
                  }
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[#191917] hover:bg-[#DFDCD3] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
}
