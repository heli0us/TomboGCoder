import React, { useEffect, useMemo, useState } from "react";
import { Box, ChevronDown, ChevronRight, Circle, Sparkles } from "lucide-react";
import {
  type DisplayOptions,
  type ParseResult,
  type StockConfig,
  formatDuration,
  getToolColor,
} from "../../types/nc";
import {
  buildSubCallersMap,
  computeProgramStats,
  getProgramSoloHiddenList,
  isProgramSoloActive,
} from "../../utils/filterResult";
import {
  HELPER_COLORS,
  MOTION_COLORS,
  TOOL_OUTLINE_COLORS,
} from "../../utils/viewportColors";

interface FilterPanelProps {
  /** O番号フィルタ適用後のアクティブ解析結果（工具T/H/D・範囲・ストックに適用） */
  parseResult: ParseResult | null;
  /** O番号フィルタ前の全体解析結果（O番号チェック一覧の維持用） */
  fullParseResult?: ParseResult | null;
  displayOptions: DisplayOptions;
  onUpdateDisplayOptions: (patch: Partial<DisplayOptions>) => void;
  onFocusProgram?: (prog: string, firstLine: number) => void;
}

interface AccordionSectionProps {
  title: string;
  badge?: string | number;
  open: boolean;
  onToggle: () => void;
  actions?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}

const AccordionSection: React.FC<AccordionSectionProps> = ({
  title,
  badge,
  open,
  onToggle,
  actions,
  className = "",
  bodyClassName = "",
  children,
}) => (
  <section className={`border-b border-[#2b2b2b] pb-2.5 last:border-b-0 ${className}`}>
    <div className="flex items-center justify-between gap-1 py-1 shrink-0">
      <button
        onClick={onToggle}
        className="flex items-center gap-1 text-[10.5px] font-semibold text-[#b4b4b4] hover:text-white uppercase tracking-wider min-w-0 transition-colors"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-[#858585] shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[#858585] shrink-0" />
        )}
        <span className="truncate">{title}</span>
        {badge !== undefined && (
          <span className="ml-1 px-1.5 py-0 rounded-full bg-[#262629] text-[10px] font-mono text-[#9cdcfe]">
            {badge}
          </span>
        )}
      </button>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
    {open && <div className={`mt-1.5 ${bodyClassName}`}>{children}</div>}
  </section>
);

const TOGGLE_ITEMS: ReadonlyArray<{
  key: keyof Pick<
    DisplayOptions,
    | "showCompensatedPath"
    | "showProgramPath"
    | "showToolWidthFill"
    | "snapToolOutline"
    | "showRapid"
    | "showToolModel"
    | "showGrid"
    | "showBoundingBox"
    | "colorByTool"
    | "traceClipFuture"
  >;
  label: string;
  title: string;
  accent?: string;
}> = [
  { key: "showCompensatedPath", label: "補正後パス", title: "実工具中心パスを表示" },
  {
    key: "showProgramPath",
    label: "補正前比較",
    title: "G41/G42 補正前パスを重ね表示",
    accent: MOTION_COLORS.programPath,
  },
  {
    key: "showToolWidthFill",
    label: "工具径輪郭",
    title: "T工具径の外周アウトライン（切削幅輪郭線）を表示",
    accent: TOOL_OUTLINE_COLORS.default,
  },
  {
    key: "snapToolOutline",
    label: "外径スナップ",
    title: "工具径輪郭ON時、工具外周ラインへのホバー・計測スナップを有効化",
    accent: TOOL_OUTLINE_COLORS.default,
  },
  {
    key: "showRapid",
    label: "早送り G00",
    title: "早送りパス (G00) を表示",
    accent: MOTION_COLORS.rapid,
  },
  { key: "showToolModel", label: "3D工具", title: "現在位置に3D工具モデルを表示" },
  { key: "showGrid", label: "グリッド", title: "XY基準グリッドを表示" },
  {
    key: "showBoundingBox",
    label: "加工範囲枠",
    title: "XYZバウンディングボックスを表示",
    accent: HELPER_COLORS.boundingBox,
  },
  {
    key: "colorByTool",
    label: "工具別色分",
    title: "工具番号 (T) ごとに色を分ける",
    accent: MOTION_COLORS.arcCw,
  },
  { key: "traceClipFuture", label: "軌跡クリップ", title: "現在トレース位置までのみ描画" },
];

