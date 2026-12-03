import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  Download,
  FileText,
  FolderPlus,
  GripVertical,
  Play,
  Plus,
  Replace,
  Trash2,
  Upload,
} from "lucide-react";
import type { NcSnippet, ReplaceBatch, ReplaceRule } from "../../types/nc";
import type { EditorSelectionInfo } from "../NcEditor";

function reorderArray<T>(list: T[], fromIdx: number, toIdx: number): T[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= list.length ||
    toIdx >= list.length
  ) {
    return list;
  }
  const next = [...list];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

interface EditToolsPanelProps {
  /** 外部（右上ドロップダウン等）からのサブタブ指定 */
  requestedSubTab?: { tab: "replace" | "snippet"; seq: number } | null;
  replaceBatches: ReplaceBatch[];
  onUpdateReplaceBatches: (batches: ReplaceBatch[]) => void;
  onRunReplaceBatch: (batch: ReplaceBatch, selectionOnly: boolean) => void;
  onApplySingleRule: (rule: ReplaceRule, selectionOnly: boolean) => void;
  editorSelection?: EditorSelectionInfo;
  onExportReplaceBatches: () => void;
  onImportReplaceBatches: () => void;
  snippets: NcSnippet[];
  onUpdateSnippets: (snippets: NcSnippet[]) => void;
  onInsertSnippet: (snippet: NcSnippet) => void;
  onExportSnippets: () => void;
  onImportSnippets: () => void;
}

function validateRegex(pattern: string, useRegex: boolean): string | null {
  if (!useRegex || !pattern) return null;
  try {
    new RegExp(pattern, "g");
    return null;
  } catch (err) {
    return String(err);
  }
}

