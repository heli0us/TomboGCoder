import type { SidebarTab } from "../components/Sidebar";
import type { BottomTab } from "../components/BottomPanel";
import type { RecentFileEntry } from "../components/TopBar";
import {
  BUILTIN_MACHINE_PROFILES,
  type AutoBreakConfig,
  DEFAULT_AUTO_BREAK,
  DEFAULT_DISPLAY_OPTIONS,
  DEFAULT_MACHINE_CONFIG,
  DEFAULT_NC_SNIPPETS,
  DEFAULT_REPLACE_BATCHES,
  DEFAULT_TOOL_COMMENT_RULES,
  type DisplayOptions,
  type MachineConfig,
  type MachineProfile,
  type NcSnippet,
  type ReplaceBatch,
  type SimReplaceRule,
} from "../types/nc";
import { repairReplaceBatches } from "./replaceEngine";
import {
  type AppPreferences,
  DEFAULT_APP_PREFERENCES,
  DEFAULT_FUNCTION_KEY_MAP,
  DEFAULT_TOP_BAR_WIDGETS,
  FUNCTION_KEYS,
  type FunctionKeyMap,
  type TopBarRightWidgets,
  type ViewportBgTheme,
  isValidDefaultViewAngle,
  isValidFunctionKeyAction,
} from "../types/preferences";

export const APP_PREFERENCES_STORAGE_KEY = "tombo_gcoder_app_preferences_v1";
const DEFAULT_ENCODING_SJIS_MIGRATED_KEY = "tombo_gcoder_default_encoding_sjis_v1";
export const MACHINE_PROFILES_STORAGE_KEY = "tombo_gcoder_machine_profiles_v1";
export const ACTIVE_MACHINE_ID_STORAGE_KEY = "tombo_gcoder_active_machine_id_v1";
export const PLAYBACK_SPEED_STORAGE_KEY = "tombo_gcoder_playback_speed_v1";
export const SKIP_ATC_STORAGE_KEY = "tombo_gcoder_skip_atc_v1";
export const EDITOR_FONT_SIZE_STORAGE_KEY = "tombo_gcoder_editor_font_size_v1";
export const REPLACE_BATCHES_STORAGE_KEY = "tombo_gcoder_replace_batches_v1";
export const NC_SNIPPETS_STORAGE_KEY = "tombo_gcoder_nc_snippets_v1";
export const DISPLAY_OPTIONS_STORAGE_KEY = "tombo_gcoder_display_options_v1";
export const AUTO_BREAK_STORAGE_KEY = "tombo_gcoder_auto_break_v1";
export const UI_LAYOUT_STORAGE_KEY = "tombo_gcoder_ui_layout_v1";
export const RECENT_FILES_STORAGE_KEY = "tombo_gcoder_recent_files_v1";
export const MAX_RECENT_FILES = 8;

export interface SavedUiLayout {
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  sidebarWidth: number;
  editorOpen: boolean;
  editorRatio: number;
  bottomCollapsed: boolean;
  bottomTab: BottomTab;
  bottomHeight: number;
}

const DEFAULT_UI_LAYOUT: SavedUiLayout = {
  sidebarOpen: true,
  sidebarTab: "filter",
  sidebarWidth: 264,
  editorOpen: true,
  editorRatio: 0.34,
  bottomCollapsed: false,
  bottomTab: "cycle",
  bottomHeight: 224,
};

