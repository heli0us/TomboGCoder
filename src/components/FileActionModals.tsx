import React, { useState } from "react";
import {
  AlertTriangle,
  CornerDownRight,
  FileCode2,
  FilePlus2,
  FolderOpen,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { FileReadResult } from "../types/nc";
import type { EditorSelectionInfo } from "./NcEditor";

interface UnsavedChangesModalProps {
  fileName: string;
  actionLabel: string;
  onSaveAndContinue: () => void;
  onDiscardAndContinue: () => void;
  onCancel: () => void;
}

/** 未保存変更があるときの3択確認モーダル（アプリ全体のモダン統一デザイン） */
export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  fileName,
  actionLabel,
  onSaveAndContinue,
  onDiscardAndContinue,
  onCancel,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-[480px] bg-[#151820] border border-[#f59e0b]/55 rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden text-xs select-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#78350f]/55 border border-[#f59e0b]/45 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4 text-[#fbbf24]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-[#f1f5f9] leading-tight">
                未保存の変更があります
              </h2>
              <p className="text-[10.5px] text-[#8b95a7] truncate">
                続行前に変更内容を保存するか選択してください
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-[#8e95a2] hover:text-white hover:bg-[#2a3040] transition-colors shrink-0"
            title="キャンセル (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-2.5 text-[12.5px] text-[#cbd5e1] leading-relaxed">
          <p>
            <span className="font-mono text-[#f1f5f9] font-semibold">{fileName}</span>{" "}
            に保存されていない変更があります。
          </p>
          <p className="text-[#94a3b8] text-[11.5px]">
            「{actionLabel}」を実行する前に変更を保存しますか？
          </p>
        </div>

        <div className="px-5 py-3.5 bg-[#191c26] border-t border-[#252a37] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="min-w-[96px] px-4 py-2 rounded-xl bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[12.5px] font-medium text-[#d4d4d4] transition-colors"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={onDiscardAndContinue}
            className="min-w-[120px] px-4 py-2 rounded-xl bg-[#5a1d1d] hover:bg-[#7f1d1d] text-[12.5px] font-medium text-[#fecaca] border border-[#be1100]/70 flex items-center justify-center gap-1.5 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            保存せず破棄
          </button>
          <button
            type="button"
            onClick={onSaveAndContinue}
            autoFocus
            className="min-w-[128px] px-5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] text-[12.5px] text-white font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-colors"
          >
            <Save className="w-4 h-4" />
            保存して続行
          </button>
        </div>
      </div>
    </div>
  );
};

interface DropActionModalProps {
  droppedFile: FileReadResult;
  selectionInfo: EditorSelectionInfo;
  editorOpen: boolean;
  enableTabMode?: boolean;
  onOpenAsNew: () => void;
  onInsertAtSelection: (stripPercent: boolean) => void;
  onAppendToEnd: (stripPercent: boolean) => void;
  onCancel: () => void;
}

/** ドラッグ＆ドロップされたファイルの読み込み方法選択モーダル（他モーダルとサイズ・デザイン統一） */
export const DropActionModal: React.FC<DropActionModalProps> = ({
  droppedFile,
  selectionInfo,
  editorOpen,
  enableTabMode = true,
  onOpenAsNew,
  onInsertAtSelection,
  onAppendToEnd,
  onCancel,
}) => {
  const [stripPercent, setStripPercent] = useState(true);

  const lines = droppedFile.content.replace(/\r\n/g, "\n").split("\n");
  const previewLines = lines.slice(0, 8).join("\n");
  const hasSelection = selectionInfo.selectedChars > 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-[640px] bg-[#151820] border border-[#2f3545] rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden text-xs select-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 統一ヘッダー */}
        <div className="px-5 py-3.5 border-b border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0c4a6e]/70 border border-[#38bdf8]/40 flex items-center justify-center shrink-0">
              <FileCode2 className="w-4 h-4 text-[#38bdf8]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[14px] font-semibold text-[#f1f5f9] leading-tight truncate">
                  {droppedFile.fileName}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-[#14171f] border border-[#2c3242] text-[10.5px] font-mono text-[#7dd3fc] shrink-0">
                  {lines.length.toLocaleString()}行 / {droppedFile.encoding}
                </span>
              </div>
              <p className="text-[10.5px] text-[#8b95a7] mt-0.5">
                ドロップされた NC ファイルの読み込み方法を選択してください
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-[#8e95a2] hover:text-white hover:bg-[#2a3040] transition-colors shrink-0"
            title="キャンセル (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* 先頭コードプレビュー */}
          <div className="bg-[#13161d] border border-[#2a2f3d] rounded-xl p-3 font-mono text-[11.5px] text-[#9cdcfe] overflow-x-auto max-h-36 whitespace-pre leading-relaxed">
            {previewLines}
            {lines.length > 8 && (
              <div className="text-[#6e7681] mt-1">
                ... 他 {(lines.length - 8).toLocaleString()} 行
              </div>
            )}
          </div>

          {/* 2大アクションカード */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onOpenAsNew}
              autoFocus
              className="text-left p-4 rounded-xl bg-[#1d2029]/85 hover:bg-[#0c4a6e]/45 border border-[#2f3545] hover:border-[#38bdf8] transition-all space-y-2 group"
            >
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#78350f]/45 border border-[#fbbf24]/35 flex items-center justify-center shrink-0">
                  <FolderOpen className="w-4 h-4 text-[#fbbf24]" />
                </div>
                <span className="font-semibold text-[13px] text-[#f1f5f9] group-hover:text-white">
                  {enableTabMode ? "新しいタブで開く" : "このファイルを開く"}
                </span>
              </div>
              <p className="text-[11.5px] text-[#94a3b8] leading-relaxed">
                {enableTabMode
                  ? "現在のタブは残したまま、ドロップした NC ファイルを新しいタブで開きます。"
                  : "現在開いている NC ファイルを閉じて、ドロップした NC ファイルを開きます。"}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onInsertAtSelection(stripPercent)}
              className="text-left p-4 rounded-xl bg-[#1d2029]/85 hover:bg-[#0c4a6e]/45 border border-[#2f3545] hover:border-[#38bdf8] transition-all space-y-2 group"
            >
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#0c4a6e]/55 border border-[#38bdf8]/40 flex items-center justify-center shrink-0">
                  <CornerDownRight className="w-4 h-4 text-[#38bdf8]" />
                </div>
                <span className="font-semibold text-[13px] text-[#f1f5f9] group-hover:text-white">
                  選択箇所にコード挿入
                </span>
              </div>
              <p className="text-[11.5px] text-[#94a3b8] leading-relaxed">
                {!editorOpen
                  ? "エディタを開いて現在のカーソル位置へ挿入します（Ctrl+Z で戻せます）。"
                  : hasSelection
                    ? `L${selectionInfo.lineNumber}〜L${selectionInfo.endLineNumber} の選択範囲 (${selectionInfo.selectedChars}文字) を置換して挿入します。`
                    : `L${selectionInfo.lineNumber} 行目のカーソル位置に差し込みます（Ctrl+Z で戻せます）。`}
              </p>
            </button>
          </div>

          {/* 末尾追記 + 挿入オプション */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#252a37]">
            <label className="flex items-center gap-2 cursor-pointer text-[11.5px] text-[#cbd5e1]">
              <input
                type="checkbox"
                checked={stripPercent}
                onChange={(e) => setStripPercent(e.target.checked)}
                className="accent-[#0284c7]"
              />
              <span>挿入・追記時に先頭 / 末尾の &quot;%&quot; 行を除く</span>
            </label>

            <button
              type="button"
              onClick={() => onAppendToEnd(stripPercent)}
              className="px-4 py-2 rounded-xl bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[#e2e8f0] hover:text-white flex items-center gap-1.5 text-[12px] font-medium transition-colors"
              title="現在のプログラムの末尾にサブプログラム等として連結する"
            >
              <FilePlus2 className="w-4 h-4 text-[#4ade80]" />
              末尾に追記
            </button>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-[#191c26] border-t border-[#252a37] flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="min-w-[104px] px-5 py-2 rounded-xl bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[12.5px] font-medium text-[#d4d4d4] transition-colors"
          >
            キャンセル
          </button>
        </div>
      </div>
    </div>
  );
};

/** 複数タブが開いている状態でウィンドウを閉じる際の確認モーダル */
interface ConfirmMultiTabCloseModalProps {
  tabCount: number;
  dirtyCount: number;
  onConfirmClose: (disableWarning: boolean) => void;
  onCancel: () => void;
}

export const ConfirmMultiTabCloseModal: React.FC<ConfirmMultiTabCloseModalProps> = ({
  tabCount,
  dirtyCount,
  onConfirmClose,
  onCancel,
}) => {
  const [dontAskAgain, setDontAskAgain] = useState(false);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-[480px] bg-[#151820] border border-[#38bdf8]/55 rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden text-xs select-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#78350f]/55 border border-[#f59e0b]/45 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4 text-[#fbbf24]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-[#f1f5f9] leading-tight">
                {tabCount} 個のタブが開いています
              </h2>
              <p className="text-[10.5px] text-[#8b95a7]">
                すべてのタブを閉じてアプリを終了しますか？
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-[#8e95a2] hover:text-white hover:bg-[#2a3040] transition-colors shrink-0"
            title="キャンセル (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-[12.5px] text-[#cbd5e1] leading-relaxed">
          <p>
            現在 <span className="font-mono font-semibold text-[#f1f5f9]">{tabCount} 件</span>{" "}
            の NC タブが開いています。すべて閉じて TomboGCoder を終了してもよろしいですか？
          </p>
          {dirtyCount > 0 && (
            <p className="text-[11.5px] text-[#fde68a] bg-[#78350f]/35 border border-[#f59e0b]/40 rounded-lg px-3 py-2">
              うち {dirtyCount} 件のタブに未保存の変更があります（続行すると順に保存確認が表示されます）。
            </p>
          )}
          <label className="flex items-center gap-2 pt-1 cursor-pointer text-[11.5px] text-[#94a3b8] select-none">
            <input
              type="checkbox"
              checked={dontAskAgain}
              onChange={(e) => setDontAskAgain(e.target.checked)}
              className="accent-[#0284c7]"
            />
            <span>次回から複数タブ終了時の警告を表示しない（環境設定でいつでも変更可）</span>
          </label>
        </div>

        <div className="px-5 py-3.5 bg-[#191c26] border-t border-[#252a37] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="min-w-[96px] px-4 py-2 rounded-xl bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[12.5px] font-medium text-[#d4d4d4] transition-colors"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => onConfirmClose(dontAskAgain)}
            autoFocus
            className="min-w-[140px] px-5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] text-[12.5px] text-white font-semibold shadow-sm transition-colors"
          >
            すべて閉じて終了
          </button>
        </div>
      </div>
    </div>
  );
};

/** ファイルをウィンドウへドラッグ中の視覚オーバーレイ */
export const DragHoverOverlay: React.FC = () => (
  <div className="fixed inset-0 z-40 pointer-events-none bg-[#0078d4]/15 backdrop-blur-[2px] flex items-center justify-center p-8">
    <div className="border-2 border-dashed border-[#38bdf8] bg-[#151820]/94 rounded-2xl px-10 py-8 shadow-2xl text-center space-y-2.5 max-w-lg">
      <Upload className="w-10 h-10 text-[#38bdf8] mx-auto" />
      <div className="text-[15px] font-semibold text-[#f1f5f9]">
        ここにドロップして NC ファイル / マシン設定を読み込む
      </div>
      <div className="text-[12px] text-[#94a3b8]">
        NC ファイルは「新しく開く」または「選択箇所にコード挿入」を選べます
      </div>
    </div>
  </div>
);
