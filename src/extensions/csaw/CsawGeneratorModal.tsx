import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  Copy,
  Disc3,
  FileInput,
  FilePlus2,
  Grid2x2,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { saveNcFile } from "../../services/ncApi";
import {
  CSAW_CONSTANTS,
  type CsawParams,
  type CsawReplaceRule,
  type CsawSettings,
  DEFAULT_CSAW_BASE_GCODE,
  DEFAULT_CSAW_PARAMS,
  DEFAULT_CSAW_SETTINGS,
  applyCsawReplaceRules,
  buildCsawDncFileName,
  createDefaultCsawReplaceRules,
  generateCsawGcode,
  getCsawMaterialSpec,
  loadSavedCsawState,
  parseCsawSimSegments,
  resolveCsawHNumber,
  saveCsawState,
} from "./csawEngine";
import {
  type CsawBlockHeader,
  type CsawEditableCut,
  type CsawParsedBlock,
  analyzeCsawBlocks,
  buildEditableCutsFromCustomDims,
  buildSimSegmentsFromCuts,
  emitModifiedCsawBlock,
  inferLayoutFromCuts,
  patchCsawBlockInSource,
} from "./csawAnalyzer";
import { CsawBoardCanvas } from "./CsawBoardCanvas";
import { CsawModifyPanel } from "./CsawModifyPanel";

interface CsawGeneratorModalProps {
  open: boolean;
  hasDocument: boolean;
  currentEditorSource: string;
  defaultEncoding?: "UTF-8" | "Shift-JIS";
  onInsertAtCursor: (gcode: string) => void;
  onReplaceOrOpenDocument: (gcode: string, suggestedFileName: string) => void;
  onClose: () => void;
}