export function loadSavedUiLayout(): SavedUiLayout {
  try {
    const raw = window.localStorage.getItem(UI_LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_UI_LAYOUT;
    const p = JSON.parse(raw) as Partial<SavedUiLayout> & { sidebarTab?: string };
    return {
      sidebarOpen: typeof p.sidebarOpen === "boolean" ? p.sidebarOpen : DEFAULT_UI_LAYOUT.sidebarOpen,
      sidebarTab:
        p.sidebarTab === "filter" ||
        p.sidebarTab === "machine" ||
        p.sidebarTab === "edit" ||
        p.sidebarTab === "debug"
          ? p.sidebarTab
          : p.sidebarTab === "tools"
            ? "machine"
            : DEFAULT_UI_LAYOUT.sidebarTab,
      sidebarWidth:
        typeof p.sidebarWidth === "number"
          ? Math.min(420, Math.max(210, p.sidebarWidth))
          : DEFAULT_UI_LAYOUT.sidebarWidth,
      editorOpen: typeof p.editorOpen === "boolean" ? p.editorOpen : DEFAULT_UI_LAYOUT.editorOpen,
      editorRatio:
        typeof p.editorRatio === "number"
          ? Math.min(0.68, Math.max(0.18, p.editorRatio))
          : DEFAULT_UI_LAYOUT.editorRatio,
      bottomCollapsed:
        typeof p.bottomCollapsed === "boolean"
          ? p.bottomCollapsed
          : DEFAULT_UI_LAYOUT.bottomCollapsed,
      bottomTab:
        p.bottomTab === "cycle" ||
        p.bottomTab === "problems" ||
        p.bottomTab === "modal" ||
        p.bottomTab === "macros"
          ? p.bottomTab
          : DEFAULT_UI_LAYOUT.bottomTab,
      bottomHeight:
        typeof p.bottomHeight === "number"
          ? Math.min(460, Math.max(120, p.bottomHeight))
          : DEFAULT_UI_LAYOUT.bottomHeight,
    };
  } catch {
    return DEFAULT_UI_LAYOUT;
  }
}

const clampNum = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

const isViewportBgTheme = (v: unknown): v is ViewportBgTheme =>
  v === "dark_slate" ||
  v === "deep_navy" ||
  v === "pitch_black" ||
  v === "cad_gray" ||
  v === "light_cad";

function normalizeSimReplaceRules(raw: unknown): SimReplaceRule[] {
  if (!Array.isArray(raw)) return [];
  const out: SimReplaceRule[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const r = item as Partial<SimReplaceRule>;
    if (typeof r.pattern !== "string") return;
    out.push({
      id: typeof r.id === "string" && r.id.trim() ? r.id : `gsim-${Date.now()}-${idx}`,
      name: typeof r.name === "string" ? r.name : r.pattern,
      pattern: r.pattern,
      replacement: typeof r.replacement === "string" ? r.replacement : "",
      useRegex: Boolean(r.useRegex),
      enabled: typeof r.enabled === "boolean" ? r.enabled : true,
    });
  });
  return out;
}

function normalizeTopBarWidgets(raw: unknown): TopBarRightWidgets {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_TOP_BAR_WIDGETS };
  const w = raw as Partial<TopBarRightWidgets>;
  return {
    showWatchExternal:
      typeof w.showWatchExternal === "boolean"
        ? w.showWatchExternal
        : DEFAULT_TOP_BAR_WIDGETS.showWatchExternal,
    showReplaceQuick:
      typeof w.showReplaceQuick === "boolean"
        ? w.showReplaceQuick
        : DEFAULT_TOP_BAR_WIDGETS.showReplaceQuick,
    showSnippetQuick:
      typeof w.showSnippetQuick === "boolean"
        ? w.showSnippetQuick
        : DEFAULT_TOP_BAR_WIDGETS.showSnippetQuick,
    showMachineSelector:
      typeof w.showMachineSelector === "boolean"
        ? w.showMachineSelector
        : DEFAULT_TOP_BAR_WIDGETS.showMachineSelector,
    showLayoutToggles:
      typeof w.showLayoutToggles === "boolean"
        ? w.showLayoutToggles
        : DEFAULT_TOP_BAR_WIDGETS.showLayoutToggles,
  };
}