export const EditToolsPanel: React.FC<EditToolsPanelProps> = ({
  requestedSubTab,
  replaceBatches,
  onUpdateReplaceBatches,
  onRunReplaceBatch,
  onApplySingleRule,
  editorSelection,
  onExportReplaceBatches,
  onImportReplaceBatches,
  snippets,
  onUpdateSnippets,
  onInsertSnippet,
  onExportSnippets,
  onImportSnippets,
}) => {
  const [subTab, setSubTab] = useState<"replace" | "snippet">(
    () => requestedSubTab?.tab ?? "replace",
  );
  useEffect(() => {
    if (requestedSubTab) {
      setSubTab(requestedSubTab.tab);
    }
  }, [requestedSubTab]);
  const [replaceScope, setReplaceScope] = useState<"all" | "selection">("all");
  const selectionOnly = replaceScope === "selection";
  const hasSelection = (editorSelection?.selectedChars ?? 0) > 0;
  const [selectedBatchId, setSelectedBatchId] = useState<string>(
    () => replaceBatches[0]?.id ?? "",
  );
  const [showBatchEditor, setShowBatchEditor] = useState<boolean>(false);
  const [batchFilter, setBatchFilter] = useState("");
  const [newBatchName, setNewBatchName] = useState("");
  const [showNewBatchForm, setShowNewBatchForm] = useState(false);

  // ルール新規追加フォーム
  const [newRuleName, setNewRuleName] = useState("");
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleReplacement, setNewRuleReplacement] = useState("");
  const [newRuleRegex, setNewRuleRegex] = useState(true);
  const [newRuleIgnoreCase, setNewRuleIgnoreCase] = useState(false);

  // 定型文フィルタ＆新規追加フォーム
  const [snippetFilter, setSnippetFilter] = useState("");
  const [newSnipName, setNewSnipName] = useState("");
  const [newSnipCat, setNewSnipCat] = useState("共通");
  const [newSnipBody, setNewSnipBody] = useState("");

  // Pointer Events によるドラッグ並び替え状態（HTML5 draggable を使わず Tauri ファイルD&D誤爆を完全防止）
  type ReorderKind = "batch" | "rule" | "snippet";
  const [pointerDrag, setPointerDrag] = useState<{
    kind: ReorderKind;
    sourceId: string;
    overId: string | null;
  } | null>(null);
  const pointerDragRef = useRef<{
    kind: ReorderKind;
    sourceId: string;
    overId: string | null;
  } | null>(null);

  const isBatchFiltered = batchFilter.trim().length > 0;
  const isSnippetFiltered = snippetFilter.trim().length > 0;

  const activeBatch = useMemo(
    () => replaceBatches.find((b) => b.id === selectedBatchId) ?? replaceBatches[0] ?? null,
    [replaceBatches, selectedBatchId],
  );

  const filteredBatches = useMemo(() => {
    const q = batchFilter.trim().toLowerCase();
    if (!q) return replaceBatches;
    return replaceBatches.filter((b) => b.name.toLowerCase().includes(q));
  }, [replaceBatches, batchFilter]);

  const filteredSnippets = useMemo(() => {
    const q = snippetFilter.trim().toLowerCase();
    if (!q) return snippets;
    return snippets.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q),
    );
  }, [snippets, snippetFilter]);

  const updateActiveBatch = (updater: (batch: ReplaceBatch) => ReplaceBatch) => {
    if (!activeBatch) return;
    onUpdateReplaceBatches(
      replaceBatches.map((b) => (b.id === activeBatch.id ? updater(b) : b)),
    );
  };

  const handleCreateBatch = () => {
    const name = newBatchName.trim();
    if (!name) return;
    const id = `batch-${Date.now()}`;
    onUpdateReplaceBatches([...replaceBatches, { id, name, rules: [] }]);
    setSelectedBatchId(id);
    setShowBatchEditor(true);
    setNewBatchName("");
    setShowNewBatchForm(false);
  };

  const handleDeleteBatch = (id: string) => {
    const updated = replaceBatches.filter((b) => b.id !== id);
    onUpdateReplaceBatches(updated);
    if (selectedBatchId === id) {
      setSelectedBatchId(updated[0]?.id ?? "");
    }
  };

  const handleAddRule = () => {
    if (!activeBatch || !newRulePattern) return;
    const rule: ReplaceRule = {
      id: `rule-${Date.now()}`,
      name: newRuleName.trim() || `${newRulePattern} → ${newRuleReplacement || "(削除)"}`,
      pattern: newRulePattern,
      replacement: newRuleReplacement,
      useRegex: newRuleRegex,
      ignoreCase: newRuleIgnoreCase,
      multiline: true,
      enabled: true,
    };
    updateActiveBatch((b) => ({ ...b, rules: [...b.rules, rule] }));
    setNewRuleName("");
    setNewRulePattern("");
    setNewRuleReplacement("");
  };

  const handleUpdateRule = (ruleId: string, patch: Partial<ReplaceRule>) => {
    updateActiveBatch((b) => ({
      ...b,
      rules: b.rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
    }));
  };

  const handleDeleteRule = (ruleId: string) => {
    updateActiveBatch((b) => ({
      ...b,
      rules: b.rules.filter((r) => r.id !== ruleId),
    }));
  };

  const handleMoveBatch = (fromIdx: number, toIdx: number) => {
    const next = reorderArray(replaceBatches, fromIdx, toIdx);
    if (next !== replaceBatches) onUpdateReplaceBatches(next);
  };

  const handleMoveRule = (fromIdx: number, toIdx: number) => {
    updateActiveBatch((b) => ({
      ...b,
      rules: reorderArray(b.rules, fromIdx, toIdx),
    }));
  };

  const handleMoveSnippet = (fromIdx: number, toIdx: number) => {
    const next = reorderArray(snippets, fromIdx, toIdx);
    if (next !== snippets) onUpdateSnippets(next);
  };

  // Pointer Events ドラッグ並び替えの最新コールバック参照
  const commitReorderRef = useRef<(kind: ReorderKind, sourceId: string, overId: string) => void>(
    () => {},
  );
  commitReorderRef.current = (kind, sourceId, overId) => {
    if (sourceId === overId) return;
    if (kind === "batch") {
      const fromIdx = replaceBatches.findIndex((b) => b.id === sourceId);
      const toIdx = replaceBatches.findIndex((b) => b.id === overId);
      handleMoveBatch(fromIdx, toIdx);
    } else if (kind === "rule" && activeBatch) {
      const fromIdx = activeBatch.rules.findIndex((r) => r.id === sourceId);
      const toIdx = activeBatch.rules.findIndex((r) => r.id === overId);
      handleMoveRule(fromIdx, toIdx);
    } else if (kind === "snippet") {
      const fromIdx = snippets.findIndex((s) => s.id === sourceId);
      const toIdx = snippets.findIndex((s) => s.id === overId);
      handleMoveSnippet(fromIdx, toIdx);
    }
  };

  const startPointerReorder = (
    e: React.PointerEvent,
    kind: ReorderKind,
    sourceId: string,
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const initial = { kind, sourceId, overId: sourceId };
    pointerDragRef.current = initial;
    setPointerDrag(initial);
    document.body.style.cursor = "grabbing";
  };

  useEffect(() => {
    if (!pointerDrag) return;

    const findOverId = (kind: ReorderKind, clientY: number): string | null => {
      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>(`[data-reorder-kind="${kind}"]`),
      );
      if (nodes.length === 0) return null;
      let closestId: string | null = null;
      let minDist = Infinity;
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        const id = el.dataset.reorderId ?? null;
        if (!id) continue;
        if (clientY >= rect.top && clientY <= rect.bottom) {
          return id;
        }
        const mid = (rect.top + rect.bottom) * 0.5;
        const dist = Math.abs(clientY - mid);
        if (dist < minDist) {
          minDist = dist;
          closestId = id;
        }
      }
      return closestId;
    };

    const onPointerMove = (e: PointerEvent) => {
      const cur = pointerDragRef.current;
      if (!cur) return;
      const nextOverId = findOverId(cur.kind, e.clientY);
      if (nextOverId && nextOverId !== cur.overId) {
        const updated = { ...cur, overId: nextOverId };
        pointerDragRef.current = updated;
        setPointerDrag(updated);
      }
    };

    const finishDrag = (commit: boolean) => {
      const cur = pointerDragRef.current;
      pointerDragRef.current = null;
      setPointerDrag(null);
      document.body.style.cursor = "";
      if (commit && cur && cur.overId && cur.overId !== cur.sourceId) {
        commitReorderRef.current(cur.kind, cur.sourceId, cur.overId);
      }
    };

    const onPointerUp = () => finishDrag(true);
    const onPointerCancel = () => finishDrag(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") finishDrag(false);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.cursor = "";
    };
  }, [pointerDrag !== null]);

  const handleAddSnippet = () => {
    if (!newSnipName.trim() || !newSnipBody.trim()) return;
    const snip: NcSnippet = {
      id: `snip-${Date.now()}`,
      name: newSnipName.trim(),
      category: newSnipCat.trim() || "共通",
      body: newSnipBody,
    };
    onUpdateSnippets([...snippets, snip]);
    setNewSnipName("");
    setNewSnipBody("");
  };

  const handleDeleteSnippet = (id: string) => {
    onUpdateSnippets(snippets.filter((s) => s.id !== id));
  };

  return (
    <div className="space-y-3">
      {/* 2連サブタブ：正規表現置換 / 定型文 */}
      <div className="grid grid-cols-2 bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-0.5 text-[11px]">
        <button
          onClick={() => setSubTab("replace")}
          className={`py-1 rounded font-semibold flex items-center justify-center gap-1 transition-colors ${
            subTab === "replace"
              ? "bg-[#0078d4] text-white shadow-sm"
              : "text-[#8e95a2] hover:text-white"
          }`}
        >
          <Replace className="w-3 h-3" />
          置換 ({replaceBatches.length})
        </button>
        <button
          onClick={() => setSubTab("snippet")}
          className={`py-1 rounded font-semibold flex items-center justify-center gap-1 transition-colors ${
            subTab === "snippet"
              ? "bg-[#0078d4] text-white shadow-sm"
              : "text-[#8e95a2] hover:text-white"
          }`}
        >
          <FileText className="w-3 h-3" />
          定型文 ({snippets.length})
        </button>
      </div>

      {/* タブ1：バッチ一発実行 ＆ 正規表現置換ルール */}
      {subTab === "replace" && (
        <div className="space-y-2.5">
          {/* 入出力・新規セットバー */}
          <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-2 space-y-1.5">
            <div className="grid grid-cols-3 gap-1 text-[10.5px]">
              <button
                onClick={onImportReplaceBatches}
                className="px-1.5 py-1 rounded bg-[#252526] hover:bg-[#2f2f32] border border-[#3c3c3c] text-[#d4d4d4] hover:text-white flex items-center justify-center gap-1"
                title="JSON または MIFES REPBATCH (.ini/.txt) をそのまま読み込み"
              >
                <Upload className="w-3 h-3 text-[#38bdf8] shrink-0" /> 読込
              </button>
              <button
                onClick={onExportReplaceBatches}
                className="px-1.5 py-1 rounded bg-[#252526] hover:bg-[#2f2f32] border border-[#3c3c3c] text-[#d4d4d4] hover:text-white flex items-center justify-center gap-1"
                title="すべての置換セットをJSONへ書き出し"
              >
                <Download className="w-3 h-3 text-[#4ade80] shrink-0" /> 書出
              </button>
              <button
                onClick={() => setShowNewBatchForm((v) => !v)}
                className="px-1.5 py-1 rounded bg-[#252526] hover:bg-[#2f2f32] border border-[#3c3c3c] text-[#9cdcfe] hover:text-white flex items-center justify-center gap-1"
                title="新しい置換セットを作成"
              >
                <FolderPlus className="w-3 h-3 shrink-0" /> 新規
              </button>
            </div>

            {showNewBatchForm && (
              <div className="flex items-center gap-1 pt-1 border-t border-[#2c2c2e]">
                <input
                  type="text"
                  placeholder="新セット名 (例: 1.2号→3.4号)"
                  value={newBatchName}
                  onChange={(e) => setNewBatchName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateBatch();
                  }}
                  autoFocus
                  className="flex-1 min-w-0 bg-[#252526] border border-[#0078d4] rounded px-2 py-1 text-[11px] text-white focus:outline-none"
                />
                <button
                  onClick={handleCreateBatch}
                  disabled={!newBatchName.trim()}
                  className="px-2 py-1 rounded bg-[#0078d4] hover:bg-[#1a8ad4] disabled:opacity-40 text-white text-[11px]"
                >
                  作成
                </button>
              </div>
            )}

            {replaceBatches.length > 4 && (
              <input
                type="text"
                placeholder="置換セットを検索..."
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-white focus:outline-none focus:border-[#0078d4]"
              />
            )}

            {/* 置換範囲切替（ファイル全体 / エディタ選択範囲のみ） */}
            <div className="pt-1.5 border-t border-[#2c2c2e] space-y-1">
              <div className="grid grid-cols-2 gap-1 bg-[#141416] border border-[#2c2c2e] rounded p-0.5 text-[10.5px]">
                <button
                  onClick={() => setReplaceScope("all")}
                  className={`py-0.5 rounded font-medium transition-colors ${
                    !selectionOnly
                      ? "bg-[#2b3a4a] text-[#e0f2fe] border border-[#38bdf8]/40"
                      : "text-[#8e95a2] hover:text-white border border-transparent"
                  }`}
                >
                  ファイル全体
                </button>
                <button
                  onClick={() => setReplaceScope("selection")}
                  className={`py-0.5 rounded font-medium transition-colors ${
                    selectionOnly
                      ? "bg-[#0e4429] text-[#bbf7d0] border border-[#4ade80]/45"
                      : "text-[#8e95a2] hover:text-white border border-transparent"
                  }`}
                >
                  選択範囲のみ
                </button>
              </div>
              {selectionOnly && (
                <div
                  className={`text-[10px] px-1.5 py-0.5 rounded font-mono flex items-center justify-between ${
                    hasSelection
                      ? "bg-[#0e4429]/45 text-[#86efac] border border-[#4ade80]/30"
                      : "bg-[#422006]/45 text-[#fcd34d] border border-[#f59e0b]/30"
                  }`}
                >
                  {hasSelection && editorSelection ? (
                    <>
                      <span>
                        L{editorSelection.lineNumber}
                        {editorSelection.endLineNumber !== editorSelection.lineNumber
                          ? `〜L${editorSelection.endLineNumber}`
                          : ""}
                      </span>
                      <span>{editorSelection.selectedChars}文字 選択中</span>
                    </>
                  ) : (
                    <span>エディタで対象範囲を選択してください</span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ワンクリック一発実行バッチ一覧（ドラッグ＆上下ボタンで並び替え可） */}
          <div className="space-y-1 max-h-60 overflow-y-auto pr-0.5">
            {filteredBatches.map((batch, idx) => {
              const isSelected = activeBatch?.id === batch.id;
              const activeCount = batch.rules.filter((r) => r.enabled && r.pattern).length;
              const canReorder = !isBatchFiltered && replaceBatches.length > 1;
              const isDraggingThis =
                pointerDrag?.kind === "batch" && pointerDrag.sourceId === batch.id;
              const isDragOver =
                pointerDrag?.kind === "batch" &&
                pointerDrag.overId === batch.id &&
                pointerDrag.sourceId !== batch.id;
              return (
                <div
                  key={batch.id}
                  data-reorder-kind={canReorder ? "batch" : undefined}
                  data-reorder-id={canReorder ? batch.id : undefined}
                  className={`flex items-center justify-between gap-1 px-1.5 py-1.5 rounded-md border transition-colors ${
                    isDragOver
                      ? "bg-[#0c4a6e]/45 border-[#38bdf8] ring-1 ring-[#38bdf8]/60"
                      : isSelected
                        ? "bg-[#222832] border-[#0078d4]/75"
                        : "bg-[#1e1e1e] border-[#2c2c2e] hover:border-[#424246]"
                  } ${isDraggingThis ? "opacity-50" : ""}`}
                >
                  {canReorder && (
                    <button
                      type="button"
                      onPointerDown={(e) => startPointerReorder(e, "batch", batch.id)}
                      className="p-0.5 text-[#64748b] hover:text-[#cbd5e1] cursor-grab active:cursor-grabbing shrink-0 touch-none"
                      title="上下にドラッグして置換セットの表示順を並び替え"
                    >
                      <GripVertical className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setSelectedBatchId(batch.id);
                      setShowBatchEditor(true);
                    }}
                    className="min-w-0 flex-1 text-left flex items-center gap-1.5"
                    title={`${batch.name}（クリックして中身ルールを編集）`}
                  >
                    <span className="text-[11px] font-medium text-[#e2e8f0] truncate">
                      {batch.name}
                    </span>
                    <span className="px-1 py-0 rounded bg-[#252526] text-[9.5px] font-mono text-[#94a3b8] shrink-0">
                      {activeCount}
                    </span>
                  </button>
                  {canReorder && (
                    <div className="flex items-center shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveBatch(idx, idx - 1)}
                        className="p-0.5 rounded text-[#788296] hover:text-white hover:bg-[#2d2d30] disabled:opacity-25 disabled:hover:bg-transparent"
                        title="上へ移動"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === filteredBatches.length - 1}
                        onClick={() => handleMoveBatch(idx, idx + 1)}
                        className="p-0.5 rounded text-[#788296] hover:text-white hover:bg-[#2d2d30] disabled:opacity-25 disabled:hover:bg-transparent"
                        title="下へ移動"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => onRunReplaceBatch(batch, selectionOnly)}
                    disabled={activeCount === 0}
                    className={`px-2 py-0.5 rounded disabled:opacity-40 text-white text-[10.5px] font-semibold flex items-center gap-1 shrink-0 transition-colors ${
                      selectionOnly
                        ? "bg-[#15803d] hover:bg-[#16a34a]"
                        : "bg-[#0078d4] hover:bg-[#1a8ad4]"
                    }`}
                    title={`「${batch.name}」の ${activeCount}件のルールを${selectionOnly ? "選択範囲のみに" : "ファイル全体へ"}一発適用 (Ctrl+Zで戻せます)`}
                  >
                    <Play className="w-2.5 h-2.5" /> {selectionOnly ? "範囲実行" : "実行"}
                  </button>
                </div>
              );
            })}
          </div>

          {/* 選択中バッチの詳細ルール編集アコーディオン */}
          {activeBatch && (
            <div className="pt-2 border-t border-[#2b2b2b] space-y-2">
              <div className="flex items-center justify-between gap-1">
                <button
                  onClick={() => setShowBatchEditor((v) => !v)}
                  className="flex items-center gap-1 text-[10.5px] font-semibold text-[#9cdcfe] uppercase tracking-wider min-w-0"
                >
                  {showBatchEditor ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">編集: {activeBatch.name}</span>
                </button>
                <button
                  onClick={() => handleDeleteBatch(activeBatch.id)}
                  className="text-[#8e95a2] hover:text-[#f87171] shrink-0"
                  title="この置換セットを削除"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {showBatchEditor && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={activeBatch.name}
                    onChange={(e) =>
                      updateActiveBatch((b) => ({ ...b, name: e.target.value }))
                    }
                    className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-white"
                    placeholder="セット名"
                  />

                  <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                    {activeBatch.rules.map((rule, idx) => {
                      const regexErr = validateRegex(rule.pattern, rule.useRegex);
                      const canReorderRule = activeBatch.rules.length > 1;
                      const isDraggingRule =
                        pointerDrag?.kind === "rule" && pointerDrag.sourceId === rule.id;
                      const isRuleDragOver =
                        pointerDrag?.kind === "rule" &&
                        pointerDrag.overId === rule.id &&
                        pointerDrag.sourceId !== rule.id;
                      return (
                        <div
                          key={rule.id}
                          data-reorder-kind={canReorderRule ? "rule" : undefined}
                          data-reorder-id={canReorderRule ? rule.id : undefined}
                          className={`p-2 rounded-md border space-y-1.5 transition-colors ${
                            isRuleDragOver
                              ? "bg-[#0c4a6e]/45 border-[#38bdf8] ring-1 ring-[#38bdf8]/60"
                              : regexErr
                                ? "bg-[#3a1616]/50 border-[#ef4444]"
                                : rule.enabled
                                  ? "bg-[#1e1e1e] border-[#2f2f32]"
                                  : "bg-[#19191b] border-[#242426] opacity-60"
                          } ${isDraggingRule ? "opacity-50" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1 min-w-0 flex-1">
                              {canReorderRule && (
                                <button
                                  type="button"
                                  onPointerDown={(e) => startPointerReorder(e, "rule", rule.id)}
                                  className="p-0.5 text-[#64748b] hover:text-[#cbd5e1] cursor-grab active:cursor-grabbing shrink-0 touch-none"
                                  title="上下にドラッグしてルール実行順を並び替え"
                                >
                                  <GripVertical className="w-3 h-3" />
                                </button>
                              )}
                              <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={rule.enabled}
                                  onChange={(e) =>
                                    handleUpdateRule(rule.id, { enabled: e.target.checked })
                                  }
                                  className="accent-[#0078d4]"
                                />
                                <span className="text-[10px] font-mono text-[#787878] shrink-0">
                                  #{idx + 1}
                                </span>
                                <span className="text-[10.5px] font-medium text-[#e2e8f0] truncate">
                                  {rule.name}
                                </span>
                              </label>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {canReorderRule && (
                                <>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveRule(idx, idx - 1)}
                                    className="p-0.5 rounded text-[#788296] hover:text-white hover:bg-[#2d2d30] disabled:opacity-25 disabled:hover:bg-transparent"
                                    title="実行順を1つ上へ"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === activeBatch.rules.length - 1}
                                    onClick={() => handleMoveRule(idx, idx + 1)}
                                    className="p-0.5 rounded text-[#788296] hover:text-white hover:bg-[#2d2d30] disabled:opacity-25 disabled:hover:bg-transparent"
                                    title="実行順を1つ下へ"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => onApplySingleRule(rule, selectionOnly)}
                                disabled={!rule.pattern || Boolean(regexErr)}
                                className={`ml-0.5 px-1.5 py-0 rounded disabled:opacity-40 text-white text-[9.5px] ${
                                  selectionOnly
                                    ? "bg-[#166534] hover:bg-[#16a34a]"
                                    : "bg-[#094771] hover:bg-[#0078d4]"
                                }`}
                                title={`この1行ルールだけ${selectionOnly ? "選択範囲のみへ" : "全体へ"}単独適用`}
                              >
                                単発
                              </button>
                              <button
                                onClick={() => handleDeleteRule(rule.id)}
                                className="p-0.5 text-[#8e95a2] hover:text-[#f87171]"
                                title="削除"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1 font-mono text-[10px]">
                            <input
                              type="text"
                              value={rule.pattern}
                              onChange={(e) =>
                                handleUpdateRule(rule.id, { pattern: e.target.value })
                              }
                              placeholder="検索パターン (\nで改行)"
                              className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-[#fca5a5]"
                            />
                            <input
                              type="text"
                              value={rule.replacement}
                              onChange={(e) =>
                                handleUpdateRule(rule.id, { replacement: e.target.value })
                              }
                              placeholder="置換後 ($1..$9, \n可 / 空欄で削除)"
                              className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-1.5 py-0.5 text-[#86efac]"
                            />
                          </div>

                          <div className="flex items-center gap-1.5 text-[9.5px]">
                            <button
                              onClick={() =>
                                handleUpdateRule(rule.id, { useRegex: !rule.useRegex })
                              }
                              className={`px-1.5 py-0 rounded font-mono border ${
                                rule.useRegex
                                  ? "bg-[#094771] border-[#0078d4] text-[#7dd3fc]"
                                  : "bg-[#252526] border-[#3c3c3c] text-[#787878]"
                              }`}
                            >
                              .* 正規表現
                            </button>
                            <button
                              onClick={() =>
                                handleUpdateRule(rule.id, { ignoreCase: !rule.ignoreCase })
                              }
                              className={`px-1.5 py-0 rounded font-mono border ${
                                rule.ignoreCase
                                  ? "bg-[#094771] border-[#0078d4] text-[#7dd3fc]"
                                  : "bg-[#252526] border-[#3c3c3c] text-[#787878]"
                              }`}
                            >
                              Aa 大小無視
                            </button>
                          </div>

                          {regexErr && (
                            <div className="text-[10px] text-[#fca5a5] flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span className="truncate">{regexErr}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* ルール追加フォーム */}
                  <div className="pt-2 border-t border-[#2b2b2b] space-y-1.5">
                    <div className="text-[10px] text-[#9cdcfe] font-semibold">
                      このセットへルールを追加
                    </div>
                    <input
                      type="text"
                      placeholder="ルール名 (任意)"
                      value={newRuleName}
                      onChange={(e) => setNewRuleName(e.target.value)}
                      className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-white"
                    />
                    <input
                      type="text"
                      placeholder="検索パターン (\nで改行、正規表現可)"
                      value={newRulePattern}
                      onChange={(e) => setNewRulePattern(e.target.value)}
                      className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 font-mono text-[11px] text-white"
                    />
                    <input
                      type="text"
                      placeholder="置換後 ($1..$9, \n可)"
                      value={newRuleReplacement}
                      onChange={(e) => setNewRuleReplacement(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleAddRule();
                      }}
                      className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 font-mono text-[11px] text-white"
                    />
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newRuleRegex}
                            onChange={(e) => setNewRuleRegex(e.target.checked)}
                            className="accent-[#0078d4]"
                          />
                          <span>正規表現</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newRuleIgnoreCase}
                            onChange={(e) => setNewRuleIgnoreCase(e.target.checked)}
                            className="accent-[#0078d4]"
                          />
                          <span>大小無視</span>
                        </label>
                      </div>
                      <button
                        onClick={handleAddRule}
                        disabled={!newRulePattern}
                        className="px-2 py-1 rounded bg-[#0078d4] hover:bg-[#1a8ad4] disabled:opacity-40 text-white flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> 追加
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* タブ2：定型文（スニペット）入力 */}
      {subTab === "snippet" && (
        <div className="space-y-2.5">
          <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-2 space-y-1.5">
            <input
              type="text"
              placeholder="定型文を検索..."
              value={snippetFilter}
              onChange={(e) => setSnippetFilter(e.target.value)}
              className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-white focus:outline-none focus:border-[#0078d4]"
            />
            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <button
                onClick={onImportSnippets}
                className="px-2 py-1 rounded bg-[#252526] hover:bg-[#2f2f32] border border-[#3c3c3c] text-[#d4d4d4] hover:text-white flex items-center justify-center gap-1"
              >
                <Upload className="w-3 h-3 text-[#38bdf8]" /> 読込 (JSON)
              </button>
              <button
                onClick={onExportSnippets}
                className="px-2 py-1 rounded bg-[#252526] hover:bg-[#2f2f32] border border-[#3c3c3c] text-[#d4d4d4] hover:text-white flex items-center justify-center gap-1"
              >
                <Download className="w-3 h-3 text-[#4ade80]" /> 書き出し
              </button>
            </div>
          </div>

          {/* 定型文一覧（ドラッグ＆上下ボタンで並び替え可） */}
          <div className="space-y-1.5">
            {filteredSnippets.map((snip, idx) => {
              const canReorderSnip = !isSnippetFiltered && snippets.length > 1;
              const isDraggingSnip =
                pointerDrag?.kind === "snippet" && pointerDrag.sourceId === snip.id;
              const isSnipDragOver =
                pointerDrag?.kind === "snippet" &&
                pointerDrag.overId === snip.id &&
                pointerDrag.sourceId !== snip.id;
              return (
                <div
                  key={snip.id}
                  data-reorder-kind={canReorderSnip ? "snippet" : undefined}
                  data-reorder-id={canReorderSnip ? snip.id : undefined}
                  className={`p-2 rounded-md border space-y-1.5 transition-colors ${
                    isSnipDragOver
                      ? "bg-[#0c4a6e]/45 border-[#38bdf8] ring-1 ring-[#38bdf8]/60"
                      : "bg-[#1e1e1e] border-[#2f2f32] hover:border-[#424246]"
                  } ${isDraggingSnip ? "opacity-50" : ""}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="min-w-0 flex items-center gap-1 flex-1">
                      {canReorderSnip && (
                        <button
                          type="button"
                          onPointerDown={(e) => startPointerReorder(e, "snippet", snip.id)}
                          className="p-0.5 text-[#64748b] hover:text-[#cbd5e1] cursor-grab active:cursor-grabbing shrink-0 touch-none"
                          title="上下にドラッグして定型文の表示順を並び替え"
                        >
                          <GripVertical className="w-3 h-3" />
                        </button>
                      )}
                      <span className="px-1.5 py-0 rounded bg-[#252526] text-[9.5px] text-[#9cdcfe] shrink-0">
                        {snip.category}
                      </span>
                      <span className="text-[11px] font-medium text-[#e2e8f0] truncate">
                        {snip.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {canReorderSnip && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveSnippet(idx, idx - 1)}
                            className="p-0.5 rounded text-[#788296] hover:text-white hover:bg-[#2d2d30] disabled:opacity-25 disabled:hover:bg-transparent"
                            title="上へ移動"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === filteredSnippets.length - 1}
                            onClick={() => handleMoveSnippet(idx, idx + 1)}
                            className="p-0.5 rounded text-[#788296] hover:text-white hover:bg-[#2d2d30] disabled:opacity-25 disabled:hover:bg-transparent"
                            title="下へ移動"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => onInsertSnippet(snip)}
                        className="ml-0.5 px-2 py-0.5 rounded bg-[#0078d4] hover:bg-[#1a8ad4] text-white text-[10.5px] flex items-center gap-0.5"
                        title="エディタの現在カーソル位置に挿入 (Ctrl+Zで戻せます)"
                      >
                        <CornerDownRight className="w-3 h-3" /> 挿入
                      </button>
                      <button
                        onClick={() => handleDeleteSnippet(snip.id)}
                        className="p-0.5 text-[#8e95a2] hover:text-[#f87171]"
                        title="削除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <pre className="bg-[#181818] border border-[#2a2a2d] rounded px-2 py-1 font-mono text-[10px] text-[#9cdcfe] whitespace-pre-wrap break-all max-h-20 overflow-y-auto">
                    {snip.body}
                  </pre>
                </div>
              );
            })}
          </div>

          {/* 新規定型文追加 */}
          <div className="pt-2 border-t border-[#2b2b2b] space-y-1.5">
            <div className="text-[10.5px] text-[#9cdcfe] font-semibold uppercase tracking-wider">
              定型文を追加
            </div>
            <div className="grid grid-cols-[1fr_76px] gap-1.5">
              <input
                type="text"
                placeholder="タイトル (例: G83 深穴ドリル)"
                value={newSnipName}
                onChange={(e) => setNewSnipName(e.target.value)}
                className="bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-white"
              />
              <input
                type="text"
                placeholder="分類"
                value={newSnipCat}
                onChange={(e) => setNewSnipCat(e.target.value)}
                className="bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-white"
              />
            </div>
            <textarea
              rows={3}
              placeholder="挿入するNCコードを入力..."
              value={newSnipBody}
              onChange={(e) => setNewSnipBody(e.target.value)}
              className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 font-mono text-[11px] text-white resize-y"
            />
            <button
              onClick={handleAddSnippet}
              disabled={!newSnipName.trim() || !newSnipBody.trim()}
              className="w-full py-1 rounded bg-[#0078d4] hover:bg-[#1a8ad4] disabled:opacity-40 text-white text-[11px] flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 定型文を登録
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
