import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  Copy,
  Disc3,
  FileInput,
  FilePlus2,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { saveNcFile } from "../../services/ncApi";
import {
  type CsawParams,
  type CsawReplaceRule,
  type CsawSettings,
  DEFAULT_CSAW_BASE_GCODE,
  DEFAULT_CSAW_PARAMS,
  DEFAULT_CSAW_SETTINGS,
  buildCsawDncFileName,
  createDefaultCsawReplaceRules,
  generateCsawGcode,
  loadSavedCsawState,
  parseCsawSimSegments,
  saveCsawState,
} from "./csawEngine";

interface CsawGeneratorModalProps {
  open: boolean;
  hasDocument: boolean;
  currentEditorSource: string;
  onInsertAtCursor: (gcode: string) => void;
  onReplaceOrOpenDocument: (gcode: string, suggestedFileName: string) => void;
  onClose: () => void;
}

export const CsawGeneratorModal: React.FC<CsawGeneratorModalProps> = ({
  open,
  hasDocument,
  currentEditorSource,
  onInsertAtCursor,
  onReplaceOrOpenDocument,
  onClose,
}) => {
  const initial = useMemo(() => loadSavedCsawState(), []);
  const [params, setParams] = useState<CsawParams>(initial.params);
  const [settings, setSettings] = useState<CsawSettings>(initial.settings);
  const [replaceRules, setReplaceRules] = useState<CsawReplaceRule[]>(initial.replaceRules);
  const [baseGcode, setBaseGcode] = useState<string>(DEFAULT_CSAW_BASE_GCODE);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"rules" | "rem">("rules");
  const [copied, setCopied] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // モーダルを開いたタイミングで、エディタにNCが開かれていれば PRECUT 用の BASE G-CODE に自動反映
  useEffect(() => {
    if (!open) return;
    if (hasDocument && currentEditorSource.trim().length > 0) {
      setBaseGcode(currentEditorSource);
    } else {
      setBaseGcode(DEFAULT_CSAW_BASE_GCODE);
    }
    setSettingsOpen(false);
    setStatusNotice(null);
  }, [open, hasDocument, currentEditorSource]);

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

  const result = useMemo(
    () => generateCsawGcode(params, settings, replaceRules, baseGcode),
    [params, settings, replaceRules, baseGcode],
  );

  // 2D CUT SIMULATOR Canvas 描画
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 360;
    const cssH = canvas.clientHeight || 200;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = "#080a0f";
    ctx.fillRect(0, 0, cssW, cssH);

    const segments = parseCsawSimSegments(result.gcode);
    const xSize = Math.max(1, params.xSize || 1);
    const ySize = Math.max(1, params.ySize || 1);
    const stockX = Math.max(1, settings.stockX || 900);
    const stockY = Math.max(1, settings.stockY || 600);

    let minX = 0;
    let maxX = Math.max(xSize, stockX);
    let minY = 0;
    let maxY = Math.max(ySize, stockY);
    for (const s of segments) {
      minX = Math.min(minX, s.x1, s.x2);
      maxX = Math.max(maxX, s.x1, s.x2);
      minY = Math.min(minY, s.y1, s.y2);
      maxY = Math.max(maxY, s.y1, s.y2);
    }

    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);
    const pad = 26;
    const drawW = Math.max(10, cssW - pad * 2);
    const drawH = Math.max(10, cssH - pad * 2);
    const scale = Math.min(drawW / spanW, drawH / spanH);

    const offsetX = pad + (drawW - spanW * scale) * 0.5 - minX * scale;
    const offsetY = pad + (drawH - spanH * scale) * 0.5 - minY * scale;

    const tx = (x: number) => offsetX + x * scale;
    const ty = (y: number) => cssH - (offsetY + y * scale);

    // 1. 100mm グリッド
    ctx.strokeStyle = "rgba(255,255,255,0.045)";
    ctx.lineWidth = 1;
    const gxStart = Math.floor(minX / 100) * 100;
    const gyStart = Math.floor(minY / 100) * 100;
    ctx.beginPath();
    for (let x = gxStart; x <= maxX; x += 100) {
      const sx = tx(x);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cssH);
    }
    for (let y = gyStart; y <= maxY; y += 100) {
      const sy = ty(y);
      ctx.moveTo(0, sy);
      ctx.lineTo(cssW, sy);
    }
    ctx.stroke();

    // 2. 原板（ストック）外形枠
    const stLeft = tx(0);
    const stTop = ty(stockY);
    const stW = stockX * scale;
    const stH = stockY * scale;
    ctx.save();
    ctx.strokeStyle = "rgba(251, 146, 60, 0.5)";
    ctx.lineWidth = 1.25;
    ctx.strokeRect(stLeft, stTop, stW, stH);
    ctx.fillStyle = "rgba(251, 146, 60, 0.72)";
    ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(`STOCK: ${stockX} x ${stockY}`, stLeft + 4, Math.max(12, stTop - 4));
    ctx.restore();

    // 3. 製品仕上がり外形 (0,0)-(xSize,ySize)
    const pLeft = tx(0);
    const pTop = ty(ySize);
    const pW = xSize * scale;
    const pH = ySize * scale;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(226, 232, 240, 0.65)";
    ctx.lineWidth = 1.1;
    ctx.strokeRect(pLeft, pTop, pW, pH);
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(226, 232, 240, 0.78)";
    ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(`X:${xSize}`, pLeft + pW * 0.5 - 16, Math.min(cssH - 6, pTop + pH + 11));
    ctx.restore();

    // 4. 移動線（赤破線）→ 切削線（シアン発光実線）
    for (const seg of segments) {
      if (seg.isCut) continue;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "rgba(239, 68, 68, 0.42)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(tx(seg.x1), ty(seg.y1));
      ctx.lineTo(tx(seg.x2), ty(seg.y2));
      ctx.stroke();
      ctx.restore();
    }

    for (const seg of segments) {
      if (!seg.isCut) continue;
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.6;
      ctx.shadowColor = "rgba(56, 189, 248, 0.75)";
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.moveTo(tx(seg.x1), ty(seg.y1));
      ctx.lineTo(tx(seg.x2), ty(seg.y2));
      ctx.stroke();
      ctx.restore();
    }

    // 5. 最終位置マーカー
    if (segments.length > 0) {
      const last = segments[segments.length - 1];
      ctx.save();
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(tx(last.x2), ty(last.y2), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }, [open, result.gcode, params.xSize, params.ySize, settings.stockX, settings.stockY]);

  if (!open) return null;

  const updateParam = <K extends keyof CsawParams>(key: K, value: CsawParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const handleCopy = async () => {
    if (!result.gcode) return;
    try {
      await navigator.clipboard.writeText(result.gcode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setStatusNotice("クリップボードへのコピーに失敗しました");
    }
  };

  const handleSaveDnc = async () => {
    if (!result.gcode) return;
    const fileName = buildCsawDncFileName(result.gcode, params);
    try {
      const savedPath = await saveNcFile(result.gcode, null, true, "UTF-8", fileName);
      if (savedPath) {
        setStatusNotice(`保存しました: ${fileName}`);
      }
    } catch {
      // ブラウザ環境フォールバック
      const blob = new Blob([result.gcode], { type: "text/plain;charset=utf-8" });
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
    setParams({ ...DEFAULT_CSAW_PARAMS, mode: params.mode });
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
    params.mode === "standard" ? params.standardHold : params.precutHold === "PRECUT" ? "PRE" : "BOTH";

  const canOutput = Boolean(result.gcode && !result.error);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[3px] flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[1000px] h-[min(88vh,740px)] bg-[#141720] border border-[#2f3647] rounded-2xl shadow-[0_24px_65px_rgba(0,0,0,0.7)] overflow-hidden flex flex-col select-none"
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
                  C-SAW G-CODE GENERATOR
                </h2>
                <span className="px-1.5 py-0.5 rounded bg-[#0c4a6e]/65 border border-[#38bdf8]/40 text-[9.5px] text-[#7dd3fc] font-medium shrink-0">
                  拡張機能
                </span>
              </div>
              <p className="text-[10px] text-[#8b95a7] truncate">
                丸鋸（C-SAW）切断 NC 自動生成 ＆ PRECUT 前後半合成
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* モード切替スイッチ */}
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
                通常モード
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
          {/* 左カラム：パラメータ入力 + 2Dシミュレータ */}
          <div className="w-full md:w-[410px] shrink-0 border-b md:border-b-0 md:border-r border-[#252b39] bg-[#13161f] p-3.5 overflow-y-auto flex flex-col gap-3">
            {/* 製品寸法 (X / Y / Z) */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7dd3fc]">
                製品寸法 (mm)
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["xSize", "X (横幅)", 1],
                    ["ySize", "Y (縦幅)", 1],
                    ["cutDepth", "深さ Z", 0],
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

            {/* 置換ルール & 初期化 */}
            <div className="flex items-end gap-2">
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
                onClick={handleResetParams}
                className="px-2.5 py-1.5 rounded-md bg-[#1d2230] hover:bg-[#272e40] border border-[#2e3547] text-[11px] text-[#cbd5e1] hover:text-white flex items-center gap-1 shrink-0 transition-colors"
                title="入力パラメータを初期値へ戻す"
              >
                <RotateCcw className="w-3 h-3" />
                初期化
              </button>
            </div>

            {/* 2D CUT SIMULATOR */}
            <div className="mt-auto rounded-xl border border-[#282f40] bg-[#0b0e14] overflow-hidden flex flex-col">
              <div className="px-2.5 py-1.5 border-b border-[#1e2432] flex items-center justify-between text-[10px] font-mono">
                <span className="text-[#94a3b8] font-semibold tracking-wider">2D CUT SIMULATOR</span>
                <span className="px-1.5 py-0.5 rounded bg-[#182030] text-[#7dd3fc]">
                  {params.startC} / {activeHoldLabel}
                </span>
              </div>
              <canvas ref={canvasRef} className="w-full h-[168px] block" />
              <div className="grid grid-cols-3 divide-x divide-[#1e2432] border-t border-[#1e2432] bg-[#111520] text-center py-1.5 font-mono">
                <div>
                  <div className="text-[9px] text-[#64748b] font-sans">製品総数</div>
                  <div className="text-[11.5px] text-[#f8fafc] font-semibold">{result.pcs} PCS</div>
                </div>
                <div>
                  <div className="text-[9px] text-[#64748b] font-sans">切削延長</div>
                  <div className="text-[11.5px] text-[#38bdf8] font-semibold">
                    {result.totalLengthM.toFixed(1)} m
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-[#64748b] font-sans">工具長補正</div>
                  <div
                    className={`text-[11.5px] font-semibold ${
                      result.warnZ ? "text-[#f87171]" : "text-[#fbbf24]"
                    }`}
                  >
                    H{result.hNo}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 右カラム：BASE G-CODE (PRECUT時) + OUTPUT G-CODE */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0f1219] p-3.5 gap-2.5">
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
            {result.error && (
              <div className="px-2.5 py-1.5 rounded-lg bg-[#7f1d1d]/40 border border-[#ef4444]/60 text-[11px] text-[#fecaca] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#f87171]" />
                <span>{result.error}</span>
              </div>
            )}
            {result.warnZ && (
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
                  {result.gcode ? `${result.gcode.split(/\r?\n/).length} 行` : "0 行"}
                </span>
              </div>
              <textarea
                readOnly
                value={result.gcode}
                spellCheck={false}
                className="flex-1 w-full p-2.5 rounded-lg bg-[#12151e] border border-[#282f40] font-mono text-[11.5px] leading-relaxed text-[#e2e8f0] resize-none select-text focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* フッター：TomboGCoder 連携アクション */}
        <div className="px-4 py-2.5 border-t border-[#252b39] bg-[#181c27] flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11.5px]">
          <div className="flex items-center gap-2">
            {params.mode === "standard" && hasDocument && (
              <button
                type="button"
                disabled={!canOutput}
                onClick={() => {
                  onInsertAtCursor(result.gcode);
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
                const fileName = buildCsawDncFileName(result.gcode, params).replace(/\.dnc$/i, ".nc");
                onReplaceOrOpenDocument(result.gcode, fileName);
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

            {statusNotice && (
              <span className="text-[10.5px] text-[#7dd3fc] truncate max-w-[220px]">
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