export function normalizeAppPreferences(raw: Partial<AppPreferences> | null | undefined): AppPreferences {
  const p = raw && typeof raw === "object" ? raw : {};
  return {
    enableCameraInertia:
      typeof p.enableCameraInertia === "boolean"
        ? p.enableCameraInertia
        : DEFAULT_APP_PREFERENCES.enableCameraInertia,
    cameraDamping: clampNum(p.cameraDamping, 0.03, 0.3, DEFAULT_APP_PREFERENCES.cameraDamping),
    enableZoomInertia:
      typeof p.enableZoomInertia === "boolean"
        ? p.enableZoomInertia
        : DEFAULT_APP_PREFERENCES.enableZoomInertia,
    zoomDamping: clampNum(p.zoomDamping, 0.04, 0.3, DEFAULT_APP_PREFERENCES.zoomDamping),
    zoomSpeed: clampNum(p.zoomSpeed, 0.15, 6.0, DEFAULT_APP_PREFERENCES.zoomSpeed),
    invertZoom:
      typeof p.invertZoom === "boolean" ? p.invertZoom : DEFAULT_APP_PREFERENCES.invertZoom,
    zoomToCursor:
      typeof p.zoomToCursor === "boolean" ? p.zoomToCursor : DEFAULT_APP_PREFERENCES.zoomToCursor,
    rotateSpeed: clampNum(p.rotateSpeed, 0.3, 2.5, DEFAULT_APP_PREFERENCES.rotateSpeed),
    panSpeed: clampNum(p.panSpeed, 0.3, 2.5, DEFAULT_APP_PREFERENCES.panSpeed),
    defaultNavMode:
      p.defaultNavMode === "pan" || p.defaultNavMode === "orbit"
        ? p.defaultNavMode
        : DEFAULT_APP_PREFERENCES.defaultNavMode,
    highDpi: typeof p.highDpi === "boolean" ? p.highDpi : DEFAULT_APP_PREFERENCES.highDpi,
    viewportBg: isViewportBgTheme(p.viewportBg)
      ? p.viewportBg
      : DEFAULT_APP_PREFERENCES.viewportBg,
    defaultMainView: isValidDefaultViewAngle(p.defaultMainView)
      ? p.defaultMainView
      : DEFAULT_APP_PREFERENCES.defaultMainView,
    defaultSub1View: isValidDefaultViewAngle(p.defaultSub1View)
      ? p.defaultSub1View
      : DEFAULT_APP_PREFERENCES.defaultSub1View,
    defaultSub2View: isValidDefaultViewAngle(p.defaultSub2View)
      ? p.defaultSub2View
      : DEFAULT_APP_PREFERENCES.defaultSub2View,
    defaultSub3View: isValidDefaultViewAngle(p.defaultSub3View)
      ? p.defaultSub3View
      : DEFAULT_APP_PREFERENCES.defaultSub3View,
    smoothSeekBar:
      typeof p.smoothSeekBar === "boolean"
        ? p.smoothSeekBar
        : DEFAULT_APP_PREFERENCES.smoothSeekBar,
    editorFontFamily:
      typeof p.editorFontFamily === "string"
        ? p.editorFontFamily
        : DEFAULT_APP_PREFERENCES.editorFontFamily,
    editorWordWrap:
      typeof p.editorWordWrap === "boolean"
        ? p.editorWordWrap
        : DEFAULT_APP_PREFERENCES.editorWordWrap,
    editorFollowTrace:
      typeof p.editorFollowTrace === "boolean"
        ? p.editorFollowTrace
        : DEFAULT_APP_PREFERENCES.editorFollowTrace,
    editorLinkSeekBar:
      typeof p.editorLinkSeekBar === "boolean"
        ? p.editorLinkSeekBar
        : DEFAULT_APP_PREFERENCES.editorLinkSeekBar,
    defaultEncoding:
      p.defaultEncoding === "UTF-8" || p.defaultEncoding === "Shift-JIS"
        ? p.defaultEncoding
        : DEFAULT_APP_PREFERENCES.defaultEncoding,
    defaultWatchExternal:
      typeof p.defaultWatchExternal === "boolean"
        ? p.defaultWatchExternal
        : DEFAULT_APP_PREFERENCES.defaultWatchExternal,
    globalSimReplaceRules: normalizeSimReplaceRules(p.globalSimReplaceRules),
    topBarWidgets: normalizeTopBarWidgets(p.topBarWidgets),
    uiTheme:
      p.uiTheme === "dark" || p.uiTheme === "light" || p.uiTheme === "system"
        ? p.uiTheme
        : DEFAULT_APP_PREFERENCES.uiTheme,
    liquidGlass:
      typeof p.liquidGlass === "boolean"
        ? p.liquidGlass
        : DEFAULT_APP_PREFERENCES.liquidGlass,
    uiScale: clampNum(p.uiScale, 0.8, 1.5, DEFAULT_APP_PREFERENCES.uiScale),
    enableTabMode:
      typeof p.enableTabMode === "boolean"
        ? p.enableTabMode
        : DEFAULT_APP_PREFERENCES.enableTabMode,
    confirmCloseMultiTabs:
      typeof p.confirmCloseMultiTabs === "boolean"
        ? p.confirmCloseMultiTabs
        : DEFAULT_APP_PREFERENCES.confirmCloseMultiTabs,
    autoCheckUpdate:
      typeof p.autoCheckUpdate === "boolean"
        ? p.autoCheckUpdate
        : DEFAULT_APP_PREFERENCES.autoCheckUpdate,
    singleInstance:
      typeof p.singleInstance === "boolean"
        ? p.singleInstance
        : DEFAULT_APP_PREFERENCES.singleInstance,
    extCsawEnabled:
      typeof p.extCsawEnabled === "boolean"
        ? p.extCsawEnabled
        : DEFAULT_APP_PREFERENCES.extCsawEnabled,
    extNcMergeSplitEnabled:
      typeof p.extNcMergeSplitEnabled === "boolean"
        ? p.extNcMergeSplitEnabled
        : DEFAULT_APP_PREFERENCES.extNcMergeSplitEnabled,
    functionKeys: (() => {
      const merged: FunctionKeyMap = { ...DEFAULT_FUNCTION_KEY_MAP };
      if (p.functionKeys && typeof p.functionKeys === "object") {
        for (const fk of FUNCTION_KEYS) {
          const val = p.functionKeys[fk];
          if (isValidFunctionKeyAction(val)) {
            merged[fk] = val;
          }
        }
      }
      return merged;
    })(),
  };
}

