import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  CopyPlus,
  FileCode2,
  FileDiff,
  FolderOpen,
  FolderSearch,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SaveAll,
  X,
} from "lucide-react";

export interface DocumentTabItem {
  id: string;
  fileName: string;
  filePath: string | null;
  encoding: string;
  isDirty: boolean;
}

interface DocumentTabBarProps {
  tabs: DocumentTabItem[];
  activeTabId: string | null;
  isMac?: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
  onCloseTabsToRight: (tabId: string) => void;
  onCloseSavedTabs: () => void;
  onCloseAllTabs: () => void;
  onSaveTab: (tabId: string) => void;
  onSaveTabAs: (tabId: string) => void;
  onReloadTabFromDisk: (tabId: string) => void;
  onRevertTabChanges: (tabId: string) => void;
  onDuplicateTab: (tabId: string) => void;
  onCopyTabFileName: (tabId: string) => void;
  onCopyTabFilePath: (tabId: string) => void;
  onRevealTabInFolder: (tabId: string) => void;
  onCompareTabDiff?: (tabId: string) => void;
  onNewTab: () => void;
  onOpenFile: () => void;
  onReorderTabs?: (fromIndex: number, toIndex: number) => void;
}

interface ContextMenuState {
  kind: "tab" | "empty";
  tabId: string | null;
  x: number;
  y: number;
}

interface MenuItemProps {
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  accent?: boolean;
  onClick: () => void;
}

const ContextMenuItem: React.FC<MenuItemProps> = ({
  icon,
  label,
  shortcut,
  disabled = false,
  danger = false,
  accent = false,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`w-full flex items-center justify-between gap-4 px-2.5 py-1.5 text-[11.5px] text-left rounded transition-colors ${
      disabled
        ? "text-[#5a606c] cursor-not-allowed"
        : danger
          ? "text-[#fca5a5] hover:bg-[#7f1d1d]/55 hover:text-white"
          : accent
            ? "text-[#fde68a] hover:bg-[#3a3016] hover:text-[#fef3c7]"
            : "text-[#e2e8f0] hover:bg-[#094771] hover:text-white"
    }`}
  >
    <span className="flex items-center gap-2 min-w-0">
      <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 opacity-90">
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </span>
    {shortcut && (
      <span className="font-mono text-[10px] text-[#8e95a2] shrink-0">{shortcut}</span>
    )}
  </button>
);

const MenuSeparator: React.FC = () => <div className="lg-divider my-1 border-t" />;

