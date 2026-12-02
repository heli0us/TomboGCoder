import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { CSAW_CONSTANTS, type CsawMaterial } from "./csawEngine";
import {
  type CsawBlockHeader,
  type CsawCutAxis,
  type CsawEditableCut,
  type CsawInferredLayout,
  type CsawParsedBlock,
} from "./csawAnalyzer";

interface CsawModifyPanelProps {
  parsedBlocks: CsawParsedBlock[];
  selectedBlockId: string;
  onSelectBlockId: (id: string) => void;
  header: CsawBlockHeader | null;
  onUpdateHeader: (patch: Partial<CsawBlockHeader>) => void;
  cuts: CsawEditableCut[];
  onChangeCuts: React.Dispatch<React.SetStateAction<CsawEditableCut[]>>;
  selectedCutId: string | null;
  onSelectCutId: (id: string | null) => void;
  material: CsawMaterial;
  onChangeMaterial: (mat: CsawMaterial) => void;
  inferredLayout: CsawInferredLayout;
  hasDocument: boolean;
  onReanalyzeEditor: () => void;
  onImportInferredToCustom: () => void;
}

/** 既存 C-SAW ブロックの解析・一括パラメータ調整・個別カット線編集パネル */
export const CsawModifyPanel: React.FC<CsawModifyPanelProps> = ({
  parsedBlocks,
  selectedBlockId,
  onSelectBlockId,
  header,
  onUpdateHeader,
  cuts,
  onChangeCuts,
  selectedCutId,
  onSelectCutId,
  material,
  onChangeMaterial,
  inferredLayout,
  hasDocument,
  onReanalyzeEditor,
  onImportInferredToCustom,
}) => {
  const [shiftX, setShiftX] = useState<string>("0");
  const [shiftY, setShiftY] = useState<string>("0");
  const [bulkZ, setBulkZ] = useState<string>("");
  const [bulkPasses, setBulkPasses] = useState<number>(1);
  const [bulkFeedCut, setBulkFeedCut] = useState<string>("");

  const updateCut = (id: string, patch: Partial<CsawEditableCut>) => {
    onChangeCuts((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const moveCut = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= cuts.length) return;
    onChangeCuts((prev) => {
      const arr = [...prev];
      const [item] = arr.splice(idx, 1);
      arr.splice(nextIdx, 0, item);
      return arr;
    });
  };

  const duplicateCut = (idx: number) => {
    const src = cuts[idx];
    if (!src) return;
    const copy: CsawEditableCut = {
      ...src,
      id: `cut-dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      position: Number((src.position + 100).toFixed(3)),
      holdAfter: false,
    };
    onChangeCuts((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
    onSelectCutId(copy.id);
  };

  const addNewCut = (axis: CsawCutAxis) => {
    const sameAxis = cuts.filter((c) => c.axis === axis);
    const ref = sameAxis[sameAxis.length - 1] ?? cuts[cuts.length - 1];
    const newCut: CsawEditableCut = {
      id: `cut-add-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      axis,
      position: ref && ref.axis === axis ? Number((ref.position + 100).toFixed(3)) : 100,
      start: ref ? ref.start : CSAW_CONSTANTS.DEF_EDGE,
      length: ref && ref.axis === axis ? ref.length : axis === "X" ? 600 : 900,
      zCut: ref ? ref.zCut : -50,
      zPasses: ref ? ref.zPasses : 1,
      feedZ: ref ? ref.feedZ : CSAW_CONSTANTS.DEF_F_Z,
      feedCut: ref ? ref.feedCut : CSAW_CONSTANTS.DEF_F_LONG,
      holdAfter: false,
      enabled: true,
    };
    onChangeCuts((prev) => [...prev, newCut]);
    onSelectCutId(newCut.id);
  };

  const applyShift = () => {
    const dx = parseFloat(shiftX) || 0;
    const dy = parseFloat(shiftY) || 0;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return;
    onChangeCuts((prev) =>
      prev.map((c) => ({
        ...c,
        position: Number((c.position + (c.axis === "X" ? dx : dy)).toFixed(3)),
        start: Number((c.start + (c.axis === "X" ? dy : dx)).toFixed(3)),
      })),
    );
    setShiftX("0");
    setShiftY("0");
  };

  const applyBulkConditions = () => {
    const parsedZ = bulkZ.trim() !== "" ? parseFloat(bulkZ) : null;
    const parsedF = bulkFeedCut.trim() !== "" ? parseFloat(bulkFeedCut) : null;
    onChangeCuts((prev) =>
      prev.map((c) => ({
        ...c,
        zCut:
          parsedZ !== null && Number.isFinite(parsedZ)
            ? parsedZ <= 0
              ? parsedZ
              : -Math.abs(parsedZ)
            : c.zCut,
        zPasses: Math.max(1, Math.min(8, bulkPasses)),
        feedCut:
          parsedF !== null && Number.isFinite(parsedF) && parsedF > 0 ? parsedF : c.feedCut,
      })),
    );
  };

  if (parsedBlocks.length === 0 || !header) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center p-5 gap-3 bg-[#13161f]">
        <div className="w-10 h-10 rounded-full bg-[#1e2433] border border-[#313a4f] flex items-center justify-center">
          <SlidersHorizontal className="w-5 h-5 text-[#64748b]" />
        </div>
        <div className="space-y-1">
          <div className="text-[12px] font-semibold text-[#e2e8f0]">
            エディタ内に C-SAW ブロックが見つかりませんでした
          </div>
          <p className="text-[10.5px] text-[#8b95a7] leading-relaxed">
            <span className="font-mono text-[#7dd3fc]">T02(C-SAW)</span> などを含む NC
            プログラムを開いた状態で「再解析」を押すか、通常／PRECUT モードで作成したコードを編集できます。
          </p>
        </div>
        {hasDocument && (
          <button
            type="button"
            onClick={onReanalyzeEditor}
            className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0ea5e9] text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            現在のエディタを再解析
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#13161f]">
      {/* 1. 検出ブロック選択 & 再解析 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6ee7b7]">
            対象 C-SAW ブロック ({parsedBlocks.length}件検出)
          </span>
          <button
            type="button"
            onClick={onReanalyzeEditor}
            className="px-2 py-0.5 rounded bg-[#1d2332] hover:bg-[#283145] border border-[#303a50] text-[10px] text-[#9cdcfe] flex items-center gap-1 transition-colors"
            title="エディタの最新コードから再解析"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            再解析
          </button>
        </div>
        <select
          value={selectedBlockId}
          onChange={(e) => onSelectBlockId(e.target.value)}
          className="w-full px-2 py-1.5 rounded-md bg-[#1b202c] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#e2e8f0]"
        >
          {parsedBlocks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
      </div>

      {/* 2. ブロック共通ヘッダ設定（H番号 / WCS / 安全Z / 逆算用材質） */}
      <div className="p-2.5 rounded-lg bg-[#181c27] border border-[#2a3142] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold text-[#cbd5e1]">
            ブロック共通設定（H / WCS / 安全Z）
          </span>
          <div className="inline-flex rounded bg-[#11141c] border border-[#2c3344] p-0.5 text-[9.5px] font-mono">
            {(["RF", "FF"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeMaterial(m)}
                className={`px-1.5 py-0 rounded transition-colors ${
                  material === m ? "bg-[#0284c7] text-white font-semibold" : "text-[#8e95a2]"
                }`}
                title="ピース寸法逆算に使う刃厚（RF=3.4mm / FF=4.0mm）"
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">H番号</span>
            <input
              type="number"
              min={1}
              value={header.hNo}
              onChange={(e) =>
                onUpdateHeader({ hNo: Math.max(1, parseInt(e.target.value, 10) || 18) })
              }
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#6ee7b7] tabular-nums"
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">座標系</span>
            <select
              value={header.wcs}
              onChange={(e) => onUpdateHeader({ wcs: e.target.value })}
              className="w-full px-1 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#e2e8f0]"
            >
              {["G54", "G55", "G56", "G57", "G58", "G59"].map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">安全Z</span>
            <input
              type="number"
              step="any"
              value={header.zSafe}
              onChange={(e) =>
                onUpdateHeader({ zSafe: parseFloat(e.target.value) || 5 })
              }
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#f8fafc] tabular-nums"
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">回転 S</span>
            <input
              type="number"
              min={100}
              step={100}
              value={header.spindleSpeed}
              onChange={(e) =>
                onUpdateHeader({
                  spindleSpeed: Math.max(100, parseInt(e.target.value, 10) || 2000),
                })
              }
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#f8fafc] tabular-nums"
            />
          </label>
        </div>

        {/* 逆算された仕上がり寸法サマリー＆異形モードへ取込 */}
        {(inferredLayout.xWidths.length > 0 || inferredLayout.yHeights.length > 0) && (
          <div className="pt-1.5 border-t border-[#262d3d] flex items-center justify-between gap-2 text-[10px]">
            <div className="font-mono text-[#94a3b8] truncate">
              逆算寸法:{" "}
              <span className="text-[#e2e8f0]">
                X[{inferredLayout.xWidths.join("+") || "-"}]
              </span>{" "}
              ×{" "}
              <span className="text-[#e2e8f0]">
                Y[{inferredLayout.yHeights.join("+") || "-"}]
              </span>
            </div>
            {inferredLayout.xWidths.length > 0 && inferredLayout.yHeights.length > 0 && (
              <button
                type="button"
                onClick={onImportInferredToCustom}
                className="px-1.5 py-0.5 rounded bg-[#0c4a6e]/70 hover:bg-[#0284c7] border border-[#38bdf8]/50 text-[#e0f2fe] text-[9.5px] flex items-center gap-1 shrink-0 transition-colors"
                title="この逆算寸法を異形組み合わせモードへ取り込んで再編集"
              >
                <Sparkles className="w-2.5 h-2.5" />
                異形へ取込
              </button>
            )}
          </div>
        )}
      </div>

      {/* 3. 全カット一括変更（Z深さ・Z多段分割・送りF・座標シフト） */}
      <div className="p-2.5 rounded-lg bg-[#181c27] border border-[#2a3142] space-y-2">
        <div className="text-[10px] font-semibold text-[#cbd5e1]">
          全カット一括調整（Z分割 / 送り / 位置オフセット）
        </div>
        <div className="grid grid-cols-[1fr_72px_1fr_auto] gap-1.5 items-end">
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">切込Z (-mm)</span>
            <input
              type="number"
              step="any"
              placeholder="-50"
              value={bulkZ}
              onChange={(e) => setBulkZ(e.target.value)}
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#f8fafc] placeholder:text-[#4b5563]"
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">Z分割数</span>
            <select
              value={bulkPasses}
              onChange={(e) => setBulkPasses(parseInt(e.target.value, 10) || 1)}
              className="w-full px-1 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#fde047]"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}回切
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">切断送り F</span>
            <input
              type="number"
              step={100}
              placeholder="6000"
              value={bulkFeedCut}
              onChange={(e) => setBulkFeedCut(e.target.value)}
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#34d399] focus:outline-none font-mono text-[11px] text-[#f8fafc] placeholder:text-[#4b5563]"
            />
          </label>
          <button
            type="button"
            onClick={applyBulkConditions}
            className="px-2 py-1 rounded bg-[#059669] hover:bg-[#10b981] text-white text-[10.5px] font-semibold transition-colors"
          >
            一括適用
          </button>
        </div>

        <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5 items-end pt-1 border-t border-[#252c3b]">
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">全体オフセット ΔX (mm)</span>
            <input
              type="number"
              step="any"
              value={shiftX}
              onChange={(e) => setShiftX(e.target.value)}
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[11px] text-[#f8fafc]"
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[9.5px] text-[#8b95a7]">全体オフセット ΔY (mm)</span>
            <input
              type="number"
              step="any"
              value={shiftY}
              onChange={(e) => setShiftY(e.target.value)}
              className="w-full px-1.5 py-1 rounded bg-[#11151f] border border-[#2e3547] focus:border-[#38bdf8] focus:outline-none font-mono text-[11px] text-[#f8fafc]"
            />
          </label>
          <button
            type="button"
            onClick={applyShift}
            className="px-2 py-1 rounded bg-[#1e2638] hover:bg-[#2a3650] border border-[#344260] text-[#7dd3fc] hover:text-white text-[10.5px] font-semibold transition-colors"
          >
            シフト
          </button>
        </div>
      </div>

      {/* 4. 個別カット線リスト（2Dボードとクリック連動） */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6ee7b7]">
            カットパス一覧 ({cuts.filter((c) => c.enabled).length}/{cuts.length} 本有効)
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => addNewCut("X")}
              className="px-1.5 py-0.5 rounded bg-[#1b2434] hover:bg-[#26344d] border border-[#38bdf8]/40 text-[10px] text-[#7dd3fc] flex items-center gap-0.5 transition-colors"
              title="縦切り (C90) パスを追加"
            >
              <Plus className="w-2.5 h-2.5" />
              縦 C90
            </button>
            <button
              type="button"
              onClick={() => addNewCut("Y")}
              className="px-1.5 py-0.5 rounded bg-[#1e2924] hover:bg-[#263a31] border border-[#34d399]/40 text-[10px] text-[#6ee7b7] flex items-center gap-0.5 transition-colors"
              title="横切り (C0) パスを追加"
            >
              <Plus className="w-2.5 h-2.5" />
              横 C0
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          {cuts.map((cut, idx) => {
            const isSel = cut.id === selectedCutId;
            return (
              <div
                key={cut.id}
                onClick={() => onSelectCutId(cut.id)}
                className={`p-2 rounded-lg border transition-colors cursor-pointer space-y-1.5 ${
                  !cut.enabled
                    ? "bg-[#151820]/60 border-[#242834] opacity-55"
                    : isSel
                      ? "bg-[#1e2636] border-[#facc15]/80 ring-1 ring-[#facc15]/35"
                      : "bg-[#181c26] border-[#293040] hover:border-[#3c465d]"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={cut.enabled}
                      onChange={(e) => {
                        e.stopPropagation();
                        updateCut(cut.id, { enabled: e.target.checked });
                      }}
                      className="accent-[#34d399] cursor-pointer"
                      title="このカットを出力に含める"
                    />
                    <span className="font-mono text-[10px] text-[#64748b] w-4">#{idx + 1}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateCut(cut.id, { axis: cut.axis === "X" ? "Y" : "X" });
                      }}
                      className={`px-1.5 py-0 rounded font-mono text-[10px] font-semibold border transition-colors ${
                        cut.axis === "X"
                          ? "bg-[#0c4a6e]/65 border-[#38bdf8]/50 text-[#7dd3fc]"
                          : "bg-[#064e3b]/65 border-[#34d399]/50 text-[#6ee7b7]"
                      }`}
                      title="クリックで縦切り(C90) ⇔ 横切り(C0)を切替"
                    >
                      {cut.axis === "X" ? "縦 C90" : "横 C0"}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateCut(cut.id, { holdAfter: !cut.holdAfter });
                      }}
                      className={`px-1.5 py-0 rounded font-mono text-[9.5px] border transition-colors ${
                        cut.holdAfter
                          ? "bg-[#7c2d12]/70 border-[#fb923c]/70 text-[#fed7aa]"
                          : "bg-[#141720] border-[#2d3446] text-[#64748b] hover:text-[#cbd5e1]"
                      }`}
                      title="カット直後に M00 押え停止を挿入 ON/OFF"
                    >
                      M00
                    </button>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveCut(idx, -1);
                      }}
                      disabled={idx === 0}
                      className="p-0.5 rounded text-[#8e95a2] hover:text-white hover:bg-[#2a3142] disabled:opacity-30"
                      title="上へ移動"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveCut(idx, 1);
                      }}
                      disabled={idx === cuts.length - 1}
                      className="p-0.5 rounded text-[#8e95a2] hover:text-white hover:bg-[#2a3142] disabled:opacity-30"
                      title="下へ移動"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateCut(idx);
                      }}
                      className="p-0.5 rounded text-[#8e95a2] hover:text-[#7dd3fc] hover:bg-[#2a3142]"
                      title="このカット線を複製 (+100mm)"
                    >
                      <CopyPlus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeCuts((prev) => prev.filter((c) => c.id !== cut.id));
                      }}
                      className="p-0.5 rounded text-[#8e95a2] hover:text-[#f87171] hover:bg-[#2a2228]"
                      title="削除"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* 数値入力グリッド：位置 / 開始 / 長さ / Z深さ / 分割数 */}
                <div
                  className="grid grid-cols-5 gap-1 font-mono text-[10.5px]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <label className="block space-y-0.5">
                    <span className="text-[9px] text-[#7c8594]">
                      {cut.axis === "X" ? "X位置" : "Y位置"}
                    </span>
                    <input
                      type="number"
                      step="any"
                      value={cut.position}
                      onChange={(e) =>
                        updateCut(cut.id, { position: parseFloat(e.target.value) || 0 })
                      }
                      className="w-full px-1 py-0.5 rounded bg-[#11151f] border border-[#2c3447] focus:border-[#facc15] focus:outline-none text-[#f8fafc] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <span className="text-[9px] text-[#7c8594]">
                      {cut.axis === "X" ? "Y開始" : "X開始"}
                    </span>
                    <input
                      type="number"
                      step="any"
                      value={cut.start}
                      onChange={(e) =>
                        updateCut(cut.id, { start: parseFloat(e.target.value) || 0 })
                      }
                      className="w-full px-1 py-0.5 rounded bg-[#11151f] border border-[#2c3447] focus:border-[#38bdf8] focus:outline-none text-[#cbd5e1] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <span className="text-[9px] text-[#7c8594]">切断長</span>
                    <input
                      type="number"
                      step="any"
                      value={cut.length}
                      onChange={(e) =>
                        updateCut(cut.id, { length: parseFloat(e.target.value) || 0 })
                      }
                      className="w-full px-1 py-0.5 rounded bg-[#11151f] border border-[#2c3447] focus:border-[#38bdf8] focus:outline-none text-[#cbd5e1] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <span className="text-[9px] text-[#7c8594]">深さZ</span>
                    <input
                      type="number"
                      step="any"
                      value={cut.zCut}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value) || 0;
                        updateCut(cut.id, { zCut: v <= 0 ? v : -Math.abs(v) });
                      }}
                      className="w-full px-1 py-0.5 rounded bg-[#11151f] border border-[#2c3447] focus:border-[#38bdf8] focus:outline-none text-[#fbbf24] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <span className="text-[9px] text-[#7c8594]">Z分割</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      step={1}
                      value={cut.zPasses}
                      onChange={(e) =>
                        updateCut(cut.id, {
                          zPasses: Math.max(1, Math.min(8, parseInt(e.target.value, 10) || 1)),
                        })
                      }
                      className="w-full px-1 py-0.5 rounded bg-[#11151f] border border-[#2c3447] focus:border-[#fde047] focus:outline-none text-[#fde047] tabular-nums text-center"
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