export function loadSavedAppPreferences(): AppPreferences {
  try {
    const raw = window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY);
    const migrated = window.localStorage.getItem(DEFAULT_ENCODING_SJIS_MIGRATED_KEY) === "1";
    if (!raw) {
      if (!migrated) {
        window.localStorage.setItem(DEFAULT_ENCODING_SJIS_MIGRATED_KEY, "1");
      }
      return normalizeAppPreferences(null);
    }
    const p = JSON.parse(raw) as Partial<AppPreferences>;
    const normalized = normalizeAppPreferences(p);
    // 旧既定値（UTF-8）から新既定値（Shift-JIS）へ 1 回限り自動移行
    if (!migrated) {
      window.localStorage.setItem(DEFAULT_ENCODING_SJIS_MIGRATED_KEY, "1");
      if (normalized.defaultEncoding !== "Shift-JIS") {
        const next: AppPreferences = { ...normalized, defaultEncoding: "Shift-JIS" };
        try {
          window.localStorage.setItem(APP_PREFERENCES_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ストレージ書き込み失敗時はメモリ上の値のみ反映
        }
        return next;
      }
    }
    return normalized;
  } catch {
    return normalizeAppPreferences(null);
  }
}

export function loadSavedPlaybackSpeed(): number {
  try {
    const raw = window.localStorage.getItem(PLAYBACK_SPEED_STORAGE_KEY);
    if (!raw) return 30;
    const val = Number(raw);
    return Number.isFinite(val) && val > 0 ? val : 30;
  } catch {
    return 30;
  }
}

export function cloneMachineConfig(cfg: MachineConfig): MachineConfig {
  return {
    ...DEFAULT_MACHINE_CONFIG,
    ...cfg,
    tools: Object.fromEntries(
      Object.entries(cfg.tools ?? {}).map(([k, v]) => [Number(k), { ...v }]),
    ),
    toolDiameters: { ...(cfg.toolDiameters ?? {}) },
    toolLengths: { ...(cfg.toolLengths ?? {}) },
    workOffsets: Object.fromEntries(
      Object.entries(cfg.workOffsets ?? DEFAULT_MACHINE_CONFIG.workOffsets).map(([k, v]) => [
        k,
        { ...v },
      ]),
    ),
    subprogramDirs: Array.isArray(cfg.subprogramDirs) ? [...cfg.subprogramDirs] : [],
    simReplaceRules: Array.isArray(cfg.simReplaceRules)
      ? cfg.simReplaceRules.map((r) => ({ ...r }))
      : [],
    toolChangeMode:
      cfg.toolChangeMode === "standard_fanuc" ||
      cfg.toolChangeMode === "atc_spindle" ||
      cfg.toolChangeMode === "auto"
        ? cfg.toolChangeMode
        : "auto",
    toolCommentRules: Array.isArray(cfg.toolCommentRules)
      ? cfg.toolCommentRules.map((r) => ({ ...r }))
      : DEFAULT_TOOL_COMMENT_RULES.map((r) => ({ ...r })),
  };
}

export function loadSavedMachineProfiles(): MachineProfile[] {
  const builtins = BUILTIN_MACHINE_PROFILES.map((p) => ({
    ...p,
    config: cloneMachineConfig(p.config),
  }));
  try {
    const raw = window.localStorage.getItem(MACHINE_PROFILES_STORAGE_KEY);
    if (!raw) return builtins;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return builtins;

    const savedValid: MachineProfile[] = parsed
      .filter(
        (p): p is MachineProfile =>
          Boolean(p && typeof p.id === "string" && p.config && typeof p.config === "object"),
      )
      .map((p) => ({
        id: p.id,
        builtin: Boolean(p.builtin),
        config: cloneMachineConfig(p.config),
      }));

    if (savedValid.length === 0) return builtins;

    // 不足している内蔵プロファイルがあれば補完する
    const savedIds = new Set(savedValid.map((p) => p.id));
    const missingBuiltins = builtins.filter((b) => !savedIds.has(b.id));
    return [...missingBuiltins, ...savedValid];
  } catch {
    return builtins;
  }
}

