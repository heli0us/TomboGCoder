import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ClipboardCopy,
  Combine,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FolderOpen,
  FolderOutput,
  GripVertical,
  Import,
  Plus,
  RefreshCw,
  Regex,
  RotateCcw,
  Scissors,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { FileReadResult } from "../../types/nc";
import {
  openFolderDialog,
  openMultipleNcFilesDialog,
  openNcFileDialog,
  saveNcFile,
  scanSubprogramNumbers,
  writeTextFilesBatch,
} from "../../services/ncApi";
import {
  DEFAULT_MERGE_OPTIONS,
  DEFAULT_SPLIT_OPTIONS,
  type MergeOptions,
  type NcSourceEntry,
  type SplitNamingPreset,
  type SplitOptions,
  analyzeMergeItems,
  buildSplitOutputs,
  formatByteSize,
  validateSplitRegex,
} from "./ncMergeSplitEngine";

export interface NcMergeSplitCurrentDoc {
  fileName: string;
  filePath: string | null;
  encoding: string;
  content: string;
}

interface NcMergeSplitModalProps {
  open: boolean;
  onClose: () => void;
  /** 本体から任意で取り込むための現在ドキュメント参照（ツール自体は本体と独立して動作） */
  currentDoc?: NcMergeSplitCurrentDoc | null;
  /** マシン設定の外部サブプロ検索フォルダ一覧（欠損チェックの外部解決用） */
  subprogramDirs?: string[];
  /** 結合結果を本体側の新規タブで開く任意コールバック */
  onOpenMergedInNewTab?: (content: string, suggestedName: string, encoding: string) => void;
  /** 環境設定の既定文字コード（出力設定の初期値へ反映） */
  defaultEncoding?: "UTF-8" | "Shift-JIS";
  /** 完了・エラー通知コールバック */
  onNotify?: (message: string) => void;
  /** ウィンドウへのファイル D&D ホバー中フラグ（モーダル上に専用ドロップ案内を表示） */
  isDragOver?: boolean;
  /** モーダル表示中にネイティブ D&D で受け取ったファイル群（背景エディタより優先） */
  droppedFilesEvent?: { files: FileReadResult[]; seq: number } | null;
}

const REGEX_NAMING_PRESETS: ReadonlyArray<{
  label: string;
  target: "comment" | "filename";
  mode: "replace" | "extract";
  pattern: string;
  replacement: string;
  hint: string;
}> = [
  {
    label: "前半トークン抽出",
    target: "comment",
    mode: "extract",
    pattern: "^([A-Za-z0-9_-]+)",
    replacement: "$1",
    hint: "コメント先頭の図番・品番（空白や記号の前まで）を抽出",
  },
  {
    label: "末尾の日付除去",
    target: "comment",
    mode: "replace",
    pattern: "[_\\s-]*(?:20\\d{2}[/-]?\\d{2}[/-]?\\d{2})$",
    replacement: "",
    hint: "末尾の 20261207 / 2026-12-07 等を削除",
  },
  {
    label: "記号以降を削除",
    target: "comment",
    mode: "replace",
    pattern: "\\s*[/(（].*$",
    replacement: "",
    hint: "スラッシュや括弧以降の補足情報を除去",
  },
];

const EXTENSION_OPTIONS = [".nc", ".NC", ".dnc", ".DNC", ".tap", ".txt", ""] as const;
const MEMORY_LIMIT_PRESETS = [
  { label: "制限なし", kb: 0 },
  { label: "128 KB", kb: 128 },
  { label: "256 KB", kb: 256 },
  { label: "512 KB", kb: 512 },
  { label: "1 MB", kb: 1024 },
  { label: "2 MB", kb: 2048 },
] as const;

const TEMPLATE_TOKENS = ["{PREFIX}", "{INDEX}", "{O}", "{O4}", "{COMMENT}", "{SUFFIX}"] as const;

const SPLIT_OPTIONS_STORAGE_KEY = "tombo_gcoder_nc_split_options_v1";
const MERGE_OPTIONS_STORAGE_KEY = "tombo_gcoder_nc_merge_options_v1";
const SPLIT_RECENT_RULES_STORAGE_KEY = "tombo_gcoder_nc_split_recent_rules_v1";
const MAX_RECENT_SPLIT_RULES = 5;

/** 命名ルール履歴として保存する項目（出力ファイル名の決定に関わる全パラメータ） */
type SavedSplitNamingRule = Pick<
  SplitOptions,
  | "namingPreset"
  | "customTemplate"
  | "prefix"
  | "suffix"
  | "addIndex"
  | "indexDigits"
  | "extension"
  | "replaceSpaces"
  | "maxCommentLen"
  | "regexEnabled"
  | "regexTarget"
  | "regexMode"
  | "regexPattern"
  | "regexReplacement"
  | "regexIgnoreCase"
>;

interface RecentSplitRuleEntry {
  id: string;
  label: string;
  rule: SavedSplitNamingRule;
}

function extractNamingRule(opt: SplitOptions): SavedSplitNamingRule {
  return {
    namingPreset: opt.namingPreset,
    customTemplate: opt.customTemplate,
    prefix: opt.prefix,
    suffix: opt.suffix,
    addIndex: opt.addIndex,
    indexDigits: opt.indexDigits,
    extension: opt.extension,
    replaceSpaces: opt.replaceSpaces,
    maxCommentLen: opt.maxCommentLen,
    regexEnabled: opt.regexEnabled,
    regexTarget: opt.regexTarget,
    regexMode: opt.regexMode,
    regexPattern: opt.regexPattern,
    regexReplacement: opt.regexReplacement,
    regexIgnoreCase: opt.regexIgnoreCase,
  };
}

function buildNamingRuleLabel(rule: SavedSplitNamingRule): string {
  const presetLabel =
    rule.namingPreset === "o_comment"
      ? "O+コメント"
      : rule.namingPreset === "comment_only"
        ? "コメント優先"
        : rule.namingPreset === "o_only"
          ? "Oのみ"
          : rule.customTemplate.trim() || "自由";
  const parts: string[] = [presetLabel];
  if (rule.prefix) parts.push(`前:${rule.prefix}`);
  if (rule.suffix) parts.push(`後:${rule.suffix}`);
  if (rule.regexEnabled && rule.regexPattern) {
    parts.push(`/${rule.regexPattern}/`);
  }
  parts.push(rule.extension || "(拡張子なし)");
  return parts.join(" · ");
}

function isSameNamingRule(a: SavedSplitNamingRule, b: SavedSplitNamingRule): boolean {
  return (
    a.namingPreset === b.namingPreset &&
    a.customTemplate === b.customTemplate &&
    a.prefix === b.prefix &&
    a.suffix === b.suffix &&
    a.addIndex === b.addIndex &&
    a.indexDigits === b.indexDigits &&
    a.extension === b.extension &&
    a.replaceSpaces === b.replaceSpaces &&
    a.maxCommentLen === b.maxCommentLen &&
    a.regexEnabled === b.regexEnabled &&
    a.regexTarget === b.regexTarget &&
    a.regexMode === b.regexMode &&
    a.regexPattern === b.regexPattern &&
    a.regexReplacement === b.regexReplacement &&
    a.regexIgnoreCase === b.regexIgnoreCase
  );
}

