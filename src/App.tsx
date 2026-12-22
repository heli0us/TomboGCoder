import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AlertCircle,
  Bug,
  Cpu,
  Layers,
  Link2,
  Search,
  Settings,
  Unlink2,
  Wand2,
  X,
} from "lucide-react";
import {
  NcEditor,
  type EditorSelectionInfo,
  type EditorViewState,
  type NcEditorHandle,
} from "./components/NcEditor";
import { DocumentTabBar } from "./components/DocumentTabBar";
import { NcDiffModal } from "./components/NcDiffModal";
import { ToolpathViewport } from "./components/ToolpathViewport";
import { computeLineDiff } from "./utils/lineDiff";
import { SECRET_TOMBO_NC_PROGRAM } from "./utils/tomboEasterEgg";
import { Sidebar, type SidebarTab } from "./components/Sidebar";
import { BottomPanel, type BottomTab } from "./components/BottomPanel";
import { TopBar, type RecentFileEntry } from "./components/TopBar";
import { StatusBar } from "./components/StatusBar";
import {
  ConfirmMultiTabCloseModal,
  DragHoverOverlay,
  DropActionModal,
  UnsavedChangesModal,
} from "./components/FileActionModals";
import { HelpModal } from "./components/HelpModals";
import { SettingsModal, type SettingsCategory } from "./components/SettingsModal";
import {
  ToastContainer,
  type ToastAction,
  type ToastItem,
  type ToastVariant,
  buildToastPayload,
} from "./components/ToastContainer";
import { CsawGeneratorModal } from "./extensions/csaw/CsawGeneratorModal";
import { NcMergeSplitModal } from "./extensions/nc-merge-split/NcMergeSplitModal";
import { UpdateModal, type UpdateModalState } from "./components/UpdateModal";
import { WelcomeScreen } from "./components/WelcomeScreen";
import {
  checkForAppUpdate,
  installAppUpdate,
  type AppUpdateInfo,
  type UpdateDownloadProgress,
} from "./services/updater";
import {
  exportJsonFile,
  exportReportFile,
  isTauriRuntime,
  onNcFileChanged,
  onOpenFileRequest,
  openJsonFileDialog,
  openNcFileDialog,
  parseNcProgram,
  readNcFileByPath,
  revealInFileManager,
  saveNcFile,
  setSingleInstanceEnabled,
  startWatchFile,
  stopWatchFile,
  takePendingOpenFile,
} from "./services/ncApi";
import pkg from "../package.json";
import { buildCsvReport, buildHtmlReport } from "./utils/reportGenerator";
import {
  buildFilteredParseResult,
  getProgramSoloHiddenList,
  isProgramSoloActive,
} from "./utils/filterResult";
import { applyReplaceRulesToText, parseImportedReplaceBatches } from "./utils/replaceEngine";
import {
  ACTIVE_MACHINE_ID_STORAGE_KEY,
  APP_PREFERENCES_STORAGE_KEY,
  AUTO_BREAK_STORAGE_KEY,
  type AllSettingsBundle,
  DISPLAY_OPTIONS_STORAGE_KEY,
  EDITOR_FONT_SIZE_STORAGE_KEY,
  MACHINE_PROFILES_STORAGE_KEY,
  MAX_RECENT_FILES,
  NC_SNIPPETS_STORAGE_KEY,
  PLAYBACK_SPEED_STORAGE_KEY,
  RECENT_FILES_STORAGE_KEY,
  REPLACE_BATCHES_STORAGE_KEY,
  SKIP_ATC_STORAGE_KEY,
  type SavedUiLayout,
  UI_LAYOUT_STORAGE_KEY,
  cloneMachineConfig,
  loadSavedActiveMachineId,
  loadSavedAppPreferences,
  loadSavedAutoBreak,
  loadSavedDisplayOptions,
  loadSavedMachineProfiles,
  loadSavedNcSnippets,
  loadSavedPlaybackSpeed,
  loadSavedRecentFiles,
  loadSavedReplaceBatches,
  loadSavedUiLayout,
  normalizeAppPreferences,
  parseAllSettingsBundle,
  parseImportedMachineProfiles,
  prepareInsertNcCode,
  sanitizeFileName,
} from "./utils/appStorage";
import {
  type AppPreferences,
  DEFAULT_APP_PREFERENCES,
  FUNCTION_KEYS,
  type FunctionKey,
  type FunctionKeyAction,
} from "./types/preferences";
import { savePaneCamerasToStorage, defaultSavedPaneCameras } from "./utils/viewportCameras";
import {
  BUILTIN_MACHINE_PROFILES,
  type AutoBreakConfig,
  type CameraPreset,
  type DisplayOptions,
  type FileReadResult,
  type MachineConfig,
  type MachineProfile,
  type NcSnippet,
  type ParseResult,
  type ReplaceBatch,
  type ReplaceRule,
} from "./types/nc";

const NEW_NC_TEMPLATE = `%
O0001 (NEW PROGRAM)
G90 G40 G49 G80 G17 G21
T01 M06
G54 G00 X0.0 Y0.0
G43 Z50.0 H01 S5000 M03
G00 Z5.0
G01 Z-2.0 F200.0
G01 X50.0 Y0.0 F500.0
G00 Z50.0
M05
G91 G28 Z0.0
G90
M30
%`;

interface NcDocumentTab {
  id: string;
  filePath: string | null;
  fileName: string;
  encoding: string;
  savedEncoding: string;
  source: string;
  /** 開いた直後／最後に保存した時点の確定テキスト（保存前変更ハイライト基準） */
  savedSource: string;
  isDirty: boolean;
  parseResult: ParseResult | null;
  /** キャッシュ済み解析結果に対応するソースとマシン設定 */
  parsedSource: string | null;
  parsedMachineConfig: MachineConfig | null;
  activeSegmentIndex: number;
  breakpoints: number[];
  hiddenPrograms: string[];
  hiddenTools: number[];
  hiddenHNumbers: number[];
  hiddenDNumbers: number[];
  openSeq: number;
}