export const CsawGeneratorModal: React.FC<CsawGeneratorModalProps> = ({
  open,
  hasDocument,
  currentEditorSource,
  defaultEncoding = "Shift-JIS",
  onInsertAtCursor,
  onReplaceOrOpenDocument,
  onClose,
}) => {
  const initial = useMemo(() => loadSavedCsawState(), []);
  const [params, setParams] = useState<CsawParams>(initial.params);
  const [settings, setSettings] = useState<CsawSettings>(initial.settings);
  const [replaceRules, setReplaceRules] = useState<CsawReplaceRule[]>(initial.replaceRules);
  const [baseGcode, setBaseGcode] = useState<string>(DEFAULT_CSAW_BASE_GCODE);

  // 既存 Gコード改変モード用の状態
  const [parsedBlocks, setParsedBlocks] = useState<CsawParsedBlock[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string>("");
  const [editHeader, setEditHeader] = useState<CsawBlockHeader | null>(null);
  const [editCuts, setEditCuts] = useState<CsawEditableCut[]>([]);
  const [selectedCutId, setSelectedCutId] = useState<string | null>(null);
  const [modifyPreviewScope, setModifyPreviewScope] = useState<"block" | "full">("block");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"rules" | "rem">("rules");
  const [copied, setCopied] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const loadBlockIntoEditor = useCallback((block: CsawParsedBlock | null) => {
    if (!block) {
      setSelectedBlockId("");
      setEditHeader(null);
      setEditCuts([]);
      setSelectedCutId(null);
      return;
    }
    setSelectedBlockId(block.id);
    setEditHeader({ ...block.header });
    setEditCuts(block.cuts.map((c) => ({ ...c })));
    setSelectedCutId(block.cuts[0]?.id ?? null);
  }, []);

  const analyzeEditorNow = useCallback(
    (sourceText: string, notify = false) => {
      const blocks = analyzeCsawBlocks(sourceText);
      setParsedBlocks(blocks);
      loadBlockIntoEditor(blocks[0] ?? null);
      if (notify) {
        setStatusNotice(
          blocks.length > 0
            ? `エディタから C-SAW ブロックを ${blocks.length} 件検出しました`
            : "エディタ内に C-SAW ブロックが見つかりませんでした",
        );
      }
    },
    [loadBlockIntoEditor],
  );

  // モーダルを開いたタイミングで BASE G-CODE 同期＆既存 C-SAW ブロック自動解析
  useEffect(() => {
    if (!open) return;
    if (hasDocument && currentEditorSource.trim().length > 0) {
      setBaseGcode(currentEditorSource);
      analyzeEditorNow(currentEditorSource, false);
    } else {
      setBaseGcode(DEFAULT_CSAW_BASE_GCODE);
      setParsedBlocks([]);
      loadBlockIntoEditor(null);
    }
    setSettingsOpen(false);
    setStatusNotice(null);
  }, [open, hasDocument, currentEditorSource, analyzeEditorNow, loadBlockIntoEditor]);

  // 設定・入力パラメータを自動保存
  useEffect(() => {
    saveCsawState({ params, settings, replaceRules });
  }, [params, settings, replaceRules]);

  const ruleNames = useMemo(() => {
    const names = new Set<string>();
    for (const r of replaceRules) {
      if (r.name.trim()) names.add(r.name.trim());
    }
    return Array.from(names);
  }, [replaceRules]);

  // 通常 / PRECUT モードの生成結果
  const genResult = useMemo(
    () => generateCsawGcode(params, settings, replaceRules, baseGcode),
    [params, settings, replaceRules, baseGcode],
  );

  const genSimSegments = useMemo(
    () => parseCsawSimSegments(genResult.gcode),
    [genResult.gcode],
  );

  // 既存コード改変モードの結果
  const activeParsedBlock = useMemo(
    () => parsedBlocks.find((b) => b.id === selectedBlockId) ?? null,
    [parsedBlocks, selectedBlockId],
  );

  const modifiedBlockCode = useMemo(() => {
    if (!editHeader) return "";
    let code = emitModifiedCsawBlock(editHeader, editCuts);
    if (params.selectedRuleName && code) {
      code = applyCsawReplaceRules(code, replaceRules, params.selectedRuleName);
    }
    return code;
  }, [editHeader, editCuts, params.selectedRuleName, replaceRules]);

  const modifiedFullSource = useMemo(() => {
    if (!activeParsedBlock || !modifiedBlockCode) return "";
    // 仮想ブロック（異形モードから持ち込んだ新規編集中）の場合はそのままブロックコードを返す
    if (activeParsedBlock.id === "__virtual__") return modifiedBlockCode;
    return patchCsawBlockInSource(currentEditorSource, activeParsedBlock, modifiedBlockCode);
  }, [activeParsedBlock, currentEditorSource, modifiedBlockCode]);

  const modifySimSegments = useMemo(() => buildSimSegmentsFromCuts(editCuts), [editCuts]);

  const modifyInferredLayout = useMemo(
    () => inferLayoutFromCuts(editCuts, params.material),
    [editCuts, params.material],
  );

  const modifyTotalLengthM = useMemo(
    () =>
      editCuts
        .filter((c) => c.enabled)
        .reduce((acc, c) => acc + Math.abs(c.length) * Math.max(1, c.zPasses || 1), 0) / 1000,
    [editCuts],
  );

  if (!open) return null;

  const isModifyMode = params.mode === "modify";
  const updateParam = <K extends keyof CsawParams>(key: K, value: CsawParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectBlockId = (id: string) => {
    const found = parsedBlocks.find((b) => b.id === id) ?? null;
    loadBlockIntoEditor(found);
  };

  // 異形・定間隔の現在割付を「既存コード改変 (1本単位微調整)」へ持ち込む
  const handleCarryToModifyMode = () => {
    const xWidths =
      params.layoutType === "custom"
        ? params.customXWidths
        : Array.from({ length: Math.max(1, params.nx) }, () => params.xSize);
    const yHeights =
      params.layoutType === "custom"
        ? params.customYHeights
        : Array.from({ length: Math.max(1, params.ny) }, () => params.ySize);
    const { hNo } = resolveCsawHNumber(params.cutDepth);
    const cuts = buildEditableCutsFromCustomDims(xWidths, yHeights, params.material, {
      startC: params.startC,
      zCut: -Math.abs(params.cutDepth),
      zPasses: 1,
      feedZ: CSAW_CONSTANTS.DEF_F_Z,
      feedCut: CSAW_CONSTANTS.DEF_F_LONG,
    });
    const virtualHeader: CsawBlockHeader = {
      wcs: CSAW_CONSTANTS.DEF_WCS,
      toolLine: `${CSAW_CONSTANTS.AXIS_SELECT}(C-SAW)`,
      spindleSpeed: CSAW_CONSTANTS.DEF_SPINDLE,
      dwellSec: CSAW_CONSTANTS.DEF_DWELL,
      hNo,
      zApproach: CSAW_CONSTANTS.DEF_Z_APP,
      feedApproach: CSAW_CONSTANTS.DEF_F_APP,
      zSafe: CSAW_CONSTANTS.DEF_Z_SAFE,
      feedSafe: 3000,
      hasG28C0: true,
      hasG49: true,
      hasM05: true,
    };
    const virtualBlock: CsawParsedBlock = {
      id: "__virtual__",
      label: `カスタム割付から生成 (${cuts.length}本 / H${hNo})`,
      programNumber: params.oNum ? `O${params.oNum}` : "NEW",
      startLineIdx: 0,
      endLineIdx: 0,
      header: virtualHeader,
      cuts,
      originalSnippet: "",
    };
    setParsedBlocks((prev) => [
      virtualBlock,
      ...prev.filter((b) => b.id !== "__virtual__"),
    ]);
    loadBlockIntoEditor(virtualBlock);
    updateParam("mode", "modify");
    setStatusNotice("現在の割付をカットパス編集モードへ読み込みました（1本単位で微調整可能）");
  };

  // 既存コード改変モードで逆算した寸法を「異形組み合わせモード」へ取り込む
  const handleImportInferredToCustom = () => {
    if (
      modifyInferredLayout.xWidths.length === 0 ||
      modifyInferredLayout.yHeights.length === 0
    ) {
      return;
    }
    const maxAbsZ = editCuts.reduce((m, c) => Math.max(m, Math.abs(c.zCut)), 0);
    setParams((prev) => ({
      ...prev,
      mode: "standard",
      layoutType: "custom",
      customXWidths: modifyInferredLayout.xWidths,
      customYHeights: modifyInferredLayout.yHeights,
      cutDepth: maxAbsZ > 0 ? maxAbsZ : prev.cutDepth,
    }));
    setStatusNotice("解析した寸法を異形組み合わせモードへ取り込みました");
  };

  const activeOutputGcode = isModifyMode
    ? modifyPreviewScope === "full" && activeParsedBlock?.id !== "__virtual__"
      ? modifiedFullSource
      : modifiedBlockCode
    : genResult.gcode;

  const canOutput = isModifyMode
    ? Boolean(modifiedBlockCode && editCuts.some((c) => c.enabled))
    : Boolean(genResult.gcode && !genResult.error);

  const handleCopy = async () => {
    if (!activeOutputGcode) return;
    try {
      await navigator.clipboard.writeText(activeOutputGcode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setStatusNotice("クリップボードへのコピーに失敗しました");
    }
  };

  const handleSaveDnc = async () => {
    const codeToSave = isModifyMode
      ? activeParsedBlock?.id === "__virtual__"
        ? modifiedBlockCode
        : modifiedFullSource
      : genResult.gcode;
    if (!codeToSave) return;
    const fileName = buildCsawDncFileName(codeToSave, params);
    try {
      const savedPath = await saveNcFile(codeToSave, null, true, defaultEncoding, fileName);
      if (savedPath) {
        setStatusNotice(`保存しました: ${fileName} (${defaultEncoding})`);
      }
    } catch {
      const blob = new Blob([codeToSave], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setStatusNotice(`ダウンロードしました: ${fileName}`);
    }
  };

  const handleResetParams = () => {
    setParams({ ...DEFAULT_CSAW_PARAMS, mode: params.mode, layoutType: params.layoutType });
    setStatusNotice("入力パラメータを初期値に戻しました");
  };

  const handleAddRuleRow = () => {
    setReplaceRules((prev) => [
      ...prev,
      {
        id: `csaw-rule-${Date.now()}`,
        name: params.selectedRuleName || "カスタム仕様",
        before: "",
        after: "",
      },
    ]);
  };

  const activeHoldLabel =
    params.mode === "standard"
      ? params.standardHold
      : params.precutHold === "PRECUT"
        ? "PRE"
        : "BOTH";

  const kerf = getCsawMaterialSpec(params.material).kerf;
  const customTotalX =
    params.customXWidths.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0) +
    Math.max(0, params.customXWidths.length - 1) * kerf;
  const customTotalY =
    params.customYHeights.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0) +
    Math.max(0, params.customYHeights.length - 1) * kerf;
  const remX = settings.stockX - customTotalX;
  const remY = settings.stockY - customTotalY;

  const detectedRealCount = parsedBlocks.filter((b) => b.id !== "__virtual__").length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[3px] flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[1080px] h-[min(90vh,780px)] bg-[#141720] border border-[#2f3647] rounded-2xl shadow-[0_24px_65px_rgba(0,0,0,0.7)] overflow-hidden flex flex-col select-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="px-4 py-3 border-b border-[#252b39] bg-[#181c27] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#0c4a6e]/75 border border-[#38bdf8]/45 flex items-center justify-center shrink-0">
              <Disc3 className="w-4 h-4 text-[#38bdf8]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[13.5px] font-bold text-[#f1f5f9] tracking-tight truncate">
                  C-SAW 簡易 CAM / G-CODE GENERATOR
                </h2>
                <span className="px-1.5 py-0.5 rounded bg-[#0c4a6e]/65 border border-[#38bdf8]/40 text-[9.5px] text-[#7dd3fc] font-medium shrink-0">
                  拡張機能
                </span>
              </div>
              <p className="text-[10px] text-[#8b95a7] truncate">
                定間隔・異形サイズ組み合わせ生成 / PRECUT 合成 / 既存 C-SAW コード解析＆部分改変
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 3モード切替スイッチ */}
            <div className="inline-flex rounded-lg bg-[#10131b] border border-[#2c3344] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => updateParam("mode", "standard")}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  params.mode === "standard"
                    ? "bg-[#0284c7] text-white font-semibold"
                    : "text-[#94a3b8] hover:text-white"
                }`}
              >
                通常生成
              </button>
              <button
                type="button"
                onClick={() => updateParam("mode", "precut")}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  params.mode === "precut"
                    ? "bg-[#ea580c] text-white font-semibold"
                    : "text-[#94a3b8] hover:text-white"
                }`}
              >
                PRECUT 合成
              </button>
              <button
                type="button"
                onClick={() => updateParam("mode", "modify")}
                className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1.5 ${
                  params.mode === "modify"
                    ? "bg-[#059669] text-white font-semibold"
                    : "text-[#94a3b8] hover:text-white"
                }`}
                title="エディタに開いている既存 C-SAW コードを解析し、カット線単位で改変して部分差し替え"
              >
                <Wrench className="w-3 h-3" />
                <span>既存コード改変</span>
                {detectedRealCount > 0 && (
                  <span
                    className={`px-1 py-0 rounded-full text-[9.5px] font-mono ${
                      params.mode === "modify"
                        ? "bg-white/20 text-white"
                        : "bg-[#064e3b] text-[#6ee7b7]"
                    }`}
                  >
                    {detectedRealCount}
                  </span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`p-1.5 rounded-lg border transition-colors ${
                settingsOpen
                  ? "bg-[#0c4a6e]/70 border-[#38bdf8]/70 text-white"
                  : "bg-[#1d2230] border-[#2e3547] text-[#94a3b8] hover:text-white hover:border-[#475569]"
              }`}
              title="システム設定マネージャー（置換ルール・REM書式・原板サイズ）"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#8e95a2] hover:text-white hover:bg-[#2a3040] transition-colors"
              title="閉じる (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 本体 2カラム */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* 左カラム */}
          {isModifyMode ? (
            <div className="w-full md:w-[445px] shrink-0 border-b md:border-b-0 md:border-r border-[#252b39] flex flex-col min-h-0">
              <CsawModifyPanel
                parsedBlocks={parsedBlocks}
                selectedBlockId={selectedBlockId}
                onSelectBlockId={handleSelectBlockId}
                header={editHeader}
                onUpdateHeader={(patch) =>
                  setEditHeader((prev) => (prev ? { ...prev, ...patch } : prev))
                }
                cuts={editCuts}
                onChangeCuts={setEditCuts}
                selectedCutId={selectedCutId}
                onSelectCutId={setSelectedCutId}
                material={params.material}
                onChangeMaterial={(mat) => updateParam("material", mat)}
                inferredLayout={modifyInferredLayout}
                hasDocument={hasDocument}
                onReanalyzeEditor={() => analyzeEditorNow(currentEditorSource, true)}
                onImportInferredToCustom={handleImportInferredToCustom}
              />
            </div>
          ) : (
            <div className="w-full md:w-[435px] shrink-0 border-b md:border-b-0 md:border-r border-[#252b39] bg-[#13161f] p-3.5 overflow-y-auto flex flex-col gap-3">
              {/* 割付方式切替（定間隔 / 異形組み合わせ） */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc] flex items-center gap-1">
                  <Grid2x2 className="w-3 h-3" />
                  寸法・割付方式
                </span>
                <div className="inline-flex rounded-md bg-[#10131b] border border-[#2c3344] p-0.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => updateParam("layoutType", "uniform")}
                    className={`px-2 py-0.5 rounded transition-colors ${
                      params.layoutType === "uniform"
                        ? "bg-[#0284c7] text-white font-semibold"
                        : "text-[#94a3b8] hover:text-white"
                    }`}
                  >
                    定間隔 (均等)
                  </button>
                  <button
                    type="button"
                    onClick={() => updateParam("layoutType", "custom")}
                    className={`px-2 py-0.5 rounded transition-colors ${
                      params.layoutType === "custom"
                        ? "bg-[#7c3aed] text-white font-semibold"
                        : "text-[#94a3b8] hover:text-white"
                    }`}
                  >
                    異形組み合わせ
                  </button>
                </div>
              </div>

              {params.layoutType === "uniform" ? (
                <>
                  {/* 定間隔：製品寸法 (X / Y / Z) */}
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["xSize", "X (横幅 mm)", 1],
                        ["ySize", "Y (縦幅 mm)", 1],
                        ["cutDepth", "深さ Z (mm)", 0],
                      ] as const
                    ).map(([key, label, minVal]) => (
                      <label key={key} className="block space-y-0.5">
                        <span className="text-[10px] text-[#94a3b8]">{label}</span>
                        <input
                          type="number"
                          min={minVal}
                          step="any"
                          value={params[key]}
                          onChange={(e) => updateParam(key, parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1 rounded-md bg-[#1b202c] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[12px] text-[#f8fafc] tabular-nums"
                        />
                      </label>
                    ))}
                  </div>

                  {/* 刃厚 & 取り数 */}
                  <div className="grid grid-cols-[1.15fr_1fr] gap-2.5">
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                        刃厚 (材質)
                      </div>
                      <div className="grid grid-cols-2 gap-1 bg-[#1b202c] border border-[#2e3547] rounded-md p-0.5">
                        {(
                          [
                            ["RF", "RF (3.4)"],
                            ["FF", "FF (4.0)"],
                          ] as const
                        ).map(([mat, label]) => (
                          <button
                            key={mat}
                            type="button"
                            onClick={() => updateParam("material", mat)}
                            className={`py-1 rounded font-mono text-[11px] transition-colors ${
                              params.material === mat
                                ? "bg-[#0284c7] text-white font-semibold"
                                : "text-[#94a3b8] hover:text-white"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                        取り数 (列 × 行)
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="relative">
                          <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9.5px] font-mono text-[#64748b]">
                            NX
                          </span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={params.nx}
                            onChange={(e) =>
                              updateParam("nx", Math.max(1, parseInt(e.target.value, 10) || 1))
                            }
                            className="w-full pl-6 pr-1.5 py-1 rounded-md bg-[#1b202c] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[12px] text-[#f8fafc] text-right tabular-nums"
                          />
                        </div>
                        <div className="relative">
                          <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9.5px] font-mono text-[#64748b]">
                            NY
                          </span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={params.ny}
                            onChange={(e) =>
                              updateParam("ny", Math.max(1, parseInt(e.target.value, 10) || 1))
                            }
                            className="w-full pl-6 pr-1.5 py-1 rounded-md bg-[#1b202c] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[12px] text-[#f8fafc] text-right tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                /* 異形サイズ組み合わせ UI（X 列幅リスト・Y 行高さリスト＋原板残寸リアルタイム表示） */
                <div className="p-2.5 rounded-lg bg-[#181c28] border border-[#7c3aed]/45 space-y-2.5">
                  {/* X 列幅リスト */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-semibold text-[#c4b5fd]">
                        X 列幅リスト ({params.customXWidths.length}列)
                      </span>
                      <span
                        className={`font-mono ${
                          remX < 0 ? "text-[#f87171] font-semibold" : "text-[#94a3b8]"
                        }`}
                      >
                        計 {customTotalX.toFixed(1)} / {settings.stockX}mm (
                        {remX >= 0 ? `残 ${remX.toFixed(1)}` : `超過 ${Math.abs(remX).toFixed(1)}`})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {params.customXWidths.map((w, idx) => (
                        <div
                          key={`cx-${idx}`}
                          className="inline-flex items-center rounded bg-[#11151f] border border-[#2f374a] focus-within:border-[#a78bfa] overflow-hidden"
                        >
                          <span className="px-1 text-[9px] font-mono text-[#64748b]">
                            {idx + 1}
                          </span>
                          <input
                            type="number"
                            min={1}
                            step="any"
                            value={w}
                            onChange={(e) => {
                              const nextVal = parseFloat(e.target.value) || 0;
                              updateParam(
                                "customXWidths",
                                params.customXWidths.map((v, i) => (i === idx ? nextVal : v)),
                              );
                            }}
                            className="w-14 px-1 py-0.5 bg-transparent font-mono text-[11px] text-[#f8fafc] focus:outline-none tabular-nums text-right"
                          />
                          {params.customXWidths.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateParam(
                                  "customXWidths",
                                  params.customXWidths.filter((_, i) => i !== idx),
                                )
                              }
                              className="px-1 py-0.5 text-[#64748b] hover:text-[#f87171] hover:bg-[#2a2026]"
                              title="この列を削除"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          const suggested =
                            remX > kerf + 20 ? Math.floor(remX - kerf) : 200;
                          updateParam("customXWidths", [...params.customXWidths, suggested]);
                        }}
                        className="px-2 py-0.5 rounded bg-[#2e1065]/60 hover:bg-[#4c1d95] border border-[#a78bfa]/45 text-[10px] text-[#ddd6fe] flex items-center gap-0.5 transition-colors"
                        title="残り幅から X 列を追加"
                      >
                        <Plus className="w-2.5 h-2.5" />
                        列追加
                      </button>
                    </div>
                  </div>

                  {/* Y 行高さリスト */}
                  <div className="space-y-1 pt-1.5 border-t border-[#262c3d]">
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-semibold text-[#c4b5fd]">
                        Y 行高さリスト ({params.customYHeights.length}行)
                      </span>
                      <span
                        className={`font-mono ${
                          remY < 0 ? "text-[#f87171] font-semibold" : "text-[#94a3b8]"
                        }`}
                      >
                        計 {customTotalY.toFixed(1)} / {settings.stockY}mm (
                        {remY >= 0 ? `残 ${remY.toFixed(1)}` : `超過 ${Math.abs(remY).toFixed(1)}`})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {params.customYHeights.map((h, idx) => (
                        <div
                          key={`cy-${idx}`}
                          className="inline-flex items-center rounded bg-[#11151f] border border-[#2f374a] focus-within:border-[#a78bfa] overflow-hidden"
                        >
                          <span className="px-1 text-[9px] font-mono text-[#64748b]">
                            {idx + 1}
                          </span>
                          <input
                            type="number"
                            min={1}
                            step="any"
                            value={h}
                            onChange={(e) => {
                              const nextVal = parseFloat(e.target.value) || 0;
                              updateParam(
                                "customYHeights",
                                params.customYHeights.map((v, i) => (i === idx ? nextVal : v)),
                              );
                            }}
                            className="w-14 px-1 py-0.5 bg-transparent font-mono text-[11px] text-[#f8fafc] focus:outline-none tabular-nums text-right"
                          />
                          {params.customYHeights.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateParam(
                                  "customYHeights",
                                  params.customYHeights.filter((_, i) => i !== idx),
                                )
                              }
                              className="px-1 py-0.5 text-[#64748b] hover:text-[#f87171] hover:bg-[#2a2026]"
                              title="この行を削除"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          const suggested =
                            remY > kerf + 20 ? Math.floor(remY - kerf) : 150;
                          updateParam("customYHeights", [...params.customYHeights, suggested]);
                        }}
                        className="px-2 py-0.5 rounded bg-[#2e1065]/60 hover:bg-[#4c1d95] border border-[#a78bfa]/45 text-[10px] text-[#ddd6fe] flex items-center gap-0.5 transition-colors"
                        title="残り高さから Y 行を追加"
                      >
                        <Plus className="w-2.5 h-2.5" />
                        行追加
                      </button>
                    </div>
                  </div>

                  {/* 異形モード時の切込深さ Z ＆ 材質 */}
                  <div className="grid grid-cols-[1fr_1.3fr] gap-2 pt-1.5 border-t border-[#262c3d]">
                    <label className="block space-y-0.5">
                      <span className="text-[9.5px] text-[#94a3b8]">切込深さ Z (mm)</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={params.cutDepth}
                        onChange={(e) => updateParam("cutDepth", parseFloat(e.target.value) || 0)}
                        className="w-full px-2 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#a78bfa] focus:outline-none font-mono text-[11.5px] text-[#f8fafc] tabular-nums"
                      />
                    </label>
                    <div className="space-y-0.5">
                      <span className="text-[9.5px] text-[#94a3b8]">刃厚 (材質)</span>
                      <div className="grid grid-cols-2 gap-1 bg-[#11151f] border border-[#2e3547] rounded p-0.5">
                        {(
                          [
                            ["RF", "RF (3.4)"],
                            ["FF", "FF (4.0)"],
                          ] as const
                        ).map(([mat, label]) => (
                          <button
                            key={mat}
                            type="button"
                            onClick={() => updateParam("material", mat)}
                            className={`py-0.5 rounded font-mono text-[10.5px] transition-colors ${
                              params.material === mat
                                ? "bg-[#0284c7] text-white font-semibold"
                                : "text-[#94a3b8] hover:text-white"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 切削順序：開始軸 & HOLD */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                    開始軸
                  </div>
                  <div className="grid grid-cols-2 gap-1 bg-[#1b202c] border border-[#2e3547] rounded-md p-0.5">
                    {(["C0", "C90"] as const).map((axis) => (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => updateParam("startC", axis)}
                        className={`py-1 rounded font-mono text-[11px] transition-colors ${
                          params.startC === axis
                            ? "bg-[#0284c7] text-white font-semibold"
                            : "text-[#94a3b8] hover:text-white"
                        }`}
                      >
                        {axis}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                    HOLD (一時停止)
                  </div>
                  {params.mode === "standard" ? (
                    <div className="grid grid-cols-2 gap-1 bg-[#1b202c] border border-[#2e3547] rounded-md p-0.5">
                      {(["OFF", "ON"] as const).map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => updateParam("standardHold", h)}
                          className={`py-1 rounded font-mono text-[11px] transition-colors ${
                            params.standardHold === h
                              ? h === "ON"
                                ? "bg-[#ea580c] text-white font-semibold"
                                : "bg-[#334155] text-white font-semibold"
                              : "text-[#94a3b8] hover:text-white"
                          }`}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-1 bg-[#1b202c] border border-[#2e3547] rounded-md p-0.5">
                      {(
                        [
                          ["PRECUT", "PRE"],
                          ["BOTH", "BOTH"],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => updateParam("precutHold", val)}
                          className={`py-1 rounded font-mono text-[11px] transition-colors ${
                            params.precutHold === val
                              ? "bg-[#ea580c] text-white font-semibold"
                              : "text-[#94a3b8] hover:text-white"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* PG設定（通常モード時のみ） */}
              {params.mode === "standard" && (
                <div className="p-2.5 rounded-lg bg-[#191d28] border border-[#2a3142] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-[#cbd5e1]">
                      単体PG出力（`%`・`O番号` 付き）
                    </span>
                    <div className="inline-flex rounded bg-[#11141c] border border-[#2c3344] p-0.5 text-[10.5px] font-mono">
                      {([false, true] as const).map((v) => (
                        <button
                          key={String(v)}
                          type="button"
                          onClick={() => updateParam("singlePg", v)}
                          className={`px-2 py-0.5 rounded transition-colors ${
                            params.singlePg === v
                              ? "bg-[#0284c7] text-white font-semibold"
                              : "text-[#94a3b8] hover:text-white"
                          }`}
                        >
                          {v ? "ON" : "OFF"}
                        </button>
                      ))}
                    </div>
                  </div>
                  {params.singlePg && (
                    <div className="grid grid-cols-[110px_1fr] gap-2">
                      <label className="block space-y-0.5">
                        <span className="text-[9.5px] text-[#8b95a7]">O番号</span>
                        <input
                          type="text"
                          value={params.oNum}
                          onChange={(e) => updateParam("oNum", e.target.value)}
                          placeholder="3715"
                          className="w-full px-2 py-1 rounded bg-[#12151e] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[11.5px] text-[#f8fafc]"
                        />
                      </label>
                      <label className="block space-y-0.5">
                        <span className="text-[9.5px] text-[#8b95a7]">REM (手動優先)</span>
                        <input
                          type="text"
                          value={params.rem}
                          onChange={(e) => updateParam("rem", e.target.value)}
                          placeholder="空欄で自動生成"
                          className="w-full px-2 py-1 rounded bg-[#12151e] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[11.5px] text-[#f8fafc] placeholder:text-[#556074]"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* 置換ルール & 1本単位微調整 & 初期化 */}
              <div className="flex items-end gap-1.5">
                <label className="flex-1 block space-y-0.5 min-w-0">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                    出力置換ルール
                  </span>
                  <select
                    value={params.selectedRuleName}
                    onChange={(e) => updateParam("selectedRuleName", e.target.value)}
                    className="w-full px-2 py-1.5 rounded-md bg-[#1b202c] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none text-[11.5px] text-[#e2e8f0]"
                  >
                    <option value="">(適用なし)</option>
                    {ruleNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={handleCarryToModifyMode}
                  className="px-2 py-1.5 rounded-md bg-[#064e3b]/65 hover:bg-[#059669] border border-[#34d399]/50 text-[10.5px] text-[#a7f3d0] hover:text-white flex items-center gap-1 shrink-0 transition-colors"
                  title="この割付を 1 本単位で微調整（途中止め・Z多段切り・M00個別設定）へ持ち込む"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  1本調整
                </button>
                <button
                  type="button"
                  onClick={handleResetParams}
                  className="px-2 py-1.5 rounded-md bg-[#1d2230] hover:bg-[#272e40] border border-[#2e3547] text-[11px] text-[#cbd5e1] hover:text-white flex items-center gap-1 shrink-0 transition-colors"
                  title="入力パラメータを初期値へ戻す"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>

              {/* 2D CUT SIMULATOR */}
              <div className="mt-auto rounded-xl border border-[#282f40] bg-[#0b0e14] overflow-hidden flex flex-col">
                <div className="px-2.5 py-1.5 border-b border-[#1e2432] flex items-center justify-between text-[10px] font-mono">
                  <span className="text-[#94a3b8] font-semibold tracking-wider">
                    2D CUT SIMULATOR
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#182030] text-[#7dd3fc]">
                    {params.layoutType === "custom" ? "異形" : "定間隔"} / {params.startC} /{" "}
                    {activeHoldLabel}
                  </span>
                </div>
                <CsawBoardCanvas
                  segments={genSimSegments}
                  pieces={genResult.pieces}
                  stockX={settings.stockX}
                  stockY={settings.stockY}
                  heightClass="h-[172px]"
                />
                <div className="grid grid-cols-3 divide-x divide-[#1e2432] border-t border-[#1e2432] bg-[#111520] text-center py-1.5 font-mono">
                  <div>
                    <div className="text-[9px] text-[#64748b] font-sans">製品総数</div>
                    <div className="text-[11.5px] text-[#f8fafc] font-semibold">
                      {genResult.pcs} PCS
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#64748b] font-sans">切削延長</div>
                    <div className="text-[11.5px] text-[#38bdf8] font-semibold">
                      {genResult.totalLengthM.toFixed(1)} m
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#64748b] font-sans">工具長補正</div>
                    <div
                      className={`text-[11.5px] font-semibold ${
                        genResult.warnZ ? "text-[#f87171]" : "text-[#fbbf24]"
                      }`}
                    >
                      H{genResult.hNo}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 右カラム */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0f1219] p-3.5 gap-2.5">
            {isModifyMode ? (
              <>
                {/* 改変モード上段：クリック選択対応 2D 対話ボード */}
                <div className="rounded-xl border border-[#283142] bg-[#0b0e14] overflow-hidden flex flex-col shrink-0">
                  <div className="px-2.5 py-1.5 border-b border-[#1e2432] flex items-center justify-between text-[10px] font-mono">
                    <span className="text-[#6ee7b7] font-semibold tracking-wider">
                      2D INTERACTIVE BOARD（線クリックでカット選択）
                    </span>
                    <span className="text-[#94a3b8]">
                      {modifyInferredLayout.pieces.length > 0
                        ? `逆算 ${modifyInferredLayout.pieces.length} PCS`
                        : `${editCuts.filter((c) => c.enabled).length} 本`}
                      {" · "}
                      {modifyTotalLengthM.toFixed(1)} m
                      {editHeader ? ` · H${editHeader.hNo}` : ""}
                    </span>
                  </div>
                  <CsawBoardCanvas
                    segments={modifySimSegments}
                    pieces={modifyInferredLayout.pieces}
                    stockX={settings.stockX}
                    stockY={settings.stockY}
                    selectedCutId={selectedCutId}
                    onSelectCutId={setSelectedCutId}
                    heightClass="h-[220px]"
                  />
                </div>

                {/* 改変モード下段：再生成 G-CODE プレビュー */}
                <div className="flex-1 flex flex-col gap-1 min-h-0">
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[#6ee7b7]">
                        MODIFIED G-CODE
                      </span>
                      {activeParsedBlock && activeParsedBlock.id !== "__virtual__" && (
                        <div className="inline-flex rounded bg-[#141923] border border-[#2b3446] p-0.5 text-[9.5px]">
                          {(
                            [
                              ["block", "変更ブロックのみ"],
                              ["full", "差し替え後全体"],
                            ] as const
                          ).map(([scope, label]) => (
                            <button
                              key={scope}
                              type="button"
                              onClick={() => setModifyPreviewScope(scope)}
                              className={`px-1.5 py-0 rounded transition-colors ${
                                modifyPreviewScope === scope
                                  ? "bg-[#059669] text-white font-semibold"
                                  : "text-[#8e95a2] hover:text-white"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-[#64748b]">
                      {activeOutputGcode ? `${activeOutputGcode.split(/\r?\n/).length} 行` : "0 行"}
                    </span>
                  </div>
                  <textarea
                    readOnly
                    value={activeOutputGcode}
                    spellCheck={false}
                    className="flex-1 w-full p-2.5 rounded-lg bg-[#12151e] border border-[#282f40] font-mono text-[11.5px] leading-relaxed text-[#e2e8f0] resize-none select-text focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <>
                {params.mode === "precut" && (
                  <div className="flex flex-col gap-1 h-[38%] min-h-[130px] shrink-0">
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="font-mono font-semibold text-[#fb923c]">
                        BASE G-CODE（変換前ベースプログラム）
                      </span>
                      {hasDocument && (
                        <button
                          type="button"
                          onClick={() => {
                            setBaseGcode(currentEditorSource);
                            setStatusNotice("現在のエディタ内容を読み込みました");
                          }}
                          className="px-2 py-0.5 rounded bg-[#1e2433] hover:bg-[#2a3246] border border-[#313a4f] text-[10px] text-[#9cdcfe] flex items-center gap-1 transition-colors"
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          エディタを再読込
                        </button>
                      )}
                    </div>
                    <textarea
                      value={baseGcode}
                      onChange={(e) => setBaseGcode(e.target.value)}
                      spellCheck={false}
                      className="flex-1 w-full p-2.5 rounded-lg bg-[#161a24] border border-[#2c3344] focus:border-[#fb923c] focus:outline-none font-mono text-[11px] leading-relaxed text-[#cbd5e1] resize-none select-text"
                    />
                  </div>
                )}

                {/* 警告・エラーバナー */}
                {genResult.error && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-[#7f1d1d]/40 border border-[#ef4444]/60 text-[11px] text-[#fecaca] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#f87171]" />
                    <span>{genResult.error}</span>
                  </div>
                )}
                {genResult.warnZ && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-[#78350f]/45 border border-[#f59e0b]/60 text-[11px] text-[#fde68a] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#fbbf24]" />
                    <span>
                      切込深さ Z が 100mm を超えています（H18 仮設定）。工具長補正番号を確認してください。
                    </span>
                  </div>
                )}

                {/* OUTPUT G-CODE */}
                <div className="flex-1 flex flex-col gap-1 min-h-0">
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="font-mono font-semibold text-[#7dd3fc] flex items-center gap-2">
                      <span>OUTPUT G-CODE</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#14532d]/45 border border-[#22c55e]/40 text-[#86efac] text-[9.5px] font-sans">
                        自動更新 ON
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-[#64748b]">
                      {genResult.gcode ? `${genResult.gcode.split(/\r?\n/).length} 行` : "0 行"}
                    </span>
                  </div>
                  <textarea
                    readOnly
                    value={genResult.gcode}
                    spellCheck={false}
                    className="flex-1 w-full p-2.5 rounded-lg bg-[#12151e] border border-[#282f40] font-mono text-[11.5px] leading-relaxed text-[#e2e8f0] resize-none select-text focus:outline-none"
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* フッター：TomboGCoder 連携アクション */}
        <div className="px-4 py-2.5 border-t border-[#252b39] bg-[#181c27] flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11.5px]">
          <div className="flex items-center gap-2">
            {isModifyMode ? (
              <>
                {activeParsedBlock && activeParsedBlock.id !== "__virtual__" ? (
                  <button
                    type="button"
                    disabled={!canOutput || !modifiedFullSource}
                    onClick={() => {
                      const fileName = buildCsawDncFileName(modifiedFullSource, params).replace(
                        /\.dnc$/i,
                        ".nc",
                      );
                      onReplaceOrOpenDocument(modifiedFullSource, fileName);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#10b981] disabled:opacity-40 text-white font-semibold flex items-center gap-1.5 shadow transition-colors"
                    title="元の NC の他の工具工程は維持し、選択中の C-SAW ブロック部分だけを差し替えます"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    元の NC の C-SAW 部分を更新
                  </button>
                ) : (
                  <>
                    {hasDocument && (
                      <button
                        type="button"
                        disabled={!canOutput}
                        onClick={() => {
                          onInsertAtCursor(modifiedBlockCode);
                          onClose();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#10b981] disabled:opacity-40 text-white font-semibold flex items-center gap-1.5 shadow transition-colors"
                      >
                        <FileInput className="w-3.5 h-3.5" />
                        カーソル位置へ挿入
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canOutput}
                      onClick={() => {
                        const fileName = buildCsawDncFileName(modifiedBlockCode, params).replace(
                          /\.dnc$/i,
                          ".nc",
                        );
                        onReplaceOrOpenDocument(modifiedBlockCode, fileName);
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#222836] hover:bg-[#2d3548] border border-[#343d52] disabled:opacity-40 text-[#e2e8f0] font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      {hasDocument ? "エディタ全体を置換" : "新規NCとして開く"}
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                {params.mode === "standard" && hasDocument && (
                  <button
                    type="button"
                    disabled={!canOutput}
                    onClick={() => {
                      onInsertAtCursor(genResult.gcode);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0ea5e9] disabled:opacity-40 text-white font-semibold flex items-center gap-1.5 shadow transition-colors"
                  >
                    <FileInput className="w-3.5 h-3.5" />
                    カーソル位置へ挿入
                  </button>
                )}

                <button
                  type="button"
                  disabled={!canOutput}
                  onClick={() => {
                    const fileName = buildCsawDncFileName(genResult.gcode, params).replace(
                      /\.dnc$/i,
                      ".nc",
                    );
                    onReplaceOrOpenDocument(genResult.gcode, fileName);
                    onClose();
                  }}
                  className={`px-3 py-1.5 rounded-lg disabled:opacity-40 font-semibold flex items-center gap-1.5 transition-colors ${
                    params.mode === "precut" || !hasDocument
                      ? "bg-[#ea580c] hover:bg-[#f97316] text-white shadow"
                      : "bg-[#222836] hover:bg-[#2d3548] border border-[#343d52] text-[#e2e8f0]"
                  }`}
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  {!hasDocument
                    ? "新規NCとして開く"
                    : params.mode === "precut"
                      ? "合成結果をエディタへ適用"
                      : "エディタ全体を置換"}
                </button>
              </>
            )}

            {statusNotice && (
              <span className="text-[10.5px] text-[#7dd3fc] truncate max-w-[300px]">
                {statusNotice}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!canOutput}
              onClick={() => void handleSaveDnc()}
              className="px-2.5 py-1.5 rounded-lg bg-[#1e2432] hover:bg-[#293145] border border-[#323b50] disabled:opacity-40 text-[#cbd5e1] hover:text-white flex items-center gap-1.5 transition-colors"
            >
              <ArrowDownToLine className="w-3.5 h-3.5 text-[#38bdf8]" />
              .DNC 保存
            </button>
            <button
              type="button"
              disabled={!canOutput}
              onClick={() => void handleCopy()}
              className="px-2.5 py-1.5 rounded-lg bg-[#1e2432] hover:bg-[#293145] border border-[#323b50] disabled:opacity-40 text-[#cbd5e1] hover:text-white flex items-center gap-1.5 transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#4ade80]" />
                  <span className="text-[#86efac]">コピー済</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>コピー</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* 内蔵システム設定マネージャー（置換ルール・REM書式・原板サイズ） */}
        {settingsOpen && (
          <div className="absolute inset-0 z-20 bg-[#0d1017]/92 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-[660px] max-h-[82vh] bg-[#161a24] border border-[#333c50] rounded-xl shadow-2xl flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#272e3e] flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-[#f1f5f9] flex items-center gap-1.5">
                  <Settings className="w-3.5 h-3.5 text-[#38bdf8]" />
                  C-SAW システム設定マネージャー
                </span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="p-1 rounded text-[#8e95a2] hover:text-white hover:bg-[#282f40]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-4 pt-2.5 border-b border-[#272e3e] flex gap-1 text-[11.5px]">
                {(
                  [
                    ["rules", "置換ルール"],
                    ["rem", "REM文 & 原板設定"],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setSettingsTab(tab)}
                    className={`px-3 py-1.5 rounded-t-md border-b-2 transition-colors ${
                      settingsTab === tab
                        ? "border-[#38bdf8] text-white font-semibold bg-[#1c2230]"
                        : "border-transparent text-[#8b95a7] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-[11.5px]">
                {settingsTab === "rules" ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10.5px] text-[#8b95a7]">
                        ワイルドカード（`X*`, `Y*`, `Z*`, `???`, `*`, `?`）と改行 `\n` に対応します。
                      </p>
                      <button
                        type="button"
                        onClick={() => setReplaceRules(createDefaultCsawReplaceRules())}
                        className="text-[10.5px] text-[#94a3b8] hover:text-white flex items-center gap-1 shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        既定に戻す
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {replaceRules.map((rule) => (
                        <div
                          key={rule.id}
                          className="grid grid-cols-[125px_1fr_1fr_28px] gap-1.5 items-center"
                        >
                          <input
                            type="text"
                            value={rule.name}
                            onChange={(e) =>
                              setReplaceRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, name: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="ルール名"
                            className="px-2 py-1 rounded bg-[#11151f] border border-[#2c3447] text-[11px] text-[#f1f5f9] focus:border-[#38bdf8] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={rule.before}
                            onChange={(e) =>
                              setReplaceRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, before: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="置換前 (例: H*)"
                            className="px-2 py-1 rounded bg-[#11151f] border border-[#2c3447] font-mono text-[11px] text-[#fde68a] focus:border-[#38bdf8] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={rule.after}
                            onChange={(e) =>
                              setReplaceRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, after: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="置換後 (例: H11)"
                            className="px-2 py-1 rounded bg-[#11151f] border border-[#2c3447] font-mono text-[11px] text-[#86efac] focus:border-[#38bdf8] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setReplaceRules((prev) => prev.filter((r) => r.id !== rule.id))
                            }
                            className="p-1 rounded text-[#8e95a2] hover:text-[#f87171] hover:bg-[#2a2228]"
                            title="削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={handleAddRuleRow}
                      className="px-2.5 py-1.5 rounded-md bg-[#1e2433] hover:bg-[#2a3246] border border-[#313a4f] text-[#7dd3fc] text-[11px] flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      新規ルールを追加
                    </button>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-[10.5px] text-[#94a3b8]">原板サイズ X (横幅 mm)</span>
                        <input
                          type="number"
                          min={1}
                          value={settings.stockX}
                          onChange={(e) =>
                            setSettings((s) => ({
                              ...s,
                              stockX: Math.max(1, parseFloat(e.target.value) || 900),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded bg-[#11151f] border border-[#2c3447] font-mono text-[#f8fafc] focus:border-[#38bdf8] focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10.5px] text-[#94a3b8]">原板サイズ Y (縦幅 mm)</span>
                        <input
                          type="number"
                          min={1}
                          value={settings.stockY}
                          onChange={(e) =>
                            setSettings((s) => ({
                              ...s,
                              stockY: Math.max(1, parseFloat(e.target.value) || 600),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded bg-[#11151f] border border-[#2c3447] font-mono text-[#f8fafc] focus:border-[#38bdf8] focus:outline-none"
                        />
                      </label>
                    </div>

                    {(
                      [
                        ["remFormatStandard", "通常モード時 REM フォーマット"],
                        ["remFormatPrecutFirst", "PRECUT モード前半フォーマット"],
                        ["remFormatPrecutSecond", "PRECUT モード後半フォーマット"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="block space-y-1">
                        <span className="text-[10.5px] text-[#94a3b8]">{label}</span>
                        <input
                          type="text"
                          value={settings[key]}
                          onChange={(e) =>
                            setSettings((s) => ({ ...s, [key]: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded bg-[#11151f] border border-[#2c3447] font-mono text-[11.5px] text-[#f8fafc] focus:border-[#38bdf8] focus:outline-none"
                        />
                      </label>
                    ))}

                    <div className="flex items-center justify-between pt-1 text-[10px] text-[#7c8594]">
                      <span>変数: {"{X} {Y} {Z} {MAT} {PCS} {MODE} {ONUM}"}</span>
                      <button
                        type="button"
                        onClick={() => setSettings({ ...DEFAULT_CSAW_SETTINGS })}
                        className="text-[#94a3b8] hover:text-white flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        既定に戻す
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-4 py-2.5 border-t border-[#272e3e] flex justify-end">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="px-4 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0ea5e9] text-white text-[11.5px] font-medium"
                >
                  完了（自動保存）
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
