import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  Box,
  Check,
  Combine,
  Database,
  Disc3,
  Download,
  FileCode2,
  Keyboard,
  LayoutGrid,
  Link2,
  Monitor,
  Moon,
  PlayCircle,
  Plus,
  Replace,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Upload,
  X,
  ZoomIn,
} from "lucide-react";
import pkg from "../../package.json";
import {
  ASSOCIATABLE_NC_EXTENSIONS,
  type FileAssociationStatus,
  applyFileAssociations,
  getFileAssociations,
  getSingleInstanceEnabled,
  isTauriRuntime,
  setSingleInstanceEnabled,
} from "../services/ncApi";
import type { DisplayOptions, SimReplaceRule } from "../types/nc";
import {
  type AppPreferences,
  DEFAULT_APP_PREFERENCES,
  DEFAULT_FUNCTION_KEY_MAP,
  DEFAULT_TOP_BAR_WIDGETS,
  DEFAULT_VIEW_ANGLE_OPTIONS,
  type DefaultViewAngle,
  EDITOR_FONT_PRESETS,
  FUNCTION_KEYS,
  FUNCTION_KEY_ACTION_OPTIONS,
  type FunctionKey,
  type FunctionKeyAction,
  TOP_BAR_WIDGET_ITEMS,
  type TopBarRightWidgets,
  type UiThemeMode,
  VIEWPORT_BG_PRESETS,
  VIEWPORT_FEEL_PRESETS,
  resolveEditorFontFamily,
} from "../types/preferences";

export type SettingsCategory =
  | "viewport"
  | "playback"
  | "editor"
  | "sim_replace"
  | "shortcuts"
  | "general";

interface SettingsModalProps {
  open: boolean;
  isMac: boolean;
  initialCategory?: SettingsCategory;
  preferences: AppPreferences;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onResetPreferences: () => void;
  // 既存アプリ状態との統合コントロール
  displayOptions: DisplayOptions;
  onUpdateDisplayOptions: (patch: Partial<DisplayOptions>) => void;
  editorFontSize: number;
  onChangeEditorFontSize: (size: number) => void;
  playbackSpeed: number;
  onChangePlaybackSpeed: (speed: number) => void;
  skipToolChangeTime: boolean;
  onToggleSkipToolChangeTime: () => void;
  recentFilesCount: number;
  onResetCameraViews: () => void;
  onClearRecentFiles: () => void;
  onCheckForUpdates: () => void;
  onOpenShortcuts: () => void;
  onOpenCsawGenerator: () => void;
  onOpenNcMergeSplit?: () => void;
  onExportAllSettings: () => void;
  onImportAllSettings: () => void;
  onClose: () => void;
}

const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 30, 100] as const;

const CATEGORIES: ReadonlyArray<{
  id: SettingsCategory;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "viewport", label: "3D ビューポート", desc: "慣性・感度・背景", icon: Box },
  { id: "playback", label: "再生・シークバー", desc: "速度・補間・工具", icon: PlayCircle },
  { id: "editor", label: "エディタ・ファイル", desc: "フォント・折り返し", icon: FileCode2 },
  { id: "sim_replace", label: "グローバルSim置換", desc: "全マシン共通の解析置換", icon: Replace },
  { id: "shortcuts", label: "ファンクションキー", desc: "F1〜F12 割り当て", icon: Keyboard },
  { id: "general", label: "外観・一般・データ", desc: "テーマ・拡大率・タブ", icon: SlidersHorizontal },
];

// dampingFactor (小さいほど強慣性) ⇔ UI 表示用 0..100% (大きいほど強慣性) 変換
const cameraDampingToPct = (d: number) => Math.round(((0.3 - d) / (0.3 - 0.03)) * 100);
const pctToCameraDamping = (pct: number) =>
  Number((0.3 - (Math.max(0, Math.min(100, pct)) / 100) * (0.3 - 0.03)).toFixed(3));

const zoomDampingToPct = (d: number) => Math.round(((0.3 - d) / (0.3 - 0.04)) * 100);
const pctToZoomDamping = (pct: number) =>
  Number((0.3 - (Math.max(0, Math.min(100, pct)) / 100) * (0.3 - 0.04)).toFixed(3));

const inertiaDescriptor = (pct: number): string => {
  if (pct <= 20) return "キレ重視";
  if (pct <= 55) return "軽め";
  if (pct <= 80) return "標準";
  return "しっとり強め";
};

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}> = ({ checked, onChange, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
      checked
        ? "bg-[#0284c7] border-[#38bdf8]/70 shadow-[0_0_8px_rgba(56,189,248,0.35)]"
        : "bg-[#242834] border-[#383e4f]"
    } disabled:opacity-40`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform duration-150 ease-out ${
        checked ? "translate-x-[18px]" : "translate-x-[2px]"
      }`}
    />
  </button>
);