export function loadSavedActiveMachineId(profiles: MachineProfile[]): string {
  try {
    const raw = window.localStorage.getItem(ACTIVE_MACHINE_ID_STORAGE_KEY);
    if (raw && profiles.some((p) => p.id === raw)) return raw;
  } catch {
    // ignore
  }
  return profiles[0]?.id ?? BUILTIN_MACHINE_PROFILES[0].id;
}

export function sanitizeFileName(name: string): string {
  const cleaned = name.trim().replace(/[\\/:*?"<>|\s]+/g, "_");
  return cleaned || "machine";
}

export function loadSavedDisplayOptions(): DisplayOptions {
  try {
    const raw = window.localStorage.getItem(DISPLAY_OPTIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_DISPLAY_OPTIONS;
    const p = JSON.parse(raw) as Partial<DisplayOptions>;
    return {
      ...DEFAULT_DISPLAY_OPTIONS,
      showRapid: typeof p.showRapid === "boolean" ? p.showRapid : DEFAULT_DISPLAY_OPTIONS.showRapid,
      showProgramPath:
        typeof p.showProgramPath === "boolean"
          ? p.showProgramPath
          : DEFAULT_DISPLAY_OPTIONS.showProgramPath,
      showCompensatedPath:
        typeof p.showCompensatedPath === "boolean"
          ? p.showCompensatedPath
          : DEFAULT_DISPLAY_OPTIONS.showCompensatedPath,
      showToolModel:
        typeof p.showToolModel === "boolean"
          ? p.showToolModel
          : DEFAULT_DISPLAY_OPTIONS.showToolModel,
      showToolWidthFill:
        typeof p.showToolWidthFill === "boolean"
          ? p.showToolWidthFill
          : DEFAULT_DISPLAY_OPTIONS.showToolWidthFill,
      snapToolOutline:
        typeof p.snapToolOutline === "boolean"
          ? p.snapToolOutline
          : DEFAULT_DISPLAY_OPTIONS.snapToolOutline,
      showGrid: typeof p.showGrid === "boolean" ? p.showGrid : DEFAULT_DISPLAY_OPTIONS.showGrid,
      showBoundingBox:
        typeof p.showBoundingBox === "boolean"
          ? p.showBoundingBox
          : DEFAULT_DISPLAY_OPTIONS.showBoundingBox,
      colorByTool:
        typeof p.colorByTool === "boolean" ? p.colorByTool : DEFAULT_DISPLAY_OPTIONS.colorByTool,
      traceClipFuture:
        typeof p.traceClipFuture === "boolean"
          ? p.traceClipFuture
          : DEFAULT_DISPLAY_OPTIONS.traceClipFuture,
      viewLayout:
        p.viewLayout === "single" || p.viewLayout === "triple" || p.viewLayout === "quad"
          ? p.viewLayout
          : DEFAULT_DISPLAY_OPTIONS.viewLayout,
      stock:
        p.stock && typeof p.stock === "object"
          ? { ...DEFAULT_DISPLAY_OPTIONS.stock, ...p.stock }
          : DEFAULT_DISPLAY_OPTIONS.stock,
      // ファイル固有フィルタ（O/T/H/D非表示・Zスライス）は毎回クリーン開始
      zSliceEnabled: false,
      hiddenTools: [],
      hiddenHNumbers: [],
      hiddenDNumbers: [],
      hiddenPrograms: [],
    };
  } catch {
    return DEFAULT_DISPLAY_OPTIONS;
  }
}

export function loadSavedAutoBreak(): AutoBreakConfig {
  try {
    const raw = window.localStorage.getItem(AUTO_BREAK_STORAGE_KEY);
    if (!raw) return DEFAULT_AUTO_BREAK;
    const p = JSON.parse(raw) as Partial<AutoBreakConfig>;
    return {
      onToolChange:
        typeof p.onToolChange === "boolean" ? p.onToolChange : DEFAULT_AUTO_BREAK.onToolChange,
      onM00: typeof p.onM00 === "boolean" ? p.onM00 : DEFAULT_AUTO_BREAK.onM00,
      onZPlunge: typeof p.onZPlunge === "boolean" ? p.onZPlunge : DEFAULT_AUTO_BREAK.onZPlunge,
      onCompChange:
        typeof p.onCompChange === "boolean" ? p.onCompChange : DEFAULT_AUTO_BREAK.onCompChange,
      onErrorLine:
        typeof p.onErrorLine === "boolean" ? p.onErrorLine : DEFAULT_AUTO_BREAK.onErrorLine,
    };
  } catch {
    return DEFAULT_AUTO_BREAK;
  }
}

export function loadSavedReplaceBatches(): ReplaceBatch[] {
  try {
    const raw = window.localStorage.getItem(REPLACE_BATCHES_STORAGE_KEY);
    if (!raw) return DEFAULT_REPLACE_BATCHES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0
      ? repairReplaceBatches(parsed)
      : DEFAULT_REPLACE_BATCHES;
  } catch {
    return DEFAULT_REPLACE_BATCHES;
  }
}

export function loadSavedNcSnippets(): NcSnippet[] {
  try {
    const raw = window.localStorage.getItem(NC_SNIPPETS_STORAGE_KEY);
    if (!raw) return DEFAULT_NC_SNIPPETS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : DEFAULT_NC_SNIPPETS;
  } catch {
    return DEFAULT_NC_SNIPPETS;
  }
}

export function loadSavedRecentFiles(): RecentFileEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentFileEntry =>
          Boolean(x && typeof x.path === "string" && typeof x.fileName === "string"),
      )
      .slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

/** 挿入・追記用に、先頭・末尾の単独 "%" 行を任意で取り除く */
export function prepareInsertNcCode(rawContent: string, stripPercent: boolean): string {
  const normalized = rawContent.replace(/\r\n/g, "\n");
  if (!stripPercent) return normalized;
  const lines = normalized.split("\n");
  while (lines.length > 0 && lines[0].trim() === "") lines.shift();
  if (lines.length > 0 && lines[0].trim() === "%") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length > 0 && lines[lines.length - 1].trim() === "%") lines.pop();
  return lines.join("\n");
}

export function parseImportedMachineProfiles(rawText: string): MachineProfile[] {
  const parsed = JSON.parse(rawText) as unknown;
  const rawItems: unknown[] = [];

  if (Array.isArray(parsed)) {
    rawItems.push(...parsed);
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.profiles)) {
      rawItems.push(...obj.profiles);
    } else if (obj.config && typeof obj.config === "object") {
      rawItems.push(obj);
    } else if (typeof obj.profileName === "string" || typeof obj.rapidRateX === "number") {
      // 単一の MachineConfig のみの場合も取り込めるようにする
      rawItems.push({
        id: `machine-import-${Date.now()}`,
        builtin: false,
        config: obj,
      });
    }
  }

  const builtinIds = new Set(BUILTIN_MACHINE_PROFILES.map((b) => b.id));
  const result: MachineProfile[] = [];
  rawItems.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const rec = item as Record<string, unknown>;
    const cfgObj =
      rec.config && typeof rec.config === "object"
        ? (rec.config as Partial<MachineConfig>)
        : null;
    if (!cfgObj) return;

    const rawId = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "";
    const isBuiltin = builtinIds.has(rawId);
    const id = rawId || `machine-import-${Date.now()}-${idx}`;
    const config = cloneMachineConfig(cfgObj as MachineConfig);
    if (!config.profileName || !config.profileName.trim()) {
      config.profileName = `インポートマシン ${idx + 1}`;
    }
    result.push({ id, builtin: isBuiltin, config });
  });

  if (result.length === 0) {
    throw new Error("有効なマシン設定データが見つかりませんでした。");
  }
  return result;
}

