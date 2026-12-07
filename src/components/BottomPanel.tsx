import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Cpu,
  Download,
  FileCode2,
  FileSpreadsheet,
  Info,
  Layers,
  RotateCcw,
  Variable,
} from "lucide-react";
import {
  type ParseResult,
  type PathSegment,
  compModeLabel,
  formatDuration,
  getToolColor,
  motionTypeLabel,
} from "../types/nc";
import {
  buildSubCallersMap,
  computeProgramStats,
  isProgramSoloActive,
} from "../utils/filterResult";

export type BottomTab = "cycle" | "problems" | "modal" | "macros";

export interface FileStatsSummary {
  programCount: number;
  charCountNoNewline: number;
  lineCount: number;
}

interface BottomPanelProps {
  activeTab: BottomTab;
  onChangeTab: (tab: BottomTab) => void;
  collapsed: boolean;
  heightPx: number;
  onToggleCollapse: () => void;
  parseResult: ParseResult | null;
  fullParseResult?: ParseResult | null;
  hiddenPrograms?: string[];
  fileStats: FileStatsSummary;
  activeSegment: PathSegment | null;
  programFilterLabel?: string | null;
  onSoloProgram?: (prog: string, startLine: number) => void;
  onShowAllPrograms?: () => void;
  onJumpToLine: (lineNumber: number) => void;
  onExportCsv: () => void;
  onExportHtml: () => void;
  onExportProgramReport?: (programNumber: string, kind: "html" | "csv") => void;
}