function loadSavedMergeOptions(defaultEncoding: "Shift-JIS" | "UTF-8"): MergeOptions {
  const base: MergeOptions = { ...DEFAULT_MERGE_OPTIONS, encoding: defaultEncoding };
  try {
    const raw = window.localStorage.getItem(MERGE_OPTIONS_STORAGE_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<MergeOptions>;
    return {
      wrapPercent: typeof p.wrapPercent === "boolean" ? p.wrapPercent : base.wrapPercent,
      blankLinesBetween:
        typeof p.blankLinesBetween === "number" && Number.isFinite(p.blankLinesBetween)
          ? Math.max(0, Math.min(4, Math.round(p.blankLinesBetween)))
          : base.blankLinesBetween,
      insertFileComment:
        typeof p.insertFileComment === "boolean" ? p.insertFileComment : base.insertFileComment,
      deduplicatePrograms:
        typeof p.deduplicatePrograms === "boolean"
          ? p.deduplicatePrograms
          : base.deduplicatePrograms,
      sortByProgramNumber:
        typeof p.sortByProgramNumber === "boolean"
          ? p.sortByProgramNumber
          : base.sortByProgramNumber,
      lineEnding: p.lineEnding === "LF" || p.lineEnding === "CRLF" ? p.lineEnding : base.lineEnding,
      encoding: p.encoding === "UTF-8" || p.encoding === "Shift-JIS" ? p.encoding : base.encoding,
      memoryLimitKb:
        typeof p.memoryLimitKb === "number" && Number.isFinite(p.memoryLimitKb)
          ? Math.max(0, Math.round(p.memoryLimitKb))
          : base.memoryLimitKb,
    };
  } catch {
    return base;
  }
}

function loadSavedSplitOptions(defaultEncoding: "Shift-JIS" | "UTF-8"): SplitOptions {
  const base: SplitOptions = { ...DEFAULT_SPLIT_OPTIONS, encoding: defaultEncoding };
  try {
    const raw = window.localStorage.getItem(SPLIT_OPTIONS_STORAGE_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<SplitOptions>;
    const validPreset =
      p.namingPreset === "o_comment" ||
      p.namingPreset === "comment_only" ||
      p.namingPreset === "o_only" ||
      p.namingPreset === "custom"
        ? p.namingPreset
        : base.namingPreset;
    return {
      namingPreset: validPreset,
      customTemplate: typeof p.customTemplate === "string" ? p.customTemplate : base.customTemplate,
      prefix: typeof p.prefix === "string" ? p.prefix : base.prefix,
      suffix: typeof p.suffix === "string" ? p.suffix : base.suffix,
      addIndex: typeof p.addIndex === "boolean" ? p.addIndex : base.addIndex,
      indexDigits: p.indexDigits === 2 || p.indexDigits === 3 ? p.indexDigits : base.indexDigits,
      extension: typeof p.extension === "string" ? p.extension : base.extension,
      replaceSpaces: typeof p.replaceSpaces === "boolean" ? p.replaceSpaces : base.replaceSpaces,
      maxCommentLen:
        typeof p.maxCommentLen === "number" && Number.isFinite(p.maxCommentLen)
          ? Math.max(8, Math.min(100, Math.round(p.maxCommentLen)))
          : base.maxCommentLen,
      wrapPercent: typeof p.wrapPercent === "boolean" ? p.wrapPercent : base.wrapPercent,
      bundleCalledSubprograms:
        typeof p.bundleCalledSubprograms === "boolean"
          ? p.bundleCalledSubprograms
          : base.bundleCalledSubprograms,
      lineEnding: p.lineEnding === "LF" || p.lineEnding === "CRLF" ? p.lineEnding : base.lineEnding,
      encoding: p.encoding === "UTF-8" || p.encoding === "Shift-JIS" ? p.encoding : base.encoding,
      regexEnabled: typeof p.regexEnabled === "boolean" ? p.regexEnabled : base.regexEnabled,
      regexTarget:
        p.regexTarget === "comment" || p.regexTarget === "filename"
          ? p.regexTarget
          : base.regexTarget,
      regexMode:
        p.regexMode === "replace" || p.regexMode === "extract" ? p.regexMode : base.regexMode,
      regexPattern: typeof p.regexPattern === "string" ? p.regexPattern : base.regexPattern,
      regexReplacement:
        typeof p.regexReplacement === "string" ? p.regexReplacement : base.regexReplacement,
      regexIgnoreCase:
        typeof p.regexIgnoreCase === "boolean" ? p.regexIgnoreCase : base.regexIgnoreCase,
    };
  } catch {
    return base;
  }
}

function loadRecentSplitRules(): RecentSplitRuleEntry[] {
  try {
    const raw = window.localStorage.getItem(SPLIT_RECENT_RULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentSplitRuleEntry =>
          Boolean(x && typeof x.id === "string" && typeof x.label === "string" && x.rule),
      )
      .slice(0, MAX_RECENT_SPLIT_RULES);
  } catch {
    return [];
  }
}

export const NcMergeSplitModal: React.FC<NcMergeSplitModalProps> = ({
  open,
  onClose,
  currentDoc,
  subprogramDirs = [],
  onOpenMergedInNewTab,
  defaultEncoding = "Shift-JIS",
  onNotify,
  isDragOver = false,
  droppedFilesEvent = null,
}) => {
  const [mode, setMode] = useState<"merge" | "split">("merge");

  // --- 結合タブ状態（本体とは完全に独立・直近設定を自動記憶） ---
  const [mergeItems, setMergeItems] = useState<NcSourceEntry[]>([]);
  const [mergeOptions, setMergeOptions] = useState<MergeOptions>(() =>
    loadSavedMergeOptions(defaultEncoding),
  );
  const [showMergePreview, setShowMergePreview] = useState(false);
  const [externalSubs, setExternalSubs] = useState<Set<string>>(new Set());
  const [scanningExtSubs, setScanningExtSubs] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeNotice, setMergeNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Pointer Events D&D 並び替え用（HTML5 draggable 不使用）
  const mergeRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [dragMergeState, setDragMergeState] = useState<{
    id: string;
    fromIdx: number;
    overIdx: number;
  } | null>(null);

  // --- 分割タブ状態（本体とは完全に独立・直近の命名ルールと設定を自動記憶） ---
  const [splitSource, setSplitSource] = useState<{
    fileName: string;
    filePath: string | null;
    content: string;
  } | null>(null);
  const [splitOptions, setSplitOptions] = useState<SplitOptions>(() =>
    loadSavedSplitOptions(defaultEncoding),
  );
  const [recentSplitRules, setRecentSplitRules] = useState<RecentSplitRuleEntry[]>(() =>
    loadRecentSplitRules(),
  );

  // 分割・結合オプションの変更をリアルタイムにローカル保存（次回起動時も直近ルールを復元）
  useEffect(() => {
    try {
      window.localStorage.setItem(SPLIT_OPTIONS_STORAGE_KEY, JSON.stringify(splitOptions));
    } catch {
      // ignore
    }
  }, [splitOptions]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MERGE_OPTIONS_STORAGE_KEY, JSON.stringify(mergeOptions));
    } catch {
      // ignore
    }
  }, [mergeOptions]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SPLIT_RECENT_RULES_STORAGE_KEY, JSON.stringify(recentSplitRules));
    } catch {
      // ignore
    }
  }, [recentSplitRules]);

  // 環境設定でデフォルト文字コードが実際に変更されたときだけ出力文字コードも連動更新
  const prevDefaultEncodingRef = useRef(defaultEncoding);
  useEffect(() => {
    if (prevDefaultEncodingRef.current === defaultEncoding) return;
    prevDefaultEncodingRef.current = defaultEncoding;
    setMergeOptions((prev) =>
      prev.encoding === defaultEncoding ? prev : { ...prev, encoding: defaultEncoding },
    );
    setSplitOptions((prev) =>
      prev.encoding === defaultEncoding ? prev : { ...prev, encoding: defaultEncoding },
    );
  }, [defaultEncoding]);
  const [selectedSplitIds, setSelectedSplitIds] = useState<Set<string>>(new Set());
  const [expandedSplitId, setExpandedSplitId] = useState<string | null>(null);
  const [splitBusy, setSplitBusy] = useState(false);
  const [splitNotice, setSplitNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // モーダルを開いたときに外部サブプロフォルダをバックグラウンドスキャン
  useEffect(() => {
    if (!open || subprogramDirs.length === 0) return;
    let cancelled = false;
    setScanningExtSubs(true);
    scanSubprogramNumbers(subprogramDirs)
      .then((list) => {
        if (!cancelled) setExternalSubs(new Set(list));
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        if (!cancelled) setScanningExtSubs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, subprogramDirs]);

  // Esc キーでモーダルを閉じる
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // モーダル表示中にドロップされたファイルを現在のタブ（結合 or 分割）へ直接取り込む
  const lastDropSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!open || !droppedFilesEvent || droppedFilesEvent.seq === lastDropSeqRef.current) return;
    lastDropSeqRef.current = droppedFilesEvent.seq;
    const files = droppedFilesEvent.files;
    if (files.length === 0) return;

    if (mode === "merge") {
      const now = Date.now();
      setMergeNotice(null);
      setMergeItems((prev) => [
        ...prev,
        ...files.map((f, idx) => ({
          id: `merge-drop-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: f.fileName,
          filePath: f.path,
          encoding: f.encoding,
          content: f.content,
        })),
      ]);
      setMergeNotice({
        kind: "ok",
        text: `ドロップされた ${files.length} 件の NC ファイルを結合リストへ追加しました`,
      });
    } else {
      const first = files[0];
      setSplitNotice(null);
      setSplitSource({
        fileName: first.fileName,
        filePath: first.path,
        content: first.content,
      });
      setExpandedSplitId(null);
      setSplitNotice({
        kind: "ok",
        text: `ドロップされた ${first.fileName} を分割対象として読み込みました`,
      });
    }
  }, [open, droppedFilesEvent, mode]);

  const splitRegexError = useMemo(() => validateSplitRegex(splitOptions), [splitOptions]);

  // リアルタイム結合分析
  const mergeAnalysis = useMemo(
    () => analyzeMergeItems(mergeItems, mergeOptions, externalSubs),
    [mergeItems, mergeOptions, externalSubs],
  );

  // リアルタイム分割プレビュー
  const splitOutputs = useMemo(() => {
    if (!splitSource) return [];
    return buildSplitOutputs(splitSource.content, splitSource.fileName, splitOptions);
  }, [splitSource, splitOptions]);

  // 分割ソースが変わったら全件選択へリセット
  useEffect(() => {
    setSelectedSplitIds(new Set(splitOutputs.map((o) => o.id)));
  }, [splitSource, splitOutputs.length]);

  const selectedSplitItems = useMemo(
    () => splitOutputs.filter((o) => selectedSplitIds.has(o.id)),
    [splitOutputs, selectedSplitIds],
  );

  const selectedSplitTotalBytes = useMemo(
    () => selectedSplitItems.reduce((acc, o) => acc + o.byteSize, 0),
    [selectedSplitItems],
  );
  const selectedSplitTotalChars = useMemo(
    () => selectedSplitItems.reduce((acc, o) => acc + o.charCountNoNewline, 0),
    [selectedSplitItems],
  );

  if (!open) return null;

  // --- 結合アクション ---
  const handleAddMergeFiles = async () => {
    setMergeNotice(null);
    try {
      const files = await openMultipleNcFilesDialog("結合する NC ファイルを選択（複数選択可）");
      if (files.length === 0) return;
      const now = Date.now();
      setMergeItems((prev) => [
        ...prev,
        ...files.map((f, idx) => ({
          id: `merge-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: f.fileName,
          filePath: f.path,
          encoding: f.encoding,
          content: f.content,
        })),
      ]);
    } catch (err) {
      setMergeNotice({ kind: "err", text: `ファイル追加エラー: ${String(err)}` });
    }
  };

  const handleImportCurrentToMerge = () => {
    if (!currentDoc) return;
    setMergeNotice(null);
    setMergeItems((prev) => [
      ...prev,
      {
        id: `merge-cur-${Date.now()}`,
        fileName: currentDoc.fileName,
        filePath: currentDoc.filePath,
        encoding: currentDoc.encoding,
        content: currentDoc.content,
      },
    ]);
  };

  const handleMoveMergeItem = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= mergeItems.length || fromIdx === toIdx) return;
    setMergeItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const handleMergeRowPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    id: string,
    fromIdx: number,
  ) => {
    if (e.button !== 0 || mergeItems.length < 2) return;
    e.preventDefault();
    let latestOver = fromIdx;
    setDragMergeState({ id, fromIdx, overIdx: fromIdx });

    const calcOver = (clientY: number) => {
      for (let i = 0; i < mergeItems.length; i++) {
        const el = mergeRowRefs.current.get(mergeItems[i].id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (clientY < rect.top + rect.height / 2) return i;
      }
      return mergeItems.length - 1;
    };

    const onMove = (ev: PointerEvent) => {
      const nextOver = calcOver(ev.clientY);
      if (nextOver !== latestOver) {
        latestOver = nextOver;
        setDragMergeState({ id, fromIdx, overIdx: nextOver });
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const onUp = () => {
      cleanup();
      setDragMergeState(null);
      if (latestOver !== fromIdx) {
        handleMoveMergeItem(fromIdx, latestOver);
      }
    };
    const onCancel = () => {
      cleanup();
      setDragMergeState(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const handleSaveMerged = async () => {
    if (!mergeAnalysis.mergedText || mergeBusy) return;
    setMergeBusy(true);
    setMergeNotice(null);
    try {
      const firstProg = mergeAnalysis.programs[0]?.programNumber ?? "MERGED";
      const suggested = `${firstProg}_merged_${mergeAnalysis.totalPrograms}progs.nc`;
      const savedPath = await saveNcFile(
        mergeAnalysis.mergedText,
        null,
        true,
        mergeOptions.encoding,
        suggested,
      );
      if (savedPath) {
        const msg = `結合 NC を保存しました (${mergeAnalysis.totalPrograms} プログラム / ${formatByteSize(mergeAnalysis.totalBytes)}): ${savedPath}`;
        setMergeNotice({ kind: "ok", text: msg });
        onNotify?.(msg);
      }
    } catch (err) {
      setMergeNotice({ kind: "err", text: `保存エラー: ${String(err)}` });
    } finally {
      setMergeBusy(false);
    }
  };

  const handleCopyMerged = async () => {
    if (!mergeAnalysis.mergedText) return;
    try {
      await navigator.clipboard.writeText(mergeAnalysis.mergedText);
      setMergeNotice({
        kind: "ok",
        text: `結合結果をクリップボードへコピーしました (${mergeAnalysis.totalCharsNoNewline.toLocaleString()}文字)`,
      });
    } catch (err) {
      setMergeNotice({ kind: "err", text: `コピー失敗: ${String(err)}` });
    }
  };

  // --- 分割アクション ---
  const handlePickSplitFile = async () => {
    setSplitNotice(null);
    try {
      const file = await openNcFileDialog();
      if (!file) return;
      setSplitSource({
        fileName: file.fileName,
        filePath: file.path,
        content: file.content,
      });
      setExpandedSplitId(null);
    } catch (err) {
      setSplitNotice({ kind: "err", text: `読み込みエラー: ${String(err)}` });
    }
  };

  const handleImportCurrentToSplit = () => {
    if (!currentDoc) return;
    setSplitNotice(null);
    setSplitSource({
      fileName: currentDoc.fileName,
      filePath: currentDoc.filePath,
      content: currentDoc.content,
    });
    setExpandedSplitId(null);
  };

  const handleExportSplitBatch = async () => {
    if (selectedSplitItems.length === 0 || splitBusy) return;
    setSplitBusy(true);
    setSplitNotice(null);
    try {
      const dir = await openFolderDialog(
        `分割した ${selectedSplitItems.length} ファイルの書き出し先フォルダを選択`,
      );
      if (!dir) {
        setSplitBusy(false);
        return;
      }
      const written = await writeTextFilesBatch(
        dir,
        selectedSplitItems.map((item) => ({
          fileName: item.fileName,
          content: item.content,
        })),
        splitOptions.encoding,
      );
      // 今回使用した命名ルールを直近履歴へ自動記憶（重複は先頭へ昇格）
      const usedRule = extractNamingRule(splitOptions);
      setRecentSplitRules((prev) => {
        const filtered = prev.filter((item) => !isSameNamingRule(item.rule, usedRule));
        return [
          {
            id: `split-rule-${Date.now()}`,
            label: buildNamingRuleLabel(usedRule),
            rule: usedRule,
          },
          ...filtered,
        ].slice(0, MAX_RECENT_SPLIT_RULES);
      });
      const msg = `${written.length} 個の NC ファイルを分割書き出ししました: ${dir}`;
      setSplitNotice({ kind: "ok", text: msg });
      onNotify?.(msg);
    } catch (err) {
      setSplitNotice({ kind: "err", text: `一括書き出しエラー: ${String(err)}` });
    } finally {
      setSplitBusy(false);
    }
  };

  const toggleSplitItem = (id: string) => {
    setSelectedSplitIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[1060px] h-[min(88vh,740px)] bg-[#151820] border border-[#2f3545] rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.7)] overflow-hidden flex flex-col select-none text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* モーダル専用ファイルドロップ案内オーバーレイ */}
        {isDragOver && (
          <div className="absolute inset-0 z-40 pointer-events-none bg-[#0078d4]/18 backdrop-blur-[2px] flex items-center justify-center p-8">
            <div className="border-2 border-dashed border-[#38bdf8] bg-[#151820]/95 rounded-2xl px-8 py-6 shadow-2xl text-center space-y-2 max-w-md">
              <Upload className="w-9 h-9 text-[#38bdf8] mx-auto" />
              <div className="text-[14px] font-semibold text-white">
                {mode === "merge"
                  ? "ここにドロップして結合リストへ追加（複数可）"
                  : "ここにドロップして分割対象として読み込み"}
              </div>
              <div className="text-[11px] text-[#94a3b8]">
                背景エディタには影響せず、この結合・分割ツール内へ直接取り込まれます
              </div>
            </div>
          </div>
        )}

        {/* ヘッダー */}
        <div className="px-5 py-3 border-b border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#0c4a6e]/70 border border-[#38bdf8]/40 flex items-center justify-center shrink-0">
              {mode === "merge" ? (
                <Combine className="w-4 h-4 text-[#38bdf8]" />
              ) : (
                <Scissors className="w-4 h-4 text-[#38bdf8]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[13.5px] font-semibold text-[#f1f5f9] leading-tight">
                  NC ファイル結合・分割ツール
                </h2>
                <span className="px-1.5 py-0.5 rounded bg-[#0c4a6e]/50 border border-[#38bdf8]/40 text-[9.5px] font-mono text-[#7dd3fc]">
                  独立拡張ツール
                </span>
              </div>
              <p className="text-[10.5px] text-[#8b95a7] truncate">
                本体エディタと独立して動作 — 結合時の容量・改行なし文字数・サブプロ欠損チェック＆O番号コメント自動命名分割
              </p>
            </div>
          </div>

          {/* 結合 / 分割 モード切替タブ */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg bg-[#11141c] border border-[#2d3342] p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setMode("merge")}
                className={`px-3 py-1 rounded-md flex items-center gap-1.5 font-medium transition-colors ${
                  mode === "merge"
                    ? "bg-[#0284c7] text-white shadow"
                    : "text-[#94a3b8] hover:text-white"
                }`}
              >
                <Combine className="w-3.5 h-3.5" />
                <span>ファイル結合</span>
                {mergeItems.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-black/25 font-mono text-[10px]">
                    {mergeItems.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setMode("split")}
                className={`px-3 py-1 rounded-md flex items-center gap-1.5 font-medium transition-colors ${
                  mode === "split"
                    ? "bg-[#0284c7] text-white shadow"
                    : "text-[#94a3b8] hover:text-white"
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>O番号分割</span>
                {splitOutputs.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-black/25 font-mono text-[10px]">
                    {splitOutputs.length}
                  </span>
                )}
              </button>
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
        </div>

        {/* ==================== 1. 結合タブ ==================== */}
        {mode === "merge" && (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* 左ペイン：結合ファイルリスト & 結合オプション */}
            <div className="w-[410px] shrink-0 border-r border-[#252a37] bg-[#13161d] p-4 flex flex-col gap-3 min-h-0 overflow-y-auto">
              {/* ファイル追加ボタン群 */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleAddMergeFiles()}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0ea5e9] text-white font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>NC ファイルを追加...</span>
                </button>
                {currentDoc && (
                  <button
                    type="button"
                    onClick={handleImportCurrentToMerge}
                    className="px-2.5 py-1.5 rounded-lg bg-[#1e2432] hover:bg-[#2a3347] border border-[#363e52] text-[#cbd5e1] hover:text-white flex items-center gap-1 transition-colors"
                    title={`現在開いている ${currentDoc.fileName} を結合リストへ追加`}
                  >
                    <Import className="w-3.5 h-3.5 text-[#38bdf8]" />
                    <span>現タブ取込</span>
                  </button>
                )}
                {mergeItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMergeItems([]);
                      setMergeNotice(null);
                    }}
                    className="p-1.5 rounded-lg bg-[#1e2432] hover:bg-[#3f1d24] border border-[#363e52] text-[#94a3b8] hover:text-[#fca5a5] transition-colors"
                    title="結合リストをクリア"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* 結合対象ファイル一覧（Pointer D&D 並び替え対応） */}
              <div className="space-y-1.5 flex-1 min-h-[140px] overflow-y-auto pr-0.5">
                {mergeItems.length === 0 ? (
                  <div className="h-full min-h-[150px] rounded-xl border border-dashed border-[#32384a] bg-[#171b24]/60 flex flex-col items-center justify-center p-5 text-center gap-2 text-[#7f8a9d]">
                    <FolderOpen className="w-7 h-7 text-[#38bdf8]/70" />
                    <div className="text-[12px] font-medium text-[#cbd5e1]">
                      結合する NC ファイルを追加してください
                    </div>
                    <p className="text-[10.5px] leading-relaxed">
                      ボタンまたは<strong className="text-[#e2e8f0]">ドラッグ＆ドロップ</strong>で複数ファイルをまとめて追加でき、ドラッグや ↑↓ で結合順序を自由に並び替えられます。
                    </p>
                  </div>
                ) : (
                  mergeItems.map((item, idx) => {
                    const fileProgs = mergeAnalysis.programs.filter((p) => p.sourceId === item.id);
                    const isDragging = dragMergeState?.id === item.id;
                    const showDropLine =
                      dragMergeState !== null &&
                      dragMergeState.overIdx === idx &&
                      dragMergeState.fromIdx !== idx;

                    return (
                      <div
                        key={item.id}
                        ref={(el) => {
                          if (el) mergeRowRefs.current.set(item.id, el);
                          else mergeRowRefs.current.delete(item.id);
                        }}
                        className={`relative rounded-lg bg-[#1c202a] border px-2.5 py-2 flex items-center gap-2 transition-opacity ${
                          isDragging
                            ? "opacity-45 border-[#38bdf8]"
                            : showDropLine
                              ? "border-[#38bdf8] shadow-[0_0_0_1px_rgba(56,189,248,0.5)]"
                              : "border-[#2a3040]"
                        }`}
                      >
                        <button
                          type="button"
                          onPointerDown={(e) => handleMergeRowPointerDown(e, item.id, idx)}
                          className="p-0.5 text-[#64748b] hover:text-[#cbd5e1] cursor-grab active:cursor-grabbing shrink-0"
                          title="上下ドラッグで結合順序を並び替え"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono text-[10px] text-[#64748b] w-4 text-right shrink-0">
                          {idx + 1}.
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <FileCode2 className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                            <span
                              className="font-mono text-[11.5px] text-[#f1f5f9] truncate"
                              title={item.filePath ?? item.fileName}
                            >
                              {item.fileName}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-[#8b95a7] mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span>{fileProgs.length} O番号</span>
                            <span>{item.encoding}</span>
                            {fileProgs.length > 0 && (
                              <span className="text-[#7dd3fc] truncate max-w-[170px]">
                                {fileProgs.map((p) => p.programNumber).join(", ")}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveMergeItem(idx, idx - 1)}
                            className="p-1 rounded text-[#8e95a2] hover:text-white hover:bg-[#2a3040] disabled:opacity-30"
                            title="上へ移動"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeItems.length - 1}
                            onClick={() => handleMoveMergeItem(idx, idx + 1)}
                            className="p-1 rounded text-[#8e95a2] hover:text-white hover:bg-[#2a3040] disabled:opacity-30"
                            title="下へ移動"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setMergeItems((prev) => prev.filter((x) => x.id !== item.id))
                            }
                            className="p-1 rounded text-[#8e95a2] hover:text-[#f87171] hover:bg-[#2a3040]"
                            title="リストから除外"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* 結合オプションパネル */}
              <div className="rounded-xl bg-[#191d27] border border-[#2a3040] p-3 space-y-2 shrink-0">
                <div className="text-[10.5px] font-semibold text-[#7dd3fc] uppercase tracking-wider">
                  結合フォーマット設定
                </div>

                <div className="space-y-1.5 text-[11px] text-[#cbd5e1]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeOptions.wrapPercent}
                      onChange={(e) =>
                        setMergeOptions((o) => ({ ...o, wrapPercent: e.target.checked }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>途中の &quot;%&quot; を自動整理し、先頭・末尾だけ &quot;%&quot; で囲む</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeOptions.deduplicatePrograms}
                      onChange={(e) =>
                        setMergeOptions((o) => ({
                          ...o,
                          deduplicatePrograms: e.target.checked,
                        }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>重複 O番号（共通サブプロ等）の 2 回目以降を自動スキップ</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeOptions.sortByProgramNumber}
                      onChange={(e) =>
                        setMergeOptions((o) => ({
                          ...o,
                          sortByProgramNumber: e.target.checked,
                        }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>O番号の昇順に並び替えて結合する</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeOptions.insertFileComment}
                      onChange={(e) =>
                        setMergeOptions((o) => ({ ...o, insertFileComment: e.target.checked }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>元ファイル名コメント行を区切りとして挿入</span>
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[#262c3b] text-[10.5px]">
                  <div>
                    <div className="text-[#8b95a7] mb-0.5">文字コード</div>
                    <select
                      value={mergeOptions.encoding}
                      onChange={(e) =>
                        setMergeOptions((o) => ({
                          ...o,
                          encoding: e.target.value as "Shift-JIS" | "UTF-8",
                        }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                    >
                      <option value="Shift-JIS">Shift-JIS</option>
                      <option value="UTF-8">UTF-8</option>
                    </select>
                  </div>
                  <div>
                    <div className="text-[#8b95a7] mb-0.5">改行コード</div>
                    <select
                      value={mergeOptions.lineEnding}
                      onChange={(e) =>
                        setMergeOptions((o) => ({
                          ...o,
                          lineEnding: e.target.value as "CRLF" | "LF",
                        }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                    >
                      <option value="CRLF">CRLF (標準)</option>
                      <option value="LF">LF</option>
                    </select>
                  </div>
                  <div>
                    <div className="text-[#8b95a7] mb-0.5">プログラム間空行</div>
                    <select
                      value={mergeOptions.blankLinesBetween}
                      onChange={(e) =>
                        setMergeOptions((o) => ({
                          ...o,
                          blankLinesBetween: Number(e.target.value),
                        }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                    >
                      <option value={0}>0 行 (詰め)</option>
                      <option value={1}>1 行</option>
                      <option value={2}>2 行</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 text-[10.5px]">
                  <span className="text-[#8b95a7]">NC機メモリ上限警告:</span>
                  <select
                    value={mergeOptions.memoryLimitKb}
                    onChange={(e) =>
                      setMergeOptions((o) => ({ ...o, memoryLimitKb: Number(e.target.value) }))
                    }
                    className="bg-[#13161f] border border-[#2f3646] rounded px-2 py-0.5 text-[#e2e8f0] font-mono"
                  >
                    {MEMORY_LIMIT_PRESETS.map((p) => (
                      <option key={p.kb} value={p.kb}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* 右ペイン：リアルタイム解析ダッシュボード & プレビュー */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
                {/* 4大リアルタイム指標カード */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div className="rounded-xl bg-[#1a1f2b] border border-[#2c3345] p-3">
                    <div className="text-[10px] text-[#8b95a7]">プログラム数</div>
                    <div className="text-[18px] font-mono font-bold text-[#f1f5f9] mt-0.5 tabular-nums">
                      {mergeAnalysis.totalPrograms}
                      <span className="text-[11px] font-normal text-[#8b95a7] ml-1">本</span>
                    </div>
                    <div className="text-[10px] font-mono text-[#7dd3fc] mt-0.5">
                      メイン {mergeAnalysis.mainProgramCount} / SUB {mergeAnalysis.subProgramCount}
                    </div>
                  </div>

                  <div
                    className={`rounded-xl border p-3 ${
                      mergeAnalysis.exceedsMemoryLimit
                        ? "bg-[#3b151a]/70 border-[#ef4444]/70"
                        : "bg-[#1a1f2b] border-[#2c3345]"
                    }`}
                  >
                    <div className="text-[10px] text-[#8b95a7]">
                      合計容量 ({mergeOptions.encoding})
                    </div>
                    <div
                      className={`text-[18px] font-mono font-bold mt-0.5 tabular-nums ${
                        mergeAnalysis.exceedsMemoryLimit ? "text-[#fca5a5]" : "text-[#f1f5f9]"
                      }`}
                    >
                      {formatByteSize(mergeAnalysis.totalBytes)}
                    </div>
                    <div className="text-[10px] font-mono text-[#8b95a7] mt-0.5">
                      {mergeAnalysis.totalLines.toLocaleString()} 行
                      {mergeAnalysis.exceedsMemoryLimit
                        ? ` / 上限 ${mergeOptions.memoryLimitKb}KB 超過!`
                        : ""}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#1a1f2b] border border-[#2c3345] p-3">
                    <div className="text-[10px] text-[#8b95a7]">文字数（改行なし）</div>
                    <div className="text-[18px] font-mono font-bold text-[#4ade80] mt-0.5 tabular-nums">
                      {mergeAnalysis.totalCharsNoNewline.toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-[#8b95a7] mt-0.5">
                      空白も除外: {mergeAnalysis.totalCharsCompact.toLocaleString()}
                    </div>
                  </div>

                  <div
                    className={`rounded-xl border p-3 ${
                      mergeAnalysis.missingSubCalls.length > 0
                        ? "bg-[#3a1f0e]/65 border-[#f59e0b]/65"
                        : "bg-[#1a1f2b] border-[#2c3345]"
                    }`}
                  >
                    <div className="text-[10px] text-[#8b95a7] flex items-center justify-between">
                      <span>サブプロ呼出欠損</span>
                      {scanningExtSubs && (
                        <RefreshCw className="w-2.5 h-2.5 animate-spin text-[#38bdf8]" />
                      )}
                    </div>
                    <div
                      className={`text-[18px] font-mono font-bold mt-0.5 tabular-nums flex items-center gap-1.5 ${
                        mergeAnalysis.missingSubCalls.length > 0
                          ? "text-[#fbbf24]"
                          : "text-[#4ade80]"
                      }`}
                    >
                      {mergeAnalysis.missingSubCalls.length > 0 ? (
                        <>
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>{mergeAnalysis.missingSubCalls.length} 件</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>欠損なし</span>
                        </>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-[#8b95a7] mt-0.5">
                      {mergeAnalysis.resolvedExternalSubCalls.length > 0
                        ? `外部フォルダ解決: ${mergeAnalysis.resolvedExternalSubCalls.length}件`
                        : subprogramDirs.length > 0
                          ? `外部参照フォルダ: ${subprogramDirs.length}`
                          : "結合内チェック"}
                    </div>
                  </div>
                </div>

                {/* サブプロ呼び出し欠損の詳細警告 */}
                {mergeAnalysis.missingSubCalls.length > 0 && (
                  <div className="rounded-xl bg-[#2b1d0d]/75 border border-[#f59e0b]/55 p-3 space-y-1.5">
                    <div className="text-[11.5px] font-semibold text-[#fde68a] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-[#fbbf24] shrink-0" />
                      <span>
                        M98 / G65 で呼び出されているのに結合対象に見つからないサブプログラムがあります
                      </span>
                    </div>
                    <div className="space-y-1">
                      {mergeAnalysis.missingSubCalls.map((m) => (
                        <div
                          key={m.subProgram}
                          className="flex flex-wrap items-center gap-2 text-[11px] bg-black/25 rounded px-2 py-1"
                        >
                          <span className="font-mono font-bold text-[#fbbf24]">{m.subProgram}</span>
                          <span className="text-[#cbd5e1]">
                            ← 呼出元:{" "}
                            {m.callers
                              .map((c) => `${c.programNumber} (${c.sourceFileName})`)
                              .join(" / ")}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 重複 O番号警告 */}
                {mergeAnalysis.duplicates.length > 0 && (
                  <div className="rounded-xl bg-[#2a151b]/75 border border-[#ef4444]/50 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11.5px] font-semibold text-[#fecaca] flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#f87171] shrink-0" />
                        <span>
                          重複 O番号が {mergeAnalysis.duplicates.length} 件検出されました
                          {mergeOptions.deduplicatePrograms &&
                            `（重複スキップ有効：${mergeAnalysis.skippedDuplicateCount} 件を自動除外済み）`}
                        </span>
                      </div>
                      {!mergeOptions.deduplicatePrograms && (
                        <button
                          type="button"
                          onClick={() =>
                            setMergeOptions((o) => ({ ...o, deduplicatePrograms: true }))
                          }
                          className="px-2 py-0.5 rounded bg-[#0284c7] hover:bg-[#0ea5e9] text-white text-[10.5px] shrink-0"
                        >
                          重複自動スキップをON
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {mergeAnalysis.duplicates.map((d) => (
                        <span
                          key={d.programNumber}
                          className="px-2 py-0.5 rounded bg-black/30 border border-[#ef4444]/35 font-mono text-[10.5px] text-[#fca5a5]"
                        >
                          {d.programNumber} ×{d.count} ({d.sources.join(", ")})
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* 結合後プログラム構成一覧 */}
                <div className="rounded-xl bg-[#181c26] border border-[#2a3040] overflow-hidden">
                  <div className="px-3 py-2 border-b border-[#252b3a] flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#9cdcfe]">
                      結合後の O番号構成 ({mergeAnalysis.programs.length} 件)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMergePreview((v) => !v)}
                      disabled={!mergeAnalysis.mergedText}
                      className="text-[10.5px] text-[#7dd3fc] hover:text-white disabled:opacity-40 flex items-center gap-1"
                    >
                      <Eye className="w-3 h-3" />
                      <span>{showMergePreview ? "構成一覧へ戻す" : "結合コードプレビュー"}</span>
                    </button>
                  </div>

                  {showMergePreview ? (
                    <pre className="p-3 font-mono text-[11px] text-[#cbd5e1] max-h-[300px] overflow-auto whitespace-pre leading-snug bg-[#11141b]">
                      {mergeAnalysis.mergedText.slice(0, 24000)}
                      {mergeAnalysis.mergedText.length > 24000 &&
                        "\n\n... (プレビュー表示上限のため省略。保存時は全データが出力されます)"}
                    </pre>
                  ) : mergeAnalysis.programs.length === 0 ? (
                    <div className="p-6 text-center text-[#6e7789] text-[11px]">
                      左パネルから NC ファイルを追加すると、ここに O番号構成とリアルタイム統計が表示されます。
                    </div>
                  ) : (
                    <div className="divide-y divide-[#232836] max-h-[300px] overflow-y-auto">
                      {mergeAnalysis.programs.map((p, idx) => (
                        <div
                          key={`${p.sourceId}-${p.programNumber}-${idx}`}
                          className="px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#1e2432]/60"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono font-bold text-[#7dd3fc] shrink-0">
                              {p.rawHeaderO}
                            </span>
                            {p.isSubprogram && (
                              <span className="px-1 py-0.2 rounded bg-[#0c4a6e]/55 border border-[#38bdf8]/40 text-[9px] font-mono text-[#7dd3fc] shrink-0">
                                SUB
                              </span>
                            )}
                            {p.comment && (
                              <span className="text-[11px] text-[#cbd5e1] truncate">
                                ({p.comment})
                              </span>
                            )}
                            {p.subCalls.length > 0 && (
                              <span className="text-[9.5px] font-mono text-[#fbbf24] shrink-0">
                                → {p.subCalls.join(", ")}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 text-[10px] font-mono text-[#8b95a7] shrink-0">
                            <span>{p.lineCount}行</span>
                            <span>{p.charCountNoNewline.toLocaleString()}字</span>
                            <span className="max-w-[110px] truncate text-[#64748b]">
                              {p.sourceFileName}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {mergeNotice && (
                  <div
                    className={`rounded-lg px-3 py-2 text-[11px] border ${
                      mergeNotice.kind === "ok"
                        ? "bg-[#14532d]/35 border-[#22c55e]/50 text-[#86efac]"
                        : "bg-[#7f1d1d]/35 border-[#ef4444]/50 text-[#fecaca]"
                    }`}
                  >
                    {mergeNotice.text}
                  </div>
                )}
              </div>

              {/* 結合フッター */}
              <div className="px-4 py-3 border-t border-[#252a37] bg-[#191c26] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!mergeAnalysis.mergedText}
                    onClick={() => void handleCopyMerged()}
                    className="px-2.5 py-1.5 rounded-lg bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] disabled:opacity-40 text-[#cbd5e1] hover:text-white flex items-center gap-1.5 text-[11px]"
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>コピー</span>
                  </button>
                  {onOpenMergedInNewTab && (
                    <button
                      type="button"
                      disabled={!mergeAnalysis.mergedText}
                      onClick={() => {
                        const firstProg = mergeAnalysis.programs[0]?.programNumber ?? "MERGED";
                        onOpenMergedInNewTab(
                          mergeAnalysis.mergedText,
                          `${firstProg}_merged.nc`,
                          mergeOptions.encoding,
                        );
                        onClose();
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#232836] hover:bg-[#2d3447] border border-[#363e52] disabled:opacity-40 text-[#7dd3fc] hover:text-white flex items-center gap-1.5 text-[11px]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>新規タブで開く</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!mergeAnalysis.mergedText || mergeBusy}
                  onClick={() => void handleSaveMerged()}
                  className="min-w-[160px] px-5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] disabled:opacity-40 text-white font-semibold flex items-center justify-center gap-1.5 text-[12.5px] shadow-sm transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>{mergeBusy ? "保存中..." : "結合ファイルを保存..."}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== 2. 分割タブ ==================== */}
        {mode === "split" && (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* 左ペイン：元ファイル読込 & 命名ルール設定 */}
            <div className="w-[390px] shrink-0 border-r border-[#252a37] bg-[#13161d] p-4 flex flex-col gap-3 min-h-0 overflow-y-auto">
              {/* 対象ファイル選択 */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handlePickSplitFile()}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0ea5e9] text-white font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>分割する NC を開く...</span>
                  </button>
                  {currentDoc && (
                    <button
                      type="button"
                      onClick={handleImportCurrentToSplit}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1e2432] hover:bg-[#2a3347] border border-[#363e52] text-[#cbd5e1] hover:text-white flex items-center gap-1 transition-colors"
                      title={`現在開いている ${currentDoc.fileName} を分割対象に読み込む`}
                    >
                      <Import className="w-3.5 h-3.5 text-[#38bdf8]" />
                      <span>現タブ取込</span>
                    </button>
                  )}
                </div>

                {splitSource && (
                  <div className="rounded-lg bg-[#1a202c] border border-[#2f394d] px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <FileCode2 className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                      <span
                        className="font-mono text-[11px] text-[#f1f5f9] truncate"
                        title={splitSource.filePath ?? splitSource.fileName}
                      >
                        {splitSource.fileName}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[#7dd3fc] shrink-0">
                      {splitOutputs.length} O番号検出
                    </span>
                  </div>
                )}
              </div>

              {/* ファイル名命名ルール設定 */}
              <div className="rounded-xl bg-[#191d27] border border-[#2a3040] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[10.5px] font-semibold text-[#7dd3fc] uppercase tracking-wider flex items-center gap-1.5">
                    <span>ファイル名 命名ルール</span>
                    <span className="font-normal normal-case tracking-normal text-[9.5px] text-[#64748b]">
                      (自動記憶)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSplitOptions((o) => ({
                        ...DEFAULT_SPLIT_OPTIONS,
                        encoding: o.encoding,
                        lineEnding: o.lineEnding,
                        wrapPercent: o.wrapPercent,
                        bundleCalledSubprograms: o.bundleCalledSubprograms,
                      }))
                    }
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] text-[#8e95a2] hover:text-white hover:bg-[#252b3b] transition-colors"
                    title="ファイル名命名ルールを初期値へ戻す"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    初期値
                  </button>
                </div>

                {recentSplitRules.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[9.5px] text-[#8b95a7]">直近使ったルール（クリックで復元）</div>
                    <div className="flex flex-wrap gap-1">
                      {recentSplitRules.map((entry) => {
                        const isActive = isSameNamingRule(extractNamingRule(splitOptions), entry.rule);
                        return (
                          <div
                            key={entry.id}
                            className={`inline-flex items-center rounded border text-[9.5px] font-mono max-w-full transition-colors ${
                              isActive
                                ? "bg-[#0c4a6e]/65 border-[#38bdf8]/70 text-[#e0f2fe]"
                                : "bg-[#13161f] border-[#2c3345] text-[#94a3b8] hover:border-[#475569] hover:text-white"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setSplitOptions((o) => ({ ...o, ...entry.rule }))
                              }
                              className="px-1.5 py-0.5 truncate max-w-[230px] text-left"
                              title={`適用: ${entry.label}`}
                            >
                              {entry.label}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRecentSplitRules((prev) => prev.filter((x) => x.id !== entry.id))
                              }
                              className="px-1 py-0.5 text-[#64748b] hover:text-[#f87171]"
                              title="履歴から削除"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {(
                    [
                      ["o_comment", "O番号 + コメント"],
                      ["comment_only", "コメント優先"],
                      ["o_only", "O番号のみ"],
                      ["custom", "自由テンプレート"],
                    ] as Array<[SplitNamingPreset, string]>
                  ).map(([preset, label]) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSplitOptions((o) => ({ ...o, namingPreset: preset }))}
                      className={`px-2 py-1.5 rounded-md border text-left transition-colors ${
                        splitOptions.namingPreset === preset
                          ? "bg-[#0c4a6e]/65 border-[#38bdf8] text-white font-semibold"
                          : "bg-[#13161f] border-[#2c3345] text-[#94a3b8] hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {splitOptions.namingPreset === "custom" && (
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={splitOptions.customTemplate}
                      onChange={(e) =>
                        setSplitOptions((o) => ({ ...o, customTemplate: e.target.value }))
                      }
                      placeholder="{PREFIX}{O}_{COMMENT}{SUFFIX}"
                      className="w-full bg-[#13161f] border border-[#38bdf8]/60 rounded px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-1">
                      {TEMPLATE_TOKENS.map((tok) => (
                        <button
                          key={tok}
                          type="button"
                          onClick={() =>
                            setSplitOptions((o) => ({
                              ...o,
                              customTemplate: `${o.customTemplate}${tok}`,
                            }))
                          }
                          className="px-1.5 py-0.5 rounded bg-[#232836] hover:bg-[#31384c] font-mono text-[9.5px] text-[#7dd3fc]"
                        >
                          +{tok}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-[#8b95a7] mb-0.5">接頭語 (Prefix)</div>
                    <input
                      type="text"
                      value={splitOptions.prefix}
                      onChange={(e) => setSplitOptions((o) => ({ ...o, prefix: e.target.value }))}
                      placeholder="例: LOT01_"
                      className="w-full bg-[#13161f] border border-[#2f3646] focus:border-[#38bdf8] rounded px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-[#8b95a7] mb-0.5">接尾語 (Suffix)</div>
                    <input
                      type="text"
                      value={splitOptions.suffix}
                      onChange={(e) => setSplitOptions((o) => ({ ...o, suffix: e.target.value }))}
                      placeholder="例: _REV2"
                      className="w-full bg-[#13161f] border border-[#2f3646] focus:border-[#38bdf8] rounded px-2 py-1 font-mono text-[11px] text-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[10.5px]">
                  <div>
                    <div className="text-[10px] text-[#8b95a7] mb-0.5">拡張子</div>
                    <select
                      value={splitOptions.extension}
                      onChange={(e) =>
                        setSplitOptions((o) => ({ ...o, extension: e.target.value }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-2 py-1 font-mono text-[#e2e8f0]"
                    >
                      {EXTENSION_OPTIONS.map((ext) => (
                        <option key={ext || "none"} value={ext}>
                          {ext || "(拡張子なし)"}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#8b95a7] mb-0.5">コメント最大文字数</div>
                    <input
                      type="number"
                      min={8}
                      max={100}
                      value={splitOptions.maxCommentLen}
                      onChange={(e) =>
                        setSplitOptions((o) => ({
                          ...o,
                          maxCommentLen: Math.max(8, Math.min(100, Number(e.target.value) || 48)),
                        }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-2 py-1 font-mono text-[#e2e8f0]"
                    />
                  </div>
                </div>

                {/* 正規表現による命名ルール変換 */}
                <div className="pt-2 border-t border-[#262c3b] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-[#e2e8f0]">
                      <input
                        type="checkbox"
                        checked={splitOptions.regexEnabled}
                        onChange={(e) =>
                          setSplitOptions((o) => ({ ...o, regexEnabled: e.target.checked }))
                        }
                        className="accent-[#0284c7]"
                      />
                      <Regex className="w-3.5 h-3.5 text-[#38bdf8]" />
                      <span>正規表現でファイル名を加工</span>
                    </label>
                    {splitOptions.regexEnabled && (
                      <label className="flex items-center gap-1 cursor-pointer text-[10px] text-[#94a3b8]">
                        <input
                          type="checkbox"
                          checked={splitOptions.regexIgnoreCase}
                          onChange={(e) =>
                            setSplitOptions((o) => ({ ...o, regexIgnoreCase: e.target.checked }))
                          }
                          className="accent-[#0284c7]"
                        />
                        <span>大小無視</span>
                      </label>
                    )}
                  </div>

                  {splitOptions.regexEnabled && (
                    <div className="space-y-1.5 rounded-lg bg-[#141720] border border-[#2a3144] p-2">
                      <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                        <select
                          value={splitOptions.regexTarget}
                          onChange={(e) =>
                            setSplitOptions((o) => ({
                              ...o,
                              regexTarget: e.target.value as "comment" | "filename",
                            }))
                          }
                          className="bg-[#1b202d] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                          title="正規表現を適用する対象"
                        >
                          <option value="comment">対象: コメント</option>
                          <option value="filename">対象: 生成名全体</option>
                        </select>
                        <select
                          value={splitOptions.regexMode}
                          onChange={(e) =>
                            setSplitOptions((o) => ({
                              ...o,
                              regexMode: e.target.value as "replace" | "extract",
                            }))
                          }
                          className="bg-[#1b202d] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                          title="置換または一致箇所・グループ抽出"
                        >
                          <option value="replace">モード: 置換</option>
                          <option value="extract">モード: 抽出 ($1)</option>
                        </select>
                      </div>

                      <input
                        type="text"
                        value={splitOptions.regexPattern}
                        onChange={(e) =>
                          setSplitOptions((o) => ({ ...o, regexPattern: e.target.value }))
                        }
                        placeholder="正規表現パターン (例: ^DRAW:([A-Z0-9-]+))"
                        className={`w-full bg-[#10131b] border rounded px-2 py-1 font-mono text-[11px] text-[#fca5a5] focus:outline-none ${
                          splitRegexError
                            ? "border-[#ef4444]"
                            : "border-[#2f3646] focus:border-[#38bdf8]"
                        }`}
                      />
                      <input
                        type="text"
                        value={splitOptions.regexReplacement}
                        onChange={(e) =>
                          setSplitOptions((o) => ({ ...o, regexReplacement: e.target.value }))
                        }
                        placeholder={
                          splitOptions.regexMode === "extract"
                            ? "抽出形式 (空欄で $1 または一致全体 / 例: PART_$1)"
                            : "置換後 (空欄で削除 / $1..$9 後方参照可)"
                        }
                        className="w-full bg-[#10131b] border border-[#2f3646] focus:border-[#38bdf8] rounded px-2 py-1 font-mono text-[11px] text-[#86efac] focus:outline-none"
                      />

                      {splitRegexError && (
                        <div className="text-[10px] text-[#fca5a5] flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span className="truncate">{splitRegexError}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="text-[9.5px] text-[#7f8a9d]">例:</span>
                        {REGEX_NAMING_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setSplitOptions((o) => ({
                                ...o,
                                regexEnabled: true,
                                regexTarget: preset.target,
                                regexMode: preset.mode,
                                regexPattern: preset.pattern,
                                regexReplacement: preset.replacement,
                              }))
                            }
                            title={preset.hint}
                            className="px-1.5 py-0.5 rounded bg-[#232836] hover:bg-[#31384c] text-[9.5px] text-[#7dd3fc] transition-colors"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 pt-1 border-t border-[#262c3b] text-[11px] text-[#cbd5e1]">
                  {splitOptions.namingPreset !== "custom" && (
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={splitOptions.addIndex}
                          onChange={(e) =>
                            setSplitOptions((o) => ({ ...o, addIndex: e.target.checked }))
                          }
                          className="accent-[#0284c7]"
                        />
                        <span>先頭に連番を付与 (01_, 02_...)</span>
                      </label>
                      {splitOptions.addIndex && (
                        <select
                          value={splitOptions.indexDigits}
                          onChange={(e) =>
                            setSplitOptions((o) => ({
                              ...o,
                              indexDigits: Number(e.target.value) === 3 ? 3 : 2,
                            }))
                          }
                          className="bg-[#13161f] border border-[#2f3646] rounded px-1.5 py-0.5 text-[10px] font-mono text-[#e2e8f0]"
                        >
                          <option value={2}>2桁</option>
                          <option value={3}>3桁</option>
                        </select>
                      )}
                    </div>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={splitOptions.replaceSpaces}
                      onChange={(e) =>
                        setSplitOptions((o) => ({ ...o, replaceSpaces: e.target.checked }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>コメント内の空白をアンダースコア (_) へ置換</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={splitOptions.wrapPercent}
                      onChange={(e) =>
                        setSplitOptions((o) => ({ ...o, wrapPercent: e.target.checked }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>各分割ファイルの前後に &quot;%&quot; を付与</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={splitOptions.bundleCalledSubprograms}
                      onChange={(e) =>
                        setSplitOptions((o) => ({
                          ...o,
                          bundleCalledSubprograms: e.target.checked,
                        }))
                      }
                      className="accent-[#0284c7]"
                    />
                    <span>メイン出力時、呼出先サブプロを同ファイルへ同梱</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#262c3b] text-[10.5px]">
                  <div>
                    <div className="text-[#8b95a7] mb-0.5">文字コード</div>
                    <select
                      value={splitOptions.encoding}
                      onChange={(e) =>
                        setSplitOptions((o) => ({
                          ...o,
                          encoding: e.target.value as "Shift-JIS" | "UTF-8",
                        }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                    >
                      <option value="Shift-JIS">Shift-JIS</option>
                      <option value="UTF-8">UTF-8</option>
                    </select>
                  </div>
                  <div>
                    <div className="text-[#8b95a7] mb-0.5">改行コード</div>
                    <select
                      value={splitOptions.lineEnding}
                      onChange={(e) =>
                        setSplitOptions((o) => ({
                          ...o,
                          lineEnding: e.target.value as "CRLF" | "LF",
                        }))
                      }
                      className="w-full bg-[#13161f] border border-[#2f3646] rounded px-1.5 py-1 text-[#e2e8f0]"
                    >
                      <option value="CRLF">CRLF (標準)</option>
                      <option value="LF">LF</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* 右ペイン：リアルタイム分割＆命名プレビュー一覧 */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              {/* 選択ツールバー */}
              <div className="px-4 py-2.5 border-b border-[#252a37] bg-[#171b24] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5 text-[10.5px]">
                  <button
                    type="button"
                    disabled={splitOutputs.length === 0}
                    onClick={() => setSelectedSplitIds(new Set(splitOutputs.map((o) => o.id)))}
                    className="px-2 py-0.5 rounded bg-[#232836] hover:bg-[#2d3447] disabled:opacity-40 text-[#cbd5e1]"
                  >
                    全選択
                  </button>
                  <button
                    type="button"
                    disabled={splitOutputs.length === 0}
                    onClick={() =>
                      setSelectedSplitIds(
                        new Set(
                          splitOutputs.filter((o) => !o.program.isSubprogram).map((o) => o.id),
                        ),
                      )
                    }
                    className="px-2 py-0.5 rounded bg-[#232836] hover:bg-[#2d3447] disabled:opacity-40 text-[#7dd3fc]"
                  >
                    メインのみ選択
                  </button>
                  <button
                    type="button"
                    disabled={splitOutputs.length === 0}
                    onClick={() => setSelectedSplitIds(new Set())}
                    className="px-2 py-0.5 rounded bg-[#232836] hover:bg-[#2d3447] disabled:opacity-40 text-[#94a3b8]"
                  >
                    全解除
                  </button>
                </div>

                <div className="font-mono text-[10.5px] text-[#94a3b8]">
                  出力対象:{" "}
                  <span className="text-white font-semibold">
                    {selectedSplitItems.length}/{splitOutputs.length}
                  </span>{" "}
                  ファイル・{formatByteSize(selectedSplitTotalBytes)}・改行なし{" "}
                  {selectedSplitTotalChars.toLocaleString()}字
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {!splitSource ? (
                  <div className="h-full min-h-[260px] rounded-xl border border-dashed border-[#32384a] bg-[#171b24]/60 flex flex-col items-center justify-center p-6 text-center gap-2 text-[#7f8a9d]">
                    <Scissors className="w-8 h-8 text-[#38bdf8]/70" />
                    <div className="text-[12.5px] font-medium text-[#cbd5e1]">
                      分割対象の NC ファイルを読み込んでください
                    </div>
                    <p className="text-[11px] max-w-md leading-relaxed">
                      1 つのファイル内にまとまっている複数の O番号を自動検出し、コメントや接頭語・連番を使ったファイル名でフォルダへ一括書き出しできます。
                    </p>
                  </div>
                ) : splitOutputs.length === 0 ? (
                  <div className="p-6 text-center text-[#8b95a7]">
                    分割できるプログラムブロックが見つかりませんでした。
                  </div>
                ) : (
                  splitOutputs.map((item) => {
                    const checked = selectedSplitIds.has(item.id);
                    const expanded = expandedSplitId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border transition-colors overflow-hidden ${
                          checked
                            ? "bg-[#1a1f2b] border-[#2f3b52]"
                            : "bg-[#161922]/60 border-[#252a37] opacity-60"
                        }`}
                      >
                        <div className="px-3 py-2 flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSplitItem(item.id)}
                            className="accent-[#0284c7] shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[12px] font-semibold text-[#f1f5f9] break-all">
                                {item.fileName}
                              </span>
                              <span className="px-1.5 py-0.2 rounded bg-[#232938] font-mono text-[9.5px] text-[#7dd3fc]">
                                {item.program.rawHeaderO}
                              </span>
                              {item.program.isSubprogram && (
                                <span className="px-1 py-0.2 rounded bg-[#0c4a6e]/55 border border-[#38bdf8]/40 text-[9px] font-mono text-[#7dd3fc]">
                                  SUB
                                </span>
                              )}
                              {item.bundledSubPrograms.length > 0 && (
                                <span className="px-1.5 py-0.2 rounded bg-[#14532d]/50 border border-[#22c55e]/45 text-[9.5px] font-mono text-[#86efac]">
                                  +{item.bundledSubPrograms.join(",")} 同梱
                                </span>
                              )}
                              {item.wasRenamedForCollision && (
                                <span className="px-1 py-0.2 rounded bg-[#78350f]/55 border border-[#f59e0b]/45 text-[9px] text-[#fde68a]">
                                  同名回避
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-[#8b95a7] mt-0.5 flex flex-wrap items-center gap-x-2.5">
                              <span>
                                {item.program.comment
                                  ? `コメント: ${item.program.comment}`
                                  : "コメントなし"}
                              </span>
                              <span>{item.lineCount}行</span>
                              <span>{item.charCountNoNewline.toLocaleString()}字(改行なし)</span>
                              <span>{formatByteSize(item.byteSize)}</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedSplitId(expanded ? null : item.id)}
                            className={`px-2 py-1 rounded text-[10.5px] flex items-center gap-1 shrink-0 transition-colors ${
                              expanded
                                ? "bg-[#0284c7] text-white"
                                : "bg-[#232836] hover:bg-[#2d3447] text-[#cbd5e1]"
                            }`}
                          >
                            <Eye className="w-3 h-3" />
                            <span>内容</span>
                          </button>
                        </div>

                        {expanded && (
                          <pre className="px-3 py-2 border-t border-[#252b3a] bg-[#11141b] font-mono text-[10.5px] text-[#cbd5e1] max-h-40 overflow-auto whitespace-pre leading-snug">
                            {item.content.slice(0, 6000)}
                            {item.content.length > 6000 && "\n... (省略)"}
                          </pre>
                        )}
                      </div>
                    );
                  })
                )}

                {splitNotice && (
                  <div
                    className={`rounded-lg px-3 py-2 text-[11px] border ${
                      splitNotice.kind === "ok"
                        ? "bg-[#14532d]/35 border-[#22c55e]/50 text-[#86efac]"
                        : "bg-[#7f1d1d]/35 border-[#ef4444]/50 text-[#fecaca]"
                    }`}
                  >
                    {splitNotice.text}
                  </div>
                )}
              </div>

              {/* 分割フッター */}
              <div className="px-4 py-3 border-t border-[#252a37] bg-[#191c26] flex items-center justify-between gap-2 shrink-0">
                <span className="text-[10.5px] text-[#7f8a9d]">
                  ファイル名禁止文字は自動サニタイズ・同名衝突時は自動連番で上書きを防止します
                </span>
                <button
                  type="button"
                  disabled={selectedSplitItems.length === 0 || splitBusy}
                  onClick={() => void handleExportSplitBatch()}
                  className="min-w-[180px] px-5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] disabled:opacity-40 text-white font-semibold flex items-center justify-center gap-1.5 text-[12.5px] shrink-0 shadow-sm transition-colors"
                >
                  <FolderOutput className="w-4 h-4" />
                  <span>
                    {splitBusy
                      ? "書き出し中..."
                      : `フォルダを選んで一括書き出し (${selectedSplitItems.length}件)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