/** すべての設定（アプリ設定・マシン設定・置換ルール・定型文・表示/再生/ブレイク設定）の一括バックアップ構造 */
export interface AllSettingsBundle {
  schema: "tombo-gcoder-all-settings";
  version: 1;
  exportedAt: string;
  appVersion: string;
  appPreferences: AppPreferences;
  machineProfiles: MachineProfile[];
  activeMachineId: string;
  displayOptions: DisplayOptions;
  replaceBatches: ReplaceBatch[];
  snippets: NcSnippet[];
  autoBreak: AutoBreakConfig;
  editorFontSize: number;
  playbackSpeed: number;
  skipToolChangeTime: boolean;
  uiLayout?: SavedUiLayout;
}

export interface ParsedAllSettingsBundle {
  appPreferences?: AppPreferences;
  machineProfiles?: MachineProfile[];
  activeMachineId?: string;
  displayOptions?: DisplayOptions;
  replaceBatches?: ReplaceBatch[];
  snippets?: NcSnippet[];
  autoBreak?: AutoBreakConfig;
  editorFontSize?: number;
  playbackSpeed?: number;
  skipToolChangeTime?: boolean;
  uiLayout?: SavedUiLayout;
}

export function normalizeDisplayOptions(raw: Partial<DisplayOptions> | null | undefined): DisplayOptions {
  const p = raw && typeof raw === "object" ? raw : {};
  return {
    ...DEFAULT_DISPLAY_OPTIONS,
    showRapid: typeof p.showRapid === "boolean" ? p.showRapid : DEFAULT_DISPLAY_OPTIONS.showRapid,
    showProgramPath:
      typeof p.showProgramPath === "boolean"
        ? p.showProgramPath
        : DEFAULT_DISPLAY_OPTIONS.showProgramPath,
    showCompensatedPath:
      typeof p.showCompensatedPath === "boolean"
        ? p.showCompensatedPath
        : DEFAULT_DISPLAY_OPTIONS.showCompensatedPath,
    showToolModel:
      typeof p.showToolModel === "boolean" ? p.showToolModel : DEFAULT_DISPLAY_OPTIONS.showToolModel,
    showToolWidthFill:
      typeof p.showToolWidthFill === "boolean"
        ? p.showToolWidthFill
        : DEFAULT_DISPLAY_OPTIONS.showToolWidthFill,
    snapToolOutline:
      typeof p.snapToolOutline === "boolean"
        ? p.snapToolOutline
        : DEFAULT_DISPLAY_OPTIONS.snapToolOutline,
    showGrid: typeof p.showGrid === "boolean" ? p.showGrid : DEFAULT_DISPLAY_OPTIONS.showGrid,
    showBoundingBox:
      typeof p.showBoundingBox === "boolean"
        ? p.showBoundingBox
        : DEFAULT_DISPLAY_OPTIONS.showBoundingBox,
    colorByTool:
      typeof p.colorByTool === "boolean" ? p.colorByTool : DEFAULT_DISPLAY_OPTIONS.colorByTool,
    traceClipFuture:
      typeof p.traceClipFuture === "boolean"
        ? p.traceClipFuture
        : DEFAULT_DISPLAY_OPTIONS.traceClipFuture,
    viewLayout:
      p.viewLayout === "single" || p.viewLayout === "triple" || p.viewLayout === "quad"
        ? p.viewLayout
        : DEFAULT_DISPLAY_OPTIONS.viewLayout,
    stock:
      p.stock && typeof p.stock === "object"
        ? { ...DEFAULT_DISPLAY_OPTIONS.stock, ...p.stock }
        : DEFAULT_DISPLAY_OPTIONS.stock,
    zSliceEnabled: false,
    hiddenTools: [],
    hiddenHNumbers: [],
    hiddenDNumbers: [],
    hiddenPrograms: [],
  };
}