export function App() {
  const isMac = useMemo(
    () => typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent),
    [],
  );
  const [helpModal, setHelpModal] = useState<null | "shortcuts" | "about">(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsInitialCategory, setSettingsInitialCategory] =
    useState<SettingsCategory>("viewport");
  const [editToolsSubTabReq, setEditToolsSubTabReq] = useState<{
    tab: "replace" | "snippet";
    seq: number;
  } | null>(null);
  const [csawModalOpen, setCsawModalOpen] = useState<boolean>(false);
  const [ncMergeSplitOpen, setNcMergeSplitOpen] = useState<boolean>(false);
  const [diffModalTabId, setDiffModalTabId] = useState<string | null>(null);
  const ncMergeSplitOpenRef = useRef<boolean>(false);
  ncMergeSplitOpenRef.current = ncMergeSplitOpen;
  const [mergeSplitDropEvent, setMergeSplitDropEvent] = useState<{
    files: FileReadResult[];
    seq: number;
  } | null>(null);
  const [multiTabClosePrompt, setMultiTabClosePrompt] = useState<{
    tabCount: number;
    dirtyCount: number;
  } | null>(null);
  const [tomboMode, setTomboMode] = useState<boolean>(false);
  const logoClickRef = useRef<{ count: number; lastTs: number }>({ count: 0, lastTs: 0 });
  const [appPreferences, setAppPreferences] = useState<AppPreferences>(() =>
    loadSavedAppPreferences(),
  );
  const [resolvedUiTheme, setResolvedUiTheme] = useState<"dark" | "light">(() => {
    const mode = appPreferences.uiTheme;
    if (mode === "light") return "light";
    if (mode === "dark") return "dark";
    return typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  });
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateModalState>("idle");
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [tabs, setTabs] = useState<NcDocumentTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const tabSeqRef = useRef<number>(1);
  const tabViewStatesRef = useRef<Record<string, EditorViewState>>({});
  const [editorSelection, setEditorSelection] = useState<EditorSelectionInfo>({
    from: 0,
    to: 0,
    lineNumber: 1,
    endLineNumber: 1,
    selectedChars: 0,
  });
  const [watchExternal, setWatchExternal] = useState<boolean>(
    () => appPreferences.defaultWatchExternal,
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef<number>(1);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId],
  );
  const hasDocument = activeTab !== null;
  const source = activeTab?.source ?? "";
  const savedSource = activeTab?.savedSource ?? "";
  const filePath = activeTab?.filePath ?? null;
  const fileName = activeTab?.fileName ?? "";
  const encoding = activeTab?.encoding ?? appPreferences.defaultEncoding;
  const isDirty = activeTab?.isDirty ?? false;
  const parseResult = activeTab?.parseResult ?? null;
  const activeSegmentIndex = activeTab?.activeSegmentIndex ?? 0;
  const breakpoints = activeTab?.breakpoints ?? [];
  const documentOpenSeq = activeTab?.openSeq ?? 0;

  const tabsRef = useRef<NcDocumentTab[]>(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef<string | null>(activeTab?.id ?? null);
  activeTabIdRef.current = activeTab?.id ?? null;
  const enableTabModeRef = useRef<boolean>(appPreferences.enableTabMode);
  enableTabModeRef.current = appPreferences.enableTabMode;
  const confirmCloseMultiTabsRef = useRef<boolean>(appPreferences.confirmCloseMultiTabs);
  confirmCloseMultiTabsRef.current = appPreferences.confirmCloseMultiTabs;

  const updateTabById = useCallback(
    (tabId: string, updater: (tab: NcDocumentTab) => NcDocumentTab) => {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
    },
    [],
  );

  const updateActiveTab = useCallback(
    (updater: (tab: NcDocumentTab) => NcDocumentTab) => {
      const targetId = activeTabIdRef.current;
      if (!targetId) return;
      setTabs((prev) => prev.map((t) => (t.id === targetId ? updater(t) : t)));
    },
    [],
  );

  const setSource = useCallback(
    (next: string | ((prev: string) => string)) => {
      updateActiveTab((tab) => {
        const nextSource = typeof next === "function" ? next(tab.source) : next;
        const dirty = nextSource !== tab.savedSource || tab.encoding !== tab.savedEncoding;
        return { ...tab, source: nextSource, isDirty: dirty };
      });
    },
    [updateActiveTab],
  );

  const setIsDirty = useCallback(
    (next: boolean) => {
      updateActiveTab((tab) => ({ ...tab, isDirty: next }));
    },
    [updateActiveTab],
  );

  const setActiveSegmentIndex = useCallback(
    (next: number | ((prev: number) => number)) => {
      updateActiveTab((tab) => {
        const val = typeof next === "function" ? next(tab.activeSegmentIndex) : next;
        return val === tab.activeSegmentIndex ? tab : { ...tab, activeSegmentIndex: val };
      });
    },
    [updateActiveTab],
  );

  const setBreakpoints = useCallback(
    (next: number[] | ((prev: number[]) => number[])) => {
      updateActiveTab((tab) => {
        const val = typeof next === "function" ? next(tab.breakpoints) : next;
        return { ...tab, breakpoints: val };
      });
    },
    [updateActiveTab],
  );

  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState<boolean>(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(APP_PREFERENCES_STORAGE_KEY, JSON.stringify(appPreferences));
    } catch {
      // ignore
    }
  }, [appPreferences]);

  const handleUpdateAppPreferences = useCallback((patch: Partial<AppPreferences>) => {
    setAppPreferences((prev) => ({ ...prev, ...patch }));
    if (typeof patch.defaultWatchExternal === "boolean") {
      setWatchExternal(patch.defaultWatchExternal);
    }
    if (patch.defaultEncoding) {
      const nextEnc = patch.defaultEncoding;
      // 未保存・未編集の新規タブの文字コードも新しい既定値へ即時反映
      setTabs((prev) =>
        prev.map((t) =>
          t.filePath === null && !t.isDirty
            ? { ...t, encoding: nextEnc, savedEncoding: nextEnc }
            : t,
        ),
      );
    }
  }, []);

  const hasDocumentRef = useRef<boolean>(false);
  hasDocumentRef.current = hasDocument;

  // マシンプロファイル一覧とアクティブマシン（ローカル自動永続化）
  const [machineProfiles, setMachineProfiles] = useState<MachineProfile[]>(() =>
    loadSavedMachineProfiles(),
  );
  const [activeMachineId, setActiveMachineId] = useState<string>(() =>
    loadSavedActiveMachineId(loadSavedMachineProfiles()),
  );

  const activeMachineProfile = useMemo(
    () => machineProfiles.find((p) => p.id === activeMachineId) ?? machineProfiles[0],
    [machineProfiles, activeMachineId],
  );
  const machineConfig = activeMachineProfile.config;
  // 解析用マシン設定：環境設定のグローバル Sim 置換（マシン非依存）を先頭へ結合する
  const effectiveMachineConfig = useMemo<MachineConfig>(() => {
    const globalRules = appPreferences.globalSimReplaceRules;
    if (!globalRules || globalRules.length === 0) return machineConfig;
    return {
      ...machineConfig,
      simReplaceRules: [...globalRules, ...(machineConfig.simReplaceRules ?? [])],
    };
  }, [machineConfig, appPreferences.globalSimReplaceRules]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MACHINE_PROFILES_STORAGE_KEY, JSON.stringify(machineProfiles));
    } catch {
      // ignore
    }
  }, [machineProfiles]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_MACHINE_ID_STORAGE_KEY, activeMachineId);
    } catch {
      // ignore
    }
  }, [activeMachineId]);

  const [replaceBatches, setReplaceBatches] = useState<ReplaceBatch[]>(() =>
    loadSavedReplaceBatches(),
  );
  const [snippets, setSnippets] = useState<NcSnippet[]>(() => loadSavedNcSnippets());

  useEffect(() => {
    try {
      window.localStorage.setItem(REPLACE_BATCHES_STORAGE_KEY, JSON.stringify(replaceBatches));
    } catch {
      // ignore
    }
  }, [replaceBatches]);

  useEffect(() => {
    try {
      window.localStorage.setItem(NC_SNIPPETS_STORAGE_KEY, JSON.stringify(snippets));
    } catch {
      // ignore
    }
  }, [snippets]);

  const [displayOptions, setDisplayOptions] = useState<DisplayOptions>(() =>
    loadSavedDisplayOptions(),
  );

  // タブ固有フィルタ (O番号・T番号・H番号・D番号の非表示状態) を共通表示オプションへ合成
  const effectiveDisplayOptions = useMemo<DisplayOptions>(
    () => ({
      ...displayOptions,
      hiddenPrograms: activeTab?.hiddenPrograms ?? [],
      hiddenTools: activeTab?.hiddenTools ?? [],
      hiddenHNumbers: activeTab?.hiddenHNumbers ?? [],
      hiddenDNumbers: activeTab?.hiddenDNumbers ?? [],
    }),
    [
      displayOptions,
      activeTab?.hiddenPrograms,
      activeTab?.hiddenTools,
      activeTab?.hiddenHNumbers,
      activeTab?.hiddenDNumbers,
    ],
  );

  const handleUpdateDisplayOptions = useCallback(
    (patch: Partial<DisplayOptions>) => {
      const { hiddenPrograms, hiddenTools, hiddenHNumbers, hiddenDNumbers, ...sharedPatch } =
        patch;
      if (
        hiddenPrograms !== undefined ||
        hiddenTools !== undefined ||
        hiddenHNumbers !== undefined ||
        hiddenDNumbers !== undefined
      ) {
        updateActiveTab((tab) => ({
          ...tab,
          hiddenPrograms: hiddenPrograms !== undefined ? hiddenPrograms : tab.hiddenPrograms,
          hiddenTools: hiddenTools !== undefined ? hiddenTools : tab.hiddenTools,
          hiddenHNumbers: hiddenHNumbers !== undefined ? hiddenHNumbers : tab.hiddenHNumbers,
          hiddenDNumbers: hiddenDNumbers !== undefined ? hiddenDNumbers : tab.hiddenDNumbers,
        }));
      }
      if (Object.keys(sharedPatch).length > 0) {
        setDisplayOptions((prev) => ({ ...prev, ...sharedPatch }));
      }
    },
    [updateActiveTab],
  );

  const [autoBreak, setAutoBreak] = useState<AutoBreakConfig>(() => loadSavedAutoBreak());
  const [breakReason, setBreakReason] = useState<string | null>(null);

  // 描画オプション全般（ファイル固有フィルタを除く）を自動永続化
  useEffect(() => {
    try {
      const toSave = {
        showRapid: displayOptions.showRapid,
        showProgramPath: displayOptions.showProgramPath,
        showCompensatedPath: displayOptions.showCompensatedPath,
        showToolModel: displayOptions.showToolModel,
        showToolWidthFill: displayOptions.showToolWidthFill,
        snapToolOutline: displayOptions.snapToolOutline,
        showGrid: displayOptions.showGrid,
        showBoundingBox: displayOptions.showBoundingBox,
        colorByTool: displayOptions.colorByTool,
        traceClipFuture: displayOptions.traceClipFuture,
        viewLayout: displayOptions.viewLayout,
        stock: displayOptions.stock,
      };
      window.localStorage.setItem(DISPLAY_OPTIONS_STORAGE_KEY, JSON.stringify(toSave));
    } catch {
      // ignore
    }
  }, [
    displayOptions.showRapid,
    displayOptions.showProgramPath,
    displayOptions.showCompensatedPath,
    displayOptions.showToolModel,
    displayOptions.showToolWidthFill,
    displayOptions.snapToolOutline,
    displayOptions.showGrid,
    displayOptions.showBoundingBox,
    displayOptions.colorByTool,
    displayOptions.traceClipFuture,
    displayOptions.viewLayout,
    displayOptions.stock,
  ]);

  // 自動ブレイク条件を自動永続化
  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_BREAK_STORAGE_KEY, JSON.stringify(autoBreak));
    } catch {
      // ignore
    }
  }, [autoBreak]);

  // デスクトップアプリ全体でブラウザ標準の右クリックメニュー（再読み込み・検証等）を抑止
  // （<input>/<textarea> のテキスト編集と、NCエディタ内の専用カスタムメニューは維持）
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onGlobalContextMenu);
    return () => window.removeEventListener("contextmenu", onGlobalContextMenu);
  }, []);

  // VS Code レイアウト（全ペイン開閉・サイズ・タブをローカル永続記憶）
  const initialLayoutRef = useRef<SavedUiLayout | null>(null);
  if (initialLayoutRef.current === null) {
    initialLayoutRef.current = loadSavedUiLayout();
  }
  const initLayout = initialLayoutRef.current;

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(initLayout.sidebarOpen);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(initLayout.sidebarTab);
  const [sidebarWidth, setSidebarWidth] = useState<number>(initLayout.sidebarWidth);
  const [editorOpen, setEditorOpen] = useState<boolean>(initLayout.editorOpen);
  const [bottomTab, setBottomTab] = useState<BottomTab>(initLayout.bottomTab);
  const [bottomCollapsed, setBottomCollapsed] = useState<boolean>(initLayout.bottomCollapsed);
  const [bottomHeight, setBottomHeight] = useState<number>(initLayout.bottomHeight);
  const [editorRatio, setEditorRatio] = useState<number>(initLayout.editorRatio);

  // パネル開閉・サイズ・タブ変更時に自動保存
  useEffect(() => {
    try {
      const payload: SavedUiLayout = {
        sidebarOpen,
        sidebarTab,
        sidebarWidth,
        editorOpen,
        editorRatio,
        bottomCollapsed,
        bottomTab,
        bottomHeight,
      };
      window.localStorage.setItem(UI_LAYOUT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore
    }
  }, [
    sidebarOpen,
    sidebarTab,
    sidebarWidth,
    editorOpen,
    editorRatio,
    bottomCollapsed,
    bottomTab,
    bottomHeight,
  ]);

  // トレース再生状態（デフォルト 30x、変更値はローカル記憶）
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [editorFontSize, setEditorFontSize] = useState<number>(() => {
    try {
      const v = Number(window.localStorage.getItem(EDITOR_FONT_SIZE_STORAGE_KEY));
      return Number.isFinite(v) && v >= 9 && v <= 24 ? v : 13;
    } catch {
      return 13;
    }
  });

  const handleChangeEditorFontSize = useCallback((next: number) => {
    const clamped = Math.min(24, Math.max(9, Math.round(next)));
    setEditorFontSize(clamped);
    try {
      window.localStorage.setItem(EDITOR_FONT_SIZE_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => loadSavedPlaybackSpeed());
  const [skipToolChangeTime, setSkipToolChangeTime] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SKIP_ATC_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

  const handleToggleSkipToolChangeTime = useCallback(() => {
    setSkipToolChangeTime((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SKIP_ATC_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleChangePlaybackSpeed = useCallback((speed: number) => {
    setPlaybackSpeed(speed);
    try {
      window.localStorage.setItem(PLAYBACK_SPEED_STORAGE_KEY, String(speed));
    } catch {
      // ignore
    }
  }, []);
  const [cameraCommand, setCameraCommand] = useState<{
    preset: CameraPreset | "fit" | "fitAll" | "resetAll";
    seq: number;
  } | null>(null);
  const [toggleMeasureSeq, setToggleMeasureSeq] = useState<number>(0);

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const ncEditorRef = useRef<NcEditorHandle | null>(null);
  const dragModeRef = useRef<null | "sidebar" | "editor" | "bottom">(null);
  const isDirtyRef = useRef<boolean>(false);
  isDirtyRef.current = isDirty;
  const allowCloseRef = useRef<boolean>(false);

  // 最近開いたファイル履歴
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() => loadSavedRecentFiles());
  // 未保存確認モーダル
  const [unsavedPrompt, setUnsavedPrompt] = useState<{
    fileName: string;
    actionLabel: string;
    saveBeforeProceed: () => Promise<boolean>;
    proceed: () => void | Promise<void>;
  } | null>(null);
  // ドラッグ＆ドロップ状態・選択モーダル
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [pendingDrop, setPendingDrop] = useState<{
    file: FileReadResult;
    selection: EditorSelectionInfo;
  } | null>(null);

  const pushRecentFile = useCallback((path: string, name: string) => {
    setRecentFiles((prev) => {
      const next = [{ path, fileName: name }, ...prev.filter((item) => item.path !== path)].slice(
        0,
        MAX_RECENT_FILES,
      );
      try {
        window.localStorage.setItem(RECENT_FILES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleClearRecentFiles = useCallback(() => {
    setRecentFiles([]);
    try {
      window.localStorage.removeItem(RECENT_FILES_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  // ファイル開く・サンプル切替後の「次回解析完了時」に必ず全体センタリングするフラグ
  const pendingAutoFitRef = useRef<boolean>(true);
  // 全画面切替前のペイン状態を退避
  const prevLayoutRef = useRef<{
    sidebarOpen: boolean;
    editorOpen: boolean;
    bottomCollapsed: boolean;
  }>({ sidebarOpen: true, editorOpen: true, bottomCollapsed: false });

  const isViewportMaximized = !sidebarOpen && !editorOpen && bottomCollapsed;

  const handleToggleMaximizeViewport = useCallback(() => {
    if (!sidebarOpen && !editorOpen && bottomCollapsed) {
      // 元に戻す
      const prev = prevLayoutRef.current;
      setSidebarOpen(prev.sidebarOpen);
      setEditorOpen(prev.editorOpen);
      setBottomCollapsed(prev.bottomCollapsed);
    } else {
      // 現在状態を退避して3D全画面化
      prevLayoutRef.current = { sidebarOpen, editorOpen, bottomCollapsed };
      setSidebarOpen(false);
      setEditorOpen(false);
      setBottomCollapsed(true);
    }
  }, [sidebarOpen, editorOpen, bottomCollapsed]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (
      msg: string,
      opts?: { variant?: ToastVariant; durationMs?: number; action?: ToastAction },
    ) => {
      const payload = buildToastPayload(msg, opts?.variant);
      const id = toastSeqRef.current++;
      const durationMs = opts?.durationMs ?? (opts?.action ? 7000 : 3800);
      const nextItem: ToastItem = {
        id,
        title: payload.title,
        detail: payload.detail,
        variant: payload.variant,
        durationMs,
        action: opts?.action,
      };
      setToasts((prev) => {
        // 同一内容の通知が連続で出た場合は重複させず新しいものへ差し替える（最大4件スタック）
        const deduped = prev.filter(
          (t) => !(t.title === nextItem.title && t.detail === nextItem.detail),
        );
        return [...deduped, nextItem].slice(-4);
      });
    },
    [],
  );

  // 指定タブを保存し、確定テキスト (savedSource) を更新して変更ハイライトを消去する
  const performSaveTab = useCallback(
    async (tabId: string, saveAs: boolean): Promise<boolean> => {
      if (!isTauriRuntime()) return false;
      const targetTab = tabsRef.current.find((t) => t.id === tabId);
      if (!targetTab) return false;
      try {
        const suggested = targetTab.fileName.replace(/\s*\(.*\)$/, "") || "program.nc";
        const savedPath = await saveNcFile(
          targetTab.source,
          targetTab.filePath,
          saveAs,
          targetTab.encoding,
          suggested,
        );
        if (!savedPath) return false;
        const name = savedPath.split(/[\\/]/).pop() ?? "program.nc";
        updateTabById(tabId, (t) => ({
          ...t,
          filePath: savedPath,
          fileName: name,
          savedSource: t.source,
          savedEncoding: t.encoding,
          isDirty: false,
        }));
        pushRecentFile(savedPath, name);
        showToast(
          `${saveAs ? "別名で保存" : "保存"}しました: ${name} (${targetTab.encoding})`,
        );
        return true;
      } catch (err) {
        setParseError(`保存エラー: ${String(err)}`);
        return false;
      }
    },
    [updateTabById, pushRecentFile, showToast],
  );

  const performSaveAllDirtyTabs = useCallback(async (): Promise<boolean> => {
    const dirtyList = tabsRef.current.filter((t) => t.isDirty);
    for (const tab of dirtyList) {
      setActiveTabId(tab.id);
      const ok = await performSaveTab(tab.id, false);
      if (!ok) return false;
    }
    return true;
  }, [performSaveTab]);

  // Tauri 実行環境チェック
  useEffect(() => {
    if (!isTauriRuntime()) {
      setParseError(
        "このアプリは Tauri デスクトップ環境（npm run tauri dev）で実行してください。",
      );
    }
  }, []);

  // OSウィンドウタイトルを現在のファイル名・未保存状態と同期
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const title = hasDocument
      ? `${isDirty ? "● " : ""}${fileName} - TomboGCoder`
      : "TomboGCoder — FANUC 3軸 NC Viewer";
    getCurrentWindow()
      .setTitle(title)
      .catch(() => {});
  }, [hasDocument, fileName, isDirty]);

  // UI テーマ（ダーク / ライト / OS連動）を html[data-theme] と 3Dビューポートへリアルタイム適用
  useEffect(() => {
    const mode = appPreferences.uiTheme;
    const mq =
      typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia("(prefers-color-scheme: light)")
        : null;
    const apply = () => {
      const resolved: "dark" | "light" =
        mode === "light" ? "light" : mode === "dark" ? "dark" : mq?.matches ? "light" : "dark";
      document.documentElement.dataset.theme = resolved;
      setResolvedUiTheme(resolved);
    };
    apply();
    if (mode === "system" && mq) {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [appPreferences.uiTheme]);

  // リキッドグラス効果 ON/OFF を html[data-glass] へリアルタイム適用
  useEffect(() => {
    document.documentElement.dataset.glass = appPreferences.liquidGlass ? "on" : "off";
  }, [appPreferences.liquidGlass]);

  // GUI 拡大率（表示倍率・老眼対策）を WebView ズーム（ブラウザ時は CSS zoom）へ適用
  useEffect(() => {
    const scale = Math.min(1.5, Math.max(0.8, appPreferences.uiScale));
    if (isTauriRuntime()) {
      getCurrentWebview()
        .setZoom(scale)
        .catch(() => {
          document.documentElement.style.zoom = String(scale);
        });
    } else {
      document.documentElement.style.zoom = String(scale);
    }
  }, [appPreferences.uiScale]);

  // 外部エディタ変更監視（現在アクティブタブのファイルパスを監視）
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const watchedTabId = activeTabId;
    if (!watchedTabId || !filePath || !watchExternal) {
      stopWatchFile().catch(() => {});
      return;
    }

    let unlisten: (() => void) | null = null;
    let active = true;

    (async () => {
      try {
        await startWatchFile(filePath);
        unlisten = await onNcFileChanged(async (changedPath) => {
          if (!active || changedPath !== filePath) return;
          try {
            const reloaded = await readNcFileByPath(changedPath);
            if (!active) return;
            const target = tabsRef.current.find((t) => t.id === watchedTabId);
            const applyReload = () => {
              updateTabById(watchedTabId, (t) => ({
                ...t,
                source: reloaded.content,
                savedSource: reloaded.content,
                encoding: reloaded.encoding,
                savedEncoding: reloaded.encoding,
                isDirty: false,
              }));
              showToast(`外部更新を検知して再読込しました: ${reloaded.fileName}`);
            };
            if (target?.isDirty) {
              setUnsavedPrompt({
                fileName: target.fileName,
                actionLabel: "外部で更新されたファイルを再読込",
                saveBeforeProceed: () => performSaveTab(watchedTabId, false),
                proceed: applyReload,
              });
            } else {
              applyReload();
            }
          } catch (err) {
            setParseError(`自動リロード失敗: ${String(err)}`);
          }
        });
      } catch (err) {
        setParseError(`ファイル監視開始エラー: ${String(err)}`);
      }
    })();

    return () => {
      active = false;
      unlisten?.();
      stopWatchFile().catch(() => {});
    };
  }, [activeTabId, filePath, watchExternal, showToast, updateTabById, performSaveTab]);

  // デバウンス付き Rust NC解析（タブごとに解析結果をキャッシュし、タブ切替時は再解析不要で即時表示）
  useEffect(() => {
    if (!activeTab || !source || !isTauriRuntime()) return;
    if (
      activeTab.parseResult &&
      activeTab.parsedSource === source &&
      activeTab.parsedMachineConfig === effectiveMachineConfig
    ) {
      if (pendingAutoFitRef.current && activeTab.parseResult.boundingBox.valid) {
        pendingAutoFitRef.current = false;
        setCameraCommand((c) => ({ preset: "fitAll", seq: (c?.seq ?? 0) + 1 }));
      }
      return;
    }

    const targetTabId = activeTab.id;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsParsing(true);
      try {
        const res = await parseNcProgram(source, effectiveMachineConfig, filePath);
        if (!cancelled) {
          updateTabById(targetTabId, (t) => {
            const total = res.compensatedSegments.length;
            const nextStep = t.activeSegmentIndex <= 0 ? 0 : Math.min(t.activeSegmentIndex, total);
            return {
              ...t,
              parseResult: res,
              parsedSource: source,
              parsedMachineConfig: effectiveMachineConfig,
              activeSegmentIndex: nextStep,
            };
          });
          setParseError(null);
          if (pendingAutoFitRef.current && res.boundingBox.valid) {
            pendingAutoFitRef.current = false;
            setCameraCommand((c) => ({ preset: "fitAll", seq: (c?.seq ?? 0) + 1 }));
          }
        }
      } catch (err) {
        if (!cancelled) setParseError(`NC解析エラー: ${String(err)}`);
      } finally {
        if (!cancelled) setIsParsing(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.id, source, effectiveMachineConfig, filePath, updateTabById]);

  // サイドバー幅 / エディタ幅 / ボトムパネル高さの統合ドラッグリサイズ
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const mode = dragModeRef.current;
      if (!mode) return;
      if (mode === "sidebar") {
        setSidebarWidth(Math.min(420, Math.max(210, e.clientX - 48)));
      } else if (mode === "editor" && splitContainerRef.current) {
        const rect = splitContainerRef.current.getBoundingClientRect();
        const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
        setEditorRatio(Math.min(0.68, Math.max(0.18, ratio)));
      } else if (mode === "bottom") {
        // 最下部ステータスバー (24px) を除いた下端からの高さ
        const nextH = window.innerHeight - 24 - e.clientY;
        setBottomHeight(Math.min(460, Math.max(120, nextH)));
      }
    };
    const onUp = () => {
      if (dragModeRef.current) {
        dragModeRef.current = null;
        document.body.style.cursor = "";
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  /** 現在タブのエディタ位置を退避してから別タブへ切り替え（エディタ＋3Dビューポート同時切替） */
  const handleSelectTab = useCallback((nextTabId: string) => {
    const curId = activeTabIdRef.current;
    if (curId === nextTabId) return;
    if (curId) {
      const vs = ncEditorRef.current?.getViewState();
      if (vs) tabViewStatesRef.current[curId] = vs;
    }
    setIsPlaying(false);
    setBreakReason(null);
    setActiveTabId(nextTabId);
    const nextTab = tabsRef.current.find((t) => t.id === nextTabId);
    if (nextTab?.parseResult?.boundingBox.valid) {
      setCameraCommand((c) => ({ preset: "fitAll", seq: (c?.seq ?? 0) + 1 }));
    } else {
      pendingAutoFitRef.current = true;
    }
  }, []);

  const handleReorderTabs = useCallback((fromIndex: number, toIndex: number) => {
    setTabs((prev) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const applyOpenedFile = useCallback(
    (file: FileReadResult) => {
      const curId = activeTabIdRef.current;
      if (curId) {
        const vs = ncEditorRef.current?.getViewState();
        if (vs) tabViewStatesRef.current[curId] = vs;
      }

      const openAsSingleOrTab = () => {
        // すでに同じパスのタブが開いていれば重複作成せずそのタブへ切替
        const existing = tabsRef.current.find((t) => t.filePath && t.filePath === file.path);
        if (existing) {
          setIsPlaying(false);
          setBreakReason(null);
          setActiveTabId(existing.id);
          if (existing.parseResult?.boundingBox.valid) {
            setCameraCommand((c) => ({ preset: "fitAll", seq: (c?.seq ?? 0) + 1 }));
          }
          pushRecentFile(file.path, file.fileName);
          showToast(`既に開いているタブへ切り替えました: ${file.fileName}`);
          return;
        }

        const newId = `tab-${tabSeqRef.current++}`;
        const newTab: NcDocumentTab = {
          id: newId,
          filePath: file.path,
          fileName: file.fileName,
          encoding: file.encoding,
          savedEncoding: file.encoding,
          source: file.content,
          savedSource: file.content,
          isDirty: false,
          parseResult: null,
          parsedSource: null,
          parsedMachineConfig: null,
          activeSegmentIndex: 0,
          breakpoints: [],
          hiddenPrograms: [],
          hiddenTools: [],
          hiddenHNumbers: [],
          hiddenDNumbers: [],
          openSeq: 1,
        };
        delete tabViewStatesRef.current[newId];
        setIsPlaying(false);
        setBreakReason(null);
        setEditorSelection({ from: 0, to: 0, lineNumber: 1, endLineNumber: 1, selectedChars: 0 });
        if (!enableTabModeRef.current) {
          // シングルモード：既存タブを差し替える
          tabViewStatesRef.current = {};
          setTabs([newTab]);
        } else {
          setTabs((prev) => [...prev, newTab]);
        }
        setActiveTabId(newId);
        pendingAutoFitRef.current = true;
        pushRecentFile(file.path, file.fileName);
      };

      // シングルモード時に未保存ドキュメントがある場合は保存確認してから差し替え
      if (!enableTabModeRef.current) {
        const dirtyTabs = tabsRef.current.filter((t) => t.isDirty);
        if (dirtyTabs.length > 0) {
          const label =
            dirtyTabs.length === 1
              ? dirtyTabs[0].fileName
              : `${dirtyTabs[0].fileName} 他 ${dirtyTabs.length - 1} 件`;
          setUnsavedPrompt({
            fileName: label,
            actionLabel: `「${file.fileName}」を開く`,
            saveBeforeProceed: performSaveAllDirtyTabs,
            proceed: openAsSingleOrTab,
          });
          return;
        }
      }

      openAsSingleOrTab();
    },
    [pushRecentFile, showToast, performSaveAllDirtyTabs],
  );

  const handleOpenSecretTomboNc = useCallback(() => {
    setHelpModal(null);
    const curId = activeTabIdRef.current;
    if (curId) {
      const vs = ncEditorRef.current?.getViewState();
      if (vs) tabViewStatesRef.current[curId] = vs;
    }
    const existing = tabsRef.current.find((t) => t.fileName === "TOMBO_SECRET_O7777.nc");
    if (existing) {
      setActiveTabId(existing.id);
      setActiveSegmentIndex(1);
      setTomboMode(true);
      showToast("秘密のトンボ NC タブへ切り替えました（Space で再生すると羽ばたきます！）");
      return;
    }
    const newId = `tab-${tabSeqRef.current++}`;
    const newTab: NcDocumentTab = {
      id: newId,
      filePath: null,
      fileName: "TOMBO_SECRET_O7777.nc",
      encoding: appPreferences.defaultEncoding,
      savedEncoding: appPreferences.defaultEncoding,
      source: SECRET_TOMBO_NC_PROGRAM,
      savedSource: SECRET_TOMBO_NC_PROGRAM,
      isDirty: false,
      parseResult: null,
      parsedSource: null,
      parsedMachineConfig: null,
      activeSegmentIndex: 1,
      breakpoints: [],
      hiddenPrograms: [],
      hiddenTools: [],
      hiddenHNumbers: [],
      hiddenDNumbers: [],
      openSeq: 1,
    };
    delete tabViewStatesRef.current[newId];
    setIsPlaying(false);
    setBreakReason(null);
    setTomboMode(true);
    setEditorSelection({ from: 0, to: 0, lineNumber: 1, endLineNumber: 1, selectedChars: 0 });
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
    pendingAutoFitRef.current = true;
    showToast("秘密のトンボ NC (O7777) を開きました！Space キーで羽ばたき再生できます");
  }, [appPreferences.defaultEncoding, setActiveSegmentIndex, showToast]);

  const handleSecretLogoClick = useCallback(() => {
    const now = Date.now();
    const state = logoClickRef.current;
    if (now - state.lastTs > 1600) {
      state.count = 1;
    } else {
      state.count += 1;
    }
    state.lastTs = now;

    if (state.count < 7) return;
    state.count = 0;
    setHelpModal(null);

    setTomboMode((prev) => {
      const next = !prev;
      if (next) {
        // 全景表示 (step=0) で工具が非表示のときは、即オニヤンマが見えるよう step=1 へ進める
        if (hasDocumentRef.current && (tabsRef.current.find((t) => t.id === activeTabIdRef.current)?.activeSegmentIndex ?? 0) === 0) {
          setActiveSegmentIndex(1);
        }
        showToast("トンボ降臨モード ON！3D工具がオニヤンマに変身しました", {
          variant: "success",
          durationMs: 7000,
          action: {
            label: "秘密のトンボNCを開く",
            onClick: handleOpenSecretTomboNc,
          },
        });
      } else {
        showToast("トンボ降臨モード OFF — 通常のエンドミルへ戻しました");
      }
      return next;
    });
  }, [handleOpenSecretTomboNc, setActiveSegmentIndex, showToast]);

  const handleNewFile = useCallback(() => {
    const createDoc = () => {
      const curId = activeTabIdRef.current;
      if (curId) {
        const vs = ncEditorRef.current?.getViewState();
        if (vs) tabViewStatesRef.current[curId] = vs;
      }
      const existingNames = new Set(tabsRef.current.map((t) => t.fileName));
      let newName = "untitled.nc";
      if (enableTabModeRef.current) {
        let seq = 2;
        while (existingNames.has(newName)) {
          newName = `untitled-${seq++}.nc`;
        }
      }
      const newId = `tab-${tabSeqRef.current++}`;
      const newTab: NcDocumentTab = {
        id: newId,
        filePath: null,
        fileName: newName,
        encoding: appPreferences.defaultEncoding,
        savedEncoding: appPreferences.defaultEncoding,
        source: NEW_NC_TEMPLATE,
        savedSource: NEW_NC_TEMPLATE,
        isDirty: false,
        parseResult: null,
        parsedSource: null,
        parsedMachineConfig: null,
        activeSegmentIndex: 0,
        breakpoints: [],
        hiddenPrograms: [],
        hiddenTools: [],
        hiddenHNumbers: [],
        hiddenDNumbers: [],
        openSeq: 1,
      };
      delete tabViewStatesRef.current[newId];
      setIsPlaying(false);
      setBreakReason(null);
      setEditorSelection({ from: 0, to: 0, lineNumber: 1, endLineNumber: 1, selectedChars: 0 });
      if (!enableTabModeRef.current) {
        tabViewStatesRef.current = {};
        setTabs([newTab]);
      } else {
        setTabs((prev) => [...prev, newTab]);
      }
      setActiveTabId(newId);
      setEditorOpen(true);
      pendingAutoFitRef.current = true;
      showToast(
        enableTabModeRef.current
          ? `新しいタブを作成しました: ${newName}`
          : `新規 NC プログラムを作成しました: ${newName}`,
      );
    };

    if (!enableTabModeRef.current) {
      const dirtyTabs = tabsRef.current.filter((t) => t.isDirty);
      if (dirtyTabs.length > 0) {
        const label =
          dirtyTabs.length === 1
            ? dirtyTabs[0].fileName
            : `${dirtyTabs[0].fileName} 他 ${dirtyTabs.length - 1} 件`;
        setUnsavedPrompt({
          fileName: label,
          actionLabel: "新規 NC プログラムを作成",
          saveBeforeProceed: performSaveAllDirtyTabs,
          proceed: createDoc,
        });
        return;
      }
    }
    createDoc();
  }, [showToast, appPreferences.defaultEncoding, performSaveAllDirtyTabs]);

  const closeTabsImmediately = useCallback(
    (tabIds: string[], preferredActiveId?: string | null) => {
      if (tabIds.length === 0) return;
      const removeSet = new Set(tabIds);
      for (const id of tabIds) {
        delete tabViewStatesRef.current[id];
      }
      setIsPlaying(false);
      setBreakReason(null);
      const list = tabsRef.current;
      const firstRemovedIdx = list.findIndex((t) => removeSet.has(t.id));
      const remaining = list.filter((t) => !removeSet.has(t.id));
      setTabs(remaining);

      if (remaining.length === 0) {
        setActiveTabId(null);
        return;
      }

      const curActive = activeTabIdRef.current;
      const shouldSwitch = !curActive || removeSet.has(curActive);
      if (shouldSwitch) {
        const preferred = preferredActiveId
          ? remaining.find((t) => t.id === preferredActiveId)
          : undefined;
        const fallbackIdx = Math.min(Math.max(0, firstRemovedIdx), remaining.length - 1);
        const nextTab = preferred ?? remaining[fallbackIdx];
        setActiveTabId(nextTab.id);
        if (nextTab.parseResult?.boundingBox.valid) {
          setCameraCommand((c) => ({ preset: "fitAll", seq: (c?.seq ?? 0) + 1 }));
        } else {
          pendingAutoFitRef.current = true;
        }
      }
    },
    [],
  );

  const requestCloseTabs = useCallback(
    (tabIds: string[], actionLabel: string, preferredActiveId?: string | null) => {
      if (tabIds.length === 0) return;
      const removeSet = new Set(tabIds);
      const targets = tabsRef.current.filter((t) => removeSet.has(t.id));
      if (targets.length === 0) return;

      const dirtyTargets = targets.filter((t) => t.isDirty);
      if (dirtyTargets.length === 0) {
        closeTabsImmediately(tabIds, preferredActiveId);
        return;
      }

      const label =
        dirtyTargets.length === 1
          ? dirtyTargets[0].fileName
          : `${dirtyTargets[0].fileName} 他 ${dirtyTargets.length - 1} 件`;
      setActiveTabId(dirtyTargets[0].id);
      setUnsavedPrompt({
        fileName: label,
        actionLabel,
        saveBeforeProceed: async () => {
          for (const dt of dirtyTargets) {
            setActiveTabId(dt.id);
            const ok = await performSaveTab(dt.id, false);
            if (!ok) return false;
          }
          return true;
        },
        proceed: () => closeTabsImmediately(tabIds, preferredActiveId),
      });
    },
    [closeTabsImmediately, performSaveTab],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      requestCloseTabs([tabId], `タブ「${target.fileName}」を閉じる`);
    },
    [requestCloseTabs],
  );

  const handleCloseOtherTabs = useCallback(
    (tabId: string) => {
      const others = tabsRef.current.filter((t) => t.id !== tabId).map((t) => t.id);
      if (others.length === 0) return;
      requestCloseTabs(others, "他のタブをすべて閉じる", tabId);
    },
    [requestCloseTabs],
  );

  const handleCloseTabsToRight = useCallback(
    (tabId: string) => {
      const list = tabsRef.current;
      const idx = list.findIndex((t) => t.id === tabId);
      if (idx < 0 || idx >= list.length - 1) return;
      const rightIds = list.slice(idx + 1).map((t) => t.id);
      requestCloseTabs(rightIds, "右側のタブをすべて閉じる", tabId);
    },
    [requestCloseTabs],
  );

  const handleCloseSavedTabs = useCallback(() => {
    const savedIds = tabsRef.current.filter((t) => !t.isDirty).map((t) => t.id);
    if (savedIds.length === 0) {
      showToast("閉じられる保存済みタブがありません");
      return;
    }
    closeTabsImmediately(savedIds);
    showToast(`保存済みのタブを ${savedIds.length} 件閉じました`);
  }, [closeTabsImmediately, showToast]);

  const handleCloseAllTabs = useCallback(() => {
    const allIds = tabsRef.current.map((t) => t.id);
    if (allIds.length === 0) return;
    requestCloseTabs(allIds, "すべてのタブを閉じる", null);
  }, [requestCloseTabs]);

  const handleSaveTabById = useCallback(
    (tabId: string) => {
      void performSaveTab(tabId, false);
    },
    [performSaveTab],
  );

  const handleSaveTabAsById = useCallback(
    (tabId: string) => {
      void performSaveTab(tabId, true);
    },
    [performSaveTab],
  );

  const handleReloadTabFromDisk = useCallback(
    async (tabId: string) => {
      if (!isTauriRuntime()) return;
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target?.filePath) return;

      const doReload = async () => {
        try {
          const reloaded = await readNcFileByPath(target.filePath!);
          updateTabById(tabId, (t) => ({
            ...t,
            fileName: reloaded.fileName,
            source: reloaded.content,
            savedSource: reloaded.content,
            encoding: reloaded.encoding,
            savedEncoding: reloaded.encoding,
            isDirty: false,
            openSeq: t.openSeq + 1,
          }));
          showToast(`ディスクから再読込しました: ${reloaded.fileName}`);
        } catch (err) {
          setParseError(`再読込エラー: ${String(err)}`);
        }
      };

      if (target.isDirty) {
        setActiveTabId(tabId);
        setUnsavedPrompt({
          fileName: target.fileName,
          actionLabel: `「${target.fileName}」をディスクから再読込`,
          saveBeforeProceed: () => performSaveTab(tabId, false),
          proceed: doReload,
        });
      } else {
        await doReload();
      }
    },
    [updateTabById, performSaveTab, showToast],
  );

  const handleRevertTabChanges = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target || !target.isDirty) return;
      updateTabById(tabId, (t) => ({
        ...t,
        source: t.savedSource,
        encoding: t.savedEncoding,
        isDirty: false,
      }));
      showToast(`未保存の変更を元に戻しました: ${target.fileName}`);
    },
    [updateTabById, showToast],
  );

  const handleDuplicateTab = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      const curId = activeTabIdRef.current;
      if (curId) {
        const vs = ncEditorRef.current?.getViewState();
        if (vs) tabViewStatesRef.current[curId] = vs;
      }

      const existingNames = new Set(tabsRef.current.map((t) => t.fileName));
      const dotIdx = target.fileName.lastIndexOf(".");
      const stem = dotIdx > 0 ? target.fileName.slice(0, dotIdx) : target.fileName;
      const ext = dotIdx > 0 ? target.fileName.slice(dotIdx) : "";
      let copyName = `${stem}_copy${ext}`;
      let seq = 2;
      while (existingNames.has(copyName)) {
        copyName = `${stem}_copy${seq++}${ext}`;
      }

      const newId = `tab-${tabSeqRef.current++}`;
      const duplicated: NcDocumentTab = {
        ...target,
        id: newId,
        filePath: null,
        fileName: copyName,
        savedSource: target.source,
        savedEncoding: target.encoding,
        isDirty: false,
        breakpoints: [...target.breakpoints],
        hiddenPrograms: [...target.hiddenPrograms],
        hiddenTools: [...target.hiddenTools],
        hiddenHNumbers: [...target.hiddenHNumbers],
        hiddenDNumbers: [...target.hiddenDNumbers],
        openSeq: 1,
      };
      delete tabViewStatesRef.current[newId];
      setIsPlaying(false);
      setBreakReason(null);
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx < 0) return [...prev, duplicated];
        return [...prev.slice(0, idx + 1), duplicated, ...prev.slice(idx + 1)];
      });
      setActiveTabId(newId);
      showToast(`タブを複製しました: ${copyName}`);
    },
    [showToast],
  );

  const handleCopyTabFileName = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      void navigator.clipboard
        .writeText(target.fileName)
        .then(() => showToast(`ファイル名をコピーしました: ${target.fileName}`))
        .catch(() => setParseError("クリップボードへのコピーに失敗しました"));
    },
    [showToast],
  );

  const handleCopyTabFilePath = useCallback(
    (tabId: string) => {
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target?.filePath) return;
      void navigator.clipboard
        .writeText(target.filePath)
        .then(() => showToast(`フルパスをコピーしました: ${target.filePath}`))
        .catch(() => setParseError("クリップボードへのコピーに失敗しました"));
    },
    [showToast],
  );

  const handleRevealTabInFolder = useCallback(
    async (tabId: string) => {
      if (!isTauriRuntime()) return;
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target?.filePath) return;
      try {
        await revealInFileManager(target.filePath);
      } catch (err) {
        setParseError(`フォルダ表示エラー: ${String(err)}`);
      }
    },
    [],
  );

  const handleCloseDocument = useCallback(() => {
    const curId = activeTabIdRef.current;
    if (!curId) return;
    handleCloseTab(curId);
  }, [handleCloseTab]);

  const handleInsertExternalFile = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const file = await openNcFileDialog();
      if (!file) return;
      const text = prepareInsertNcCode(file.content, true);
      if (!editorOpen) {
        setEditorOpen(true);
      }
      const inserted = ncEditorRef.current?.insertAtSelection(text);
      if (!inserted) {
        setSource((prev) => (prev ? `${prev}\n${text}` : text));
        setIsDirty(true);
      }
      showToast(`カーソル位置にコードを挿入しました: ${file.fileName} (Ctrl+Z で戻せます)`);
    } catch (err) {
      setParseError(`外部NCファイル挿入エラー: ${String(err)}`);
    }
  }, [editorOpen, showToast, setSource, setIsDirty]);

  const proceedQuitWithDirtyCheck = useCallback(() => {
    const dirtyTabs = tabsRef.current.filter((t) => t.isDirty);
    if (dirtyTabs.length === 0) {
      allowCloseRef.current = true;
      void getCurrentWindow()
        .destroy()
        .catch(() => {});
      return;
    }
    const label =
      dirtyTabs.length === 1
        ? dirtyTabs[0].fileName
        : `${dirtyTabs[0].fileName} 他 ${dirtyTabs.length - 1} 件`;
    setUnsavedPrompt({
      fileName: label,
      actionLabel: "TomboGCoder を終了",
      saveBeforeProceed: performSaveAllDirtyTabs,
      proceed: async () => {
        allowCloseRef.current = true;
        await getCurrentWindow()
          .destroy()
          .catch(() => {});
      },
    });
  }, [performSaveAllDirtyTabs]);

  const requestQuitWithDirtyCheck = useCallback(() => {
    // 複数タブが開いていて「複数タブ終了時の警告」が有効な場合は先に確認ダイアログを表示
    if (
      enableTabModeRef.current &&
      confirmCloseMultiTabsRef.current &&
      tabsRef.current.length > 1
    ) {
      setMultiTabClosePrompt({
        tabCount: tabsRef.current.length,
        dirtyCount: tabsRef.current.filter((t) => t.isDirty).length,
      });
      return;
    }
    proceedQuitWithDirtyCheck();
  }, [proceedQuitWithDirtyCheck]);

  const handleQuitApp = useCallback(() => {
    if (!isTauriRuntime()) return;
    requestQuitWithDirtyCheck();
  }, [requestQuitWithDirtyCheck]);

  // ウィンドウの × ボタン / Alt+F4 / Cmd+Q で閉じようとした際も全未保存タブ＆複数タブ警告を保護
  const requestQuitRef = useRef(requestQuitWithDirtyCheck);
  requestQuitRef.current = requestQuitWithDirtyCheck;

  useEffect(() => {
    if (!isTauriRuntime()) {
      const onBeforeUnload = (e: BeforeUnloadEvent) => {
        const shouldWarnMulti =
          enableTabModeRef.current &&
          confirmCloseMultiTabsRef.current &&
          tabsRef.current.length > 1;
        if (shouldWarnMulti || tabsRef.current.some((t) => t.isDirty)) {
          e.preventDefault();
        }
      };
      window.addEventListener("beforeunload", onBeforeUnload);
      return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }

    let active = true;
    let unlisten: (() => void) | null = null;

    getCurrentWindow()
      .onCloseRequested((event) => {
        if (!active || allowCloseRef.current) return;
        const shouldWarnMulti =
          enableTabModeRef.current &&
          confirmCloseMultiTabsRef.current &&
          tabsRef.current.length > 1;
        if (shouldWarnMulti || tabsRef.current.some((t) => t.isDirty)) {
          event.preventDefault();
          requestQuitRef.current();
        }
      })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleOpenFile = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const file = await openNcFileDialog();
      if (!file) return;
      applyOpenedFile(file);
    } catch (err) {
      setParseError(`ファイルを開けませんでした: ${String(err)}`);
    }
  }, [applyOpenedFile]);

  const handleOpenRecentFile = useCallback(
    async (path: string) => {
      if (!isTauriRuntime()) return;
      try {
        const file = await readNcFileByPath(path);
        applyOpenedFile(file);
      } catch (err) {
        setParseError(`ファイルを開けませんでした (${path}): ${String(err)}`);
      }
    },
    [applyOpenedFile],
  );

  // ショートカットへの D&D 起動・関連付けダブルクリック起動・macOS Opened イベントで渡されたファイルを新タブで自動オープン
  const openExternalFileRef = useRef<(path: string) => void>(() => {});
  openExternalFileRef.current = (path: string) => {
    void readNcFileByPath(path)
      .then((file) => applyOpenedFile(file))
      .catch((err) => {
        setParseError(`起動時ファイルを開けませんでした (${path}): ${String(err)}`);
      });
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    void takePendingOpenFile().then((pendingPath) => {
      if (active && pendingPath) {
        openExternalFileRef.current(pendingPath);
      }
    });

    void onOpenFileRequest((incomingPath) => {
      if (active && incomingPath) {
        openExternalFileRef.current(incomingPath);
      }
    })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleSaveFile = useCallback(() => {
    const curId = activeTabIdRef.current;
    if (!curId) return;
    void performSaveTab(curId, false);
  }, [performSaveTab]);

  const handleSaveAsFile = useCallback(() => {
    const curId = activeTabIdRef.current;
    if (!curId) return;
    void performSaveTab(curId, true);
  }, [performSaveTab]);

  const handleToggleEncoding = useCallback(() => {
    const curId = activeTabIdRef.current;
    if (!curId) return;
    const next = encoding === "Shift-JIS" ? "UTF-8" : "Shift-JIS";
    updateTabById(curId, (t) => ({
      ...t,
      encoding: next,
      isDirty: t.source !== t.savedSource || next !== t.savedEncoding,
    }));
    showToast(`保存時の文字コードを ${next} に変更しました（Ctrl+S で保存反映）`);
  }, [encoding, updateTabById, showToast]);

  // チェック中の O番号だけで再集計したアクティブ結果（再生・加工時間・範囲・レポートすべてに連動）
  const effectiveResult = useMemo(
    () => buildFilteredParseResult(parseResult, effectiveDisplayOptions.hiddenPrograms),
    [parseResult, effectiveDisplayOptions.hiddenPrograms],
  );

  // O番号チェック切替時は安全に再生停止し、加工終了後の全体表示 (0) へリセット
  const hiddenProgramsKey = effectiveDisplayOptions.hiddenPrograms.join("\0");
  const prevHiddenKeyRef = useRef<string>("");
  const prevHiddenTabRef = useRef<string | null>(null);
  useEffect(() => {
    if (!effectiveResult) return;
    // タブ切替そのものによる hiddenProgramsKey の変化ではリセットしない
    if (prevHiddenTabRef.current !== activeTabId) {
      prevHiddenTabRef.current = activeTabId;
      prevHiddenKeyRef.current = hiddenProgramsKey;
      return;
    }
    if (prevHiddenKeyRef.current === hiddenProgramsKey) return;
    prevHiddenKeyRef.current = hiddenProgramsKey;
    setIsPlaying(false);
    setBreakReason(null);
    setActiveSegmentIndex(0);
    if (effectiveDisplayOptions.hiddenPrograms.length > 0 && effectiveResult.boundingBox.valid) {
      setCameraCommand((c) => ({ preset: "fitAll", seq: (c?.seq ?? 0) + 1 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hiddenProgramsKey, activeTabId]);

  const handleTogglePlay = useCallback(() => {
    if (!effectiveResult || effectiveResult.compensatedSegments.length === 0) return;
    setBreakReason(null);
    const total = effectiveResult.compensatedSegments.length;
    setIsPlaying((playing) => {
      if (!playing && (activeSegmentIndex <= 0 || activeSegmentIndex >= total)) {
        // 0 (完了状態) または終端からの再生は 1ブロック目から加工スタート
        setActiveSegmentIndex(1);
      }
      return !playing;
    });
  }, [effectiveResult, activeSegmentIndex]);

  const handleToggleBreakpoint = useCallback((lineNumber: number) => {
    setBreakpoints((prev) =>
      prev.includes(lineNumber) ? prev.filter((l) => l !== lineNumber) : [...prev, lineNumber],
    );
  }, []);

  const handleSelectMachineProfile = useCallback(
    (id: string) => {
      const target = machineProfiles.find((p) => p.id === id);
      if (!target) return;
      setActiveMachineId(id);
      showToast(`マシンを切り替えました: ${target.config.profileName}`);
    },
    [machineProfiles, showToast],
  );

  const handleUpdateActiveMachineConfig = useCallback(
    (nextConfig: MachineConfig) => {
      setMachineProfiles((prev) =>
        prev.map((p) => (p.id === activeMachineId ? { ...p, config: nextConfig } : p)),
      );
    },
    [activeMachineId],
  );

  const handleDuplicateMachineProfile = useCallback(
    (newName: string) => {
      const id = `machine-custom-${Date.now()}`;
      const nextProfile: MachineProfile = {
        id,
        builtin: false,
        config: {
          ...cloneMachineConfig(activeMachineProfile.config),
          profileName: newName,
        },
      };
      setMachineProfiles((prev) => [...prev, nextProfile]);
      setActiveMachineId(id);
      showToast(`新しいマシンを作成しました: ${newName}`);
    },
    [activeMachineProfile, showToast],
  );

  const handleDeleteMachineProfile = useCallback(
    (id: string) => {
      const target = machineProfiles.find((p) => p.id === id);
      if (!target || target.builtin) return;
      const updated = machineProfiles.filter((p) => p.id !== id);
      setMachineProfiles(updated);
      if (activeMachineId === id && updated.length > 0) {
        setActiveMachineId(updated[0].id);
      }
      showToast(`カスタムマシンを削除しました: ${target.config.profileName}`);
    },
    [machineProfiles, activeMachineId, showToast],
  );

  const handleResetBuiltinMachineProfile = useCallback(
    (id: string) => {
      const builtin = BUILTIN_MACHINE_PROFILES.find((p) => p.id === id);
      if (!builtin) return;
      setMachineProfiles((prev) =>
        prev.map((p) => (p.id === id ? { ...p, config: cloneMachineConfig(builtin.config) } : p)),
      );
      showToast(`マシン設定を初期値に戻しました: ${builtin.config.profileName}`);
    },
    [showToast],
  );

  const handleExportActiveMachineProfile = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const payload = JSON.stringify(
        {
          app: "TomboGCoder",
          format: "machine-profiles",
          version: 1,
          exportedAt: new Date().toISOString(),
          profiles: [activeMachineProfile],
        },
        null,
        2,
      );
      const defaultName = `${sanitizeFileName(activeMachineProfile.config.profileName)}.machine.json`;
      const saved = await exportJsonFile(
        defaultName,
        payload,
        `マシン設定を書き出し (${activeMachineProfile.config.profileName})`,
      );
      if (saved) {
        showToast(`マシン設定を書き出しました: ${activeMachineProfile.config.profileName}`);
      }
    } catch (err) {
      setParseError(`マシン設定エクスポートエラー: ${String(err)}`);
    }
  }, [activeMachineProfile, showToast]);

  const handleExportAllMachineProfiles = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const payload = JSON.stringify(
        {
          app: "TomboGCoder",
          format: "machine-profiles",
          version: 1,
          exportedAt: new Date().toISOString(),
          profiles: machineProfiles,
        },
        null,
        2,
      );
      const saved = await exportJsonFile(
        "tombo_machines_backup.json",
        payload,
        `全マシン設定を一括バックアップ (${machineProfiles.length}台)`,
      );
      if (saved) {
        showToast(`全${machineProfiles.length}台のマシン設定を書き出しました`);
      }
    } catch (err) {
      setParseError(`全マシン設定エクスポートエラー: ${String(err)}`);
    }
  }, [machineProfiles, showToast]);

  const importMachineProfilesFromText = useCallback(
    (rawText: string) => {
      const imported = parseImportedMachineProfiles(rawText);

      const nextList = machineProfiles.map((p) => ({
        ...p,
        config: cloneMachineConfig(p.config),
      }));
      let addedCount = 0;
      let updatedCount = 0;
      let focusId: string | null = null;

      for (const item of imported) {
        if (item.builtin) {
          const idx = nextList.findIndex((p) => p.id === item.id);
          if (idx >= 0) {
            nextList[idx] = { ...nextList[idx], config: item.config };
            updatedCount += 1;
            focusId = nextList[idx].id;
          } else {
            nextList.push(item);
            addedCount += 1;
            focusId = item.id;
          }
        } else {
          // 既存カスタム機と ID または名称が一致すれば上書き、なければ新規追加
          const byId = nextList.findIndex((p) => !p.builtin && p.id === item.id);
          const byName =
            byId >= 0
              ? byId
              : nextList.findIndex(
                  (p) => !p.builtin && p.config.profileName === item.config.profileName,
                );
          if (byName >= 0) {
            nextList[byName] = { ...nextList[byName], config: item.config };
            updatedCount += 1;
            focusId = nextList[byName].id;
          } else {
            const uniqueId = nextList.some((p) => p.id === item.id)
              ? `machine-custom-${Date.now()}-${addedCount}`
              : item.id;
            nextList.push({ id: uniqueId, builtin: false, config: item.config });
            addedCount += 1;
            focusId = uniqueId;
          }
        }
      }

      setMachineProfiles(nextList);
      if (focusId) {
        setActiveMachineId(focusId);
      }

      const summaryParts: string[] = [];
      if (addedCount > 0) summaryParts.push(`追加 ${addedCount}台`);
      if (updatedCount > 0) summaryParts.push(`更新 ${updatedCount}台`);
      showToast(`マシン設定を読み込みました (${summaryParts.join(" / ")})`);
    },
    [machineProfiles, showToast],
  );

  const handleImportMachineProfiles = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const file = await openJsonFileDialog("マシン設定 JSON をインポート");
      if (!file) return;
      importMachineProfilesFromText(file.content);
    } catch (err) {
      setParseError(`マシン設定インポートエラー: ${String(err)}`);
    }
  }, [importMachineProfilesFromText]);

  const handleExportAllSettings = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const bundle: AllSettingsBundle = {
        schema: "tombo-gcoder-all-settings",
        version: 1,
        exportedAt: new Date().toISOString(),
        appVersion: pkg.version,
        appPreferences,
        machineProfiles,
        activeMachineId,
        displayOptions: {
          ...displayOptions,
          zSliceEnabled: false,
          hiddenTools: [],
          hiddenHNumbers: [],
          hiddenDNumbers: [],
          hiddenPrograms: [],
        },
        replaceBatches,
        snippets,
        autoBreak,
        editorFontSize,
        playbackSpeed,
        skipToolChangeTime,
        uiLayout: {
          sidebarOpen,
          sidebarTab,
          sidebarWidth,
          editorOpen,
          editorRatio,
          bottomCollapsed,
          bottomTab,
          bottomHeight,
        },
      };
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
        now.getDate(),
      ).padStart(2, "0")}`;
      const saved = await exportJsonFile(
        `TomboGCoder_AllSettings_${stamp}.json`,
        JSON.stringify(bundle, null, 2),
        "TomboGCoder すべての設定を一括エクスポート",
      );
      if (saved) {
        showToast("すべての設定を一括エクスポートしました", { variant: "success" });
      }
    } catch (err) {
      setParseError(`全設定エクスポートエラー: ${String(err)}`);
    }
  }, [
    appPreferences,
    machineProfiles,
    activeMachineId,
    displayOptions,
    replaceBatches,
    snippets,
    autoBreak,
    editorFontSize,
    playbackSpeed,
    skipToolChangeTime,
    sidebarOpen,
    sidebarTab,
    sidebarWidth,
    editorOpen,
    editorRatio,
    bottomCollapsed,
    bottomTab,
    bottomHeight,
    showToast,
  ]);

  const handleImportAllSettings = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const file = await openJsonFileDialog("TomboGCoder 全設定バックアップ JSON をインポート");
      if (!file) return;
      const imported = parseAllSettingsBundle(file.content);
      const appliedLabels: string[] = [];

      if (imported.appPreferences) {
        setAppPreferences(imported.appPreferences);
        setWatchExternal(imported.appPreferences.defaultWatchExternal);
        void setSingleInstanceEnabled(imported.appPreferences.singleInstance).catch(() => {});
        appliedLabels.push("環境設定");
      }
      if (imported.machineProfiles) {
        setMachineProfiles(imported.machineProfiles);
        const nextActive =
          imported.activeMachineId &&
          imported.machineProfiles.some((p) => p.id === imported.activeMachineId)
            ? imported.activeMachineId
            : (imported.machineProfiles[0]?.id ?? activeMachineId);
        setActiveMachineId(nextActive);
        appliedLabels.push(`マシン ${imported.machineProfiles.length}台`);
      } else if (
        imported.activeMachineId &&
        machineProfiles.some((p) => p.id === imported.activeMachineId)
      ) {
        setActiveMachineId(imported.activeMachineId);
      }
      if (imported.displayOptions) {
        setDisplayOptions(imported.displayOptions);
        appliedLabels.push("表示設定");
      }
      if (imported.replaceBatches) {
        setReplaceBatches(imported.replaceBatches);
        appliedLabels.push(`置換 ${imported.replaceBatches.length}セット`);
      }
      if (imported.snippets) {
        setSnippets(imported.snippets);
        appliedLabels.push(`定型文 ${imported.snippets.length}件`);
      }
      if (imported.autoBreak) {
        setAutoBreak(imported.autoBreak);
      }
      if (imported.editorFontSize !== undefined) {
        handleChangeEditorFontSize(imported.editorFontSize);
      }
      if (imported.playbackSpeed !== undefined) {
        handleChangePlaybackSpeed(imported.playbackSpeed);
      }
      if (imported.skipToolChangeTime !== undefined) {
        setSkipToolChangeTime(imported.skipToolChangeTime);
      }
      if (imported.uiLayout) {
        setSidebarOpen(imported.uiLayout.sidebarOpen);
        setSidebarTab(imported.uiLayout.sidebarTab);
        setSidebarWidth(imported.uiLayout.sidebarWidth);
        setEditorOpen(imported.uiLayout.editorOpen);
        setEditorRatio(imported.uiLayout.editorRatio);
        setBottomCollapsed(imported.uiLayout.bottomCollapsed);
        setBottomTab(imported.uiLayout.bottomTab);
        setBottomHeight(imported.uiLayout.bottomHeight);
      }

      showToast(
        `全設定をインポートしました (${appliedLabels.join("・") || "完了"})`,
        { variant: "success" },
      );
    } catch (err) {
      setParseError(`全設定インポートエラー: ${String(err)}`);
    }
  }, [
    activeMachineId,
    machineProfiles,
    handleChangeEditorFontSize,
    handleChangePlaybackSpeed,
    showToast,
  ]);

  // ウィンドウへのファイル ドラッグ＆ドロップ監視（NC: スタート画面なら即開く / 編集中は新規or挿入選択、JSON: マシン設定読込）
  const importMachineRef = useRef(importMachineProfilesFromText);
  importMachineRef.current = importMachineProfilesFromText;
  const applyOpenedFileRef = useRef(applyOpenedFile);
  applyOpenedFileRef.current = applyOpenedFile;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let active = true;
    // 外部ファイルパスを伴うネイティブ D&D のみオーバーレイを表示する（アプリ内 UI ドラッグ誤爆防止）
    let hasDraggedFiles = false;

    (async () => {
      try {
        unlisten = await getCurrentWindow().onDragDropEvent(async (event) => {
          if (!active) return;
          const payload = event.payload;
          if (payload.type === "enter") {
            hasDraggedFiles = Array.isArray(payload.paths) && payload.paths.length > 0;
            if (hasDraggedFiles) setIsDragOver(true);
          } else if (payload.type === "over") {
            if (hasDraggedFiles) setIsDragOver(true);
          } else if (payload.type === "leave") {
            hasDraggedFiles = false;
            setIsDragOver(false);
          } else if (payload.type === "drop") {
            hasDraggedFiles = false;
            setIsDragOver(false);
            if (!payload.paths || payload.paths.length === 0) return;

            // NCファイル結合・分割ツールが開いている場合は背景エディタより優先して複数ファイルを直送
            if (ncMergeSplitOpenRef.current) {
              try {
                const loaded: FileReadResult[] = [];
                for (const p of payload.paths) {
                  try {
                    const f = await readNcFileByPath(p);
                    loaded.push(f);
                  } catch {
                    // フォルダ等、読込不可の項目はスキップ
                  }
                }
                if (!active) return;
                if (loaded.length > 0) {
                  setMergeSplitDropEvent((prev) => ({
                    files: loaded,
                    seq: (prev?.seq ?? 0) + 1,
                  }));
                }
              } catch (err) {
                setParseError(`ドロップファイルの読込に失敗しました: ${String(err)}`);
              }
              return;
            }

            const firstPath = payload.paths[0];
            if (!firstPath) return;
            try {
              const file = await readNcFileByPath(firstPath);
              if (!active) return;
              if (file.fileName.toLowerCase().endsWith(".json")) {
                importMachineRef.current(file.content);
                return;
              }
              // スタートアップ画面表示中は確認モーダルを出さずにそのまま即開く
              if (!hasDocumentRef.current) {
                applyOpenedFileRef.current(file);
                return;
              }
              const selection = ncEditorRef.current?.getSelectionInfo() ?? {
                from: 0,
                to: 0,
                lineNumber: 1,
                endLineNumber: 1,
                selectedChars: 0,
              };
              setPendingDrop({ file, selection });
            } catch (err) {
              setParseError(`ドロップファイルの読込に失敗しました: ${String(err)}`);
            }
          }
        });
      } catch {
        // ignore
      }
    })();

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleDropOpenAsNew = useCallback(() => {
    if (!pendingDrop) return;
    const dropped = pendingDrop.file;
    setPendingDrop(null);
    applyOpenedFile(dropped);
  }, [pendingDrop, applyOpenedFile]);

  const handleDropInsertAtSelection = useCallback(
    (stripPercent: boolean) => {
      if (!pendingDrop) return;
      const dropped = pendingDrop.file;
      const text = prepareInsertNcCode(dropped.content, stripPercent);
      setPendingDrop(null);
      if (!editorOpen) {
        setEditorOpen(true);
      }
      const inserted = ncEditorRef.current?.insertAtSelection(text);
      if (!inserted) {
        // エディタ未マウント時はソース末尾へ安全にフォールバック挿入
        setSource((prev) => (prev ? `${prev}\n${text}` : text));
        setIsDirty(true);
      }
      showToast(`選択箇所にコードを挿入しました: ${dropped.fileName} (Ctrl+Z で戻せます)`);
    },
    [pendingDrop, editorOpen, showToast],
  );

  const handleDropAppendToEnd = useCallback(
    (stripPercent: boolean) => {
      if (!pendingDrop) return;
      const dropped = pendingDrop.file;
      const text = prepareInsertNcCode(dropped.content, stripPercent);
      setPendingDrop(null);
      if (!editorOpen) {
        setEditorOpen(true);
      }
      const appended = ncEditorRef.current?.appendToEnd(text);
      if (!appended) {
        setSource((prev) => (prev ? `${prev}\n${text}` : text));
        setIsDirty(true);
      }
      showToast(`末尾にコードを追記しました: ${dropped.fileName} (Ctrl+Z で戻せます)`);
    },
    [pendingDrop, editorOpen, showToast],
  );

  const executeReplaceRules = useCallback(
    (label: string, rulesToApply: ReplaceRule[], selectionOnly = false) => {
      if (selectionOnly) {
        const sel = ncEditorRef.current?.getSelectedText();
        if (!sel) {
          showToast(
            "選択範囲なし: エディタで置換したい範囲を選択してから実行してください",
            { variant: "warning" },
          );
          return;
        }
        const res = applyReplaceRulesToText(sel.text, rulesToApply);
        if (res.error) {
          setParseError(res.error);
          return;
        }
        if (res.text === sel.text) {
          showToast(`選択範囲内に「${label}」に一致する箇所がありませんでした`, {
            variant: "info",
          });
          return;
        }
        if (!editorOpen) setEditorOpen(true);
        const replaced = ncEditorRef.current?.replaceRange(sel.from, sel.to, res.text);
        if (!replaced) {
          setSource(source.slice(0, sel.from) + res.text + source.slice(sel.to));
          setIsDirty(true);
        }
        showToast(
          `選択範囲に「${label}」を実行: ${res.appliedRules}ルールで ${res.hitCount}箇所を置換 (Ctrl+Z で戻せます)`,
        );
        return;
      }

      const res = applyReplaceRulesToText(source, rulesToApply);
      if (res.error) {
        setParseError(res.error);
        return;
      }
      if (res.text === source) {
        showToast(`「${label}」に一致する箇所がありませんでした`);
        return;
      }
      if (!editorOpen) setEditorOpen(true);
      const replaced = ncEditorRef.current?.replaceEntireDocument(res.text);
      if (!replaced) {
        setSource(res.text);
        setIsDirty(true);
      }
      showToast(
        `「${label}」を実行: ${res.appliedRules}ルールで ${res.hitCount}箇所を置換 (Ctrl+Z で元に戻せます)`,
      );
    },
    [source, editorOpen, showToast],
  );

  const handleRunReplaceBatch = useCallback(
    (batch: ReplaceBatch, selectionOnly = false) => {
      executeReplaceRules(batch.name, batch.rules, selectionOnly);
    },
    [executeReplaceRules],
  );

  const handleApplySingleRule = useCallback(
    (rule: ReplaceRule, selectionOnly = false) => {
      executeReplaceRules(rule.name, [{ ...rule, enabled: true }], selectionOnly);
    },
    [executeReplaceRules],
  );

  const handleExportReplaceBatches = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const payload = JSON.stringify(
        {
          app: "TomboGCoder",
          format: "replace-batches",
          version: 1,
          exportedAt: new Date().toISOString(),
          batches: replaceBatches,
        },
        null,
        2,
      );
      const saved = await exportJsonFile(
        "tombo_replace_batches.json",
        payload,
        "置換ルールセットを書き出し",
      );
      if (saved) showToast(`置換セット ${replaceBatches.length}件を書き出しました`);
    } catch (err) {
      setParseError(`置換セット書き出しエラー: ${String(err)}`);
    }
  }, [replaceBatches, showToast]);

  const handleImportReplaceBatches = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const file = await openJsonFileDialog(
        "置換ルール JSON または MIFES REPBATCH (.ini/.txt) を読み込み",
        true,
      );
      if (!file) return;
      const imported = parseImportedReplaceBatches(file.content);
      setReplaceBatches((prev) => {
        const next = [...prev];
        for (const batch of imported) {
          const idx = next.findIndex((x) => x.id === batch.id || x.name === batch.name);
          if (idx >= 0) next[idx] = batch;
          else next.push(batch);
        }
        return next;
      });
      const totalRules = imported.reduce((acc, b) => acc + b.rules.length, 0);
      showToast(`置換セット ${imported.length}件（計${totalRules}ルール）を読み込みました`);
    } catch (err) {
      setParseError(`置換セット読み込みエラー: ${String(err)}`);
    }
  }, [showToast]);

  const handleInsertSnippet = useCallback(
    (snippet: NcSnippet) => {
      if (!editorOpen) setEditorOpen(true);
      const inserted = ncEditorRef.current?.insertAtSelection(snippet.body);
      if (!inserted) {
        setSource((prev) => (prev ? `${prev}\n${snippet.body}` : snippet.body));
        setIsDirty(true);
      }
      showToast(`定型文を挿入しました: ${snippet.name} (Ctrl+Z で元に戻せます)`);
    },
    [editorOpen, showToast],
  );

  const handleExportSnippets = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const payload = JSON.stringify(
        {
          app: "TomboGCoder",
          format: "nc-snippets",
          version: 1,
          exportedAt: new Date().toISOString(),
          snippets,
        },
        null,
        2,
      );
      const saved = await exportJsonFile("tombo_nc_snippets.json", payload, "定型文集を書き出し");
      if (saved) showToast(`定型文 ${snippets.length}件を書き出しました`);
    } catch (err) {
      setParseError(`定型文書き出しエラー: ${String(err)}`);
    }
  }, [snippets, showToast]);

  const handleImportSnippets = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const file = await openJsonFileDialog("定型文集 JSON を読み込み");
      if (!file) return;
      const parsed = JSON.parse(file.content) as unknown;
      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === "object" &&
            Array.isArray((parsed as { snippets?: unknown }).snippets)
          ? (parsed as { snippets: unknown[] }).snippets
          : [];
      const valid: NcSnippet[] = rawList
        .filter(
          (x): x is Partial<NcSnippet> =>
            Boolean(x && typeof x === "object" && typeof (x as NcSnippet).body === "string"),
        )
        .map((s, i) => ({
          id: s.id && typeof s.id === "string" ? s.id : `snip-imp-${Date.now()}-${i}`,
          name: s.name && typeof s.name === "string" ? s.name : `定型文 ${i + 1}`,
          category: s.category && typeof s.category === "string" ? s.category : "共通",
          body: s.body ?? "",
        }));
      if (valid.length === 0) {
        throw new Error("有効な定型文が見つかりませんでした");
      }
      setSnippets((prev) => {
        const next = [...prev];
        for (const item of valid) {
          const idx = next.findIndex((x) => x.name === item.name);
          if (idx >= 0) next[idx] = item;
          else next.push(item);
        }
        return next;
      });
      showToast(`定型文 ${valid.length}件を読み込みました`);
    } catch (err) {
      setParseError(`定型文読み込みエラー: ${String(err)}`);
    }
  }, [showToast]);

  const handleCheckForUpdates = useCallback(
    async (silent: boolean) => {
      if (!isTauriRuntime()) {
        if (!silent) {
          showToast("自動アップデートはデスクトップアプリ版で利用できます");
        }
        return;
      }
      if (!silent) {
        setUpdateError(null);
        setUpdateProgress(null);
        setUpdateState("checking");
        setUpdateModalOpen(true);
      }
      try {
        const info = await checkForAppUpdate();
        if (info) {
          setAvailableUpdate(info);
          setUpdateState("available");
          if (silent) {
            showToast(`新しいバージョン v${info.version} が利用可能です`, {
              variant: "info",
              durationMs: 8000,
              action: {
                label: "アップデートを確認",
                onClick: () => {
                  setUpdateState("available");
                  setUpdateModalOpen(true);
                },
              },
            });
          }
        } else if (!silent) {
          setAvailableUpdate(null);
          setUpdateState("up-to-date");
        }
      } catch (err) {
        if (!silent) {
          setUpdateError(String(err));
          setUpdateState("error");
        }
      }
    },
    [showToast],
  );

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    setUpdateError(null);
    setUpdateState("downloading");
    setUpdateProgress({ downloadedBytes: 0, totalBytes: null, percent: 0 });
    try {
      await installAppUpdate(availableUpdate.raw, (prog) => {
        setUpdateProgress(prog);
      });
    } catch (err) {
      setUpdateError(String(err));
      setUpdateState("error");
    }
  }, [availableUpdate]);

  // デスクトップ起動3.5秒後にバックグラウンドで新バージョンを自動チェック（失敗時は静かに無視）
  useEffect(() => {
    if (!isTauriRuntime() || !appPreferences.autoCheckUpdate) return;
    const timer = window.setTimeout(() => {
      void handleCheckForUpdates(true);
    }, 3500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleExportCsv = useCallback(async () => {
    if (!effectiveResult || !isTauriRuntime()) return;
    try {
      const csv = buildCsvReport(fileName, machineConfig, effectiveResult);
      const base = fileName.replace(/\.[^.]+$/, "").replace(/\s*\(.*\)$/, "");
      const suffix =
        effectiveResult.detectedPrograms.length === 1 &&
        (parseResult?.detectedPrograms.length ?? 0) > 1
          ? `_${effectiveResult.detectedPrograms[0]}`
          : "";
      const saved = await exportReportFile(`${base}${suffix}_report.csv`, csv, "csv");
      if (saved) showToast("CSVレポートを保存しました");
    } catch (err) {
      setParseError(`CSV出力エラー: ${String(err)}`);
    }
  }, [effectiveResult, parseResult, fileName, machineConfig, showToast]);

  const handleExportHtml = useCallback(async () => {
    if (!effectiveResult || !isTauriRuntime()) return;
    try {
      const html = buildHtmlReport(fileName, machineConfig, effectiveResult);
      const base = fileName.replace(/\.[^.]+$/, "").replace(/\s*\(.*\)$/, "");
      const suffix =
        effectiveResult.detectedPrograms.length === 1 &&
        (parseResult?.detectedPrograms.length ?? 0) > 1
          ? `_${effectiveResult.detectedPrograms[0]}`
          : "";
      const saved = await exportReportFile(`${base}${suffix}_report.html`, html, "html");
      if (saved) showToast("HTMLレポートを保存しました");
    } catch (err) {
      setParseError(`HTML出力エラー: ${String(err)}`);
    }
  }, [effectiveResult, parseResult, fileName, machineConfig, showToast]);

  // 指定した O番号 1件だけの専用 HTML / CSV レポートを直接出力（呼出先サブプロも自動包含）
  const handleExportProgramReport = useCallback(
    async (programNumber: string, kind: "html" | "csv") => {
      if (!parseResult || !isTauriRuntime()) return;
      const hidden = getProgramSoloHiddenList(
        parseResult.detectedPrograms,
        programNumber,
        parseResult.programSubCalls,
      );
      const scoped = buildFilteredParseResult(parseResult, hidden);
      if (!scoped) return;
      try {
        const base = fileName.replace(/\.[^.]+$/, "").replace(/\s*\(.*\)$/, "");
        const safeProg = sanitizeFileName(programNumber);
        if (kind === "csv") {
          const csv = buildCsvReport(fileName, machineConfig, scoped);
          const saved = await exportReportFile(`${base}_${safeProg}_report.csv`, csv, "csv");
          if (saved) showToast(`${programNumber} の CSV レポートを保存しました`);
        } else {
          const html = buildHtmlReport(fileName, machineConfig, scoped);
          const saved = await exportReportFile(`${base}_${safeProg}_report.html`, html, "html");
          if (saved) showToast(`${programNumber} の HTML レポートを保存しました`);
        }
      } catch (err) {
        setParseError(`${programNumber} レポート出力エラー: ${String(err)}`);
      }
    },
    [parseResult, fileName, machineConfig, showToast],
  );

  // グローバルキーボードショートカット
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (csawModalOpen) {
          setCsawModalOpen(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (helpModal) {
          setHelpModal(null);
          return;
        }
        if (multiTabClosePrompt) {
          setMultiTabClosePrompt(null);
          return;
        }
        if (unsavedPrompt) {
          setUnsavedPrompt(null);
          return;
        }
        if (pendingDrop) {
          setPendingDrop(null);
          return;
        }
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "f" && !e.shiftKey && hasDocumentRef.current) {
        if (
          !settingsOpen &&
          !helpModal &&
          !csawModalOpen &&
          !ncMergeSplitOpen &&
          !diffModalTabId &&
          !unsavedPrompt &&
          !pendingDrop &&
          !multiTabClosePrompt
        ) {
          e.preventDefault();
          const openReplace = isMac && e.altKey;
          if (!editorOpen) {
            setEditorOpen(true);
            window.setTimeout(() => ncEditorRef.current?.openSearch(openReplace), 50);
          } else {
            ncEditorRef.current?.openSearch(openReplace);
          }
          return;
        }
      }
      if (!isMac && mod && e.key.toLowerCase() === "h" && hasDocumentRef.current) {
        if (
          !settingsOpen &&
          !helpModal &&
          !csawModalOpen &&
          !ncMergeSplitOpen &&
          !diffModalTabId &&
          !unsavedPrompt &&
          !pendingDrop &&
          !multiTabClosePrompt
        ) {
          e.preventDefault();
          if (!editorOpen) {
            setEditorOpen(true);
            window.setTimeout(() => ncEditorRef.current?.openSearch(true), 50);
          } else {
            ncEditorRef.current?.openSearch(true);
          }
          return;
        }
      }
      if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        handleNewFile();
        return;
      }
      if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        handleOpenFile();
        return;
      }
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (e.shiftKey) {
          handleSaveAsFile();
        } else {
          handleSaveFile();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        handleCloseDocument();
        return;
      }
      if (e.ctrlKey && e.key === "Tab" && tabsRef.current.length > 1) {
        e.preventDefault();
        const list = tabsRef.current;
        const curIdx = list.findIndex((t) => t.id === activeTabIdRef.current);
        const dir = e.shiftKey ? -1 : 1;
        const nextIdx = (curIdx + dir + list.length) % list.length;
        handleSelectTab(list[nextIdx].id);
        return;
      }
      if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setEditorOpen((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setBottomCollapsed((v) => !v);
        return;
      }

      // ファンクションキー (F1〜F12) カスタム割り当て（ブラウザのF5リロード/F12検証も抑止）
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        (FUNCTION_KEYS as readonly string[]).includes(e.key)
      ) {
        e.preventDefault();
        if (unsavedPrompt || pendingDrop || settingsOpen || csawModalOpen) {
          return;
        }
        const action: FunctionKeyAction = appPreferences.functionKeys[e.key as FunctionKey];
        switch (action) {
          case "none":
            break;
          case "open_help":
            setHelpModal((cur) => (cur === "shortcuts" ? null : "shortcuts"));
            break;
          case "open_settings":
            setSettingsOpen(true);
            break;
          case "open_file":
            handleOpenFile();
            break;
          case "save_file":
            handleSaveFile();
            break;
          case "new_file":
            handleNewFile();
            break;
          case "camera_fit":
            if (hasDocumentRef.current) {
              setCameraCommand((c) => ({ preset: "fit", seq: (c?.seq ?? 0) + 1 }));
            }
            break;
          case "camera_iso":
            if (hasDocumentRef.current) {
              setCameraCommand((c) => ({ preset: "iso", seq: (c?.seq ?? 0) + 1 }));
            }
            break;
          case "camera_top":
            if (hasDocumentRef.current) {
              setCameraCommand((c) => ({ preset: "top", seq: (c?.seq ?? 0) + 1 }));
            }
            break;
          case "camera_front":
            if (hasDocumentRef.current) {
              setCameraCommand((c) => ({ preset: "front", seq: (c?.seq ?? 0) + 1 }));
            }
            break;
          case "camera_right":
            if (hasDocumentRef.current) {
              setCameraCommand((c) => ({ preset: "right", seq: (c?.seq ?? 0) + 1 }));
            }
            break;
          case "reset_views":
            if (hasDocumentRef.current) {
              savePaneCamerasToStorage(
                defaultSavedPaneCameras({
                  main: appPreferences.defaultMainView,
                  sub1: appPreferences.defaultSub1View,
                  sub2: appPreferences.defaultSub2View,
                  sub3: appPreferences.defaultSub3View,
                }),
              );
              setCameraCommand((c) => ({ preset: "resetAll", seq: (c?.seq ?? 0) + 1 }));
              showToast("全ビューの角度を設定済みのデフォルト視点へリセットしました");
            }
            break;
          case "toggle_play":
            if (hasDocumentRef.current) handleTogglePlay();
            break;
          case "rewind_sim":
            if (hasDocumentRef.current) {
              setIsPlaying(false);
              setBreakReason(null);
              setActiveSegmentIndex(0);
            }
            break;
          case "toggle_measure":
            if (hasDocumentRef.current) setToggleMeasureSeq((n) => n + 1);
            break;
          case "toggle_tool_width":
            setDisplayOptions((prev) => {
              const next = !prev.showToolWidthFill;
              showToast(`工具径輪郭 (工具幅): ${next ? "ON" : "OFF"}`);
              return { ...prev, showToolWidthFill: next };
            });
            break;
          case "toggle_rapid":
            setDisplayOptions((prev) => {
              const next = !prev.showRapid;
              showToast(`早送り (G00) 表示: ${next ? "ON" : "OFF"}`);
              return { ...prev, showRapid: next };
            });
            break;
          case "toggle_trace_clip":
            setDisplayOptions((prev) => {
              const next = !prev.traceClipFuture;
              showToast(`軌跡クリップ: ${next ? "ON" : "OFF"}`);
              return { ...prev, traceClipFuture: next };
            });
            break;
          case "toggle_editor":
            setEditorOpen((v) => !v);
            break;
          case "toggle_sidebar":
            setSidebarOpen((v) => !v);
            break;
          case "toggle_bottom":
            setBottomCollapsed((v) => !v);
            break;
          case "toggle_maximize_viewport":
            handleToggleMaximizeViewport();
            break;
          case "open_csaw":
            if (appPreferences.extCsawEnabled) {
              setCsawModalOpen(true);
            } else {
              showToast("C-SAW 拡張機能は環境設定で無効になっています");
            }
            break;
          case "open_nc_merge_split":
            if (appPreferences.extNcMergeSplitEnabled) {
              setNcMergeSplitOpen(true);
            } else {
              showToast("NCファイル結合・分割ツールは環境設定で無効になっています");
            }
            break;
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.closest(".cm-editor"))
      ) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setIsPlaying(false);
        setBreakReason(null);
        const total = effectiveResult?.compensatedSegments.length ?? 0;
        setActiveSegmentIndex((prev) => Math.min(total, prev + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIsPlaying(false);
        setBreakReason(null);
        setActiveSegmentIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key.toLowerCase() === "f") {
        setCameraCommand((c) => ({ preset: "fit", seq: (c?.seq ?? 0) + 1 }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleNewFile,
    handleOpenFile,
    handleSaveFile,
    handleSaveAsFile,
    handleCloseDocument,
    handleSelectTab,
    handleTogglePlay,
    handleToggleMaximizeViewport,
    showToast,
    appPreferences.functionKeys,
    appPreferences.extCsawEnabled,
    appPreferences.extNcMergeSplitEnabled,
    appPreferences.defaultMainView,
    appPreferences.defaultSub1View,
    appPreferences.defaultSub2View,
    appPreferences.defaultSub3View,
    effectiveResult,
    editorOpen,
    isMac,
    csawModalOpen,
    ncMergeSplitOpen,
    multiTabClosePrompt,
    settingsOpen,
    helpModal,
    unsavedPrompt,
    pendingDrop,
  ]);

  const jumpToLine = useCallback(
    (lineNumber: number) => {
      if (!effectiveResult) return;
      const segs = effectiveResult.compensatedSegments;
      const exactIdx = segs.findIndex((s) => s.lineNumber === lineNumber);
      if (exactIdx >= 0) {
        setIsPlaying(false);
        setBreakReason(null);
        setActiveSegmentIndex(exactIdx + 1);
        return;
      }
      let nearestIdx = -1;
      for (let i = 0; i < segs.length; i++) {
        if (segs[i].lineNumber <= lineNumber) nearestIdx = i;
        else break;
      }
      if (nearestIdx >= 0) {
        setIsPlaying(false);
        setBreakReason(null);
        setActiveSegmentIndex(nearestIdx + 1);
      }
    },
    [effectiveResult],
  );

  const handleFocusProgram = useCallback(
    (prog: string, firstLine: number) => {
      const targetLine = Math.max(1, firstLine);
      if (!editorOpen) {
        setEditorOpen(true);
        window.setTimeout(() => {
          ncEditorRef.current?.scrollToLineTop(targetLine);
        }, 60);
      } else {
        window.requestAnimationFrame(() => {
          ncEditorRef.current?.scrollToLineTop(targetLine);
        });
      }
      const meta = parseResult?.programMetas?.find((m) => m.programNumber === prog);
      const suffix = meta?.comment ? ` (${meta.comment})` : "";
      const calledSubs = parseResult?.programSubCalls?.[prog] ?? [];
      const subNote = calledSubs.length > 0 ? ` + サブプロ ${calledSubs.length}件` : "";
      showToast(`${prog}${suffix}${subNote} を単独表示・L${targetLine} へ頭出ししました`);
    },
    [editorOpen, parseResult, showToast],
  );

  const handleSoloProgramFromSummary = useCallback(
    (prog: string, firstLine: number) => {
      const all = parseResult?.detectedPrograms ?? [];
      if (all.length <= 1) {
        handleFocusProgram(prog, firstLine);
        return;
      }
      const nextHidden = getProgramSoloHiddenList(all, prog, parseResult?.programSubCalls);
      const alreadySolo = isProgramSoloActive(
        all,
        effectiveDisplayOptions.hiddenPrograms,
        prog,
        parseResult?.programSubCalls,
      );
      if (alreadySolo) {
        handleUpdateDisplayOptions({ hiddenPrograms: [] });
        showToast(`全 ${all.length} プログラム表示へ戻しました`);
      } else {
        handleUpdateDisplayOptions({ hiddenPrograms: nextHidden });
        handleFocusProgram(prog, firstLine);
      }
    },
    [
      parseResult,
      effectiveDisplayOptions.hiddenPrograms,
      handleUpdateDisplayOptions,
      handleFocusProgram,
      showToast,
    ],
  );

  const handleActivityClick = (tab: SidebarTab) => {
    if (sidebarOpen && sidebarTab === tab) {
      setSidebarOpen(false);
    } else {
      setSidebarTab(tab);
      setSidebarOpen(true);
    }
  };

  // activeSegmentIndex: 0 = 加工終了後(全体表示), 1..N = 各ブロック実行状態
  const activeSegment = useMemo(() => {
    const segs = effectiveResult?.compensatedSegments;
    if (!segs || segs.length === 0) return null;
    if (activeSegmentIndex <= 0) return segs[segs.length - 1];
    return segs[Math.min(segs.length - 1, activeSegmentIndex - 1)] ?? null;
  }, [effectiveResult, activeSegmentIndex]);
  const activeEditorLine = activeSegmentIndex > 0 ? (activeSegment?.lineNumber ?? null) : null;
  const errorCount =
    effectiveResult?.diagnostics.filter((d) => d.severity === "error").length ?? 0;
  const warnCount =
    effectiveResult?.diagnostics.filter((d) => d.severity === "warning").length ?? 0;

  const fileStats = useMemo(() => {
    const charCountNoNewline = source.replace(/\r?\n/g, "").length;
    const lineCount = source ? source.split(/\r?\n/).length : 0;
    const programCount = parseResult?.detectedPrograms.length ?? 0;
    return { programCount, charCountNoNewline, lineCount };
  }, [source, parseResult]);

  const changedLineCount = useMemo(() => {
    if (!hasDocument || source === savedSource) return 0;
    return computeLineDiff(savedSource, source).changedLineCount;
  }, [hasDocument, source, savedSource]);

  const programFilterLabel = useMemo(() => {
    if (!parseResult || effectiveDisplayOptions.hiddenPrograms.length === 0) return null;
    const activeProgs = effectiveResult?.detectedPrograms ?? [];
    if (activeProgs.length === 0) return "なし";
    if (activeProgs.length <= 3) return activeProgs.join(", ");
    return `${activeProgs.slice(0, 2).join(", ")} 他${activeProgs.length - 2}件`;
  }, [parseResult, effectiveResult, effectiveDisplayOptions.hiddenPrograms]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#1f1f1f] text-[#cccccc] overflow-hidden">
      <TopBar
        isMac={isMac}
        hasDocument={hasDocument}
        fileName={fileName}
        filePath={filePath}
        encoding={encoding}
        isDirty={isDirty}
        isParsing={isParsing}
        watchExternal={watchExternal}
        recentFiles={recentFiles}
        machineProfiles={machineProfiles}
        activeMachineProfile={activeMachineProfile}
        displayOptions={effectiveDisplayOptions}
        isPlaying={isPlaying}
        isViewportMaximized={isViewportMaximized}
        breakpointCount={breakpoints.length}
        sidebarOpen={sidebarOpen}
        editorOpen={editorOpen}
        bottomOpen={!bottomCollapsed}
        onNewFile={handleNewFile}
        onOpenFile={handleOpenFile}
        onOpenRecentFile={handleOpenRecentFile}
        onClearRecentFiles={handleClearRecentFiles}
        onSaveFile={handleSaveFile}
        onSaveAsFile={handleSaveAsFile}
        onCloseDocument={handleCloseDocument}
        onToggleEncoding={handleToggleEncoding}
        onToggleWatchExternal={() => setWatchExternal((v) => !v)}
        onExportCsv={handleExportCsv}
        onExportHtml={handleExportHtml}
        onOpenSettings={() => {
          setSettingsInitialCategory("viewport");
          setSettingsOpen(true);
        }}
        onQuitApp={handleQuitApp}
        onEditUndo={() => {
          setEditorOpen(true);
          ncEditorRef.current?.undo();
        }}
        onEditRedo={() => {
          setEditorOpen(true);
          ncEditorRef.current?.redo();
        }}
        onEditSearch={() => {
          setEditorOpen(true);
          window.setTimeout(() => ncEditorRef.current?.openSearch(), 0);
        }}
        onEditSelectAll={() => {
          setEditorOpen(true);
          ncEditorRef.current?.selectAll();
        }}
        onInsertExternalFile={handleInsertExternalFile}
        onOpenEditToolsPanel={(subTab) => {
          if (subTab) {
            setEditToolsSubTabReq((prev) => ({ tab: subTab, seq: (prev?.seq ?? 0) + 1 }));
          }
          setSidebarTab("edit");
          setSidebarOpen(true);
        }}
        onOpenDiffModal={() => {
          if (activeTab) setDiffModalTabId(activeTab.id);
        }}
        replaceBatches={replaceBatches}
        onRunReplaceBatch={handleRunReplaceBatch}
        snippets={snippets}
        onInsertSnippet={handleInsertSnippet}
        editorSelection={editorSelection}
        topBarWidgets={appPreferences.topBarWidgets}
        csawExtensionEnabled={appPreferences.extCsawEnabled}
        onOpenCsawGenerator={() => setCsawModalOpen(true)}
        ncMergeSplitExtensionEnabled={appPreferences.extNcMergeSplitEnabled}
        onOpenNcMergeSplit={() => setNcMergeSplitOpen(true)}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleEditor={() => setEditorOpen((v) => !v)}
        onToggleBottom={() => setBottomCollapsed((v) => !v)}
        onToggleMaximizeViewport={handleToggleMaximizeViewport}
        onCameraPreset={(preset) =>
          setCameraCommand((c) => ({ preset, seq: (c?.seq ?? 0) + 1 }))
        }
        onUpdateDisplayOptions={(patch) =>
          setDisplayOptions((prev) => ({ ...prev, ...patch }))
        }
        onSelectMachineProfile={handleSelectMachineProfile}
        onOpenMachineSettings={() => {
          setSidebarTab("machine");
          setSidebarOpen(true);
        }}
        onExportActiveMachineProfile={handleExportActiveMachineProfile}
        onExportAllMachineProfiles={handleExportAllMachineProfiles}
        onImportMachineProfiles={handleImportMachineProfiles}
        onTogglePlay={handleTogglePlay}
        onRewindSim={() => {
          setIsPlaying(false);
          setBreakReason(null);
          setActiveSegmentIndex(0);
        }}
        onStepSim={(delta) => {
          setIsPlaying(false);
          setBreakReason(null);
          const total = effectiveResult?.compensatedSegments.length ?? 0;
          setActiveSegmentIndex((prev) => Math.max(0, Math.min(total, prev + delta)));
        }}
        onClearBreakpoints={() => setBreakpoints([])}
        onOpenBottomTab={(tab) => {
          setBottomTab(tab);
          setBottomCollapsed(false);
        }}
        availableUpdateVersion={availableUpdate?.version ?? null}
        onCheckForUpdates={() => {
          void handleCheckForUpdates(false);
        }}
        onOpenUpdateModal={() => {
          if (availableUpdate) {
            setUpdateState("available");
            setUpdateModalOpen(true);
          } else {
            void handleCheckForUpdates(false);
          }
        }}
        onOpenHelpModal={(mode) => setHelpModal(mode)}
        tomboMode={tomboMode}
        onDisableTomboMode={() => {
          setTomboMode(false);
          showToast("トンボ降臨モード OFF — 通常のエンドミルへ戻しました");
        }}
        onOpenSecretTomboNc={handleOpenSecretTomboNc}
      />

      {parseError && (
        <div className="bg-[#3b1518] border-b border-[#ef4444]/45 px-3.5 py-2 text-xs text-[#fecaca] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-[#f87171] shrink-0" />
            <span className="truncate">{parseError}</span>
          </div>
          <button
            type="button"
            onClick={() => setParseError(null)}
            className="p-1 rounded hover:bg-[#5c1d23] text-[#fca5a5] hover:text-white transition-colors shrink-0"
            title="エラー通知を閉じる"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* スタート画面（3Dビューポート未表示時）の通知フォールバック */}
      {!hasDocument && (
        <ToastContainer toasts={toasts} onDismiss={dismissToast} placement="global" />
      )}

      {/* メインボディ */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* 左：VS Code アクティビティバー (48px) */}
        <aside className="w-12 bg-[#181818] border-r border-[#2b2b2b] flex flex-col items-center py-2 gap-1 shrink-0">
          {(
            [
              ["filter", Layers, "表示フィルタ・透過ストック・Zスライス (Cmd/Ctrl+B)"],
              ["machine", Cpu, "マシン設定 (工具マガジン・径補正・仕様・Sim置換)"],
              ["edit", Wand2, "正規表現置換ルール & 定型文入力"],
              ["debug", Bug, "ブレイクポイント & 自動停止条件"],
            ] as const
          ).map(([tab, Icon, title]) => {
            const active = sidebarOpen && sidebarTab === tab;
            return (
              <button
                key={tab}
                onClick={() => handleActivityClick(tab)}
                title={title}
                className={`relative w-12 h-11 flex items-center justify-center transition-colors ${
                  active ? "text-white" : "text-[#7d7d7d] hover:text-[#cccccc]"
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-[#0078d4]" />
                )}
                <Icon className="w-5 h-5" />
                {tab === "debug" && breakpoints.length > 0 && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#ef4444]" />
                )}
              </button>
            );
          })}

          {/* 最下部：アプリ環境設定ボタン (VS Code 標準配置) */}
          <button
            onClick={() => setSettingsOpen(true)}
            title={`環境設定 (${isMac ? "⌘," : "Ctrl+,"})`}
            className={`mt-auto relative w-12 h-11 flex items-center justify-center transition-colors ${
              settingsOpen ? "text-[#38bdf8]" : "text-[#7d7d7d] hover:text-[#e2e8f0]"
            }`}
          >
            {settingsOpen && (
              <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-[#38bdf8]" />
            )}
            <Settings className="w-5 h-5" />
          </button>
        </aside>

        {/* 左サイドバー + リサイズハンドル */}
        {sidebarOpen && (
          <>
            <div style={{ width: sidebarWidth }} className="shrink-0 h-full">
              <Sidebar
                activeTab={sidebarTab}
                parseResult={effectiveResult}
                fullParseResult={parseResult}
                displayOptions={effectiveDisplayOptions}
                onUpdateDisplayOptions={handleUpdateDisplayOptions}
                onFocusProgram={handleFocusProgram}
                machineProfiles={machineProfiles}
                activeMachineProfile={activeMachineProfile}
                onSelectMachineProfile={handleSelectMachineProfile}
                onUpdateActiveMachineConfig={handleUpdateActiveMachineConfig}
                onDuplicateMachineProfile={handleDuplicateMachineProfile}
                onDeleteMachineProfile={handleDeleteMachineProfile}
                onResetBuiltinMachineProfile={handleResetBuiltinMachineProfile}
                onExportActiveMachineProfile={handleExportActiveMachineProfile}
                onExportAllMachineProfiles={handleExportAllMachineProfiles}
                onImportMachineProfiles={handleImportMachineProfiles}
                globalSimRuleCount={
                  appPreferences.globalSimReplaceRules.filter((r) => r.enabled && r.pattern).length
                }
                onOpenGlobalSimSettings={() => {
                  setSettingsInitialCategory("sim_replace");
                  setSettingsOpen(true);
                }}
                editToolsSubTabReq={editToolsSubTabReq}
                replaceBatches={replaceBatches}
                onUpdateReplaceBatches={setReplaceBatches}
                onRunReplaceBatch={handleRunReplaceBatch}
                onApplySingleRule={handleApplySingleRule}
                editorSelection={editorSelection}
                onExportReplaceBatches={handleExportReplaceBatches}
                onImportReplaceBatches={handleImportReplaceBatches}
                snippets={snippets}
                onUpdateSnippets={setSnippets}
                onInsertSnippet={handleInsertSnippet}
                onExportSnippets={handleExportSnippets}
                onImportSnippets={handleImportSnippets}
                breakpoints={breakpoints}
                onToggleBreakpoint={handleToggleBreakpoint}
                onClearBreakpoints={() => setBreakpoints([])}
                onJumpToLine={jumpToLine}
                autoBreak={autoBreak}
                onUpdateAutoBreak={(patch) => setAutoBreak((prev) => ({ ...prev, ...patch }))}
              />
            </div>
            <div
              onMouseDown={() => {
                dragModeRef.current = "sidebar";
                document.body.style.cursor = "col-resize";
              }}
              className="w-1 bg-transparent hover:bg-[#0078d4] cursor-col-resize transition-colors shrink-0 -ml-0.5 z-10"
              title="ドラッグしてサイドバー幅を調整"
            />
          </>
        )}

        {/* 右メインワークスペース */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {!hasDocument ? (
            <WelcomeScreen
              isMac={isMac}
              activeMachineProfile={activeMachineProfile}
              recentFiles={recentFiles}
              onOpenFile={handleOpenFile}
              onNewFile={handleNewFile}
              onOpenRecentFile={handleOpenRecentFile}
              onClearRecentFiles={handleClearRecentFiles}
              onOpenMachineSettings={() => {
                setSidebarTab("machine");
                setSidebarOpen(true);
              }}
              onOpenShortcuts={() => setHelpModal("shortcuts")}
            />
          ) : (
            <>
              {/* 複数ファイル切替タブバー（シングルモード時は非表示） */}
              {appPreferences.enableTabMode && (
                <DocumentTabBar
                  tabs={tabs}
                  activeTabId={activeTab?.id ?? null}
                  isMac={isMac}
                  onSelectTab={handleSelectTab}
                  onCloseTab={handleCloseTab}
                  onCloseOtherTabs={handleCloseOtherTabs}
                  onCloseTabsToRight={handleCloseTabsToRight}
                  onCloseSavedTabs={handleCloseSavedTabs}
                  onCloseAllTabs={handleCloseAllTabs}
                  onSaveTab={handleSaveTabById}
                  onSaveTabAs={handleSaveTabAsById}
                  onReloadTabFromDisk={handleReloadTabFromDisk}
                  onRevertTabChanges={handleRevertTabChanges}
                  onDuplicateTab={handleDuplicateTab}
                  onCopyTabFileName={handleCopyTabFileName}
                  onCopyTabFilePath={handleCopyTabFilePath}
                  onRevealTabInFolder={handleRevealTabInFolder}
                  onCompareTabDiff={(tabId) => setDiffModalTabId(tabId)}
                  onNewTab={handleNewFile}
                  onOpenFile={handleOpenFile}
                  onReorderTabs={handleReorderTabs}
                />
              )}

              <div ref={splitContainerRef} className="flex-1 flex min-h-0 overflow-hidden">
            {/* 左ペイン：NCコードエディタ（ワンクリックで折りたたみ可能） */}
            {editorOpen && (
              <>
                <div
                  style={{ width: `${editorRatio * 100}%` }}
                  className="h-full flex flex-col min-w-[200px] border-r border-[#2b2b2b]"
                >
                  <div className="h-7 bg-[#1b1b1d] border-b border-[#2b2b2b] px-2 flex items-center justify-between gap-2 text-[11px] shrink-0 select-none">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10.5px] text-[#858585] font-mono tabular-nums truncate">
                        {fileStats.lineCount.toLocaleString()}行
                        {parseResult && parseResult.expandedBlockCount > parseResult.lineCount
                          ? ` → ${parseResult.expandedBlockCount.toLocaleString()}`
                          : ""}
                      </span>
                      {changedLineCount > 0 && (
                        <span
                          className="px-1.5 py-0 rounded bg-[#78350f]/55 border border-[#f59e0b]/45 font-mono text-[9.5px] text-[#fcd34d] shrink-0"
                          title="保存前の変更行数（保存すると確定してハイライトが消えます）"
                        >
                          変更 {changedLineCount}行
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => {
                          const next = !appPreferences.editorLinkSeekBar;
                          handleUpdateAppPreferences({ editorLinkSeekBar: next });
                          showToast(
                            next
                              ? "エディタ ⇔ 3Dシークバー連動: ON"
                              : "エディタ ⇔ 3Dシークバー連動: OFF（編集中に3D位置を固定）",
                          );
                        }}
                        className={`h-5 w-5 rounded border flex items-center justify-center transition-colors ${
                          appPreferences.editorLinkSeekBar
                            ? "bg-[#0c4a6e]/55 border-[#38bdf8]/50 text-[#7dd3fc] hover:bg-[#0c4a6e]/80"
                            : "bg-[#222224] border-[#36363a] text-[#8e95a2] hover:text-white"
                        }`}
                        title={
                          appPreferences.editorLinkSeekBar
                            ? "エディタ ⇔ 3Dシークバー連動 ON（クリックでOFF）"
                            : "エディタ ⇔ 3Dシークバー連動 OFF（クリックでON）"
                        }
                      >
                        {appPreferences.editorLinkSeekBar ? (
                          <Link2 className="w-3 h-3 shrink-0" />
                        ) : (
                          <Unlink2 className="w-3 h-3 shrink-0" />
                        )}
                      </button>
                      <button
                        onClick={() => ncEditorRef.current?.openSearch()}
                        className="h-5 w-5 rounded hover:bg-[#2d2d30] text-[#94a3b8] hover:text-white flex items-center justify-center transition-colors"
                        title="検索・置換パネルを開く (Cmd/Ctrl+F)"
                      >
                        <Search className="w-3 h-3" />
                      </button>
                      <div className="h-5 flex items-center bg-[#222224] border border-[#323234] rounded text-[10px] font-mono overflow-hidden">
                        <button
                          onClick={() => handleChangeEditorFontSize(editorFontSize - 1)}
                          className="h-full px-1.5 hover:bg-[#323236] text-[#cbd5e1] hover:text-white"
                          title="文字サイズを小さく"
                        >
                          A-
                        </button>
                        <button
                          onClick={() => handleChangeEditorFontSize(13)}
                          className="h-full px-1 text-[#9cdcfe] hover:text-white border-x border-[#323234]"
                          title="クリックで標準サイズ (13px) に戻す"
                        >
                          {editorFontSize}
                        </button>
                        <button
                          onClick={() => handleChangeEditorFontSize(editorFontSize + 1)}
                          className="h-full px-1.5 hover:bg-[#323236] text-[#cbd5e1] hover:text-white"
                          title="文字サイズを大きく"
                        >
                          A+
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 min-h-0">
                    <NcEditor
                      key={activeTab?.id ?? "editor"}
                      ref={ncEditorRef}
                      value={source}
                      savedValue={savedSource}
                      documentKey={documentOpenSeq}
                      initialViewState={
                        activeTab ? (tabViewStatesRef.current[activeTab.id] ?? null) : null
                      }
                      fontSize={editorFontSize}
                      fontFamily={appPreferences.editorFontFamily}
                      wordWrap={appPreferences.editorWordWrap}
                      followTrace={
                        appPreferences.editorLinkSeekBar && appPreferences.editorFollowTrace
                      }
                      onChange={(val) => {
                        setSource(val);
                      }}
                      activeLine={appPreferences.editorLinkSeekBar ? activeEditorLine : null}
                      diagnostics={effectiveResult?.diagnostics ?? []}
                      breakpoints={breakpoints}
                      onToggleBreakpoint={handleToggleBreakpoint}
                      onLineClick={appPreferences.editorLinkSeekBar ? jumpToLine : undefined}
                      onExplicitLineJump={jumpToLine}
                      onSelectionChange={setEditorSelection}
                      extensionMenuItems={
                        appPreferences.extCsawEnabled
                          ? [
                              {
                                id: "ext-csaw",
                                label: "C-SAW Gコード生成...",
                                badge: "C-SAW",
                                onClick: () => setCsawModalOpen(true),
                              },
                            ]
                          : []
                      }
                    />
                  </div>
                </div>

                {/* エディタ幅リサイズハンドル */}
                <div
                  onMouseDown={() => {
                    dragModeRef.current = "editor";
                    document.body.style.cursor = "col-resize";
                  }}
                  className="w-1 bg-transparent hover:bg-[#0078d4] cursor-col-resize transition-colors shrink-0 -ml-0.5 z-10"
                  title="ドラッグしてエディタ幅を調整"
                />
              </>
            )}

            {/* 右ペイン：3D/2D ツールパスビューポート */}
            <div className="flex-1 h-full min-w-[280px]">
              <ToolpathViewport
                documentId={activeTab?.id ?? "default"}
                documentKey={documentOpenSeq}
                programSegments={effectiveResult?.programSegments ?? []}
                compensatedSegments={effectiveResult?.compensatedSegments ?? []}
                diagnostics={effectiveResult?.diagnostics ?? []}
                boundingBox={
                  effectiveResult?.boundingBox ?? {
                    min: { x: 0, y: 0, z: 0 },
                    max: { x: 100, y: 100, z: 50 },
                    valid: false,
                  }
                }
                displayOptions={effectiveDisplayOptions}
                onUpdateDisplayOptions={handleUpdateDisplayOptions}
                appPreferences={appPreferences}
                resolvedUiTheme={resolvedUiTheme}
                activeSegmentIndex={activeSegmentIndex}
                onSelectSegmentIndex={(idx, keepPlaying) => {
                  if (!keepPlaying) {
                    setIsPlaying(false);
                    setBreakReason(null);
                  }
                  setActiveSegmentIndex(idx);
                }}
                isPlaying={isPlaying}
                onTogglePlay={handleTogglePlay}
                onStopPlay={() => setIsPlaying(false)}
                playbackSpeed={playbackSpeed}
                onChangePlaybackSpeed={handleChangePlaybackSpeed}
                skipToolChangeTime={skipToolChangeTime}
                breakpoints={breakpoints}
                onToggleBreakpoint={handleToggleBreakpoint}
                onJumpToLine={jumpToLine}
                onNotify={showToast}
                autoBreak={autoBreak}
                breakReason={breakReason}
                onBreakHit={(idx, reason) => {
                  setIsPlaying(false);
                  setBreakReason(reason);
                  setActiveSegmentIndex(idx);
                }}
                isViewportMaximized={isViewportMaximized}
                onToggleMaximizeViewport={handleToggleMaximizeViewport}
                toasts={toasts}
                onDismissToast={dismissToast}
                cameraCommand={cameraCommand}
                toggleMeasureSeq={toggleMeasureSeq}
                tomboMode={tomboMode}
              />
            </div>
          </div>

          {/* ボトムパネル高さリサイズハンドル */}
          {!bottomCollapsed && (
            <div
              onMouseDown={() => {
                dragModeRef.current = "bottom";
                document.body.style.cursor = "row-resize";
              }}
              className="h-1 bg-transparent hover:bg-[#0078d4] cursor-row-resize transition-colors shrink-0 -mb-0.5 z-10"
              title="ドラッグして下部パネルの高さを調整"
            />
          )}

          <BottomPanel
            activeTab={bottomTab}
            onChangeTab={setBottomTab}
            collapsed={bottomCollapsed}
            heightPx={bottomHeight}
            onToggleCollapse={() => setBottomCollapsed((v) => !v)}
            parseResult={effectiveResult}
            fullParseResult={parseResult}
            hiddenPrograms={effectiveDisplayOptions.hiddenPrograms}
            fileStats={fileStats}
            activeSegment={activeSegment}
            programFilterLabel={programFilterLabel}
            onSoloProgram={handleSoloProgramFromSummary}
            onShowAllPrograms={() => {
              handleUpdateDisplayOptions({ hiddenPrograms: [] });
              showToast("全プログラム表示へ戻しました");
            }}
            onJumpToLine={jumpToLine}
            onExportCsv={handleExportCsv}
            onExportHtml={handleExportHtml}
            onExportProgramReport={handleExportProgramReport}
          />
            </>
          )}
        </div>
      </div>

      <StatusBar
        isPlaying={isPlaying}
        errorCount={errorCount}
        warnCount={warnCount}
        activeSegment={activeSegment}
        totalTimeSec={effectiveResult?.cycleTime.totalTimeSec ?? 0}
        onOpenProblems={() => {
          setBottomTab("problems");
          setBottomCollapsed(false);
        }}
        onOpenCycle={() => {
          setBottomTab("cycle");
          setBottomCollapsed(false);
        }}
      />

      {isDragOver && !ncMergeSplitOpen && <DragHoverOverlay />}

      {pendingDrop && (
        <DropActionModal
          droppedFile={pendingDrop.file}
          selectionInfo={pendingDrop.selection}
          editorOpen={editorOpen}
          enableTabMode={appPreferences.enableTabMode}
          onOpenAsNew={handleDropOpenAsNew}
          onInsertAtSelection={handleDropInsertAtSelection}
          onAppendToEnd={handleDropAppendToEnd}
          onCancel={() => setPendingDrop(null)}
        />
      )}

      {multiTabClosePrompt && (
        <ConfirmMultiTabCloseModal
          tabCount={multiTabClosePrompt.tabCount}
          dirtyCount={multiTabClosePrompt.dirtyCount}
          onConfirmClose={(disableWarning) => {
            setMultiTabClosePrompt(null);
            if (disableWarning) {
              handleUpdateAppPreferences({ confirmCloseMultiTabs: false });
            }
            proceedQuitWithDirtyCheck();
          }}
          onCancel={() => setMultiTabClosePrompt(null)}
        />
      )}

      {unsavedPrompt && (
        <UnsavedChangesModal
          fileName={unsavedPrompt.fileName}
          actionLabel={unsavedPrompt.actionLabel}
          onSaveAndContinue={async () => {
            const { saveBeforeProceed, proceed } = unsavedPrompt;
            const ok = await saveBeforeProceed();
            if (ok) {
              setUnsavedPrompt(null);
              await proceed();
            }
          }}
          onDiscardAndContinue={async () => {
            const proceed = unsavedPrompt.proceed;
            setUnsavedPrompt(null);
            await proceed();
          }}
          onCancel={() => setUnsavedPrompt(null)}
        />
      )}
      {helpModal && (
        <HelpModal
          mode={helpModal}
          isMac={isMac}
          functionKeys={appPreferences.functionKeys}
          onSecretLogoClick={handleSecretLogoClick}
          onClose={() => setHelpModal(null)}
        />
      )}
      <SettingsModal
        open={settingsOpen}
        isMac={isMac}
        initialCategory={settingsInitialCategory}
        preferences={appPreferences}
        onUpdatePreferences={handleUpdateAppPreferences}
        onResetPreferences={() => {
          setAppPreferences((prev) => ({
            ...normalizeAppPreferences(null),
            // 登録済みのグローバル Sim 置換ルールは誤消去を防ぐため保持する
            globalSimReplaceRules: prev.globalSimReplaceRules,
          }));
          setWatchExternal(DEFAULT_APP_PREFERENCES.defaultWatchExternal);
          void setSingleInstanceEnabled(DEFAULT_APP_PREFERENCES.singleInstance).catch(() => {});
          handleChangeEditorFontSize(13);
          handleChangePlaybackSpeed(30);
          showToast("アプリ環境設定を初期値に戻しました（グローバルSim置換は保持）");
        }}
        displayOptions={displayOptions}
        onUpdateDisplayOptions={(patch) =>
          setDisplayOptions((prev) => ({ ...prev, ...patch }))
        }
        editorFontSize={editorFontSize}
        onChangeEditorFontSize={handleChangeEditorFontSize}
        playbackSpeed={playbackSpeed}
        onChangePlaybackSpeed={handleChangePlaybackSpeed}
        skipToolChangeTime={skipToolChangeTime}
        onToggleSkipToolChangeTime={handleToggleSkipToolChangeTime}
        recentFilesCount={recentFiles.length}
        onResetCameraViews={() => {
          savePaneCamerasToStorage(
            defaultSavedPaneCameras({
              main: appPreferences.defaultMainView,
              sub1: appPreferences.defaultSub1View,
              sub2: appPreferences.defaultSub2View,
              sub3: appPreferences.defaultSub3View,
            }),
          );
          setCameraCommand((c) => ({ preset: "resetAll", seq: (c?.seq ?? 0) + 1 }));
          showToast("カメラ角度を設定済みのデフォルト視点へリセットしました");
        }}
        onClearRecentFiles={() => {
          handleClearRecentFiles();
          showToast("最近開いたファイルの履歴をクリアしました");
        }}
        onCheckForUpdates={() => {
          void handleCheckForUpdates(false);
        }}
        onOpenShortcuts={() => setHelpModal("shortcuts")}
        onOpenCsawGenerator={() => setCsawModalOpen(true)}
        onOpenNcMergeSplit={() => setNcMergeSplitOpen(true)}
        onExportAllSettings={() => {
          void handleExportAllSettings();
        }}
        onImportAllSettings={() => {
          void handleImportAllSettings();
        }}
        onClose={() => setSettingsOpen(false)}
      />
      <CsawGeneratorModal
        open={csawModalOpen}
        hasDocument={hasDocument}
        currentEditorSource={source}
        defaultEncoding={appPreferences.defaultEncoding}
        onInsertAtCursor={(gcode) => {
          const normalized = gcode.replace(/\r\n/g, "\n");
          setEditorOpen(true);
          const inserted = ncEditorRef.current?.insertAtSelection(normalized);
          if (!inserted) {
            setSource((prev) => (prev ? `${prev}\n${normalized}` : normalized));
          }
          setIsDirty(true);
          showToast("C-SAW Gコードをカーソル位置へ挿入しました");
        }}
        onReplaceOrOpenDocument={(gcode, suggestedFileName) => {
          const normalized = gcode.replace(/\r\n/g, "\n");
          setIsPlaying(false);
          setBreakReason(null);
          pendingAutoFitRef.current = true;
          if (!hasDocument) {
            const newId = `tab-${tabSeqRef.current++}`;
            const newTab: NcDocumentTab = {
              id: newId,
              filePath: null,
              fileName: suggestedFileName,
              encoding: appPreferences.defaultEncoding,
              savedEncoding: appPreferences.defaultEncoding,
              source: normalized,
              savedSource: "",
              isDirty: true,
              parseResult: null,
              parsedSource: null,
              parsedMachineConfig: null,
              activeSegmentIndex: 0,
              breakpoints: [],
              hiddenPrograms: [],
              hiddenTools: [],
              hiddenHNumbers: [],
              hiddenDNumbers: [],
              openSeq: 1,
            };
            setTabs([newTab]);
            setActiveTabId(newId);
            setEditorSelection({
              from: 0,
              to: 0,
              lineNumber: 1,
              endLineNumber: 1,
              selectedChars: 0,
            });
            setEditorOpen(true);
            showToast(`C-SAW Gコードを新規作成しました (${suggestedFileName})`);
          } else {
            setActiveSegmentIndex(0);
            const replaced = ncEditorRef.current?.replaceEntireDocument(normalized);
            if (!replaced) {
              setSource(normalized);
            }
            ncEditorRef.current?.scrollToTop();
            showToast("C-SAW Gコードをエディタへ反映しました");
          }
        }}
        onClose={() => setCsawModalOpen(false)}
      />
      <NcMergeSplitModal
        open={ncMergeSplitOpen}
        onClose={() => setNcMergeSplitOpen(false)}
        currentDoc={
          hasDocument
            ? {
                fileName,
                filePath,
                encoding,
                content: source,
              }
            : null
        }
        subprogramDirs={activeMachineProfile.config.subprogramDirs}
        defaultEncoding={appPreferences.defaultEncoding}
        onOpenMergedInNewTab={(mergedContent, suggestedName, mergedEncoding) => {
          const newId = `tab-${tabSeqRef.current++}`;
          const newTab: NcDocumentTab = {
            id: newId,
            filePath: null,
            fileName: suggestedName,
            encoding: mergedEncoding,
            savedEncoding: mergedEncoding,
            source: mergedContent,
            savedSource: "",
            isDirty: true,
            parseResult: null,
            parsedSource: null,
            parsedMachineConfig: null,
            activeSegmentIndex: 0,
            breakpoints: [],
            hiddenPrograms: [],
            hiddenTools: [],
            hiddenHNumbers: [],
            hiddenDNumbers: [],
            openSeq: 1,
          };
          setIsPlaying(false);
          setBreakReason(null);
          if (!enableTabModeRef.current) {
            tabViewStatesRef.current = {};
            setTabs([newTab]);
          } else {
            setTabs((prev) => [...prev, newTab]);
          }
          setActiveTabId(newId);
          setEditorOpen(true);
          pendingAutoFitRef.current = true;
          showToast(`結合 NC を新規タブで開きました: ${suggestedName}`);
        }}
        onNotify={(msg) => showToast(msg)}
        isDragOver={isDragOver}
        droppedFilesEvent={mergeSplitDropEvent}
      />
      <NcDiffModal
        open={Boolean(diffModalTabId)}
        onClose={() => setDiffModalTabId(null)}
        targetTab={tabs.find((t) => t.id === diffModalTabId) ?? activeTab ?? null}
        allTabs={tabs}
        machineConfig={effectiveMachineConfig}
        onJumpToLine={(lineNumber) => {
          if (diffModalTabId && diffModalTabId !== activeTabId) {
            handleSelectTab(diffModalTabId);
          }
          window.setTimeout(() => jumpToLine(lineNumber), 30);
        }}
      />
      <UpdateModal
        open={updateModalOpen}
        state={updateState}
        updateInfo={availableUpdate}
        progress={updateProgress}
        errorMessage={updateError}
        onCheckAgain={() => {
          void handleCheckForUpdates(false);
        }}
        onStartInstall={() => {
          void handleInstallUpdate();
        }}
        onClose={() => setUpdateModalOpen(false)}
      />
    </div>
  );
}

export default App;