const FILTER_SECTIONS_STORAGE_KEY = "tombo_gcoder_filter_sections_v1";

interface FilterSectionOpenState {
  draw: boolean;
  stock: boolean;
  programs: boolean;
  tools: boolean;
  hNums: boolean;
  dNums: boolean;
  zSlice: boolean;
}

const DEFAULT_FILTER_SECTIONS: FilterSectionOpenState = {
  draw: true,
  stock: false,
  programs: true,
  tools: true,
  hNums: false,
  dNums: false,
  zSlice: false,
};

function loadSavedFilterSections(): FilterSectionOpenState {
  try {
    const raw = window.localStorage.getItem(FILTER_SECTIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_FILTER_SECTIONS;
    const p = JSON.parse(raw) as Partial<FilterSectionOpenState>;
    return {
      draw: typeof p.draw === "boolean" ? p.draw : DEFAULT_FILTER_SECTIONS.draw,
      stock: typeof p.stock === "boolean" ? p.stock : DEFAULT_FILTER_SECTIONS.stock,
      programs: typeof p.programs === "boolean" ? p.programs : DEFAULT_FILTER_SECTIONS.programs,
      tools: typeof p.tools === "boolean" ? p.tools : DEFAULT_FILTER_SECTIONS.tools,
      hNums: typeof p.hNums === "boolean" ? p.hNums : DEFAULT_FILTER_SECTIONS.hNums,
      dNums: typeof p.dNums === "boolean" ? p.dNums : DEFAULT_FILTER_SECTIONS.dNums,
      zSlice: typeof p.zSlice === "boolean" ? p.zSlice : DEFAULT_FILTER_SECTIONS.zSlice,
    };
  } catch {
    return DEFAULT_FILTER_SECTIONS;
  }
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  parseResult,
  fullParseResult,
  displayOptions,
  onUpdateDisplayOptions,
  onFocusProgram,
}) => {
  const [sections, setSections] = useState<FilterSectionOpenState>(() =>
    loadSavedFilterSections(),
  );

  // 表示フィルタ内すべてのセクション折りたたみ状態を自動永続化
  useEffect(() => {
    try {
      window.localStorage.setItem(FILTER_SECTIONS_STORAGE_KEY, JSON.stringify(sections));
    } catch {
      // ignore
    }
  }, [sections]);

  const toggleSection = (key: keyof FilterSectionOpenState) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setSectionOpen = (key: keyof FilterSectionOpenState, open: boolean) => {
    setSections((prev) => (prev[key] === open ? prev : { ...prev, [key]: open }));
  };

  const updateStock = (patch: Partial<StockConfig>) => {
    onUpdateDisplayOptions({ stock: { ...displayOptions.stock, ...patch } });
  };

  const fitStockToBoundingBox = () => {
    const bb = parseResult?.boundingBox;
    if (!bb || !bb.valid) return;
    const minX = Math.floor(bb.min.x);
    const maxX = Math.ceil(bb.max.x);
    const minY = Math.floor(bb.min.y);
    const maxY = Math.ceil(bb.max.y);
    const minZ = Math.floor(bb.min.z);
    const sx = Math.max(10, maxX - minX);
    const sy = Math.max(10, maxY - minY);
    const topZ = 0;
    const sz = Math.max(5, Math.ceil(topZ - Math.min(minZ, -5)));
    if (displayOptions.stock.shape === "cylinder") {
      updateStock({
        enabled: true,
        diameter: Math.ceil(Math.max(sx, sy)),
        sizeZ: sz,
        originX: Number(((minX + maxX) * 0.5).toFixed(2)),
        originY: Number(((minY + maxY) * 0.5).toFixed(2)),
        topZ,
      });
    } else {
      updateStock({
        enabled: true,
        sizeX: sx,
        sizeY: sy,
        sizeZ: sz,
        originX: minX,
        originY: minY,
        topZ,
      });
    }
  };

  const programSource = fullParseResult ?? parseResult;
  const programStats = useMemo(() => computeProgramStats(programSource), [programSource]);
  const subCallersMap = useMemo(
    () => buildSubCallersMap(programSource?.programSubCalls),
    [programSource?.programSubCalls],
  );

  const toggleProgramVisibility = (prog: string) => {
    const exists = displayOptions.hiddenPrograms.includes(prog);
    const nextHidden = exists
      ? displayOptions.hiddenPrograms.filter((p) => p !== prog)
      : [...displayOptions.hiddenPrograms, prog];
    onUpdateDisplayOptions({
      hiddenPrograms: nextHidden,
    });
    // チェック操作の結果、表示中のO番号が1件だけになった場合も該当O番号へエディタ頭出し
    const all = programSource?.detectedPrograms ?? [];
    const remaining = all.filter((p) => !nextHidden.includes(p));
    if (remaining.length === 1) {
      const onlyProg = remaining[0];
      const stat = programStats.get(onlyProg);
      if (stat) {
        onFocusProgram?.(onlyProg, stat.firstLine);
      }
    }
  };

  const soloProgram = (prog: string) => {
    const all = programSource?.detectedPrograms ?? [];
    onUpdateDisplayOptions({
      hiddenPrograms: getProgramSoloHiddenList(all, prog, programSource?.programSubCalls),
      // 単独O番号へ切り替えた際、前のT/H/D非表示が残って空表示にならないよう解除
      hiddenTools: [],
      hiddenHNumbers: [],
      hiddenDNumbers: [],
    });
    const stat = programStats.get(prog);
    if (stat) {
      onFocusProgram?.(prog, stat.firstLine);
    }
  };

  const toggleToolVisibility = (toolNum: number) => {
    const exists = displayOptions.hiddenTools.includes(toolNum);
    onUpdateDisplayOptions({
      hiddenTools: exists
        ? displayOptions.hiddenTools.filter((t) => t !== toolNum)
        : [...displayOptions.hiddenTools, toolNum],
    });
  };

  const toggleHVisibility = (hNum: number) => {
    const exists = displayOptions.hiddenHNumbers.includes(hNum);
    onUpdateDisplayOptions({
      hiddenHNumbers: exists
        ? displayOptions.hiddenHNumbers.filter((h) => h !== hNum)
        : [...displayOptions.hiddenHNumbers, hNum],
    });
  };

  const toggleDVisibility = (dNum: number) => {
    const exists = displayOptions.hiddenDNumbers.includes(dNum);
    onUpdateDisplayOptions({
      hiddenDNumbers: exists
        ? displayOptions.hiddenDNumbers.filter((d) => d !== dNum)
        : [...displayOptions.hiddenDNumbers, dNum],
    });
  };

  const zMinBound = parseResult?.boundingBox.valid
    ? Math.floor(parseResult.boundingBox.min.z) - 5
    : -50;
  const zMaxBound = parseResult?.boundingBox.valid
    ? Math.ceil(parseResult.boundingBox.max.z) + 5
    : 100;

  return (
    <div className="h-full flex flex-col gap-2">
      {/* 1. 描画オプション（2列コンパクトトグルチップ） */}
      <AccordionSection
        title="描画オプション"
        open={sections.draw}
        onToggle={() => toggleSection("draw")}
        className="shrink-0"
      >
        <div className="grid grid-cols-2 gap-1.5">
          {TOGGLE_ITEMS.map(({ key, label, title, accent }) => {
            const active = displayOptions[key];
            const dotColor = accent ?? "#38bdf8";
            return (
              <button
                key={key}
                onClick={() => onUpdateDisplayOptions({ [key]: !active })}
                title={title}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-left text-[11px] transition-all ${
                  active
                    ? "bg-[#222832] border-[#0078d4]/65 text-[#f1f5f9] shadow-xs"
                    : "bg-[#1c1c1e] border-[#2a2a2d] text-[#7c828d] hover:text-[#cccccc] hover:border-[#3c3c40]"
                }`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0 transition-opacity"
                  style={{
                    backgroundColor: active ? dotColor : "#4b5563",
                    opacity: active ? 1 : 0.45,
                  }}
                />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {/* 画面分割モード (1面 / 3画面 / 4面) */}
        <div className="mt-2 grid grid-cols-3 bg-[#1c1c1e] border border-[#2a2a2d] rounded-md p-0.5 text-[10.5px]">
          {(
            [
              ["single", "1面"],
              ["triple", "3画面"],
              ["quad", "4面図"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => onUpdateDisplayOptions({ viewLayout: mode })}
              className={`py-1 rounded font-medium transition-colors ${
                displayOptions.viewLayout === mode
                  ? "bg-[#0078d4] text-white"
                  : "text-[#8e95a2] hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </AccordionSection>

      {/* 1.5. 透過ストック (ワーク素材表示：ON状態のまま折りたたみ可能) */}
      <AccordionSection
        title="透過ストック (素材)"
        badge={displayOptions.stock.enabled ? "ON" : undefined}
        open={sections.stock}
        onToggle={() => toggleSection("stock")}
        className="shrink-0"
        actions={
          <input
            type="checkbox"
            checked={displayOptions.stock.enabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              if (enabled) setSectionOpen("stock", true);
              updateStock({ enabled });
            }}
            className="accent-[#0078d4] cursor-pointer"
            title="透過ストック(ワーク素材)を3D表示"
          />
        }
      >
        <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-2.5 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-1.5">
            <div className="grid grid-cols-2 bg-[#252526] border border-[#3c3c3c] rounded p-0.5 flex-1">
              <button
                onClick={() => updateStock({ shape: "box" })}
                className={`py-0.5 rounded flex items-center justify-center gap-1 text-[10.5px] transition-colors ${
                  displayOptions.stock.shape === "box"
                    ? "bg-[#0078d4] text-white"
                    : "text-[#8e95a2] hover:text-white"
                }`}
              >
                <Box className="w-3 h-3" /> 四角
              </button>
              <button
                onClick={() => updateStock({ shape: "cylinder" })}
                className={`py-0.5 rounded flex items-center justify-center gap-1 text-[10.5px] transition-colors ${
                  displayOptions.stock.shape === "cylinder"
                    ? "bg-[#0078d4] text-white"
                    : "text-[#8e95a2] hover:text-white"
                }`}
              >
                <Circle className="w-3 h-3" /> 丸
              </button>
            </div>
            <button
              onClick={fitStockToBoundingBox}
              disabled={!parseResult?.boundingBox.valid}
              className="px-2 py-1 rounded bg-[#252526] hover:bg-[#323234] border border-[#3c3c3c] text-[#9cdcfe] disabled:opacity-40 flex items-center gap-1 text-[10.5px] shrink-0"
              title="現在の加工軌道の外接範囲からストック寸法を自動設定"
            >
              <Sparkles className="w-3 h-3" /> 自動
            </button>
          </div>

          {displayOptions.stock.shape === "box" ? (
            <div className="grid grid-cols-3 gap-1.5 font-mono">
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[#8e95a2]">X幅</span>
                <input
                  type="number"
                  min={1}
                  step={5}
                  value={displayOptions.stock.sizeX}
                  onChange={(e) => updateStock({ sizeX: Math.max(1, parseFloat(e.target.value) || 0) })}
                  className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[#8e95a2]">Y奥行</span>
                <input
                  type="number"
                  min={1}
                  step={5}
                  value={displayOptions.stock.sizeY}
                  onChange={(e) => updateStock({ sizeY: Math.max(1, parseFloat(e.target.value) || 0) })}
                  className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[#8e95a2]">Z厚み</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={displayOptions.stock.sizeZ}
                  onChange={(e) => updateStock({ sizeZ: Math.max(1, parseFloat(e.target.value) || 0) })}
                  className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
                />
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 font-mono">
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[#8e95a2]">外径 Ø (mm)</span>
                <input
                  type="number"
                  min={1}
                  step={5}
                  value={displayOptions.stock.diameter}
                  onChange={(e) =>
                    updateStock({ diameter: Math.max(1, parseFloat(e.target.value) || 0) })
                  }
                  className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[#8e95a2]">高さ Z (mm)</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={displayOptions.stock.sizeZ}
                  onChange={(e) => updateStock({ sizeZ: Math.max(1, parseFloat(e.target.value) || 0) })}
                  className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
                />
              </label>
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5 font-mono">
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8e95a2]">
                {displayOptions.stock.shape === "box" ? "基準X" : "中心X"}
              </span>
              <input
                type="number"
                step={5}
                value={displayOptions.stock.originX}
                onChange={(e) => updateStock({ originX: parseFloat(e.target.value) || 0 })}
                className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8e95a2]">
                {displayOptions.stock.shape === "box" ? "基準Y" : "中心Y"}
              </span>
              <input
                type="number"
                step={5}
                value={displayOptions.stock.originY}
                onChange={(e) => updateStock({ originY: parseFloat(e.target.value) || 0 })}
                className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8e95a2]">上面Z</span>
              <input
                type="number"
                step={1}
                value={displayOptions.stock.topZ}
                onChange={(e) => updateStock({ topZ: parseFloat(e.target.value) || 0 })}
                className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white text-[11px]"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-[10px] text-[#94a3b8]">
            <span className="shrink-0">透過度</span>
            <input
              type="range"
              min={0.05}
              max={0.55}
              step={0.05}
              value={displayOptions.stock.opacity}
              onChange={(e) => updateStock({ opacity: parseFloat(e.target.value) })}
              className="flex-1 accent-[#38bdf8] h-1"
            />
            <span className="font-mono w-7 text-right">
              {Math.round(displayOptions.stock.opacity * 100)}%
            </span>
          </label>
        </div>
      </AccordionSection>

      {/* 2. プログラム番号 (O番号：大量時は上下いっぱいに可変伸長・コメント表示) */}
      {programSource && programSource.detectedPrograms.length > 0 && (
        <AccordionSection
          title="プログラム番号 (O)"
          badge={programSource.detectedPrograms.length}
          open={sections.programs}
          onToggle={() => toggleSection("programs")}
          className={sections.programs ? "flex-1 min-h-0 flex flex-col" : "shrink-0"}
          bodyClassName="flex-1 min-h-0 flex flex-col"
          actions={
            <div className="flex items-center gap-2 text-[10.5px]">
              {displayOptions.hiddenPrograms.length > 0 && (
                <button
                  onClick={() => onUpdateDisplayOptions({ hiddenPrograms: [] })}
                  className="text-[#38bdf8] hover:underline"
                >
                  全表示
                </button>
              )}
              {displayOptions.hiddenPrograms.length < programSource.detectedPrograms.length && (
                <button
                  onClick={() =>
                    onUpdateDisplayOptions({
                      hiddenPrograms: [...programSource.detectedPrograms],
                    })
                  }
                  className="text-[#8e95a2] hover:text-white"
                >
                  全解除
                </button>
              )}
            </div>
          }
        >
          <div className="space-y-1 flex-1 min-h-[160px] overflow-y-auto pr-0.5">
            {programSource.detectedPrograms.map((prog) => {
              const visible = !displayOptions.hiddenPrograms.includes(prog);
              const isSolo = isProgramSoloActive(
                programSource.detectedPrograms,
                displayOptions.hiddenPrograms,
                prog,
                programSource.programSubCalls,
              );
              const callers = subCallersMap.get(prog);
              const isSubProgram = Boolean(callers && callers.size > 0);
              const calledSubs = programSource.programSubCalls?.[prog] ?? [];
              const stat = programStats.get(prog);
              const comment = stat?.comment ?? "";
              const timeSec = stat?.timeSec ?? 0;
              const startLine = stat?.firstLine ?? 1;
              const callerNote = isSubProgram
                ? ` [サブプロ ← ${Array.from(callers!).join(", ")}]`
                : calledSubs.length > 0
                  ? ` [呼出サブ: ${calledSubs.join(", ")}]`
                  : "";
              return (
                <div
                  key={prog}
                  title={
                    comment
                      ? `${prog} (${comment})${callerNote} — L${startLine} / ${formatDuration(timeSec)}`
                      : `${prog}${callerNote} — L${startLine} / ${formatDuration(timeSec)}`
                  }
                  className={`group flex items-center justify-between gap-1.5 py-1 px-2 rounded border transition-colors ${
                    isSolo
                      ? "bg-[#0c4a6e]/40 border-[#38bdf8]/65"
                      : visible
                        ? "bg-[#1e1e1e] border-[#2c2c2e] hover:border-[#424246]"
                        : "bg-[#19191b] border-[#242426] opacity-55 hover:opacity-85"
                  }`}
                >
                  <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={() => toggleProgramVisibility(prog)}
                      className="accent-[#0078d4] shrink-0"
                    />
                    <span className="font-mono font-semibold text-[#dcdcaa] shrink-0">{prog}</span>
                    {isSubProgram && (
                      <span
                        className="px-1 py-0 rounded bg-[#0c4a6e]/65 border border-[#38bdf8]/45 font-mono text-[9px] text-[#7dd3fc] shrink-0"
                        title={`サブプログラム（呼出元: ${Array.from(callers!).join(", ")}）`}
                      >
                        SUB
                      </span>
                    )}
                    {comment && (
                      <span className="text-[10.5px] text-[#94a3b8] truncate min-w-0">
                        {comment}
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-mono text-[#38bdf8]">
                      {formatDuration(timeSec)}
                    </span>
                    {programSource.detectedPrograms.length > 1 && (
                      <button
                        onClick={() => soloProgram(prog)}
                        className={`text-[10px] px-1.5 py-0.5 rounded transition-all ${
                          isSolo
                            ? "bg-[#0078d4] text-white opacity-100"
                            : "bg-[#094771] hover:bg-[#0078d4] text-white opacity-70 group-hover:opacity-100"
                        }`}
                        title={
                          calledSubs.length > 0
                            ? `${prog} と呼出先サブプロ (${calledSubs.join(", ")}) を表示して L${startLine} へ頭出し`
                            : `${prog} のみ単独表示してエディタ先頭(L${startLine})へ頭出し`
                        }
                      >
                        のみ
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </AccordionSection>
      )}

      {/* 3. 工具番号 (T) */}
      <AccordionSection
        title="工具番号 (T)"
        badge={parseResult?.detectedTools.length ?? 0}
        open={sections.tools}
        onToggle={() => toggleSection("tools")}
        className="shrink-0"
        actions={
          displayOptions.hiddenTools.length > 0 ? (
            <button
              onClick={() => onUpdateDisplayOptions({ hiddenTools: [] })}
              className="text-[10.5px] text-[#38bdf8] hover:underline"
            >
              全表示
            </button>
          ) : undefined
        }
      >
        {parseResult && parseResult.detectedTools.length > 0 ? (
          <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
            {parseResult.detectedTools.map((t) => {
              const visible = !displayOptions.hiddenTools.includes(t);
              const tSummary = parseResult.cycleTime.tools.find((x) => x.toolNumber === t);
              return (
                <label
                  key={t}
                  className={`flex items-center justify-between py-1 px-2 rounded border cursor-pointer transition-colors ${
                    visible
                      ? "bg-[#1e1e1e] border-[#2c2c2e] hover:border-[#424246]"
                      : "bg-[#19191b] border-[#242426] opacity-55 hover:opacity-85"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={() => toggleToolVisibility(t)}
                      className="accent-[#0078d4]"
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: getToolColor(t) }}
                    />
                    <span className="font-mono font-semibold text-[#e2e8f0]">
                      T{String(t).padStart(2, "0")}
                    </span>
                    {tSummary?.commentHint && (
                      <span className="text-[10px] text-[#858585] truncate">
                        {tSummary.commentHint}
                      </span>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-[#787878] px-1">工具番号 (T) は検出されていません</p>
        )}
      </AccordionSection>

      {/* 4. 工具長補正番号 (H) */}
      {parseResult && (parseResult.detectedHNumbers?.length ?? 0) > 0 && (
        <AccordionSection
          title="工具長補正 (H)"
          badge={parseResult.detectedHNumbers.length}
          open={sections.hNums}
          onToggle={() => toggleSection("hNums")}
          className="shrink-0"
          actions={
            displayOptions.hiddenHNumbers.length > 0 ? (
              <button
                onClick={() => onUpdateDisplayOptions({ hiddenHNumbers: [] })}
                className="text-[10.5px] text-[#38bdf8] hover:underline"
              >
                全表示
              </button>
            ) : undefined
          }
        >
          <div className="flex flex-wrap gap-1.5">
            {parseResult.detectedHNumbers.map((h) => {
              const visible = !displayOptions.hiddenHNumbers.includes(h);
              return (
                <button
                  key={h}
                  onClick={() => toggleHVisibility(h)}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border transition-colors ${
                    visible
                      ? "bg-[#0e4429] border-[#34d399]/70 text-[#d1fae5]"
                      : "bg-[#1e1e1e] border-[#323233] text-[#6e7681]"
                  }`}
                >
                  H{String(h).padStart(2, "0")}
                </button>
              );
            })}
          </div>
        </AccordionSection>
      )}

      {/* 5. 径補正番号 (D) */}
      {parseResult && parseResult.detectedDNumbers.length > 0 && (
        <AccordionSection
          title="径補正番号 (D)"
          badge={parseResult.detectedDNumbers.length}
          open={sections.dNums}
          onToggle={() => toggleSection("dNums")}
          className="shrink-0"
          actions={
            displayOptions.hiddenDNumbers.length > 0 ? (
              <button
                onClick={() => onUpdateDisplayOptions({ hiddenDNumbers: [] })}
                className="text-[10.5px] text-[#38bdf8] hover:underline"
              >
                全表示
              </button>
            ) : undefined
          }
        >
          <div className="flex flex-wrap gap-1.5">
            {parseResult.detectedDNumbers.map((d) => {
              const visible = !displayOptions.hiddenDNumbers.includes(d);
              return (
                <button
                  key={d}
                  onClick={() => toggleDVisibility(d)}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border transition-colors ${
                    visible
                      ? "bg-[#094771] border-[#0078d4] text-white"
                      : "bg-[#1e1e1e] border-[#323233] text-[#6e7681]"
                  }`}
                >
                  D{String(d).padStart(2, "0")}
                </button>
              );
            })}
          </div>
        </AccordionSection>
      )}

      {/* 5. Z高さスライス（ON状態のまま折りたたみ可能） */}
      <AccordionSection
        title="Z高さスライス"
        badge={displayOptions.zSliceEnabled ? "ON" : undefined}
        open={sections.zSlice}
        onToggle={() => toggleSection("zSlice")}
        className="shrink-0"
        actions={
          <input
            type="checkbox"
            checked={displayOptions.zSliceEnabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              if (enabled) setSectionOpen("zSlice", true);
              onUpdateDisplayOptions({
                zSliceEnabled: enabled,
                zSliceMin: enabled ? zMinBound : displayOptions.zSliceMin,
                zSliceMax: enabled ? zMaxBound : displayOptions.zSliceMax,
              });
            }}
            className="accent-[#0078d4] cursor-pointer"
            title="Z高さスライス表示を有効化"
          />
        }
      >
        <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-2.5 space-y-2 font-mono text-[11px]">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8e95a2]">Z下限 (mm)</span>
              <input
                type="number"
                step={1}
                disabled={!displayOptions.zSliceEnabled}
                value={displayOptions.zSliceMin}
                onChange={(e) =>
                  onUpdateDisplayOptions({ zSliceMin: parseFloat(e.target.value) || 0 })
                }
                className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white disabled:opacity-45 focus:outline-none focus:border-[#0078d4]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8e95a2]">Z上限 (mm)</span>
              <input
                type="number"
                step={1}
                disabled={!displayOptions.zSliceEnabled}
                value={displayOptions.zSliceMax}
                onChange={(e) =>
                  onUpdateDisplayOptions({ zSliceMax: parseFloat(e.target.value) || 0 })
                }
                className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-right text-white disabled:opacity-45 focus:outline-none focus:border-[#0078d4]"
              />
            </label>
          </div>
          <input
            type="range"
            min={zMinBound}
            max={zMaxBound}
            step={0.5}
            disabled={!displayOptions.zSliceEnabled}
            value={displayOptions.zSliceMax}
            onChange={(e) =>
              onUpdateDisplayOptions({ zSliceMax: parseFloat(e.target.value) })
            }
            className="w-full accent-[#38bdf8] h-1.5 disabled:opacity-40"
            title="Z上限スライダー"
          />
        </div>
      </AccordionSection>
    </div>
  );
};