export function parseAllSettingsBundle(rawText: string): ParsedAllSettingsBundle {
  const parsed = JSON.parse(rawText) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("TomboGCoder 全設定バックアップ JSON の形式が正しくありません。");
  }
  const obj = parsed as Record<string, unknown>;
  const hasKnownSection =
    obj.schema === "tombo-gcoder-all-settings" ||
    "appPreferences" in obj ||
    "machineProfiles" in obj ||
    "replaceBatches" in obj ||
    "snippets" in obj ||
    "displayOptions" in obj;

  if (!hasKnownSection) {
    throw new Error(
      "TomboGCoder の全設定バックアップデータが見つかりませんでした（別の JSON ファイルの可能性があります）。",
    );
  }

  const out: ParsedAllSettingsBundle = {};

  if (obj.appPreferences && typeof obj.appPreferences === "object") {
    out.appPreferences = normalizeAppPreferences(obj.appPreferences as Partial<AppPreferences>);
  }

  if (Array.isArray(obj.machineProfiles) && obj.machineProfiles.length > 0) {
    const imported = parseImportedMachineProfiles(JSON.stringify(obj.machineProfiles));
    const builtins = BUILTIN_MACHINE_PROFILES.map((b) => ({
      ...b,
      config: cloneMachineConfig(b.config),
    }));
    const importedIds = new Set(imported.map((p) => p.id));
    const missingBuiltins = builtins.filter((b) => !importedIds.has(b.id));
    out.machineProfiles = [...missingBuiltins, ...imported];
  }

  if (typeof obj.activeMachineId === "string" && obj.activeMachineId.trim()) {
    out.activeMachineId = obj.activeMachineId.trim();
  }

  if (obj.displayOptions && typeof obj.displayOptions === "object") {
    out.displayOptions = normalizeDisplayOptions(obj.displayOptions as Partial<DisplayOptions>);
  }

  if (Array.isArray(obj.replaceBatches)) {
    out.replaceBatches = repairReplaceBatches(obj.replaceBatches as ReplaceBatch[]);
  }

  if (Array.isArray(obj.snippets)) {
    const validSnips: NcSnippet[] = [];
    obj.snippets.forEach((s, idx) => {
      if (!s || typeof s !== "object") return;
      const rec = s as Partial<NcSnippet>;
      if (typeof rec.name !== "string" || typeof rec.body !== "string") return;
      validSnips.push({
        id: typeof rec.id === "string" && rec.id.trim() ? rec.id : `snip-imp-${Date.now()}-${idx}`,
        name: rec.name,
        category: typeof rec.category === "string" && rec.category.trim() ? rec.category : "共通",
        body: rec.body,
      });
    });
    out.snippets = validSnips;
  }

  if (obj.autoBreak && typeof obj.autoBreak === "object") {
    const ab = obj.autoBreak as Partial<AutoBreakConfig>;
    out.autoBreak = {
      onToolChange:
        typeof ab.onToolChange === "boolean" ? ab.onToolChange : DEFAULT_AUTO_BREAK.onToolChange,
      onM00: typeof ab.onM00 === "boolean" ? ab.onM00 : DEFAULT_AUTO_BREAK.onM00,
      onZPlunge: typeof ab.onZPlunge === "boolean" ? ab.onZPlunge : DEFAULT_AUTO_BREAK.onZPlunge,
      onCompChange:
        typeof ab.onCompChange === "boolean" ? ab.onCompChange : DEFAULT_AUTO_BREAK.onCompChange,
      onErrorLine:
        typeof ab.onErrorLine === "boolean" ? ab.onErrorLine : DEFAULT_AUTO_BREAK.onErrorLine,
    };
  }

  if (typeof obj.editorFontSize === "number" && Number.isFinite(obj.editorFontSize)) {
    out.editorFontSize = Math.min(24, Math.max(9, Math.round(obj.editorFontSize)));
  }

  if (typeof obj.playbackSpeed === "number" && Number.isFinite(obj.playbackSpeed) && obj.playbackSpeed > 0) {
    out.playbackSpeed = obj.playbackSpeed;
  }

  if (typeof obj.skipToolChangeTime === "boolean") {
    out.skipToolChangeTime = obj.skipToolChangeTime;
  }

  if (obj.uiLayout && typeof obj.uiLayout === "object") {
    const l = obj.uiLayout as Partial<SavedUiLayout>;
    out.uiLayout = {
      sidebarOpen: typeof l.sidebarOpen === "boolean" ? l.sidebarOpen : DEFAULT_UI_LAYOUT.sidebarOpen,
      sidebarTab:
        l.sidebarTab === "filter" ||
        l.sidebarTab === "machine" ||
        l.sidebarTab === "edit" ||
        l.sidebarTab === "debug"
          ? l.sidebarTab
          : DEFAULT_UI_LAYOUT.sidebarTab,
      sidebarWidth:
        typeof l.sidebarWidth === "number"
          ? Math.min(420, Math.max(210, l.sidebarWidth))
          : DEFAULT_UI_LAYOUT.sidebarWidth,
      editorOpen: typeof l.editorOpen === "boolean" ? l.editorOpen : DEFAULT_UI_LAYOUT.editorOpen,
      editorRatio:
        typeof l.editorRatio === "number"
          ? Math.min(0.68, Math.max(0.18, l.editorRatio))
          : DEFAULT_UI_LAYOUT.editorRatio,
      bottomCollapsed:
        typeof l.bottomCollapsed === "boolean"
          ? l.bottomCollapsed
          : DEFAULT_UI_LAYOUT.bottomCollapsed,
      bottomTab:
        l.bottomTab === "cycle" ||
        l.bottomTab === "problems" ||
        l.bottomTab === "modal" ||
        l.bottomTab === "macros"
          ? l.bottomTab
          : DEFAULT_UI_LAYOUT.bottomTab,
      bottomHeight:
        typeof l.bottomHeight === "number"
          ? Math.min(460, Math.max(120, l.bottomHeight))
          : DEFAULT_UI_LAYOUT.bottomHeight,
    };
  }

  return out;
}