const SettingRow: React.FC<{
  title: string;
  description?: string;
  children: React.ReactNode;
  disabled?: boolean;
}> = ({ title, description, children, disabled }) => (
  <div
    className={`flex items-center justify-between gap-4 py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] transition-opacity ${
      disabled ? "opacity-45 pointer-events-none" : ""
    }`}
  >
    <div className="min-w-0 flex-1">
      <div className="text-[12px] font-medium text-[#e2e8f0] leading-snug">{title}</div>
      {description && (
        <div className="text-[10.5px] text-[#8b95a7] mt-0.5 leading-relaxed">{description}</div>
      )}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

const SliderRow: React.FC<{
  title: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  minLabel?: string;
  maxLabel?: string;
  isModified?: boolean;
  disabled?: boolean;
  onReset?: () => void;
  onChange: (next: number) => void;
}> = ({
  title,
  description,
  value,
  min,
  max,
  step,
  displayValue,
  minLabel,
  maxLabel,
  isModified,
  disabled,
  onReset,
  onChange,
}) => (
  <div
    className={`py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2 transition-opacity ${
      disabled ? "opacity-40 pointer-events-none" : ""
    }`}
  >
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-[#e2e8f0] leading-snug">{title}</div>
        {description && (
          <div className="text-[10.5px] text-[#8b95a7] mt-0.5 leading-relaxed">{description}</div>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="px-2 py-0.5 rounded bg-[#14171f] border border-[#2f3646] font-mono text-[11px] text-[#7dd3fc] tabular-nums">
          {displayValue}
        </span>
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            disabled={!isModified}
            title="初期値に戻す"
            className={`p-1 rounded transition-colors ${
              isModified
                ? "text-[#94a3b8] hover:text-white hover:bg-[#2b3140]"
                : "text-[#3f4656] cursor-default"
            }`}
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
    <div className="space-y-1">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 accent-[#38bdf8] bg-[#2a3040] rounded-lg cursor-pointer"
      />
      {(minLabel || maxLabel) && (
        <div className="flex items-center justify-between text-[9.5px] text-[#6e7789]">
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
    </div>
  </div>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  isMac,
  initialCategory = "viewport",
  preferences,
  onUpdatePreferences,
  onResetPreferences,
  displayOptions,
  onUpdateDisplayOptions,
  editorFontSize,
  onChangeEditorFontSize,
  playbackSpeed,
  onChangePlaybackSpeed,
  skipToolChangeTime,
  onToggleSkipToolChangeTime,
  recentFilesCount,
  onResetCameraViews,
  onClearRecentFiles,
  onCheckForUpdates,
  onOpenShortcuts,
  onOpenCsawGenerator,
  onOpenNcMergeSplit,
  onExportAllSettings,
  onImportAllSettings,
  onClose,
}) => {
  const [category, setCategory] = useState<SettingsCategory>(initialCategory);
  const [query, setQuery] = useState("");
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  // グローバル Sim 置換ルール新規追加フォーム
  const [newGSimName, setNewGSimName] = useState("");
  const [newGSimPattern, setNewGSimPattern] = useState("");
  const [newGSimReplacement, setNewGSimReplacement] = useState("");
  const [newGSimRegex, setNewGSimRegex] = useState(false);

  // ファイル関連付け状態（モーダルを開いたときに現在の登録状況をOSから取得）
  const [assocStatus, setAssocStatus] = useState<FileAssociationStatus | null>(null);
  const [selectedExts, setSelectedExts] = useState<string[]>([]);
  const [assocBusy, setAssocBusy] = useState(false);
  const [assocMessage, setAssocMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );
  const [singleInstanceNotice, setSingleInstanceNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCategory(initialCategory);
    setQuery("");
  }, [open, initialCategory]);

  useEffect(() => {
    if (!open || !isTauriRuntime()) return;
    let cancelled = false;
    setAssocMessage(null);
    setSingleInstanceNotice(null);
    getFileAssociations(ASSOCIATABLE_NC_EXTENSIONS)
      .then((st) => {
        if (cancelled) return;
        setAssocStatus(st);
        setSelectedExts(st.associatedExtensions);
      })
      .catch(() => {
        // ignore
      });
    getSingleInstanceEnabled()
      .then((enabled) => {
        if (cancelled) return;
        if (enabled !== preferences.singleInstance) {
          onUpdatePreferences({ singleInstance: enabled });
        }
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleToggleSingleInstance = async (next: boolean) => {
    onUpdatePreferences({ singleInstance: next });
    try {
      await setSingleInstanceEnabled(next);
      setSingleInstanceNotice(
        next
          ? "複数起動の禁止を有効にしました（次回起動から反映されます）"
          : "複数起動を許可しました（次回起動から反映されます）",
      );
    } catch (err) {
      setSingleInstanceNotice(`設定保存エラー: ${String(err)}`);
    }
  };

  const handleChangeFunctionKey = (fk: FunctionKey, action: FunctionKeyAction) => {
    onUpdatePreferences({
      functionKeys: {
        ...preferences.functionKeys,
        [fk]: action,
      },
    });
  };

  const handleToggleTopBarWidget = (key: keyof TopBarRightWidgets, checked: boolean) => {
    onUpdatePreferences({
      topBarWidgets: {
        ...preferences.topBarWidgets,
        [key]: checked,
      },
    });
  };

  const globalSimRules = preferences.globalSimReplaceRules ?? [];

  const handleAddGlobalSimRule = () => {
    const pattern = newGSimPattern;
    if (!pattern.trim()) return;
    const rule: SimReplaceRule = {
      id: `gsim-${Date.now()}`,
      name: newGSimName.trim() || `${pattern} → ${newGSimReplacement || "(除去)"}`,
      pattern,
      replacement: newGSimReplacement,
      useRegex: newGSimRegex,
      enabled: true,
    };
    onUpdatePreferences({
      globalSimReplaceRules: [...globalSimRules, rule],
    });
    setNewGSimName("");
    setNewGSimPattern("");
    setNewGSimReplacement("");
  };

  const handleUpdateGlobalSimRule = (id: string, patch: Partial<SimReplaceRule>) => {
    onUpdatePreferences({
      globalSimReplaceRules: globalSimRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const handleDeleteGlobalSimRule = (id: string) => {
    onUpdatePreferences({
      globalSimReplaceRules: globalSimRules.filter((r) => r.id !== id),
    });
  };

  const handleMoveGlobalSimRule = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= globalSimRules.length || fromIdx === toIdx) return;
    const next = [...globalSimRules];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onUpdatePreferences({ globalSimReplaceRules: next });
  };

  const validateSimRegex = (pattern: string, useRegex: boolean): string | null => {
    if (!useRegex || !pattern) return null;
    try {
      new RegExp(pattern, "gi");
      return null;
    } catch (err) {
      return String(err);
    }
  };

  const toggleExtSelection = (ext: string) => {
    setAssocMessage(null);
    setSelectedExts((prev) =>
      prev.includes(ext) ? prev.filter((x) => x !== ext) : [...prev, ext],
    );
  };

  const handleApplyAssociations = async () => {
    if (!assocStatus?.supported || assocBusy) return;
    setAssocBusy(true);
    setAssocMessage(null);
    try {
      const register = [...selectedExts];
      const unregister = ASSOCIATABLE_NC_EXTENSIONS.filter((ext) => !selectedExts.includes(ext));
      const updated = await applyFileAssociations(register, unregister);
      setAssocStatus(updated);
      setSelectedExts(updated.associatedExtensions);
      setAssocMessage({
        kind: "ok",
        text:
          updated.associatedExtensions.length > 0
            ? `${updated.associatedExtensions.map((e) => `.${e}`).join(" ")} を TomboGCoder に関連付けました`
            : "TomboGCoder のファイル関連付けをすべて解除しました",
      });
    } catch (err) {
      setAssocMessage({ kind: "err", text: `関連付けの更新に失敗しました: ${String(err)}` });
    } finally {
      setAssocBusy(false);
    }
  };

  const assocHasChanges = useMemo(() => {
    if (!assocStatus?.supported) return false;
    const cur = [...assocStatus.associatedExtensions].sort().join(",");
    const next = [...selectedExts].sort().join(",");
    return cur !== next;
  }, [assocStatus, selectedExts]);

  const normalizedQuery = query.trim().toLowerCase();

  const matches = (keywords: string) =>
    !normalizedQuery || keywords.toLowerCase().includes(normalizedQuery);

  const activeFeelPresetId = useMemo(() => {
    for (const preset of VIEWPORT_FEEL_PRESETS) {
      const p = preset.patch;
      if (
        p.enableCameraInertia === preferences.enableCameraInertia &&
        p.enableZoomInertia === preferences.enableZoomInertia &&
        Math.abs((p.cameraDamping ?? preferences.cameraDamping) - preferences.cameraDamping) <
          0.005 &&
        Math.abs((p.zoomDamping ?? preferences.zoomDamping) - preferences.zoomDamping) < 0.005
      ) {
        return preset.id;
      }
    }
    return null;
  }, [
    preferences.enableCameraInertia,
    preferences.enableZoomInertia,
    preferences.cameraDamping,
    preferences.zoomDamping,
  ]);

  if (!open) return null;

  const camInertiaPct = cameraDampingToPct(preferences.cameraDamping);
  const zoomInertiaPct = zoomDampingToPct(preferences.zoomDamping);

  const showSection = (sec: SettingsCategory) => Boolean(normalizedQuery) || category === sec;

  const handleResetCategory = () => {
    if (category === "viewport") {
      onUpdatePreferences({
        enableCameraInertia: DEFAULT_APP_PREFERENCES.enableCameraInertia,
        cameraDamping: DEFAULT_APP_PREFERENCES.cameraDamping,
        enableZoomInertia: DEFAULT_APP_PREFERENCES.enableZoomInertia,
        zoomDamping: DEFAULT_APP_PREFERENCES.zoomDamping,
        zoomSpeed: DEFAULT_APP_PREFERENCES.zoomSpeed,
        invertZoom: DEFAULT_APP_PREFERENCES.invertZoom,
        zoomToCursor: DEFAULT_APP_PREFERENCES.zoomToCursor,
        rotateSpeed: DEFAULT_APP_PREFERENCES.rotateSpeed,
        panSpeed: DEFAULT_APP_PREFERENCES.panSpeed,
        defaultNavMode: DEFAULT_APP_PREFERENCES.defaultNavMode,
        highDpi: DEFAULT_APP_PREFERENCES.highDpi,
        viewportBg: DEFAULT_APP_PREFERENCES.viewportBg,
        defaultMainView: DEFAULT_APP_PREFERENCES.defaultMainView,
        defaultSub1View: DEFAULT_APP_PREFERENCES.defaultSub1View,
        defaultSub2View: DEFAULT_APP_PREFERENCES.defaultSub2View,
        defaultSub3View: DEFAULT_APP_PREFERENCES.defaultSub3View,
      });
    } else if (category === "playback") {
      onUpdatePreferences({
        smoothSeekBar: DEFAULT_APP_PREFERENCES.smoothSeekBar,
      });
      onChangePlaybackSpeed(30);
    } else if (category === "editor") {
      onUpdatePreferences({
        editorFontFamily: DEFAULT_APP_PREFERENCES.editorFontFamily,
        editorWordWrap: DEFAULT_APP_PREFERENCES.editorWordWrap,
        editorFollowTrace: DEFAULT_APP_PREFERENCES.editorFollowTrace,
        editorLinkSeekBar: DEFAULT_APP_PREFERENCES.editorLinkSeekBar,
        defaultEncoding: DEFAULT_APP_PREFERENCES.defaultEncoding,
        defaultWatchExternal: DEFAULT_APP_PREFERENCES.defaultWatchExternal,
      });
      onChangeEditorFontSize(13);
    } else if (category === "sim_replace") {
      onUpdatePreferences({
        globalSimReplaceRules: [],
      });
    } else if (category === "shortcuts") {
      onUpdatePreferences({
        functionKeys: { ...DEFAULT_FUNCTION_KEY_MAP },
      });
    } else {
      onUpdatePreferences({
        uiTheme: DEFAULT_APP_PREFERENCES.uiTheme,
        liquidGlass: DEFAULT_APP_PREFERENCES.liquidGlass,
        uiScale: DEFAULT_APP_PREFERENCES.uiScale,
        enableTabMode: DEFAULT_APP_PREFERENCES.enableTabMode,
        confirmCloseMultiTabs: DEFAULT_APP_PREFERENCES.confirmCloseMultiTabs,
        topBarWidgets: { ...DEFAULT_TOP_BAR_WIDGETS },
        autoCheckUpdate: DEFAULT_APP_PREFERENCES.autoCheckUpdate,
        singleInstance: DEFAULT_APP_PREFERENCES.singleInstance,
      });
      void setSingleInstanceEnabled(DEFAULT_APP_PREFERENCES.singleInstance).catch(() => {});
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[780px] h-[min(84vh,640px)] bg-[#151820] border border-[#2f3545] rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden flex flex-col select-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="px-5 py-3.5 border-b border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#0c4a6e]/70 border border-[#38bdf8]/40 flex items-center justify-center">
              <Settings className="w-4 h-4 text-[#38bdf8]" />
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold text-[#f1f5f9] leading-tight">
                環境設定
              </h2>
              <p className="text-[10.5px] text-[#8b95a7]">
                3Dビュー操作感・再生・エディタのカスタマイズ（変更はリアルタイムに反映されます）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8e95a2] hover:text-white hover:bg-[#2a3040] transition-colors"
            title="閉じる (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 本体 2ペイン */}
        <div className="flex-1 flex min-h-0">
          {/* 左ナビゲーション */}
          <aside className="w-[205px] shrink-0 border-r border-[#252a37] bg-[#13161d] p-3 flex flex-col gap-2">
            {/* 設定検索 */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6e7789] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="設定を検索..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#1c202b] border border-[#2c3242] focus:border-[#38bdf8]/70 focus:outline-none text-[11.5px] text-[#e2e8f0] placeholder:text-[#647084]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6e7789] hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* カテゴリリスト */}
            <nav className="flex flex-col gap-1 mt-1 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {CATEGORIES.map((item) => {
                const Icon = item.icon;
                const active = !normalizedQuery && category === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setCategory(item.id);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center gap-2.5 transition-all ${
                      active
                        ? "bg-[#0c4a6e]/55 border border-[#38bdf8]/45 text-white shadow-sm"
                        : "border border-transparent text-[#9aa4b5] hover:bg-[#1e222e] hover:text-[#e2e8f0]"
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${active ? "text-[#38bdf8]" : "text-[#717c91]"}`}
                    />
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium truncate">{item.label}</div>
                      <div className="text-[9.5px] text-[#6e788a] truncate">{item.desc}</div>
                    </div>
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto pt-3 border-t border-[#222734] text-[10px] text-[#647084] px-1 space-y-1">
              <div className="flex items-center justify-between">
                <span>ショートカット</span>
                <kbd className="px-1.5 py-0.5 rounded bg-[#1d212c] border border-[#2e3445] font-mono text-[9.5px] text-[#cbd5e1]">
                  {isMac ? "⌘," : "Ctrl+,"}
                </kbd>
              </div>
              <div className="flex items-center justify-between">
                <span>バージョン</span>
                <span className="font-mono text-[#94a3b8]">v{pkg.version}</span>
              </div>
            </div>
          </aside>

          {/* 右コンテンツエリア */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* ==================== 1. 3D ビューポート ==================== */}
            {showSection("viewport") && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-semibold text-[#7dd3fc] flex items-center gap-1.5">
                    <Box className="w-3.5 h-3.5" />
                    3D ビューポート・操作感
                  </h3>
                </div>

                {/* 操作感プリセット */}
                {matches("プリセット 操作感 ダイレクト バランス なめらか 慣性 cad") && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[#94a3b8] flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-[#fbbf24]" />
                      操作感クイックプリセット
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {VIEWPORT_FEEL_PRESETS.map((preset) => {
                        const selected = activeFeelPresetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => onUpdatePreferences(preset.patch)}
                            className={`text-left p-2.5 rounded-xl border transition-all ${
                              selected
                                ? "bg-[#0c4a6e]/45 border-[#38bdf8] shadow-[0_0_12px_rgba(56,189,248,0.18)]"
                                : "bg-[#1c202a] border-[#2c3242] hover:border-[#475569] hover:bg-[#222734]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11.5px] font-semibold text-[#f1f5f9]">
                                {preset.label}
                              </span>
                              {selected && <Check className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />}
                            </div>
                            <div className="text-[10px] text-[#8b95a7] mt-0.5">
                              {preset.subtitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* スクロール（ズーム）慣性 */}
                {matches("スクロール ズーム 慣性 ホイール なめらか 減速") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="スクロール（ズーム）慣性"
                      description="マウスホイール拡大・縮小時にカチカチ跳ねず、滑らかに減速停止します"
                    >
                      <ToggleSwitch
                        checked={preferences.enableZoomInertia}
                        onChange={(v) => onUpdatePreferences({ enableZoomInertia: v })}
                      />
                    </SettingRow>

                    <SliderRow
                      title="スクロール慣性の強さ"
                      description="高いほどズームの余韻が長くしっとり止まります"
                      value={zoomInertiaPct}
                      min={0}
                      max={100}
                      step={2}
                      displayValue={`${zoomInertiaPct}% · ${inertiaDescriptor(zoomInertiaPct)}`}
                      minLabel="キレ重視 (すぐ停止)"
                      maxLabel="しっとり強め (長めの余韻)"
                      disabled={!preferences.enableZoomInertia}
                      isModified={
                        Math.abs(preferences.zoomDamping - DEFAULT_APP_PREFERENCES.zoomDamping) >
                        0.004
                      }
                      onReset={() =>
                        onUpdatePreferences({ zoomDamping: DEFAULT_APP_PREFERENCES.zoomDamping })
                      }
                      onChange={(pct) =>
                        onUpdatePreferences({ zoomDamping: pctToZoomDamping(pct) })
                      }
                    />
                  </div>
                )}

                {/* カメラ回転・パン慣性 */}
                {matches("カメラ 回転 パン 慣性 ダンピング 減速") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="カメラ回転・パン慣性（ダンピング）"
                      description="3D回転や平行移動を離したあとに自然な減速を付けます。OFFで即座にピタッと停止します"
                    >
                      <ToggleSwitch
                        checked={preferences.enableCameraInertia}
                        onChange={(v) => onUpdatePreferences({ enableCameraInertia: v })}
                      />
                    </SettingRow>

                    <SliderRow
                      title="カメラ慣性の強さ"
                      description="高いほど回転・移動のブレーキが緩やかで滑らかになります"
                      value={camInertiaPct}
                      min={0}
                      max={100}
                      step={2}
                      displayValue={`${camInertiaPct}% · ${inertiaDescriptor(camInertiaPct)}`}
                      minLabel="キレ重視 (すぐ停止)"
                      maxLabel="しっとり強め (滑らか)"
                      disabled={!preferences.enableCameraInertia}
                      isModified={
                        Math.abs(
                          preferences.cameraDamping - DEFAULT_APP_PREFERENCES.cameraDamping,
                        ) > 0.004
                      }
                      onReset={() =>
                        onUpdatePreferences({
                          cameraDamping: DEFAULT_APP_PREFERENCES.cameraDamping,
                        })
                      }
                      onChange={(pct) =>
                        onUpdatePreferences({ cameraDamping: pctToCameraDamping(pct) })
                      }
                    />
                  </div>
                )}

                {/* ズーム方向・カーソル基準・感度 */}
                {matches("ズーム 速度 感度 反転 カーソル 回転 パン 左ドラッグ 操作") && (
                  <div className="space-y-2">
                    <SliderRow
                      title="ホイールズーム感度"
                      description="1回のスクロールで拡大・縮小する倍率の強さ（0.15x の超精密〜6.0x の超高速まで調整可能）"
                      value={preferences.zoomSpeed}
                      min={0.15}
                      max={6.0}
                      step={0.05}
                      displayValue={`${preferences.zoomSpeed.toFixed(2)}x`}
                      minLabel="超精密 (0.15x)"
                      maxLabel="超高速 (6.0x)"
                      isModified={
                        Math.abs(preferences.zoomSpeed - DEFAULT_APP_PREFERENCES.zoomSpeed) > 0.01
                      }
                      onReset={() =>
                        onUpdatePreferences({ zoomSpeed: DEFAULT_APP_PREFERENCES.zoomSpeed })
                      }
                      onChange={(v) => onUpdatePreferences({ zoomSpeed: v })}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <SliderRow
                        title="3D回転感度"
                        value={preferences.rotateSpeed}
                        min={0.3}
                        max={2.5}
                        step={0.05}
                        displayValue={`${preferences.rotateSpeed.toFixed(2)}x`}
                        isModified={
                          Math.abs(
                            preferences.rotateSpeed - DEFAULT_APP_PREFERENCES.rotateSpeed,
                          ) > 0.01
                        }
                        onReset={() =>
                          onUpdatePreferences({
                            rotateSpeed: DEFAULT_APP_PREFERENCES.rotateSpeed,
                          })
                        }
                        onChange={(v) => onUpdatePreferences({ rotateSpeed: v })}
                      />
                      <SliderRow
                        title="平行移動 (パン) 感度"
                        value={preferences.panSpeed}
                        min={0.3}
                        max={2.5}
                        step={0.05}
                        displayValue={`${preferences.panSpeed.toFixed(2)}x`}
                        isModified={
                          Math.abs(preferences.panSpeed - DEFAULT_APP_PREFERENCES.panSpeed) > 0.01
                        }
                        onReset={() =>
                          onUpdatePreferences({ panSpeed: DEFAULT_APP_PREFERENCES.panSpeed })
                        }
                        onChange={(v) => onUpdatePreferences({ panSpeed: v })}
                      />
                    </div>

                    <SettingRow
                      title="ホイールズームの方向を反転"
                      description="マウスホイールの拡大・縮小方向を逆向きにします（CADソフトの癖に合わせて調整）"
                    >
                      <ToggleSwitch
                        checked={preferences.invertZoom}
                        onChange={(v) => onUpdatePreferences({ invertZoom: v })}
                      />
                    </SettingRow>

                    <SettingRow
                      title="マウスカーソル位置を中心にズーム"
                      description="ONにするとポインタが指している加工箇所に向かって寄るように拡大します"
                    >
                      <ToggleSwitch
                        checked={preferences.zoomToCursor}
                        onChange={(v) => onUpdatePreferences({ zoomToCursor: v })}
                      />
                    </SettingRow>

                    <SettingRow
                      title="左ドラッグの既定操作"
                      description="通常モード時に左ボタンドラッグ（または1本指ドラッグ）で行う操作"
                    >
                      <div className="inline-flex rounded-lg bg-[#14171f] border border-[#2d3342] p-0.5 text-[11px]">
                        {(
                          [
                            ["pan", "パン移動 (CAD)"],
                            ["orbit", "3D回転 (オービット)"],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => onUpdatePreferences({ defaultNavMode: mode })}
                            className={`px-2.5 py-1 rounded-md transition-colors ${
                              preferences.defaultNavMode === mode
                                ? "bg-[#0284c7] text-white font-medium"
                                : "text-[#94a3b8] hover:text-white"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </SettingRow>
                  </div>
                )}

                {/* 背景テーマ & HiDPI */}
                {matches("背景 テーマ 色 高解像度 retina hidpi 描画 軽い") && (
                  <div className="space-y-2">
                    <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2">
                      <div>
                        <div className="text-[12px] font-medium text-[#e2e8f0]">
                          3D ビューポート背景テーマ
                        </div>
                        <div className="text-[10.5px] text-[#8b95a7] mt-0.5">
                          ダークモード時の3D背景コントラストを選択できます（UIライトモード時は自動で「ライト CAD」に連動します）
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {VIEWPORT_BG_PRESETS.map((bg) => {
                          const selected = preferences.viewportBg === bg.id;
                          return (
                            <button
                              key={bg.id}
                              type="button"
                              onClick={() => onUpdatePreferences({ viewportBg: bg.id })}
                              className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-all ${
                                selected
                                  ? "bg-[#0c4a6e]/40 border-[#38bdf8]"
                                  : "bg-[#151821] border-[#2b3140] hover:border-[#475569]"
                              }`}
                            >
                              <span
                                className="w-7 h-7 rounded-md border border-white/15 shrink-0 shadow-inner"
                                style={{ background: bg.swatch }}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-medium text-[#f1f5f9] truncate">
                                  {bg.label}
                                </div>
                                <div className="text-[9.5px] text-[#7f8a9d] truncate">
                                  {bg.description}
                                </div>
                              </div>
                              {selected && <Check className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <SettingRow
                      title="高解像度レンダリング (HiDPI / Retina)"
                      description="線をくっきり描画します。タブレットや低スペックPCで動作を軽くしたい場合は OFF にできます"
                    >
                      <ToggleSwitch
                        checked={preferences.highDpi}
                        onChange={(v) => onUpdatePreferences({ highDpi: v })}
                      />
                    </SettingRow>
                  </div>
                )}

                {/* デフォルト視点（右上のビューリセットボタンで戻る基準角度） */}
                {matches("視点 リセット デフォルト 初期 角度 上面 正面 側面 iso カメラ ビュー") && (
                  <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[12px] font-medium text-[#e2e8f0]">
                          デフォルト視点（ビューリセット時の初期角度）
                        </div>
                        <div className="text-[10.5px] text-[#8b95a7] mt-0.5">
                          3Dビュー右上の「視点リセット」ボタンを押したときに戻る基準角度を設定します
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onResetCameraViews}
                        className="px-2.5 py-1 rounded-md bg-[#0c4a6e]/65 hover:bg-[#0284c7] border border-[#38bdf8]/45 text-[10.5px] font-medium text-[#e0f2fe] flex items-center gap-1 shrink-0 transition-colors"
                        title="この設定の視点へ今すぐビューをリセットします"
                      >
                        <RotateCcw className="w-3 h-3" />
                        今すぐ適用
                      </button>
                    </div>

                    {/* メインビュー既定視点 */}
                    <div className="space-y-1">
                      <div className="text-[10.5px] text-[#94a3b8] font-medium">
                        メインビュー（1面表示 / 分割時の下段メイン）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {DEFAULT_VIEW_ANGLE_OPTIONS.map((opt) => {
                          const active = preferences.defaultMainView === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => onUpdatePreferences({ defaultMainView: opt.value })}
                              className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                                active
                                  ? "bg-[#0284c7] border-[#38bdf8] text-white"
                                  : "bg-[#151821] border-[#2b3140] text-[#94a3b8] hover:text-white hover:border-[#475569]"
                              }`}
                              title={opt.label}
                            >
                              {opt.shortLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 3面/4面分割時のサブペイン既定視点 */}
                    <div className="pt-2 border-t border-[#262b38] grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          ["defaultSub1View", "サブ1（左上）"],
                          ["defaultSub2View", "サブ2（上中央 / 右上）"],
                          ["defaultSub3View", "サブ3（4面時 右上）"],
                        ] as const
                      ).map(([key, label]) => (
                        <label key={key} className="space-y-1 block">
                          <span className="text-[10px] text-[#8b95a7] block">{label}</span>
                          <select
                            value={preferences[key]}
                            onChange={(e) =>
                              onUpdatePreferences({
                                [key]: e.target.value as DefaultViewAngle,
                              })
                            }
                            className="w-full bg-[#151821] border border-[#2d3342] focus:border-[#38bdf8] rounded-md px-2 py-1 text-[11px] text-[#e2e8f0] focus:outline-none"
                          >
                            {DEFAULT_VIEW_ANGLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* ==================== 2. 再生・シークバー ==================== */}
            {showSection("playback") && (
              <section className="space-y-3">
                <h3 className="text-[12px] font-semibold text-[#7dd3fc] flex items-center gap-1.5">
                  <PlayCircle className="w-3.5 h-3.5" />
                  トレース再生・シークバー
                </h3>

                {matches("シークバー アニメーション スムーズ 補間 滑らか") && (
                  <SettingRow
                    title="シークバーのスムーズ補間アニメーション"
                    description="再生・コマ送り・工具ジャンプ時のプレイヘッド移動を 60fps で滑らかにアニメーションさせます"
                  >
                    <ToggleSwitch
                      checked={preferences.smoothSeekBar}
                      onChange={(v) => onUpdatePreferences({ smoothSeekBar: v })}
                    />
                  </SettingRow>
                )}

                {matches("再生 速度 倍速 実機 時間") && (
                  <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2">
                    <div>
                      <div className="text-[12px] font-medium text-[#e2e8f0]">トレース再生速度</div>
                      <div className="text-[10.5px] text-[#8b95a7] mt-0.5">
                        1x で実機の計算サイクルタイムと等速再生します（タイムライン上の速度メニューと連動）
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {PLAYBACK_SPEEDS.map((spd) => {
                        const active = playbackSpeed === spd;
                        return (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => onChangePlaybackSpeed(spd)}
                            className={`px-2.5 py-1 rounded-md font-mono text-[11px] border transition-colors ${
                              active
                                ? "bg-[#0284c7] border-[#38bdf8] text-white font-semibold"
                                : "bg-[#151821] border-[#2c3242] text-[#cbd5e1] hover:border-[#475569] hover:text-white"
                            }`}
                          >
                            {spd}x
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {matches("工具交換 atc m06 スキップ 省略 待ち時間") && (
                  <SettingRow
                    title="工具交換 (M06) の待ち時間を省略"
                    description="ON にすると再生中の ATC 待機時間を瞬時にスキップして加工動作だけを確認できます"
                  >
                    <ToggleSwitch
                      checked={skipToolChangeTime}
                      onChange={onToggleSkipToolChangeTime}
                    />
                  </SettingRow>
                )}

                {matches("未来 パス 隠す トレース クリップ 3d 工具 モデル") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="再生中は未加工パス（未来の軌道）を隠す"
                      description="現在の工具位置までの加工済み軌道だけを表示し、加工順序を追いやすくします"
                    >
                      <ToggleSwitch
                        checked={displayOptions.traceClipFuture}
                        onChange={(v) => onUpdateDisplayOptions({ traceClipFuture: v })}
                      />
                    </SettingRow>

                    <SettingRow
                      title="3D 工具モデルを表示"
                      description="トレース中にエンドミル・ドリル等の 3D 工具形状と回転アニメーションを表示します"
                    >
                      <ToggleSwitch
                        checked={displayOptions.showToolModel}
                        onChange={(v) => onUpdateDisplayOptions({ showToolModel: v })}
                      />
                    </SettingRow>
                  </div>
                )}
              </section>
            )}

            {/* ==================== 3. エディタ・ファイル ==================== */}
            {showSection("editor") && (
              <section className="space-y-3">
                <h3 className="text-[12px] font-semibold text-[#7dd3fc] flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5" />
                  NC エディタ・ファイル
                </h3>

                {matches("文字 サイズ フォント 書体 ファミリー エディタ 大きさ 等幅") && (
                  <div className="space-y-2">
                    <SliderRow
                      title="エディタ文字サイズ"
                      description="NC プログラム本文のフォントサイズ（エディタ右上の A- / A+ と連動）"
                      value={editorFontSize}
                      min={9}
                      max={24}
                      step={1}
                      displayValue={`${editorFontSize} px`}
                      minLabel="9 px (コンパクト)"
                      maxLabel="24 px (タブレット・現場向け大きく)"
                      isModified={editorFontSize !== 13}
                      onReset={() => onChangeEditorFontSize(13)}
                      onChange={onChangeEditorFontSize}
                    />

                    {/* エディタフォント設定 */}
                    <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[#e2e8f0] flex items-center gap-1.5">
                            <Type className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                            <span>エディタフォント</span>
                          </div>
                          <div className="text-[10.5px] text-[#8b95a7] mt-0.5">
                            プリセット選択、またはPCにインストール済みの任意フォント名を指定できます
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!preferences.editorFontFamily}
                          onClick={() => onUpdatePreferences({ editorFontFamily: "" })}
                          title="標準等幅フォントへ戻す"
                          className={`p-1 rounded shrink-0 transition-colors ${
                            preferences.editorFontFamily
                              ? "text-[#94a3b8] hover:text-white hover:bg-[#2b3140]"
                              : "text-[#3f4656] cursor-default"
                          }`}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="space-y-1 block">
                          <span className="text-[10px] text-[#8b95a7] block">おすすめプリセット</span>
                          <select
                            value={
                              EDITOR_FONT_PRESETS.some(
                                (p) => p.value === preferences.editorFontFamily,
                              )
                                ? preferences.editorFontFamily
                                : "__custom__"
                            }
                            onChange={(e) => {
                              if (e.target.value !== "__custom__") {
                                onUpdatePreferences({ editorFontFamily: e.target.value });
                              }
                            }}
                            className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded-md px-2 py-1.5 text-[11px] text-[#e2e8f0] focus:outline-none"
                          >
                            {EDITOR_FONT_PRESETS.map((preset) => (
                              <option key={preset.id} value={preset.value}>
                                {preset.label}
                              </option>
                            ))}
                            {!EDITOR_FONT_PRESETS.some(
                              (p) => p.value === preferences.editorFontFamily,
                            ) && <option value="__custom__">カスタム指定</option>}
                          </select>
                        </label>

                        <label className="space-y-1 block">
                          <span className="text-[10px] text-[#8b95a7] block">
                            フォント名カスタム指定（空欄で既定）
                          </span>
                          <input
                            type="text"
                            value={preferences.editorFontFamily}
                            onChange={(e) =>
                              onUpdatePreferences({ editorFontFamily: e.target.value })
                            }
                            placeholder='例: "BIZ UDGothic", Consolas, monospace'
                            className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded-md px-2 py-1.5 font-mono text-[11px] text-[#e2e8f0] placeholder:text-[#5b6475] focus:outline-none"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="px-3 py-2 rounded-lg bg-[#14171f] border border-[#2a2f3d] overflow-hidden">
                      <div className="text-[9.5px] text-[#64748b] mb-1 font-sans flex items-center justify-between gap-2">
                        <span>プレビュー ({editorFontSize}px)</span>
                        <span className="font-mono truncate max-w-[340px] text-[#788296]">
                          {preferences.editorFontFamily.trim() || "システム標準等幅"}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: `${editorFontSize}px`,
                          fontFamily: resolveEditorFontFamily(preferences.editorFontFamily),
                          lineHeight: 1.55,
                        }}
                      >
                        <div>
                          <span className="text-[#c586c0]">T01</span>{" "}
                          <span className="text-[#dcdcaa]">M06</span>{" "}
                          <span className="text-[#6a9955]">(EM10-4F FINISH 0O1Il)</span>
                        </div>
                        <div>
                          <span className="text-[#569cd6]">G54 G00</span>{" "}
                          <span className="text-[#9cdcfe]">X50.000 Y25.000</span>{" "}
                          <span className="text-[#b5cea8]">S6000</span>{" "}
                          <span className="text-[#dcdcaa]">M03</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {matches("折り返し word wrap スクロール 追従 自動 トレース リンク シークバー 連動") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="エディタと 3D シークバーを連動リンク"
                      description="ON: エディタの行クリックで3Dシークバーが連動移動し、トレースも追従します。OFF: 編集中にシーク位置や3D表示を固定できます（エディタ上部でも切替可）"
                    >
                      <ToggleSwitch
                        checked={preferences.editorLinkSeekBar}
                        onChange={(v) => onUpdatePreferences({ editorLinkSeekBar: v })}
                      />
                    </SettingRow>

                    <SettingRow
                      title="長い行を折り返して表示 (Word Wrap)"
                      description="コメントや長いマクロ式を横スクロールせずにウィンドウ幅で折り返します"
                    >
                      <ToggleSwitch
                        checked={preferences.editorWordWrap}
                        onChange={(v) => onUpdatePreferences({ editorWordWrap: v })}
                      />
                    </SettingRow>

                    <SettingRow
                      title="トレース再生時に現在行へ自動追従"
                      description="再生やシークに合わせてエディタのスクロール位置を現在実行中のブロックへ自動追従します（シークバー連動 ON 時に有効）"
                    >
                      <ToggleSwitch
                        checked={preferences.editorFollowTrace}
                        onChange={(v) => onUpdatePreferences({ editorFollowTrace: v })}
                        disabled={!preferences.editorLinkSeekBar}
                      />
                    </SettingRow>
                  </div>
                )}

                {matches("文字コード デフォ デフォルト エンコーディング utf-8 shift-jis sjis 監視 自動 リロード 保存") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="デフォルト文字コード"
                      description="新規作成・英数字のみのファイル読込・拡張ツール保存時に既定で使用する文字コード（既定: Shift-JIS）"
                    >
                      <div className="inline-flex rounded-lg bg-[#14171f] border border-[#2d3342] p-0.5 text-[11px] font-mono">
                        {(["Shift-JIS", "UTF-8"] as const).map((enc) => (
                          <button
                            key={enc}
                            type="button"
                            onClick={() => onUpdatePreferences({ defaultEncoding: enc })}
                            className={`px-2.5 py-1 rounded-md transition-colors ${
                              preferences.defaultEncoding === enc
                                ? "bg-[#0284c7] text-white font-semibold"
                                : "text-[#94a3b8] hover:text-white"
                            }`}
                          >
                            {enc}
                          </button>
                        ))}
                      </div>
                    </SettingRow>

                    <SettingRow
                      title="外部ファイル変更の自動監視 (既定)"
                      description="CAM や外部エディタでファイルを保存したときに自動で再読み込みします"
                    >
                      <ToggleSwitch
                        checked={preferences.defaultWatchExternal}
                        onChange={(v) => onUpdatePreferences({ defaultWatchExternal: v })}
                      />
                    </SettingRow>
                  </div>
                )}
              </section>
            )}

            {/* ==================== 3.5. グローバル Sim 置換 ==================== */}
            {showSection("sim_replace") && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-semibold text-[#7dd3fc] flex items-center gap-1.5">
                    <Replace className="w-3.5 h-3.5" />
                    グローバル Sim 置換（全マシン共通・解析専用）
                  </h3>
                  <span className="text-[10.5px] font-mono text-[#788296]">
                    有効 {globalSimRules.filter((r) => r.enabled && r.pattern).length} /{" "}
                    {globalSimRules.length} 件
                  </span>
                </div>

                {matches("グローバル sim シミュレート シミュレーション 置換 特殊 gコード 共通 解析") && (
                  <div className="space-y-3">
                    <div className="px-3 py-2 rounded-lg bg-[#0c4a6e]/25 border border-[#38bdf8]/35 text-[11px] text-[#cbd5e1] leading-relaxed">
                      マシンプロファイルを切り替えても常に適用される<strong className="text-white">シミュレーション専用</strong>の置換ルールです。元の NC ファイルやエディタ本文は一切書き換えず、3D 解析・外部サブプロ展開時のみ内部で変換します。
                      <div className="text-[10px] text-[#94a3b8] mt-1">
                        適用順：<strong>① グローバル Sim 置換（上から順）</strong> → ② 選択中マシンの Sim 置換
                      </div>
                    </div>

                    {globalSimRules.length === 0 ? (
                      <div className="py-5 px-3 rounded-lg bg-[#1d2029]/60 border border-dashed border-[#2f3545] text-center text-[11px] text-[#788296]">
                        グローバル Sim 置換ルールはまだ登録されていません（下のフォームから追加できます）
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {globalSimRules.map((rule, idx) => {
                          const regexErr = validateSimRegex(rule.pattern, rule.useRegex);
                          return (
                            <div
                              key={rule.id}
                              className={`p-2.5 rounded-lg border space-y-2 transition-colors ${
                                regexErr
                                  ? "bg-[#3a1616]/50 border-[#ef4444]"
                                  : rule.enabled
                                    ? "bg-[#1d2029]/85 border-[#2f3a4f]"
                                    : "bg-[#171921] border-[#252934] opacity-60"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={rule.enabled}
                                    onChange={(e) =>
                                      handleUpdateGlobalSimRule(rule.id, {
                                        enabled: e.target.checked,
                                      })
                                    }
                                    className="accent-[#38bdf8] shrink-0"
                                  />
                                  <span className="text-[10px] font-mono text-[#6e7789] shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    value={rule.name}
                                    onChange={(e) =>
                                      handleUpdateGlobalSimRule(rule.id, { name: e.target.value })
                                    }
                                    placeholder="ルール名"
                                    className="flex-1 min-w-0 bg-transparent border-b border-transparent focus:border-[#38bdf8] text-[11.5px] font-medium text-[#e2e8f0] focus:outline-none py-0.5"
                                  />
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {globalSimRules.length > 1 && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={idx === 0}
                                        onClick={() => handleMoveGlobalSimRule(idx, idx - 1)}
                                        className="p-1 rounded text-[#788296] hover:text-white hover:bg-[#2a3040] disabled:opacity-25 disabled:hover:bg-transparent"
                                        title="適用順を1つ上へ"
                                      >
                                        <ArrowUp className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === globalSimRules.length - 1}
                                        onClick={() => handleMoveGlobalSimRule(idx, idx + 1)}
                                        className="p-1 rounded text-[#788296] hover:text-white hover:bg-[#2a3040] disabled:opacity-25 disabled:hover:bg-transparent"
                                        title="適用順を1つ下へ"
                                      >
                                        <ArrowDown className="w-3 h-3" />
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateGlobalSimRule(rule.id, {
                                        useRegex: !rule.useRegex,
                                      })
                                    }
                                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] border transition-colors ${
                                      rule.useRegex
                                        ? "bg-[#0c4a6e] border-[#38bdf8] text-[#bae6fd]"
                                        : "bg-[#14171f] border-[#2e3445] text-[#788296] hover:text-white"
                                    }`}
                                    title="正規表現モード切替"
                                  >
                                    .* 正規表現
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteGlobalSimRule(rule.id)}
                                    className="p-1 rounded text-[#8e95a2] hover:text-[#f87171] hover:bg-[#2a3040]"
                                    title="ルールを削除"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px]">
                                <input
                                  type="text"
                                  value={rule.pattern}
                                  onChange={(e) =>
                                    handleUpdateGlobalSimRule(rule.id, { pattern: e.target.value })
                                  }
                                  placeholder="置換前パターン"
                                  className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded px-2 py-1 text-[#fca5a5] focus:outline-none"
                                />
                                <input
                                  type="text"
                                  value={rule.replacement}
                                  onChange={(e) =>
                                    handleUpdateGlobalSimRule(rule.id, {
                                      replacement: e.target.value,
                                    })
                                  }
                                  placeholder="置換後 (空欄で無視・除去)"
                                  className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded px-2 py-1 text-[#86efac] focus:outline-none"
                                />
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
                    )}

                    {/* 新規グローバル Sim 置換ルール追加 */}
                    <div className="p-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2">
                      <div className="text-[11px] font-semibold text-[#9cdcfe]">
                        新しいグローバル Sim 置換ルールを追加
                      </div>
                      <input
                        type="text"
                        placeholder="ルール名 (例: 共通パレット退避を無効化)"
                        value={newGSimName}
                        onChange={(e) => setNewGSimName(e.target.value)}
                        className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded-md px-2.5 py-1.5 text-[11.5px] text-white focus:outline-none"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono">
                        <input
                          type="text"
                          placeholder="置換前 (例: G91X650.Y-99.5)"
                          value={newGSimPattern}
                          onChange={(e) => setNewGSimPattern(e.target.value)}
                          className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded-md px-2.5 py-1.5 text-[11px] text-[#fca5a5] focus:outline-none"
                        />
                        <input
                          type="text"
                          placeholder="置換後 (例: G91X0.Y0. / 空欄で除去)"
                          value={newGSimReplacement}
                          onChange={(e) => setNewGSimReplacement(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleAddGlobalSimRule();
                          }}
                          className="w-full bg-[#14171f] border border-[#2d3342] focus:border-[#38bdf8] rounded-md px-2.5 py-1.5 text-[11px] text-[#86efac] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[#cbd5e1]">
                          <input
                            type="checkbox"
                            checked={newGSimRegex}
                            onChange={(e) => setNewGSimRegex(e.target.checked)}
                            className="accent-[#38bdf8]"
                          />
                          <span>正規表現を使用（大文字小文字無視）</span>
                        </label>
                        <button
                          type="button"
                          onClick={handleAddGlobalSimRule}
                          disabled={!newGSimPattern.trim()}
                          className="px-3 py-1 rounded-md bg-[#0284c7] hover:bg-[#0ea5e9] disabled:opacity-40 text-white text-[11px] font-medium flex items-center gap-1 transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          ルールを追加
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* ==================== 4. ファンクションキー (F1〜F12) ==================== */}
            {showSection("shortcuts") && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-semibold text-[#7dd3fc] flex items-center gap-1.5">
                    <Keyboard className="w-3.5 h-3.5" />
                    ファンクションキー割り当て (F1〜F12)
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePreferences({ functionKeys: { ...DEFAULT_FUNCTION_KEY_MAP } })
                    }
                    className="text-[10.5px] text-[#94a3b8] hover:text-white flex items-center gap-1 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    既定に戻す
                  </button>
                </div>

                {matches("ファンクション キー f1 f2 f3 f4 f5 f6 f7 f8 f9 f10 f11 f12 ショートカット 割り当て") && (
                  <div className="space-y-2">
                    <p className="text-[10.5px] text-[#8b95a7] leading-relaxed">
                      各ファンクションキーを押したときに実行する機能を自由に割り当てられます（エディタ編集中でも即座に反応します）。
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {FUNCTION_KEYS.map((fk) => {
                        const currentAction = preferences.functionKeys[fk];
                        const isModified = currentAction !== DEFAULT_FUNCTION_KEY_MAP[fk];
                        return (
                          <div
                            key={fk}
                            className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d]"
                          >
                            <kbd className="w-10 py-1 rounded-md bg-[#12151e] border border-[#323a4c] text-center font-mono text-[11px] font-semibold text-[#7dd3fc] shrink-0 shadow-inner">
                              {fk}
                            </kbd>
                            <select
                              value={currentAction}
                              onChange={(e) =>
                                handleChangeFunctionKey(fk, e.target.value as FunctionKeyAction)
                              }
                              className="flex-1 min-w-0 px-2 py-1 rounded bg-[#14171f] border border-[#2d3446] focus:border-[#38bdf8] focus:outline-none text-[11px] text-[#e2e8f0]"
                            >
                              {FUNCTION_KEY_ACTION_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!isModified}
                              onClick={() =>
                                handleChangeFunctionKey(fk, DEFAULT_FUNCTION_KEY_MAP[fk])
                              }
                              title="このキーを初期値へ戻す"
                              className={`p-1 rounded shrink-0 transition-colors ${
                                isModified
                                  ? "text-[#94a3b8] hover:text-white hover:bg-[#2b3140]"
                                  : "text-[#3a4152] cursor-default"
                              }`}
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* ==================== 5. 外観・一般・データ管理 ==================== */}
            {showSection("general") && (
              <section className="space-y-3">
                <h3 className="text-[12px] font-semibold text-[#7dd3fc] flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  外観・一般・データ管理
                </h3>

                {/* 外観テーマ（ダーク / ライト / OS連動） */}
                {matches("外観 テーマ ダーク ライト os 連動 色 モード 白 黒") && (
                  <SettingRow
                    title="UI カラーテーマ"
                    description="アプリ全体の配色をダーク・ライト・OS設定に連動から選べます（3Dビュー背景は3D設定で個別に変更可能）"
                  >
                    <div className="inline-flex rounded-lg bg-[#14171f] border border-[#2d3342] p-0.5 text-[11px]">
                      {(
                        [
                          { id: "dark" as UiThemeMode, label: "ダーク", Icon: Moon },
                          { id: "light" as UiThemeMode, label: "ライト", Icon: Sun },
                          { id: "system" as UiThemeMode, label: "OS連動", Icon: Monitor },
                        ] as const
                      ).map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onUpdatePreferences({ uiTheme: id })}
                          className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition-colors ${
                            preferences.uiTheme === id
                              ? "bg-[#0284c7] text-white font-medium"
                              : "text-[#94a3b8] hover:text-white"
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                )}

                {/* リキッドグラス効果（透過ガラス ON / ソリッド OFF） */}
                {matches("外観 ガラス グラス リキッド 透過 透明 ぼかし ソリッド 効果 視認性 軽量") && (
                  <SettingRow
                    title="グラス効果（リキッドグラス）"
                    description="3Dビューポート上のツールバー・DRO・シークバーの透過ガラス効果を切替えます（OFFで不透明ソリッド表示）"
                  >
                    <div className="inline-flex rounded-lg bg-[#14171f] border border-[#2d3342] p-0.5 text-[11px]">
                      {(
                        [
                          { val: true, label: "グラス ON" },
                          { val: false, label: "オフ (ソリッド)" },
                        ] as const
                      ).map(({ val, label }) => (
                        <button
                          key={String(val)}
                          type="button"
                          onClick={() => onUpdatePreferences({ liquidGlass: val })}
                          className={`px-2.5 py-1 rounded-md transition-colors ${
                            preferences.liquidGlass === val
                              ? "bg-[#0284c7] text-white font-medium"
                              : "text-[#94a3b8] hover:text-white"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                )}

                {/* GUI 拡大率（表示倍率・老眼対策） */}
                {matches("拡大率 ズーム 倍率 文字 サイズ 老眼 見やすい gui スケール 大きさ") && (
                  <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[#e2e8f0] flex items-center gap-1.5">
                          <ZoomIn className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                          <span>GUI 全体の拡大率（表示倍率）</span>
                        </div>
                        <div className="text-[10.5px] text-[#8b95a7] mt-0.5 leading-relaxed">
                          文字・ボタン・メニューなど UI 全体の大きさを 80%〜150% で調整できます（高解像度モニターや老眼対策に便利）
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 rounded bg-[#14171f] border border-[#2f3646] font-mono text-[11px] text-[#7dd3fc] tabular-nums">
                          {Math.round(preferences.uiScale * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdatePreferences({ uiScale: 1.0 })}
                          disabled={Math.abs(preferences.uiScale - 1.0) < 0.01}
                          title="100% (標準) に戻す"
                          className={`p-1 rounded transition-colors ${
                            Math.abs(preferences.uiScale - 1.0) >= 0.01
                              ? "text-[#94a3b8] hover:text-white hover:bg-[#2b3140]"
                              : "text-[#3f4656] cursor-default"
                          }`}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0.8}
                      max={1.5}
                      step={0.05}
                      value={preferences.uiScale}
                      onChange={(e) =>
                        onUpdatePreferences({ uiScale: Number(Number(e.target.value).toFixed(2)) })
                      }
                      className="w-full h-1.5 accent-[#38bdf8] bg-[#2a3040] rounded-lg cursor-pointer"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {[0.85, 1.0, 1.1, 1.25, 1.4].map((scale) => {
                          const active = Math.abs(preferences.uiScale - scale) < 0.01;
                          return (
                            <button
                              key={scale}
                              type="button"
                              onClick={() => onUpdatePreferences({ uiScale: scale })}
                              className={`px-2 py-0.5 rounded text-[10.5px] font-mono border transition-colors ${
                                active
                                  ? "bg-[#0284c7] border-[#38bdf8] text-white font-semibold"
                                  : "bg-[#14171f] border-[#2c3242] text-[#94a3b8] hover:text-white hover:border-[#475569]"
                              }`}
                            >
                              {Math.round(scale * 100)}%
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-[9.5px] text-[#6e7789]">80% 〜 150%</span>
                    </div>
                  </div>
                )}

                {/* タブ動作設定（シングルモード / 複数タブ終了警告） */}
                {matches("タブ シングル モード 複数 閉じる 終了 警告 確認") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="複数ファイル タブ機能を有効にする（OFF でシングルモード）"
                      description="OFF にするとタブバーを非表示にし、常に 1 ファイルだけを開くシンプルなシングルモードで動作します"
                    >
                      <ToggleSwitch
                        checked={preferences.enableTabMode}
                        onChange={(v) => onUpdatePreferences({ enableTabMode: v })}
                      />
                    </SettingRow>
                    <SettingRow
                      title="複数タブを開いているとき終了前に警告を表示"
                      description="2 個以上のタブが開いた状態でウィンドウを閉じる・アプリを終了する際に確認ダイアログを表示します"
                      disabled={!preferences.enableTabMode}
                    >
                      <ToggleSwitch
                        checked={preferences.confirmCloseMultiTabs}
                        disabled={!preferences.enableTabMode}
                        onChange={(v) => onUpdatePreferences({ confirmCloseMultiTabs: v })}
                      />
                    </SettingRow>
                  </div>
                )}

                {/* タイトルバー右上の表示項目カスタマイズ */}
                {matches(
                  "右上 タイトルバー ツールバー ヘッダー 表示 置換 定型文 自動監視 マシン レイアウト ボタン カスタマイズ",
                ) && (
                  <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[#e2e8f0] flex items-center gap-1.5">
                          <LayoutGrid className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                          <span>タイトルバー右上の表示項目</span>
                        </div>
                        <div className="text-[10.5px] text-[#8b95a7] mt-0.5">
                          画面右上に配置するクイック操作ボタンの表示 / 非表示を自由に選べます
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePreferences({ topBarWidgets: { ...DEFAULT_TOP_BAR_WIDGETS } })
                        }
                        className="text-[10.5px] text-[#94a3b8] hover:text-white flex items-center gap-1 shrink-0 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        全表示
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {TOP_BAR_WIDGET_ITEMS.map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-md bg-[#14171f]/80 border border-[#262c3b]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[11.5px] font-medium text-[#e2e8f0]">
                              {item.label}
                            </div>
                            <div className="text-[10px] text-[#7f8a9d] leading-snug">
                              {item.description}
                            </div>
                          </div>
                          <ToggleSwitch
                            checked={preferences.topBarWidgets[item.key]}
                            onChange={(v) => handleToggleTopBarWidget(item.key, v)}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* すべての設定を一括エクスポート・インポート */}
                {matches(
                  "一括 バックアップ 移行 エクスポート インポート すべて 全部 設定 マシン 置換 定型文 json",
                ) && (
                  <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#38bdf8]/35 space-y-2.5">
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[#e2e8f0] flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                        <span>すべての設定を一括バックアップ / 復元</span>
                      </div>
                      <div className="text-[10.5px] text-[#8b95a7] mt-0.5 leading-relaxed">
                        アプリ環境設定（フォント・右上表示・Fキー・グローバルSim置換）・全マシンプロファイル・置換ルール・定型文・表示/再生/自動停止設定を 1 つの JSON ファイルにまとめて保存・別 PC へ丸ごと移行できます。
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={onExportAllSettings}
                        className="px-3 py-2 rounded-lg bg-[#0c4a6e]/55 hover:bg-[#0284c7] border border-[#38bdf8]/50 text-[#e0f2fe] text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[#7dd3fc]" />
                        すべての設定をエクスポート (JSON)
                      </button>
                      <button
                        type="button"
                        onClick={onImportAllSettings}
                        className="px-3 py-2 rounded-lg bg-[#1e2432] hover:bg-[#2a3347] border border-[#3b4459] text-[#e2e8f0] hover:text-white text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#4ade80]" />
                        バックアップから一括インポート...
                      </button>
                    </div>
                  </div>
                )}

                {matches("複数 起動 禁止 二重 単一 インスタンス ウィンドウ") && (
                  <div className="space-y-1.5">
                    <SettingRow
                      title="複数起動を禁止する（単一インスタンス）"
                      description="起動中に別ファイルをダブルクリックやショートカットへ D&D した際、ウィンドウを増やさず既存ウィンドウで開きます（変更は次回起動から反映）"
                    >
                      <ToggleSwitch
                        checked={preferences.singleInstance}
                        onChange={(v) => void handleToggleSingleInstance(v)}
                      />
                    </SettingRow>
                    {singleInstanceNotice && (
                      <div className="text-[10.5px] px-2.5 py-1 rounded bg-[#0c4a6e]/35 border border-[#38bdf8]/40 text-[#bae6fd]">
                        {singleInstanceNotice}
                      </div>
                    )}
                  </div>
                )}

                {matches("拡張 プラグイン c-saw csaw ノコ gコード 生成 右クリック") && (
                  <SettingRow
                    title="拡張機能: C-SAW Gコード生成"
                    description="エディタの右クリックメニューと編集メニューに丸鋸（C-SAW）Gコード生成＆PRECUT合成ツールを追加します"
                  >
                    <div className="flex items-center gap-2">
                      {preferences.extCsawEnabled && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenCsawGenerator();
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[11px] text-[#7dd3fc] hover:text-white flex items-center gap-1 transition-colors"
                        >
                          <Disc3 className="w-3 h-3" />
                          開く
                        </button>
                      )}
                      <ToggleSwitch
                        checked={preferences.extCsawEnabled}
                        onChange={(v) => onUpdatePreferences({ extCsawEnabled: v })}
                      />
                    </div>
                  </SettingRow>
                )}

                {matches("拡張 プラグイン 結合 分割 マージ スプリット nc o番号 サブプロ 文字数") && (
                  <SettingRow
                    title="拡張機能: NCファイル結合・分割ツール"
                    description="本体から独立して複数NCの結合（容量・文字数・サブプロ欠損チェック付）やO番号単位の自動分割・コメント命名を行えます"
                  >
                    <div className="flex items-center gap-2">
                      {preferences.extNcMergeSplitEnabled && onOpenNcMergeSplit && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenNcMergeSplit();
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[11px] text-[#7dd3fc] hover:text-white flex items-center gap-1 transition-colors"
                        >
                          <Combine className="w-3 h-3" />
                          開く
                        </button>
                      )}
                      <ToggleSwitch
                        checked={preferences.extNcMergeSplitEnabled}
                        onChange={(v) => onUpdatePreferences({ extNcMergeSplitEnabled: v })}
                      />
                    </div>
                  </SettingRow>
                )}

                {matches(
                  "関連付け 拡張子 ショートカット ドラッグ ドロップ nc dnc tap gcode ダブルクリック 既定 アプリ",
                ) && (
                  <div className="py-2.5 px-3 rounded-lg bg-[#1d2029]/80 border border-[#2a2f3d] space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[#e2e8f0] flex items-center gap-1.5">
                          <Link2 className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                          <span>ファイル関連付け ＆ ショートカット起動</span>
                        </div>
                        <div className="text-[10.5px] text-[#8b95a7] mt-0.5 leading-relaxed">
                          デスクトップ等のショートカットへ NC ファイルをドラッグ＆ドロップして直接開けます。
                          {assocStatus?.supported
                            ? " よく使う拡張子を関連付けるとダブルクリックでも TomboGCoder で開けます（管理者権限不要）。"
                            : " macOS 版はアプリバンドルに NC 拡張子を登録済みのため、Dock やアイコンへの D&D・「このアプリケーションで開く」に対応しています。"}
                        </div>
                      </div>
                    </div>

                    {assocStatus?.supported ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {ASSOCIATABLE_NC_EXTENSIONS.map((ext) => {
                            const checked = selectedExts.includes(ext);
                            const registered = assocStatus.associatedExtensions.includes(ext);
                            return (
                              <button
                                key={ext}
                                type="button"
                                onClick={() => toggleExtSelection(ext)}
                                className={`px-2 py-1 rounded-md border font-mono text-[11px] flex items-center gap-1.5 transition-colors ${
                                  checked
                                    ? "bg-[#0c4a6e]/65 border-[#38bdf8]/75 text-white font-semibold"
                                    : "bg-[#151821] border-[#2c3242] text-[#94a3b8] hover:border-[#475569] hover:text-white"
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    registered
                                      ? "bg-[#4ade80]"
                                      : checked
                                        ? "bg-[#38bdf8]"
                                        : "bg-[#3f4656]"
                                  }`}
                                />
                                <span>.{ext}</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <button
                              type="button"
                              onClick={() => {
                                setAssocMessage(null);
                                setSelectedExts(["nc", "dnc"]);
                              }}
                              className="px-2 py-0.5 rounded bg-[#232836] hover:bg-[#2d3447] text-[#cbd5e1] transition-colors"
                            >
                              標準 (.nc / .dnc)
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAssocMessage(null);
                                setSelectedExts([...ASSOCIATABLE_NC_EXTENSIONS]);
                              }}
                              className="px-2 py-0.5 rounded bg-[#232836] hover:bg-[#2d3447] text-[#cbd5e1] transition-colors"
                            >
                              すべて選択
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAssocMessage(null);
                                setSelectedExts([]);
                              }}
                              className="px-2 py-0.5 rounded bg-[#232836] hover:bg-[#2d3447] text-[#94a3b8] hover:text-white transition-colors"
                            >
                              すべて解除
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={assocBusy || !assocHasChanges}
                            onClick={() => void handleApplyAssociations()}
                            className={`px-3 py-1 rounded-md text-[11px] font-medium transition-colors ${
                              assocHasChanges
                                ? "bg-[#0284c7] hover:bg-[#0ea5e9] text-white shadow"
                                : "bg-[#232836] text-[#64748b] cursor-default"
                            } disabled:opacity-50`}
                          >
                            {assocBusy ? "適用中..." : "関連付けを適用"}
                          </button>
                        </div>

                        {assocMessage && (
                          <div
                            className={`text-[10.5px] px-2 py-1 rounded border ${
                              assocMessage.kind === "ok"
                                ? "bg-[#14532d]/35 border-[#22c55e]/45 text-[#86efac]"
                                : "bg-[#7f1d1d]/35 border-[#ef4444]/45 text-[#fecaca]"
                            }`}
                          >
                            {assocMessage.text}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1.5 text-[10.5px] text-[#94a3b8]">
                        <div className="flex flex-wrap gap-1">
                          {ASSOCIATABLE_NC_EXTENSIONS.map((ext) => (
                            <span
                              key={ext}
                              className="px-1.5 py-0.5 rounded bg-[#14171f] border border-[#2c3242] font-mono text-[10px] text-[#7dd3fc]"
                            >
                              .{ext}
                            </span>
                          ))}
                        </div>
                        <p className="text-[10px] text-[#7c8594] leading-relaxed">
                          {isTauriRuntime()
                            ? "Finder で対象ファイルを右クリック →「情報を見る」→「このアプリケーションで開く」で TomboGCoder を選び「すべてを変更」するとダブルクリック起動できます。"
                            : "ファイル関連付け設定はデスクトップアプリ版で利用できます。"}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {matches("アップデート 更新 自動 確認 バージョン") && (
                  <SettingRow
                    title="起動時にアップデートを自動確認"
                    description="デスクトップ版起動時に最新リリースがあるかバックグラウンドで確認します"
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onCheckForUpdates();
                        }}
                        className="px-2.5 py-1 rounded-md bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[11px] text-[#cbd5e1] hover:text-white flex items-center gap-1 transition-colors"
                      >
                        <ArrowDownToLine className="w-3 h-3 text-[#38bdf8]" />
                        今すぐ確認
                      </button>
                      <ToggleSwitch
                        checked={preferences.autoCheckUpdate}
                        onChange={(v) => onUpdatePreferences({ autoCheckUpdate: v })}
                      />
                    </div>
                  </SettingRow>
                )}

                {matches("カメラ 角度 リセット 履歴 クリア 初期化 データ") && (
                  <div className="space-y-2">
                    <SettingRow
                      title="記憶済みカメラ角度を初期位置へリセット"
                      description="各ペインの自由回転角度を既定の ISO / XY / XZ / YZ に戻します"
                    >
                      <button
                        type="button"
                        onClick={onResetCameraViews}
                        className="px-2.5 py-1 rounded-md bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[11px] text-[#cbd5e1] hover:text-white flex items-center gap-1 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        角度をリセット
                      </button>
                    </SettingRow>

                    <SettingRow
                      title="最近開いたファイルの履歴をクリア"
                      description={`スタート画面・ファイルメニューに表示される履歴を削除します（現在 ${recentFilesCount} 件）`}
                    >
                      <button
                        type="button"
                        disabled={recentFilesCount === 0}
                        onClick={onClearRecentFiles}
                        className="px-2.5 py-1 rounded-md bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[11px] text-[#cbd5e1] hover:text-white disabled:opacity-40 flex items-center gap-1 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        履歴を削除
                      </button>
                    </SettingRow>

                    <SettingRow
                      title="アプリ環境設定をすべて初期値へ戻す"
                      description="3D操作・再生・エディタ・右上表示・Fキー設定を初期状態に戻します（※登録済みのマシン設定・置換ルール・グローバルSim置換は保持されます）"
                    >
                      {confirmResetAll ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onResetPreferences();
                              setConfirmResetAll(false);
                            }}
                            className="px-3.5 py-1.5 rounded-lg bg-[#b91c1c] hover:bg-[#dc2626] text-white text-[12px] font-medium transition-colors"
                          >
                            リセット実行
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmResetAll(false)}
                            className="px-3.5 py-1.5 rounded-lg bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[#cbd5e1] hover:text-white text-[12px] font-medium transition-colors"
                          >
                            キャンセル
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmResetAll(true)}
                          className="px-2.5 py-1 rounded-md bg-[#3b1c22]/80 hover:bg-[#5c232d] border border-[#ef4444]/40 text-[11px] text-[#fca5a5] transition-colors"
                        >
                          初期値に戻す
                        </button>
                      )}
                    </SettingRow>
                  </div>
                )}

                {matches("ショートカット ガイド ヘルプ") && (
                  <SettingRow
                    title="キーボードショートカット & 3D操作ガイド"
                    description="登録されているショートカットキーとマウス操作一覧を確認します"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenShortcuts();
                      }}
                      className="px-2.5 py-1 rounded-md bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] text-[11px] text-[#cbd5e1] hover:text-white flex items-center gap-1 transition-colors"
                    >
                      <Keyboard className="w-3 h-3 text-[#38bdf8]" />
                      一覧を開く
                    </button>
                  </SettingRow>
                )}
              </section>
            )}
          </div>
        </div>

        {/* フッター */}
        <div className="px-5 py-3 border-t border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3 shrink-0 text-[11.5px]">
          <div className="flex items-center gap-3">
            <span className="text-[#788296]">すべての変更は自動で保存されます</span>
            {!normalizedQuery && (
              <button
                type="button"
                onClick={handleResetCategory}
                className="text-[#94a3b8] hover:text-[#7dd3fc] flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                このカテゴリを初期値へ
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[100px] px-5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] text-[12.5px] text-white font-semibold shadow-sm transition-colors"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};