export const DocumentTabBar: React.FC<DocumentTabBarProps> = ({
  tabs,
  activeTabId,
  isMac = false,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onCloseSavedTabs,
  onCloseAllTabs,
  onSaveTab,
  onSaveTabAs,
  onReloadTabFromDisk,
  onRevertTabChanges,
  onDuplicateTab,
  onCopyTabFileName,
  onCopyTabFilePath,
  onRevealTabInFolder,
  onCompareTabDiff,
  onNewTab,
  onOpenFile,
  onReorderTabs,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const suppressClickRef = useRef(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dragState, setDragState] = useState<{
    tabId: string;
    fromIndex: number;
    overIndex: number;
  } | null>(null);

  const modKey = isMac ? "⌘" : "Ctrl+";
  const revealLabel = isMac ? "Finder で表示" : "エクスプローラーで表示";

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  };

  /** Pointer Events によるタブ横ドラッグ並び替え（HTML5 D&D を使わず Tauri ファイルドロップと完全非競合） */
  const handleTabPointerDown = (e: React.PointerEvent<HTMLDivElement>, tabId: string, fromIndex: number) => {
    if (e.button !== 0 || !onReorderTabs || tabs.length < 2) return;
    // 閉じるボタンのクリックはドラッグ開始しない
    if ((e.target as HTMLElement | null)?.closest("button")) return;

    const startX = e.clientX;
    let dragging = false;
    let latestOver = fromIndex;

    const calcOverIndex = (clientX: number): number => {
      for (let i = 0; i < tabs.length; i++) {
        const el = tabRefs.current.get(tabs[i].id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        if (clientX < midX) {
          return i;
        }
      }
      return tabs.length - 1;
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.abs(ev.clientX - startX) < 5) return;
        dragging = true;
        suppressClickRef.current = true;
        setContextMenu(null);
      }
      // 端付近へドラッグ中はタブバーを自動横スクロール
      const scroller = scrollRef.current;
      if (scroller) {
        const sRect = scroller.getBoundingClientRect();
        if (ev.clientX < sRect.left + 28) scroller.scrollLeft -= 12;
        else if (ev.clientX > sRect.right - 28) scroller.scrollLeft += 12;
      }
      const nextOver = calcOverIndex(ev.clientX);
      if (nextOver !== latestOver || dragging) {
        latestOver = nextOver;
        setDragState({ tabId, fromIndex, overIndex: nextOver });
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };

    const onPointerUp = () => {
      cleanup();
      if (dragging) {
        setDragState(null);
        if (latestOver !== fromIndex) {
          onReorderTabs(fromIndex, latestOver);
        }
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };

    const onPointerCancel = () => {
      cleanup();
      setDragState(null);
      suppressClickRef.current = false;
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  // メニュー外クリック・Escape・リサイズでコンテキストメニューを閉じる
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    const onBlurOrResize = () => setContextMenu(null);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onBlurOrResize);
    window.addEventListener("blur", onBlurOrResize);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onBlurOrResize);
      window.removeEventListener("blur", onBlurOrResize);
    };
  }, [contextMenu]);

  // 画面端からはみ出さないように座標をクランプ
  const menuPosition = useMemo(() => {
    if (!contextMenu) return null;
    const estW = 248;
    const estH = contextMenu.kind === "tab" ? 390 : 155;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    return {
      left: Math.max(8, Math.min(contextMenu.x, vw - estW - 8)),
      top: Math.max(8, Math.min(contextMenu.y, vh - estH - 8)),
    };
  }, [contextMenu]);

  const targetTab =
    contextMenu?.kind === "tab" && contextMenu.tabId
      ? (tabs.find((t) => t.id === contextMenu.tabId) ?? null)
      : null;
  const targetIndex = targetTab ? tabs.findIndex((t) => t.id === targetTab.id) : -1;
  const hasOtherTabs = tabs.length > 1;
  const hasRightTabs = targetIndex >= 0 && targetIndex < tabs.length - 1;
  const hasSavedTabs = tabs.some((t) => !t.isDirty);

  const runAndClose = (fn: () => void) => {
    setContextMenu(null);
    fn();
  };

  return (
    <div className="h-8 bg-[#181818] border-b border-[#2b2b2b] flex items-stretch select-none shrink-0 min-w-0">
      {/* タブ一覧（横スクロール対応・中クリックのオートスクロール抑止・余白右クリックメニュー対応） */}
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        onMouseDown={(e) => {
          // 横スクロール可能時のホイール押し込み（中クリック）によるブラウザのオートスクロールモード発動を防止
          if (e.button === 1) {
            e.preventDefault();
          }
        }}
        onContextMenu={(e) => {
          // 個別タブではなくタブバーの余白で右クリックした場合
          e.preventDefault();
          setContextMenu({ kind: "empty", tabId: null, x: e.clientX, y: e.clientY });
        }}
        className="flex-1 flex items-stretch overflow-x-auto overflow-y-hidden min-w-0"
        style={{ scrollbarWidth: "none" }}
      >
        {tabs.map((tab, tabIdx) => {
          const active = tab.id === activeTabId;
          const isMenuTarget = contextMenu?.kind === "tab" && contextMenu.tabId === tab.id;
          const isDraggingThis = dragState?.tabId === tab.id;
          const showDropBefore =
            dragState !== null &&
            dragState.overIndex === tabIdx &&
            dragState.fromIndex > tabIdx;
          const showDropAfter =
            dragState !== null &&
            dragState.overIndex === tabIdx &&
            dragState.fromIndex < tabIdx;
          const tooltip = [
            tab.filePath ?? tab.fileName,
            `(${tab.encoding})`,
            tab.isDirty ? "— 未保存の変更あり" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <div
              key={tab.id}
              ref={(el) => {
                if (el) tabRefs.current.set(tab.id, el);
                else tabRefs.current.delete(tab.id);
              }}
              onPointerDown={(e) => handleTabPointerDown(e, tab.id, tabIdx)}
              onMouseDown={(e) => {
                // 中クリック時にオートスクロールモードへ移行するのを確実に防止
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onClick={() => {
                if (suppressClickRef.current) return;
                onSelectTab(tab.id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({ kind: "tab", tabId: tab.id, x: e.clientX, y: e.clientY });
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }
              }}
              title={tooltip}
              className={`group relative flex items-center gap-1.5 pl-2.5 pr-1.5 min-w-[110px] max-w-[210px] border-r border-[#2b2b2b] transition-colors shrink-0 ${
                dragState ? "cursor-grabbing" : "cursor-pointer"
              } ${isDraggingThis ? "opacity-45" : ""} ${
                active
                  ? "bg-[#1f1f1f] text-white"
                  : isMenuTarget
                    ? "bg-[#252830] text-white"
                    : "bg-[#181818] text-[#969696] hover:bg-[#222224] hover:text-[#e2e8f0]"
              }`}
            >
              {/* D&D 並び替え時の挿入位置インジケータ */}
              {showDropBefore && (
                <span className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2.5px] bg-[#38bdf8] z-20" />
              )}
              {showDropAfter && (
                <span className="pointer-events-none absolute top-0 bottom-0 right-0 w-[2.5px] bg-[#38bdf8] z-20" />
              )}

              {/* アクティブタブの上部アクセントバー */}
              {active && (
                <span className="absolute top-0 left-0 right-0 h-[2px] bg-[#38bdf8]" />
              )}

              <FileCode2
                className={`w-3.5 h-3.5 shrink-0 ${
                  active ? "text-[#38bdf8]" : "text-[#6e7681] group-hover:text-[#94a3b8]"
                }`}
              />

              <span className="font-mono text-[11.5px] truncate flex-1">{tab.fileName}</span>

              {/* 未保存ドット / 閉じるボタン（未保存時は通常ドット、ホバーで × 表示） */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                title={`${tab.fileName} を閉じる`}
                className={`w-4 h-4 rounded flex items-center justify-center shrink-0 transition-colors hover:bg-[#3a3a3f] hover:text-white ${
                  tab.isDirty
                    ? "text-[#fbbf24]"
                    : active
                      ? "text-[#8e95a2]"
                      : "text-[#8e95a2] opacity-0 group-hover:opacity-100"
                }`}
              >
                {tab.isDirty ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-[#fbbf24] group-hover:hidden" />
                    <X className="w-3 h-3 hidden group-hover:block" />
                  </>
                ) : (
                  <X className="w-3 h-3" />
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* 右端クイックアクション（新規タブ / ファイルを開く） */}
      <div className="flex items-center gap-0.5 px-1.5 border-l border-[#2b2b2b] bg-[#181818] shrink-0">
        {tabs.length > 1 && (
          <span className="px-1.5 py-0.5 rounded bg-[#232428] text-[10px] font-mono text-[#8e95a2] mr-0.5">
            {tabs.length}タブ
          </span>
        )}
        <button
          type="button"
          onClick={onNewTab}
          className="p-1 rounded hover:bg-[#2d2d30] text-[#94a3b8] hover:text-white transition-colors"
          title="新しい NC プログラムタブを作成"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onOpenFile}
          className="p-1 rounded hover:bg-[#2d2d30] text-[#94a3b8] hover:text-[#38bdf8] transition-colors"
          title="別の NC ファイルを新しいタブで開く"
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* タブ右クリック コンテキストメニュー（リキッドグラス仕様） */}
      {contextMenu && menuPosition && (
        <div
          ref={menuRef}
          onContextMenu={(e) => e.preventDefault()}
          style={{ left: menuPosition.left, top: menuPosition.top }}
          className="liquid-glass-menu fixed z-[100] w-[248px] rounded-[9px] p-1 select-none"
        >
          {contextMenu.kind === "tab" && targetTab ? (
            <>
              {/* 対象ファイル見出し */}
              <div className="lg-divider px-2 py-1 mb-0.5 border-b flex items-center justify-between gap-2">
                <span className="font-mono text-[10.5px] text-[#9cdcfe] truncate">
                  {targetTab.fileName}
                </span>
                <span className="font-mono text-[9.5px] text-[#7c8594] shrink-0">
                  {targetTab.encoding}
                </span>
              </div>

              {/* 保存・編集操作 */}
              <ContextMenuItem
                icon={<Save className="w-3.5 h-3.5" />}
                label="保存"
                shortcut={`${modKey}S`}
                accent={targetTab.isDirty}
                onClick={() => runAndClose(() => onSaveTab(targetTab.id))}
              />
              <ContextMenuItem
                icon={<SaveAll className="w-3.5 h-3.5" />}
                label="別名で保存..."
                onClick={() => runAndClose(() => onSaveTabAs(targetTab.id))}
              />
              <ContextMenuItem
                icon={<CopyPlus className="w-3.5 h-3.5" />}
                label="タブを複製（編集コピー）"
                onClick={() => runAndClose(() => onDuplicateTab(targetTab.id))}
              />
              {onCompareTabDiff && (
                <ContextMenuItem
                  icon={<FileDiff className="w-3.5 h-3.5" />}
                  label="変更前後を比較 (Diff)..."
                  accent={targetTab.isDirty}
                  onClick={() => runAndClose(() => onCompareTabDiff(targetTab.id))}
                />
              )}
              <ContextMenuItem
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                label="ディスクから再読込"
                disabled={!targetTab.filePath}
                onClick={() => runAndClose(() => onReloadTabFromDisk(targetTab.id))}
              />
              <ContextMenuItem
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                label="未保存の変更を元に戻す"
                disabled={!targetTab.isDirty}
                accent={targetTab.isDirty}
                onClick={() => runAndClose(() => onRevertTabChanges(targetTab.id))}
              />

              <MenuSeparator />

              {/* ファイル・パス操作 */}
              <ContextMenuItem
                icon={<Copy className="w-3.5 h-3.5" />}
                label="ファイル名をコピー"
                onClick={() => runAndClose(() => onCopyTabFileName(targetTab.id))}
              />
              <ContextMenuItem
                icon={<Copy className="w-3.5 h-3.5" />}
                label="フルパスをコピー"
                disabled={!targetTab.filePath}
                onClick={() => runAndClose(() => onCopyTabFilePath(targetTab.id))}
              />
              <ContextMenuItem
                icon={<FolderSearch className="w-3.5 h-3.5" />}
                label={revealLabel}
                disabled={!targetTab.filePath}
                onClick={() => runAndClose(() => onRevealTabInFolder(targetTab.id))}
              />

              <MenuSeparator />

              {/* タブ整理・閉じる系 */}
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5" />}
                label="閉じる"
                shortcut={`${modKey}W`}
                onClick={() => runAndClose(() => onCloseTab(targetTab.id))}
              />
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5 opacity-70" />}
                label="他のタブをすべて閉じる"
                disabled={!hasOtherTabs}
                onClick={() => runAndClose(() => onCloseOtherTabs(targetTab.id))}
              />
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5 opacity-70" />}
                label="右側のタブをすべて閉じる"
                disabled={!hasRightTabs}
                onClick={() => runAndClose(() => onCloseTabsToRight(targetTab.id))}
              />
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5 opacity-70" />}
                label="保存済みのタブを閉じる"
                disabled={!hasSavedTabs}
                onClick={() => runAndClose(onCloseSavedTabs)}
              />
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5" />}
                label="すべてのタブを閉じる"
                danger
                onClick={() => runAndClose(onCloseAllTabs)}
              />
            </>
          ) : (
            <>
              <ContextMenuItem
                icon={<Plus className="w-3.5 h-3.5" />}
                label="新しいタブを作成"
                onClick={() => runAndClose(onNewTab)}
              />
              <ContextMenuItem
                icon={<FolderOpen className="w-3.5 h-3.5" />}
                label="NC ファイルを開く..."
                onClick={() => runAndClose(onOpenFile)}
              />
              <MenuSeparator />
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5 opacity-70" />}
                label="保存済みのタブを閉じる"
                disabled={!hasSavedTabs}
                onClick={() => runAndClose(onCloseSavedTabs)}
              />
              <ContextMenuItem
                icon={<X className="w-3.5 h-3.5" />}
                label="すべてのタブを閉じる"
                danger
                disabled={tabs.length === 0}
                onClick={() => runAndClose(onCloseAllTabs)}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};