export const BottomPanel: React.FC<BottomPanelProps> = ({
  activeTab,
  onChangeTab,
  collapsed,
  heightPx,
  onToggleCollapse,
  parseResult,
  fullParseResult,
  hiddenPrograms = [],
  fileStats,
  activeSegment,
  programFilterLabel,
  onSoloProgram,
  onShowAllPrograms,
  onJumpToLine,
  onExportCsv,
  onExportHtml,
  onExportProgramReport,
}) => {
  const [showProgramTable, setShowProgramTable] = useState(true);
  const [expandedPrograms, setExpandedPrograms] = useState<Record<string, boolean>>({});
  const diagnostics = parseResult?.diagnostics ?? [];
  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warnCount = diagnostics.filter((d) => d.severity === "warning").length;
  const macroVars = parseResult?.macroVariables ?? [];
  const ct = parseResult?.cycleTime;
  const bb = parseResult?.boundingBox;

  const baseFullResult = fullParseResult ?? parseResult;
  const allPrograms = baseFullResult?.detectedPrograms ?? [];
  const hasMultiPrograms = allPrograms.length > 1;
  const hiddenSet = useMemo(() => new Set(hiddenPrograms), [hiddenPrograms]);
  const activePrograms = useMemo(
    () => allPrograms.filter((p) => !hiddenSet.has(p)),
    [allPrograms, hiddenSet],
  );
  const programSummaries = useMemo(() => {
    const statsMap = computeProgramStats(baseFullResult);
    return allPrograms
      .map((prog) => statsMap.get(prog))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [baseFullResult, allPrograms]);
  const subCallersMap = useMemo(
    () => buildSubCallersMap(baseFullResult?.programSubCalls),
    [baseFullResult?.programSubCalls],
  );
  const grandTotalTimeSec = Math.max(
    programSummaries.reduce((acc, s) => acc + s.timeSec, 0),
    0.001,
  );
  const soloProgSummary = useMemo(() => {
    if (!hasMultiPrograms || hiddenPrograms.length === 0) return null;
    return (
      programSummaries.find((s) =>
        isProgramSoloActive(
          allPrograms,
          hiddenPrograms,
          s.programNumber,
          baseFullResult?.programSubCalls,
        ),
      ) ?? null
    );
  }, [hasMultiPrograms, hiddenPrograms, programSummaries, allPrograms, baseFullResult?.programSubCalls]);

  const totalSec = Math.max(ct?.totalTimeSec ?? 0, 0.001);
  const cutPct = ((ct?.cutTimeSec ?? 0) / totalSec) * 100;
  const rapidPct = ((ct?.rapidTimeSec ?? 0) / totalSec) * 100;
  const tcPct = ((ct?.toolChangeTimeSec ?? 0) / totalSec) * 100;
  const dwellPct = ((ct?.dwellTimeSec ?? 0) / totalSec) * 100;

  return (
    <div
      style={collapsed ? undefined : { height: heightPx }}
      className={`bg-[#181818] border-t border-[#2b2b2b] flex flex-col shrink-0 ${
        collapsed ? "h-8" : ""
      }`}
    >
      {/* タブバー */}
      <div className="h-8 px-3 bg-[#181818] border-b border-[#2b2b2b] flex items-center justify-between text-[11.5px] shrink-0">
        <div className="flex items-center gap-4 h-full">
          <button
            onClick={() => {
              onChangeTab("cycle");
              if (collapsed) onToggleCollapse();
            }}
            className={`h-full flex items-center gap-1.5 border-b-2 transition-colors ${
              activeTab === "cycle" && !collapsed
                ? "border-[#007acc] text-white"
                : "border-transparent text-[#969696] hover:text-[#cccccc]"
            }`}
            title="サイクルタイム & 工具サマリー"
          >
            <Clock className="w-3.5 h-3.5" />
            サイクル
          </button>

          <button
            onClick={() => {
              onChangeTab("problems");
              if (collapsed) onToggleCollapse();
            }}
            className={`h-full flex items-center gap-1.5 border-b-2 transition-colors ${
              activeTab === "problems" && !collapsed
                ? "border-[#007acc] text-white"
                : "border-transparent text-[#969696] hover:text-[#cccccc]"
            }`}
            title="問題・警告"
          >
            <AlertCircle className="w-3.5 h-3.5" />
            問題
            {(errorCount > 0 || warnCount > 0) && (
              <span
                className={`px-1.5 py-0 rounded-full text-[10px] font-mono ${
                  errorCount > 0
                    ? "bg-[#f87171]/25 text-[#fca5a5]"
                    : "bg-[#fbbf24]/25 text-[#fde68a]"
                }`}
              >
                {errorCount + warnCount}
              </span>
            )}
          </button>

          <button
            onClick={() => {
              onChangeTab("modal");
              if (collapsed) onToggleCollapse();
            }}
            className={`h-full flex items-center gap-1.5 border-b-2 transition-colors ${
              activeTab === "modal" && !collapsed
                ? "border-[#007acc] text-white"
                : "border-transparent text-[#969696] hover:text-[#cccccc]"
            }`}
            title="モーダル状態・座標"
          >
            <Cpu className="w-3.5 h-3.5" />
            モーダル
          </button>

          <button
            onClick={() => {
              onChangeTab("macros");
              if (collapsed) onToggleCollapse();
            }}
            className={`h-full flex items-center gap-1.5 border-b-2 transition-colors ${
              activeTab === "macros" && !collapsed
                ? "border-[#007acc] text-white"
                : "border-transparent text-[#969696] hover:text-[#cccccc]"
            }`}
            title="マクロ変数"
          >
            <Variable className="w-3.5 h-3.5" />
            マクロ
            {macroVars.length > 0 && (
              <span className="px-1.5 py-0 rounded-full text-[10px] font-mono bg-[#c084fc]/20 text-[#e9d5ff]">
                {macroVars.length}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {programFilterLabel && (
            <span className="px-2 py-0.5 rounded bg-[#094771]/70 border border-[#0078d4]/60 text-[10.5px] font-mono text-[#7dd3fc]">
              対象: {programFilterLabel}
            </span>
          )}
          {parseResult && (
            <>
              <button
                onClick={onExportCsv}
                className="p-1 rounded bg-[#2d2d2d] hover:bg-[#3c3c3c] border border-[#3c3c3c] text-[#cccccc] flex items-center justify-center"
                title="CSV出力（工具サマリーとサイクルタイムを保存）"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#4ade80]" />
              </button>
              <button
                onClick={onExportHtml}
                className="p-1 rounded bg-[#2d2d2d] hover:bg-[#3c3c3c] border border-[#3c3c3c] text-[#cccccc] flex items-center justify-center"
                title="HTML加工レポートを保存（印刷対応）"
              >
                <Download className="w-3.5 h-3.5 text-[#38bdf8]" />
              </button>
            </>
          )}
          <button
            onClick={onToggleCollapse}
            className="p-1 rounded hover:bg-[#3c3c3c] text-[#cccccc]"
            title={collapsed ? "パネルを開く" : "パネルを折りたたむ"}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* ボディ */}
      {!collapsed && (
        <div className="flex-1 overflow-auto p-3 text-xs">
          {activeTab === "cycle" && ct && (
            <div className="space-y-3">
              {/* 複数O番号ファイル時の集計スコープ表示＆切替バー */}
              {hasMultiPrograms && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#20232b] border border-[#2f3545]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                    {hiddenPrograms.length === 0 ? (
                      <span className="text-[11px] text-[#e2e8f0]">
                        <span className="font-semibold text-[#7dd3fc]">
                          全 {allPrograms.length} プログラム合算
                        </span>
                        <span className="text-[#8e95a2] ml-2">
                          下のO番号行をクリックすると単独サマリー＆頭出し表示へ切り替えられます
                        </span>
                      </span>
                    ) : soloProgSummary ? (
                      <span className="text-[11px] text-[#e2e8f0] truncate">
                        単独表示中:{" "}
                        <span className="font-mono font-semibold text-[#dcdcaa]">
                          {soloProgSummary.programNumber}
                        </span>
                        {(baseFullResult?.programSubCalls?.[soloProgSummary.programNumber]?.length ?? 0) >
                          0 && (
                          <span className="ml-1.5 px-1 py-0 rounded bg-[#0c4a6e]/65 border border-[#38bdf8]/45 font-mono text-[9.5px] text-[#7dd3fc]">
                            +SUB {baseFullResult?.programSubCalls?.[soloProgSummary.programNumber]?.length}件
                          </span>
                        )}
                        {soloProgSummary.comment && (
                          <span className="text-[#94a3b8] ml-1.5">
                            ({soloProgSummary.comment})
                          </span>
                        )}
                        <span className="text-[#6e7681] font-mono ml-2">
                          L{soloProgSummary.firstLine}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#e2e8f0]">
                        選択中:{" "}
                        <span className="font-mono font-semibold text-[#7dd3fc]">
                          {activePrograms.length} / {allPrograms.length} プログラム合算
                        </span>
                      </span>
                    )}
                  </div>
                  {hiddenPrograms.length > 0 && onShowAllPrograms && (
                    <button
                      onClick={onShowAllPrograms}
                      className="px-2 py-0.5 rounded bg-[#0c4a6e]/70 hover:bg-[#0284c7] border border-[#38bdf8]/50 text-[#e0f2fe] text-[10.5px] font-medium flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      全{allPrograms.length}件合算に戻す
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 lg:grid-cols-6 gap-2.5">
                <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2">
                  <div className="text-[10.5px] text-[#94a3b8] truncate">
                    {hasMultiPrograms
                      ? soloProgSummary
                        ? `サイクルタイム (${soloProgSummary.programNumber})`
                        : `総サイクルタイム (${activePrograms.length}件合算)`
                      : "総サイクルタイム"}
                  </div>
                  <div className="text-base font-mono font-bold text-[#38bdf8]">
                    {formatDuration(ct.totalTimeSec)}
                  </div>
                </div>
                <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2">
                  <div className="text-[10.5px] text-[#94a3b8]">切削時間 / 距離</div>
                  <div className="font-mono text-[#4ade80] font-semibold">
                    {formatDuration(ct.cutTimeSec)}{" "}
                    <span className="text-[10.5px] text-[#94a3b8]">
                      ({ct.totalCutDistanceMm.toFixed(1)}mm)
                    </span>
                  </div>
                </div>
                <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2">
                  <div className="text-[10.5px] text-[#94a3b8]">早送り時間 / 距離</div>
                  <div className="font-mono text-[#f87171] font-semibold">
                    {formatDuration(ct.rapidTimeSec)}{" "}
                    <span className="text-[10.5px] text-[#94a3b8]">
                      ({ct.totalRapidDistanceMm.toFixed(1)}mm)
                    </span>
                  </div>
                </div>
                <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2">
                  <div className="text-[10.5px] text-[#94a3b8]">工具交換 (ATC)</div>
                  <div className="font-mono text-[#fbbf24] font-semibold">
                    {ct.toolChanges}回 ({formatDuration(ct.toolChangeTimeSec)})
                  </div>
                </div>
                <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2">
                  <div className="text-[10.5px] text-[#94a3b8]">加工範囲 (X × Y × Z)</div>
                  <div className="font-mono text-[11px] text-[#e2e8f0]">
                    {bb?.valid
                      ? `${(bb.max.x - bb.min.x).toFixed(1)} × ${(bb.max.y - bb.min.y).toFixed(1)} × ${(bb.max.z - bb.min.z).toFixed(1)}`
                      : "-"}
                  </div>
                </div>
                <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2">
                  <div className="text-[10.5px] text-[#94a3b8]">プログラム / 文字数</div>
                  <div className="font-mono text-[11px] text-[#e2e8f0] leading-snug">
                    <span className="text-[#dcdcaa] font-semibold">
                      {hasMultiPrograms && hiddenPrograms.length > 0
                        ? `${activePrograms.length}/${fileStats.programCount}件`
                        : `${fileStats.programCount}件`}
                    </span>
                    <span className="text-[#6e7681] mx-1">/</span>
                    <span className="text-[#9cdcfe]">
                      {fileStats.charCountNoNewline.toLocaleString()}文字
                    </span>
                    <div className="text-[9.5px] text-[#8e95a2]">
                      改行除く・{fileStats.lineCount.toLocaleString()}行
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="h-2 w-full bg-[#252526] rounded overflow-hidden flex">
                  <div
                    style={{ width: `${cutPct}%` }}
                    className="bg-[#4ade80]"
                    title={`切削 ${cutPct.toFixed(1)}%`}
                  />
                  <div
                    style={{ width: `${rapidPct}%` }}
                    className="bg-[#f87171]"
                    title={`早送り ${rapidPct.toFixed(1)}%`}
                  />
                  <div
                    style={{ width: `${tcPct}%` }}
                    className="bg-[#fbbf24]"
                    title={`ATC ${tcPct.toFixed(1)}%`}
                  />
                  <div
                    style={{ width: `${dwellPct}%` }}
                    className="bg-[#c084fc]"
                    title={`ドウェル ${dwellPct.toFixed(1)}%`}
                  />
                </div>
                <div className="flex items-center gap-4 text-[10px] text-[#8e95a2] font-mono">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-[#4ade80]" /> 切削 {cutPct.toFixed(0)}%
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-[#f87171]" /> 早送り{" "}
                    {rapidPct.toFixed(0)}%
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-[#fbbf24]" /> ATC {tcPct.toFixed(0)}%
                  </span>
                  {dwellPct > 0.1 && (
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-[#c084fc]" /> ドウェル{" "}
                      {dwellPct.toFixed(0)}%
                    </span>
                  )}
                </div>
              </div>

              {/* 複数O番号ファイル用：プログラム (O番号) 別サマリーテーブル */}
              {hasMultiPrograms && (
                <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md overflow-hidden">
                  <div className="w-full px-2.5 py-1.5 bg-[#232428] border-b border-[#2f2f32] flex items-center justify-between gap-2 text-[11px] font-semibold text-[#e2e8f0]">
                    <button
                      type="button"
                      onClick={() => setShowProgramTable((v) => !v)}
                      className="flex items-center gap-1.5 hover:text-white transition-colors min-w-0"
                    >
                      {showProgramTable ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#94a3b8] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#94a3b8] shrink-0" />
                      )}
                      <FileCode2 className="w-3.5 h-3.5 text-[#dcdcaa] shrink-0" />
                      <span className="truncate">
                        プログラム (O番号) 別サマリー ({programSummaries.length}件)
                      </span>
                    </button>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {showProgramTable && (
                        <button
                          type="button"
                          onClick={() => {
                            const anyOpen = programSummaries.some(
                              (ps) => expandedPrograms[ps.programNumber],
                            );
                            if (anyOpen) {
                              setExpandedPrograms({});
                            } else {
                              const next: Record<string, boolean> = {};
                              for (const ps of programSummaries) {
                                if (ps.toolUsages.length > 0) next[ps.programNumber] = true;
                              }
                              setExpandedPrograms(next);
                            }
                          }}
                          className="text-[10px] font-normal text-[#7dd3fc] hover:text-white hover:underline"
                        >
                          {programSummaries.some((ps) => expandedPrograms[ps.programNumber])
                            ? "工具明細をすべて折りたたむ"
                            : "工具明細をすべて展開"}
                        </button>
                      )}
                      <span className="text-[10px] font-normal text-[#8e95a2] hidden sm:inline">
                        行クリックで単独表示＆エディタ頭出し
                      </span>
                    </div>
                  </div>

                  {showProgramTable && (
                    <div className="overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-left border-collapse font-mono text-[11px]">
                        <thead className="sticky top-0 bg-[#1e1e1e] z-10">
                          <tr className="border-b border-[#323236] text-[#94a3b8] text-[10px]">
                            <th className="py-1.5 pl-2 pr-2">O番号</th>
                            <th className="py-1.5 pr-3 font-sans">コメント</th>
                            <th className="py-1.5 pr-3 text-right">加工時間</th>
                            <th className="py-1.5 pr-3 text-right">切削距離</th>
                            <th className="py-1.5 pr-3 min-w-[235px]">使用工具・時間割合</th>
                            <th className="py-1.5 pr-3 text-right">範囲 (X×Y×Z)</th>
                            <th className="py-1.5 pr-3 text-right">最小Z</th>
                            <th className="py-1.5 pr-2.5 text-right font-sans">状態 / 出力</th>
                          </tr>
                        </thead>
                        <tbody>
                          {programSummaries.map((p) => {
                            const visible = !hiddenSet.has(p.programNumber);
                            const isSolo = isProgramSoloActive(
                              allPrograms,
                              hiddenPrograms,
                              p.programNumber,
                              baseFullResult?.programSubCalls,
                            );
                            const callers = subCallersMap.get(p.programNumber);
                            const isSubProgram = Boolean(callers && callers.size > 0);
                            const calledSubs =
                              baseFullResult?.programSubCalls?.[p.programNumber] ?? [];
                            const isExpanded = Boolean(expandedPrograms[p.programNumber]);
                            const sharePct = Math.min(
                              100,
                              (p.timeSec / grandTotalTimeSec) * 100,
                            );
                            const dimText = p.boundingBox.valid
                              ? `${(p.boundingBox.max.x - p.boundingBox.min.x).toFixed(0)}×${(p.boundingBox.max.y - p.boundingBox.min.y).toFixed(0)}×${(p.boundingBox.max.z - p.boundingBox.min.z).toFixed(0)}`
                              : "-";
                            const maxToolPct =
                              p.toolUsages.length > 1
                                ? Math.max(...p.toolUsages.map((u) => u.sharePct))
                                : -1;
                            const visibleChips = p.toolUsages.slice(0, 5);
                            const overflowCount = Math.max(0, p.toolUsages.length - 5);

                            return (
                              <React.Fragment key={p.programNumber}>
                                <tr
                                  onClick={() => onSoloProgram?.(p.programNumber, p.firstLine)}
                                  className={`border-b border-[#28282b] cursor-pointer transition-colors ${
                                    isSolo
                                      ? "bg-[#0c4a6e]/40 hover:bg-[#0c4a6e]/55"
                                      : visible
                                        ? "hover:bg-[#2a2d32]"
                                        : "opacity-45 hover:opacity-80 hover:bg-[#25272c]"
                                  }`}
                                  title={
                                    isSolo
                                      ? "クリックで全プログラム表示へ戻す"
                                      : calledSubs.length > 0
                                        ? `${p.programNumber} と呼出先サブプロ (${calledSubs.join(", ")}) を表示して L${p.firstLine} へ頭出し`
                                        : `${p.programNumber} のみ単独表示して L${p.firstLine} へ頭出し`
                                  }
                                >
                                  <td className="py-1.5 pl-1.5 pr-2 font-semibold text-[#dcdcaa] whitespace-nowrap align-top">
                                    <div className="flex items-center gap-1">
                                      {p.toolUsages.length > 0 ? (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setExpandedPrograms((prev) => ({
                                              ...prev,
                                              [p.programNumber]: !prev[p.programNumber],
                                            }));
                                          }}
                                          className="p-0.5 rounded hover:bg-[#3a3d46] text-[#94a3b8] hover:text-white transition-colors"
                                          title={
                                            isExpanded
                                              ? "この O番号の工具明細を折りたたむ"
                                              : "この O番号の工具別明細を展開"
                                          }
                                        >
                                          {isExpanded ? (
                                            <ChevronDown className="w-3 h-3" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3" />
                                          )}
                                        </button>
                                      ) : (
                                        <span className="w-4 inline-block" />
                                      )}
                                      <span>{p.programNumber}</span>
                                      {isSubProgram && (
                                        <span
                                          className="px-1 py-0 rounded bg-[#0c4a6e]/65 border border-[#38bdf8]/45 font-mono text-[9px] text-[#7dd3fc] shrink-0"
                                          title={`サブプログラム（呼出元: ${Array.from(callers!).join(", ")}）`}
                                        >
                                          SUB
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-1.5 pr-3 font-sans text-[#cbd5e1] truncate max-w-[180px] align-top">
                                    {p.comment || <span className="text-[#5a606c]">-</span>}
                                  </td>
                                  <td className="py-1.5 pr-3 text-right whitespace-nowrap align-top">
                                    <div className="inline-flex flex-col items-end gap-0.5">
                                      <span className="text-[#38bdf8] font-semibold">
                                        {formatDuration(p.timeSec)}
                                      </span>
                                      <span className="w-14 h-1 rounded-full bg-[#2a2d34] overflow-hidden block">
                                        <span
                                          className="h-full bg-[#38bdf8] block"
                                          style={{ width: `${Math.max(3, sharePct)}%` }}
                                        />
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-1.5 pr-3 text-right text-[#4ade80] whitespace-nowrap align-top">
                                    {p.cutDistanceMm.toFixed(1)} mm
                                  </td>
                                  <td className="py-1.5 pr-3 align-top">
                                    {p.toolUsages.length > 0 ? (
                                      <div className="space-y-1.5 min-w-[225px] max-w-[340px]">
                                        {/* シークバー風の実行順・工具カラー時間割合バー */}
                                        <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-[#25272d] ring-1 ring-[#353944]">
                                          {p.toolTimeline.map((span, sIdx) => {
                                            const hText =
                                              span.hNumbers.length > 0
                                                ? ` / ${span.hNumbers.map((h) => `H${String(h).padStart(2, "0")}`).join(",")}`
                                                : "";
                                            const diaText =
                                              span.toolDiameter > 0
                                                ? ` Ø${span.toolDiameter.toFixed(1)}`
                                                : "";
                                            const nameText = span.commentHint
                                              ? ` [${span.commentHint}]`
                                              : "";
                                            const spanTip = `T${String(span.toolNumber).padStart(2, "0")}${diaText}${hText}${nameText} — ${formatDuration(span.timeSec)} (${span.sharePct.toFixed(1)}%) · 切削 ${span.cutDistanceMm.toFixed(1)}mm`;
                                            return (
                                              <div
                                                key={`${span.toolNumber}-${sIdx}`}
                                                style={{
                                                  width: `${Math.max(1.5, span.sharePct)}%`,
                                                  minWidth: "3px",
                                                  backgroundColor:
                                                    span.toolNumber > 0
                                                      ? getToolColor(span.toolNumber)
                                                      : "#64748b",
                                                }}
                                                className="h-full border-r border-[#16181e]/75 last:border-r-0 transition-[filter] hover:brightness-125"
                                                title={spanTip}
                                              />
                                            );
                                          })}
                                        </div>

                                        {/* 工具別割合チップ（ホバーで径・H/D・時間・距離を即確認） */}
                                        <div className="flex flex-wrap items-center gap-1">
                                          {visibleChips.map((u) => {
                                            const isTop =
                                              maxToolPct > 0 && u.sharePct >= maxToolPct - 0.05;
                                            const pctText =
                                              u.sharePct >= 10
                                                ? `${Math.round(u.sharePct)}%`
                                                : `${u.sharePct.toFixed(1)}%`;
                                            const hText =
                                              u.hNumbers.length > 0
                                                ? ` H${u.hNumbers.map((h) => String(h).padStart(2, "0")).join(",")}`
                                                : "";
                                            const dText =
                                              u.dNumbers.length > 0
                                                ? ` D${u.dNumbers.map((d) => String(d).padStart(2, "0")).join(",")}`
                                                : "";
                                            const tip = [
                                              `T${String(u.toolNumber).padStart(2, "0")}${u.toolDiameter > 0 ? ` (Ø${u.toolDiameter.toFixed(1)})` : ""}${hText}${dText}`,
                                              u.commentHint ? `工具名: ${u.commentHint}` : "",
                                              `時間: ${formatDuration(u.timeSec)} (${u.sharePct.toFixed(1)}%) / 切削: ${u.cutDistanceMm.toFixed(1)}mm / 最小Z: ${u.minZ.toFixed(2)}`,
                                            ]
                                              .filter(Boolean)
                                              .join("\n");
                                            return (
                                              <span
                                                key={u.toolNumber}
                                                title={tip}
                                                className={`inline-flex items-center gap-1 px-1.5 py-0 rounded border text-[10px] leading-4 ${
                                                  isTop
                                                    ? "bg-[#2a2e38] border-[#4b5563] text-white"
                                                    : "bg-[#23252b] border-[#32353d] text-[#cbd5e1]"
                                                }`}
                                              >
                                                <span
                                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                                  style={{
                                                    backgroundColor:
                                                      u.toolNumber > 0
                                                        ? getToolColor(u.toolNumber)
                                                        : "#64748b",
                                                  }}
                                                />
                                                <span>
                                                  T{String(u.toolNumber).padStart(2, "0")}
                                                </span>
                                                <span className="text-[#8e95a2] tabular-nums">
                                                  {pctText}
                                                </span>
                                              </span>
                                            );
                                          })}
                                          {overflowCount > 0 && (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setExpandedPrograms((prev) => ({
                                                  ...prev,
                                                  [p.programNumber]: !prev[p.programNumber],
                                                }));
                                              }}
                                              className="px-1.5 py-0 rounded bg-[#1d283a] border border-[#38bdf8]/40 text-[9.5px] text-[#7dd3fc] hover:text-white leading-4"
                                              title="クリックして全工具の明細を展開"
                                            >
                                              +{overflowCount}本
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-[#5a606c]">-</span>
                                    )}
                                  </td>
                                  <td className="py-1.5 pr-3 text-right text-[#cbd5e1] whitespace-nowrap align-top">
                                    {dimText}
                                  </td>
                                  <td className="py-1.5 pr-3 text-right text-[#fbbf24] whitespace-nowrap align-top">
                                    {p.count > 0 ? p.minZ.toFixed(2) : "-"}
                                  </td>
                                  <td className="py-1.5 pr-2.5 text-right font-sans whitespace-nowrap align-top">
                                    <div className="inline-flex items-center justify-end gap-1.5">
                                      {isSolo ? (
                                        <span className="px-1.5 py-0.5 rounded bg-[#0078d4] text-white text-[9.5px] font-medium">
                                          単独表示中
                                        </span>
                                      ) : visible ? (
                                        <span className="text-[10px] text-[#8e95a2]">表示中</span>
                                      ) : (
                                        <span className="text-[10px] text-[#5a606c]">非表示</span>
                                      )}
                                      {onExportProgramReport && (
                                        <span className="inline-flex items-center gap-0.5 ml-1">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onExportProgramReport(p.programNumber, "html");
                                            }}
                                            className="px-1.5 py-0.5 rounded bg-[#252830] hover:bg-[#094771] border border-[#353a46] hover:border-[#38bdf8]/60 text-[9.5px] font-mono text-[#7dd3fc] hover:text-white transition-colors"
                                            title={`${p.programNumber} 専用の HTML レポートを出力`}
                                          >
                                            HTML
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onExportProgramReport(p.programNumber, "csv");
                                            }}
                                            className="px-1.5 py-0.5 rounded bg-[#252830] hover:bg-[#14532d] border border-[#353a46] hover:border-[#4ade80]/60 text-[9.5px] font-mono text-[#86efac] hover:text-white transition-colors"
                                            title={`${p.programNumber} 専用の CSV レポートを出力`}
                                          >
                                            CSV
                                          </button>
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                </tr>

                                {/* 展開時：この O番号専用の工具内訳ミニテーブル */}
                                {isExpanded && p.toolUsages.length > 0 && (
                                  <tr className="border-b border-[#2c2f38] bg-[#16181e]">
                                    <td colSpan={8} className="px-4 py-2">
                                      <div className="rounded border border-[#2a2e38] bg-[#1b1d24] overflow-hidden">
                                        <table className="w-full text-left border-collapse font-mono text-[10.5px]">
                                          <thead>
                                            <tr className="border-b border-[#2b2f3a] text-[#7c8594] text-[9.5px] bg-[#181a20]">
                                              <th className="py-1 pl-2.5 pr-2">工具</th>
                                              <th className="py-1 pr-2">H番号</th>
                                              <th className="py-1 pr-2">D番号 / 径</th>
                                              <th className="py-1 pr-3 min-w-[170px]">
                                                時間・割合 ({p.programNumber} 内)
                                              </th>
                                              <th className="py-1 pr-2.5 text-right">切削距離</th>
                                              <th className="py-1 pr-2.5 text-right">最小Z</th>
                                              <th className="py-1 pr-2 font-sans">工具コメント</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {p.toolUsages.map((u) => {
                                              const tColor =
                                                u.toolNumber > 0
                                                  ? getToolColor(u.toolNumber)
                                                  : "#64748b";
                                              return (
                                                <tr
                                                  key={u.toolNumber}
                                                  className="border-b border-[#242731] last:border-b-0 hover:bg-[#23262f]"
                                                >
                                                  <td className="py-1 pl-2.5 pr-2 font-semibold whitespace-nowrap">
                                                    <span className="inline-flex items-center gap-1.5 text-[#e2e8f0]">
                                                      <span
                                                        className="w-2 h-2 rounded-full shrink-0"
                                                        style={{ backgroundColor: tColor }}
                                                      />
                                                      T{String(u.toolNumber).padStart(2, "0")}
                                                    </span>
                                                  </td>
                                                  <td className="py-1 pr-2 text-[#6ee7b7] whitespace-nowrap">
                                                    {u.hNumbers.length > 0
                                                      ? u.hNumbers
                                                          .map(
                                                            (h) => `H${String(h).padStart(2, "0")}`,
                                                          )
                                                          .join(",")
                                                      : <span className="text-[#5a606c]">-</span>}
                                                  </td>
                                                  <td className="py-1 pr-2 text-[#cbd5e1] whitespace-nowrap">
                                                    {u.dNumbers.length > 0
                                                      ? u.dNumbers
                                                          .map(
                                                            (d) => `D${String(d).padStart(2, "0")}`,
                                                          )
                                                          .join(",")
                                                      : "-"}{" "}
                                                    {u.toolDiameter > 0
                                                      ? `(Ø${u.toolDiameter.toFixed(1)})`
                                                      : ""}
                                                  </td>
                                                  <td className="py-1 pr-3">
                                                    <div className="flex items-center gap-2">
                                                      <span className="flex-1 h-1.5 rounded-full bg-[#272a33] overflow-hidden min-w-[60px]">
                                                        <span
                                                          className="h-full block rounded-full"
                                                          style={{
                                                            width: `${Math.max(3, u.sharePct)}%`,
                                                            backgroundColor: tColor,
                                                          }}
                                                        />
                                                      </span>
                                                      <span className="text-[#38bdf8] tabular-nums w-12 text-right">
                                                        {formatDuration(u.timeSec)}
                                                      </span>
                                                      <span className="text-[#94a3b8] tabular-nums w-10 text-right">
                                                        {u.sharePct.toFixed(1)}%
                                                      </span>
                                                    </div>
                                                  </td>
                                                  <td className="py-1 pr-2.5 text-right text-[#4ade80] whitespace-nowrap">
                                                    {u.cutDistanceMm.toFixed(1)} mm
                                                  </td>
                                                  <td className="py-1 pr-2.5 text-right text-[#fbbf24] whitespace-nowrap">
                                                    {u.minZ.toFixed(2)}
                                                  </td>
                                                  <td className="py-1 pr-2 font-sans text-[#94a3b8] truncate max-w-[200px]">
                                                    {u.commentHint || (
                                                      <span className="text-[#5a606c]">-</span>
                                                    )}
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 工具別サマリーテーブル */}
              <div>
                {hasMultiPrograms && (
                  <div className="text-[10.5px] font-semibold text-[#94a3b8] mb-1">
                    工具別サマリー（
                    {soloProgSummary
                      ? `${soloProgSummary.programNumber} のみ`
                      : hiddenPrograms.length === 0
                        ? `全 ${allPrograms.length} プログラム合算`
                        : `選択中の ${activePrograms.length} プログラム合算`}
                    ）
                  </div>
                )}
                <table className="w-full text-left border-collapse font-mono text-[11.5px]">
                  <thead>
                    <tr className="border-b border-[#3c3c3c] text-[#94a3b8] text-[10.5px]">
                      <th className="py-1 pr-3">工具</th>
                      <th className="py-1 pr-3">H番号</th>
                      <th className="py-1 pr-3">D番号 / 径</th>
                      <th className="py-1 pr-3 text-right">切削距離</th>
                      <th className="py-1 pr-3 text-right">早送り距離</th>
                      <th className="py-1 pr-3 text-right">切削時間</th>
                      <th className="py-1 pr-3 text-right">合計時間</th>
                      <th className="py-1 pr-3 text-right">最小Z</th>
                      <th className="py-1">コメント</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ct.tools.map((t) => (
                      <tr
                        key={t.toolNumber}
                        className="border-b border-[#2d2d2d] hover:bg-[#2a2d2e]"
                      >
                        <td className="py-1 pr-3 font-semibold flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: getToolColor(t.toolNumber) }}
                          />
                          T{String(t.toolNumber).padStart(2, "0")}
                        </td>
                        <td className="py-1 pr-3 text-[#6ee7b7]">
                          {(t.hNumbers?.length ?? 0) > 0
                            ? t.hNumbers.map((h) => `H${String(h).padStart(2, "0")}`).join(",")
                            : <span className="text-[#5a606c]">-</span>}
                        </td>
                        <td className="py-1 pr-3 text-[#cbd5e1]">
                          {t.dNumbers.length > 0
                            ? t.dNumbers.map((d) => `D${String(d).padStart(2, "0")}`).join(",")
                            : "-"}{" "}
                          {t.toolDiameter > 0 ? `(Ø${t.toolDiameter.toFixed(1)})` : ""}
                        </td>
                        <td className="py-1 pr-3 text-right">{t.cutDistanceMm.toFixed(1)} mm</td>
                        <td className="py-1 pr-3 text-right text-[#94a3b8]">
                          {t.rapidDistanceMm.toFixed(1)} mm
                        </td>
                        <td className="py-1 pr-3 text-right text-[#4ade80]">
                          {formatDuration(t.cutTimeSec)}
                        </td>
                        <td className="py-1 pr-3 text-right text-[#38bdf8] font-semibold">
                          {formatDuration(t.totalTimeSec)}
                        </td>
                        <td className="py-1 pr-3 text-right text-[#fbbf24]">
                          {t.minZ.toFixed(2)}
                        </td>
                        <td className="py-1 text-[#858585] font-sans truncate max-w-[240px]">
                          {t.commentHint ?? ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "problems" && (
            <div className="space-y-1">
              {diagnostics.length === 0 ? (
                <div className="text-[#4ade80] py-4 text-center">
                  エラーや警告は検出されませんでした。
                </div>
              ) : (
                diagnostics.map((d, idx) => (
                  <button
                    key={`${d.lineNumber}-${d.code}-${idx}`}
                    onClick={() => onJumpToLine(d.lineNumber)}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-[#2a2d2e] flex items-start gap-2 border border-transparent hover:border-[#3c3c3c]"
                  >
                    {d.severity === "error" ? (
                      <AlertCircle className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" />
                    ) : d.severity === "warning" ? (
                      <AlertTriangle className="w-4 h-4 text-[#fbbf24] shrink-0 mt-0.5" />
                    ) : (
                      <Info className="w-4 h-4 text-[#38bdf8] shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-[#e2e8f0]">{d.message}</div>
                      <div className="text-[10.5px] font-mono text-[#858585]">
                        [{d.code}] 行 {d.lineNumber}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {activeTab === "modal" && (
            <div>
              {activeSegment ? (
                <div className="grid grid-cols-3 gap-3 font-mono text-[11.5px]">
                  <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2.5 space-y-1">
                    <div className="text-[10.5px] text-[#9cdcfe] font-sans font-semibold mb-1">
                      現在ブロック & 座標
                    </div>
                    <div>
                      行番号: <span className="text-white">{activeSegment.lineNumber}</span> (
                      {motionTypeLabel(activeSegment.motionType)})
                    </div>
                    <div>
                      現在位置: <span className="text-[#f87171]">X{activeSegment.end.x.toFixed(3)}</span>{" "}
                      <span className="text-[#4ade80]">Y{activeSegment.end.y.toFixed(3)}</span>{" "}
                      <span className="text-[#60a5fa]">Z{activeSegment.end.z.toFixed(3)}</span>
                    </div>
                    <div>
                      移動量: ΔX{(activeSegment.end.x - activeSegment.start.x).toFixed(3)} ΔY
                      {(activeSegment.end.y - activeSegment.start.y).toFixed(3)} ΔZ
                      {(activeSegment.end.z - activeSegment.start.z).toFixed(3)}
                    </div>
                    <div>
                      距離: {activeSegment.lengthMm.toFixed(3)} mm / 所要:{" "}
                      {activeSegment.durationSec.toFixed(3)} s
                    </div>
                  </div>

                  <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2.5 space-y-1">
                    <div className="text-[10.5px] text-[#9cdcfe] font-sans font-semibold mb-1">
                      有効モーダル Gコード
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        activeSegment.modalState.motionCode,
                        activeSegment.modalState.plane,
                        activeSegment.modalState.distanceMode,
                        activeSegment.modalState.workOffset,
                        activeSegment.modalState.lengthComp,
                        activeSegment.modalState.cannedCycle,
                        activeSegment.modalState.unitMode,
                      ].map((code) => (
                        <span
                          key={code}
                          className="px-1.5 py-0.5 rounded bg-[#094771]/70 text-[#7dd3fc] border border-[#007acc]/50"
                        >
                          {code}
                        </span>
                      ))}
                    </div>
                    <div className="pt-1">
                      径補正:{" "}
                      <span className="text-[#f0abfc]">
                        {compModeLabel(activeSegment.modalState.compMode)}
                      </span>
                    </div>
                  </div>

                  <div className="bg-[#252526] border border-[#3c3c3c] rounded p-2.5 space-y-1">
                    <div className="text-[10.5px] text-[#9cdcfe] font-sans font-semibold mb-1">
                      工具・送り・主軸
                    </div>
                    <div>
                      工具: T{String(activeSegment.modalState.toolNumber).padStart(2, "0")} / H
                      {String(activeSegment.modalState.hNumber).padStart(2, "0")} / D
                      {String(activeSegment.modalState.dNumber).padStart(2, "0")} (Ø
                      {activeSegment.modalState.toolDiameter.toFixed(2)}mm)
                    </div>
                    <div>送り速度: F{activeSegment.modalState.feedRate.toFixed(1)} mm/min</div>
                    <div>主軸回転: S{activeSegment.modalState.spindleSpeed.toFixed(0)} rpm</div>
                    <div>累積時間: {formatDuration(activeSegment.cumulativeTimeSec)}</div>
                  </div>
                </div>
              ) : (
                <div className="text-[#858585] py-4 text-center">
                  ブロックを選択またはトレースを実行するとモーダル状態が表示されます。
                </div>
              )}
            </div>
          )}

          {activeTab === "macros" && (
            <div className="space-y-2">
              <div className="text-[11px] text-[#94a3b8] flex items-center justify-between">
                <span>
                  カスタムマクロB 実行後変数スナップショット（展開実行ブロック数:{" "}
                  <strong className="font-mono text-[#e2e8f0]">
                    {parseResult?.expandedBlockCount ?? 0}
                  </strong>
                  ）
                </span>
              </div>
              {macroVars.length === 0 ? (
                <div className="text-[#858585] py-4 text-center">
                  マクロ変数の代入は検出されていません（上部の「マクロデモ」でカスタムマクロB＋サブプログラムを試せます）。
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-2 font-mono text-[11.5px]">
                  {macroVars.map((v) => (
                    <div
                      key={v.number}
                      className="bg-[#252526] border border-[#3c3c3c] rounded px-2.5 py-1.5 flex items-center justify-between"
                    >
                      <div>
                        <span className="text-[#f472b6] font-bold">#{v.number}</span>
                        <span className="ml-1.5 text-[10px] text-[#858585] font-sans">
                          {v.scope}
                        </span>
                      </div>
                      <span className="text-[#e2e8f0]">{v.value.toFixed(4).replace(/\.?0+$/, "")}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
