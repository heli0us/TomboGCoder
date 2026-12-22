import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Eye,
  FileDiff,
  FolderOpen,
  GitCompareArrows,
  Layers,
  Loader2,
  Maximize2,
  X,
} from "lucide-react";
import type { MachineConfig, ParseResult, PathSegment, Point3 } from "../types/nc";
import { openNcFileDialog, parseNcProgram } from "../services/ncApi";

export interface DiffTabCandidate {
  id: string;
  fileName: string;
  filePath: string | null;
  source: string;
  savedSource: string;
  isDirty: boolean;
}

interface NcDiffModalProps {
  open: boolean;
  onClose: () => void;
  /** 比較対象（右・After側）の基準タブ */
  targetTab: DiffTabCandidate | null;
  /** 開いている全タブ一覧（別タブ比較の候補用） */
  allTabs: DiffTabCandidate[];
  /** パス比較シミュレーションに使う現在のマシン設定 */
  machineConfig: MachineConfig;
  /** エディタ行へジャンプ（モーダルを閉じて対象行を表示） */
  onJumpToLine?: (lineNumber: number) => void;
}

type DiffLineKind = "same" | "add" | "del";

interface DiffRow {
  kind: DiffLineKind;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

interface DisplayRow {
  type: "row" | "gap";
  row?: DiffRow;
  hunkIndex?: number;
  skippedCount?: number;
}

type PlaneView = "xy" | "xz" | "yz";

/**
 * 共通プレフィックス／サフィックス圧縮付きの高精度行 Diff。
 * 大規模 NC ファイルでもフリーズしないよう中間領域が大きい場合は貪欲アンカー照合へ安全フォールバックする。
 */
function computeLineDiff(beforeText: string, afterText: string): DiffRow[] {
  const a = beforeText.replace(/\r\n/g, "\n").split("\n");
  const b = afterText.replace(/\r\n/g, "\n").split("\n");

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const rows: DiffRow[] = [];
  for (let i = 0; i < prefix; i++) {
    rows.push({ kind: "same", oldLine: i + 1, newLine: i + 1, text: a[i] });
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const n = midA.length;
  const m = midB.length;

  if (n === 0 && m > 0) {
    for (let j = 0; j < m; j++) {
      rows.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
    }
  } else if (m === 0 && n > 0) {
    for (let i = 0; i < n; i++) {
      rows.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
    }
  } else if (n > 0 && m > 0) {
    if (n * m <= 2_500_000) {
      // 標準 DP-LCS（~1500x1500 行までは完全最適解を高速算出）
      const stride = m + 1;
      const dp = new Int32Array((n + 1) * stride);
      for (let i = n - 1; i >= 0; i--) {
        const rowOff = i * stride;
        const nextRowOff = (i + 1) * stride;
        const ai = midA[i];
        for (let j = m - 1; j >= 0; j--) {
          if (ai === midB[j]) {
            dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
          } else {
            const down = dp[nextRowOff + j];
            const right = dp[rowOff + j + 1];
            dp[rowOff + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (midA[i] === midB[j]) {
          rows.push({
            kind: "same",
            oldLine: prefix + i + 1,
            newLine: prefix + j + 1,
            text: midA[i],
          });
          i++;
          j++;
        } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
          rows.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
          i++;
        } else {
          rows.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
          j++;
        }
      }
      while (i < n) {
        rows.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
        i++;
      }
      while (j < m) {
        rows.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
        j++;
      }
    } else {
      // 超大規模 NC ファイル用：近傍ウィンドウ照合による O(N) 高速フォールバック
      const lookahead = 40;
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (midA[i] === midB[j]) {
          rows.push({
            kind: "same",
            oldLine: prefix + i + 1,
            newLine: prefix + j + 1,
            text: midA[i],
          });
          i++;
          j++;
          continue;
        }
        let foundInB = -1;
        for (let k = 1; k <= lookahead && j + k < m; k++) {
          if (midA[i] === midB[j + k]) {
            foundInB = k;
            break;
          }
        }
        let foundInA = -1;
        for (let k = 1; k <= lookahead && i + k < n; k++) {
          if (midA[i + k] === midB[j]) {
            foundInA = k;
            break;
          }
        }
        if (foundInB !== -1 && (foundInA === -1 || foundInB <= foundInA)) {
          for (let k = 0; k < foundInB; k++) {
            rows.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
            j++;
          }
        } else if (foundInA !== -1) {
          for (let k = 0; k < foundInA; k++) {
            rows.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
            i++;
          }
        } else {
          rows.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
          rows.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
          i++;
          j++;
        }
      }
      while (i < n) {
        rows.push({ kind: "del", oldLine: prefix + i + 1, newLine: null, text: midA[i] });
        i++;
      }
      while (j < m) {
        rows.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j] });
        j++;
      }
    }
  }

  for (let s = suffix - 1; s >= 0; s--) {
    const ai = a.length - 1 - s;
    const bi = b.length - 1 - s;
    rows.push({ kind: "same", oldLine: ai + 1, newLine: bi + 1, text: a[ai] });
  }

  return rows;
}

function projectPoint(p: Point3, plane: PlaneView): [number, number] {
  if (plane === "xz") return [p.x, p.z];
  if (plane === "yz") return [p.y, p.z];
  return [p.x, p.y];
}

function formatDurationShort(sec: number): string {
  const abs = Math.abs(sec);
  const sign = sec < 0 ? "-" : "";
  if (abs < 60) return `${sign}${abs.toFixed(1)}s`;
  const m = Math.floor(abs / 60);
  const s = abs - m * 60;
  return `${sign}${m}m${s.toFixed(0).padStart(2, "0")}s`;
}

function formatSignedDelta(delta: number, unit: string, digits = 1): string {
  if (Math.abs(delta) < 10 ** -(digits + 1)) return `±0${unit}`;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(digits)}${unit}`;
}

export const NcDiffModal: React.FC<NcDiffModalProps> = ({
  open,
  onClose,
  targetTab,
  allTabs,
  machineConfig,
  onJumpToLine,
}) => {
  const [viewMode, setViewMode] = useState<"split" | "text" | "path">("split");
  const [sourceMode, setSourceMode] = useState<string>("saved");
  const [swapped, setSwapped] = useState(false);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const [externalFile, setExternalFile] = useState<{
    fileName: string;
    filePath: string;
    content: string;
  } | null>(null);

  // パス重ね合わせプレビュー用の状態
  const [beforeSim, setBeforeSim] = useState<ParseResult | null>(null);
  const [afterSim, setAfterSim] = useState<ParseResult | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [planeView, setPlaneView] = useState<PlaneView>("xy");
  const [showBeforePath, setShowBeforePath] = useState(true);
  const [showAfterPath, setShowAfterPath] = useState(true);
  const [showRapidPath, setShowRapidPath] = useState(false);
  const [camState, setCamState] = useState({ zoom: 1, panX: 0, panY: 0 });
  const [activeHunkIdx, setActiveHunkIdx] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hunkRowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const dragPanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const otherTabs = useMemo(
    () => allTabs.filter((t) => t.id !== targetTab?.id),
    [allTabs, targetTab?.id],
  );

  // モーダルを開いたときに最も自然な比較対象を自動選択
  useEffect(() => {
    if (!open || !targetTab) return;
    setSwapped(false);
    setActiveHunkIdx(0);
    setCamState({ zoom: 1, panX: 0, panY: 0 });
    if (targetTab.isDirty) {
      setSourceMode("saved");
    } else if (otherTabs.length > 0) {
      setSourceMode(`tab:${otherTabs[0].id}`);
    } else {
      setSourceMode("saved");
    }
  }, [open, targetTab?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc キーで閉じる
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const resolvedPair = useMemo(() => {
    if (!targetTab) {
      return {
        beforeLabel: "Before",
        afterLabel: "After",
        beforeText: "",
        afterText: "",
        beforePath: null as string | null,
        afterPath: null as string | null,
      };
    }

    let leftLabel = `${targetTab.fileName} (保存済み)`;
    let leftText = targetTab.savedSource;
    let leftPath = targetTab.filePath;

    if (sourceMode.startsWith("tab:")) {
      const id = sourceMode.slice(4);
      const other = allTabs.find((t) => t.id === id);
      if (other) {
        leftLabel = other.fileName;
        leftText = other.source;
        leftPath = other.filePath;
      }
    } else if (sourceMode === "file") {
      if (externalFile) {
        leftLabel = externalFile.fileName;
        leftText = externalFile.content;
        leftPath = externalFile.filePath;
      } else {
        leftLabel = "(ファイル未選択)";
        leftText = "";
        leftPath = null;
      }
    }

    const rightLabel = targetTab.isDirty
      ? `${targetTab.fileName} (編集中)`
      : targetTab.fileName;
    const rightText = targetTab.source;
    const rightPath = targetTab.filePath;

    if (swapped) {
      return {
        beforeLabel: rightLabel,
        afterLabel: leftLabel,
        beforeText: rightText,
        afterText: leftText,
        beforePath: rightPath,
        afterPath: leftPath,
      };
    }
    return {
      beforeLabel: leftLabel,
      afterLabel: rightLabel,
      beforeText: leftText,
      afterText: rightText,
      beforePath: leftPath,
      afterPath: rightPath,
    };
  }, [targetTab, sourceMode, allTabs, externalFile, swapped]);

  // テキスト差分算出
  const diffRows = useMemo(
    () => (open ? computeLineDiff(resolvedPair.beforeText, resolvedPair.afterText) : []),
    [open, resolvedPair.beforeText, resolvedPair.afterText],
  );

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    const hunkStarts: number[] = [];
    let inChange = false;
    for (let i = 0; i < diffRows.length; i++) {
      const k = diffRows[i].kind;
      if (k === "add") added++;
      if (k === "del") removed++;
      if (k !== "same") {
        if (!inChange) {
          hunkStarts.push(i);
          inChange = true;
        }
      } else {
        inChange = false;
      }
    }
    return { added, removed, hunks: hunkStarts.length, hunkStarts };
  }, [diffRows]);

  // 「変更箇所のみ」表示用に前後 3 行コンテキストへ折りたたむ
  const displayRows = useMemo<DisplayRow[]>(() => {
    if (!onlyChanges) {
      let hunkCounter = -1;
      let prevChange = false;
      return diffRows.map((row) => {
        const isCh = row.kind !== "same";
        let hi: number | undefined;
        if (isCh && !prevChange) {
          hunkCounter++;
          hi = hunkCounter;
        }
        prevChange = isCh;
        return { type: "row", row, hunkIndex: hi };
      });
    }

    const ctx = 3;
    const keep = new Uint8Array(diffRows.length);
    for (let i = 0; i < diffRows.length; i++) {
      if (diffRows[i].kind !== "same") {
        const s = Math.max(0, i - ctx);
        const e = Math.min(diffRows.length - 1, i + ctx);
        for (let k = s; k <= e; k++) keep[k] = 1;
      }
    }

    const out: DisplayRow[] = [];
    let skipped = 0;
    let hunkCounter = -1;
    let prevChange = false;
    for (let i = 0; i < diffRows.length; i++) {
      const isCh = diffRows[i].kind !== "same";
      let hi: number | undefined;
      if (isCh && !prevChange) {
        hunkCounter++;
        hi = hunkCounter;
      }
      prevChange = isCh;

      if (keep[i]) {
        if (skipped > 0) {
          out.push({ type: "gap", skippedCount: skipped });
          skipped = 0;
        }
        out.push({ type: "row", row: diffRows[i], hunkIndex: hi });
      } else {
        skipped++;
      }
    }
    if (skipped > 0) {
      out.push({ type: "gap", skippedCount: skipped });
    }
    return out;
  }, [diffRows, onlyChanges]);

  // Before / After 両方の NC パスを Rust エンジンで並列解析
  useEffect(() => {
    if (!open) return;
    if (!resolvedPair.beforeText.trim() && !resolvedPair.afterText.trim()) {
      setBeforeSim(null);
      setAfterSim(null);
      return;
    }
    let cancelled = false;
    setSimLoading(true);
    Promise.all([
      resolvedPair.beforeText.trim()
        ? parseNcProgram(resolvedPair.beforeText, machineConfig, resolvedPair.beforePath)
        : Promise.resolve(null),
      resolvedPair.afterText.trim()
        ? parseNcProgram(resolvedPair.afterText, machineConfig, resolvedPair.afterPath)
        : Promise.resolve(null),
    ])
      .then(([bRes, aRes]) => {
        if (cancelled) return;
        setBeforeSim(bRes);
        setAfterSim(aRes);
      })
      .catch(() => {
        if (cancelled) return;
        setBeforeSim(null);
        setAfterSim(null);
      })
      .finally(() => {
        if (!cancelled) setSimLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    resolvedPair.beforeText,
    resolvedPair.afterText,
    resolvedPair.beforePath,
    resolvedPair.afterPath,
    machineConfig,
  ]);

  // パス重ね合わせ Canvas 描画
  useEffect(() => {
    if (!open || viewMode === "text") return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const w = Math.max(240, parent.clientWidth);
      const h = Math.max(200, parent.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      const isLight = document.documentElement.getAttribute("data-theme") === "light";
      ctx.fillStyle = isLight ? "#f1f5f9" : "#0e1117";
      ctx.fillRect(0, 0, w, h);

      const collectSegments = (sim: ParseResult | null): PathSegment[] => {
        if (!sim) return [];
        return sim.compensatedSegments.filter((s) => {
          if (s.points.length < 2) return false;
          if (!showRapidPath && (s.motionType === "rapid" || s.motionType === "canned_rapid")) {
            return false;
          }
          return true;
        });
      };

      const bSegs = showBeforePath ? collectSegments(beforeSim) : [];
      const aSegs = showAfterPath ? collectSegments(afterSim) : [];
      const allForBounds = [
        ...(beforeSim?.compensatedSegments ?? []),
        ...(afterSim?.compensatedSegments ?? []),
      ].filter(
        (s) =>
          s.points.length >= 2 &&
          (showRapidPath || (s.motionType !== "rapid" && s.motionType !== "canned_rapid")),
      );

      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (const seg of allForBounds) {
        for (const p of seg.points) {
          const [u, v] = projectPoint(p, planeView);
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }

      if (!Number.isFinite(minU)) {
        ctx.fillStyle = isLight ? "#64748b" : "#64748b";
        ctx.font = "12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(simLoading ? "パス解析中..." : "表示する切削パスがありません", w / 2, h / 2);
        ctx.restore();
        return;
      }

      const spanU = Math.max(10, maxU - minU);
      const spanV = Math.max(10, maxV - minV);
      const pad = 28;
      const baseScale = Math.min((w - pad * 2) / spanU, (h - pad * 2) / spanV);
      const scale = baseScale * camState.zoom;
      const cx = (minU + maxU) * 0.5;
      const cy = (minV + maxV) * 0.5;

      const toScreen = (u: number, v: number): [number, number] => [
        w * 0.5 + (u - cx) * scale + camState.panX,
        h * 0.5 - (v - cy) * scale + camState.panY,
      ];

      // 原点クロスヘア
      const [ox, oy] = toScreen(0, 0);
      ctx.strokeStyle = isLight ? "rgba(15,23,42,0.14)" : "rgba(255,255,255,0.1)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, oy);
      ctx.lineTo(w, oy);
      ctx.moveTo(ox, 0);
      ctx.lineTo(ox, h);
      ctx.stroke();

      const drawSegList = (
        segs: PathSegment[],
        cutColor: string,
        rapidColor: string,
        lineWidth: number,
        dashed: boolean,
      ) => {
        for (const seg of segs) {
          const isRapid = seg.motionType === "rapid" || seg.motionType === "canned_rapid";
          ctx.strokeStyle = isRapid ? rapidColor : cutColor;
          ctx.lineWidth = isRapid ? 1 : lineWidth;
          ctx.setLineDash(isRapid ? [3, 3] : dashed ? [6, 3] : []);
          ctx.beginPath();
          for (let i = 0; i < seg.points.length; i++) {
            const [u, v] = projectPoint(seg.points[i], planeView);
            const [sx, sy] = toScreen(u, v);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
      };

      // Before（シアン・太め半透明）を下層、After（オレンジ・くっきり実線）を上層に重ね描画
      if (bSegs.length > 0) {
        drawSegList(
          bSegs,
          isLight ? "rgba(2, 132, 199, 0.72)" : "rgba(56, 189, 248, 0.78)",
          isLight ? "rgba(2, 132, 199, 0.28)" : "rgba(56, 189, 248, 0.25)",
          2.6,
          false,
        );
      }
      if (aSegs.length > 0) {
        drawSegList(
          aSegs,
          isLight ? "rgba(234, 88, 12, 0.92)" : "rgba(251, 146, 60, 0.95)",
          isLight ? "rgba(234, 88, 12, 0.3)" : "rgba(251, 146, 60, 0.28)",
          1.45,
          false,
        );
      }

      // 軸ラベル
      ctx.fillStyle = isLight ? "#475569" : "#94a3b8";
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      const axisLabel =
        planeView === "xy" ? "XY 平面 (上面)" : planeView === "xz" ? "XZ 平面 (正面)" : "YZ 平面 (右側面)";
      ctx.fillText(axisLabel, 10, 16);

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    return () => ro.disconnect();
  }, [open, viewMode, beforeSim, afterSim, planeView, showBeforePath, showAfterPath, showRapidPath, camState, simLoading]);

  const handlePickExternalFile = async () => {
    try {
      const f = await openNcFileDialog();
      if (!f) return;
      setExternalFile({ fileName: f.fileName, filePath: f.path, content: f.content });
      setSourceMode("file");
    } catch {
      // ignore
    }
  };

  const jumpHunk = (dir: -1 | 1) => {
    if (diffStats.hunks === 0) return;
    const next = (activeHunkIdx + dir + diffStats.hunks) % diffStats.hunks;
    setActiveHunkIdx(next);
    const el = hunkRowRefs.current.get(next);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  if (!open || !targetTab) return null;

  const beforeCt = beforeSim?.cycleTime;
  const afterCt = afterSim?.cycleTime;
  const dtTime = beforeCt && afterCt ? afterCt.totalTimeSec - beforeCt.totalTimeSec : null;
  const dtCut = beforeCt && afterCt ? afterCt.totalCutDistanceMm - beforeCt.totalCutDistanceMm : null;
  const beforeMinZ = beforeSim?.boundingBox.valid ? beforeSim.boundingBox.min.z : null;
  const afterMinZ = afterSim?.boundingBox.valid ? afterSim.boundingBox.min.z : null;
  const dtMinZ = beforeMinZ !== null && afterMinZ !== null ? afterMinZ - beforeMinZ : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px] flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[1160px] h-[min(88vh,780px)] bg-[#151820] border border-[#2f3545] rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden flex flex-col select-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="px-4 py-2.5 border-b border-[#252a37] bg-[#191c26] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#0c4a6e]/70 border border-[#38bdf8]/40 flex items-center justify-center shrink-0">
              <FileDiff className="w-4 h-4 text-[#38bdf8]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold text-[#f1f5f9] leading-tight flex items-center gap-2">
                <span>変更前後を比較 (Diff &amp; パス重ね合わせ)</span>
                <span className="font-mono text-[10.5px] font-normal px-1.5 py-0.5 rounded bg-[#14532d]/45 text-[#86efac]">
                  +{diffStats.added}
                </span>
                <span className="font-mono text-[10.5px] font-normal px-1.5 py-0.5 rounded bg-[#7f1d1d]/45 text-[#fca5a5]">
                  -{diffStats.removed}
                </span>
                <span className="text-[10.5px] font-normal text-[#8e95a2]">
                  ({diffStats.hunks} 箇所)
                </span>
              </h2>
              <p className="text-[10.5px] text-[#8b95a7] truncate">
                Before（シアン）と After（オレンジ）のコード差分と加工パスを重ねて比較します
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* レイアウト切替 */}
            <div className="inline-flex rounded-lg bg-[#12151d] border border-[#2a3040] p-0.5 text-[10.5px]">
              {(
                [
                  ["split", "両方"],
                  ["text", "コードのみ"],
                  ["path", "パスのみ"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`px-2 py-0.5 rounded-md transition-colors ${
                    viewMode === m
                      ? "bg-[#0284c7] text-white font-semibold"
                      : "text-[#94a3b8] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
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

        {/* 比較対象選択バー */}
        <div className="px-4 py-2 border-b border-[#252a37] bg-[#13161d] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-mono text-[#7dd3fc] text-[10.5px]">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#38bdf8] shrink-0" />
              Before:
            </span>
            <select
              value={sourceMode}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "file" && !externalFile) {
                  void handlePickExternalFile();
                } else {
                  setSourceMode(v);
                }
              }}
              className="bg-[#1c202b] border border-[#2f3545] rounded-md px-2 py-1 text-[11px] font-mono text-[#e2e8f0] max-w-[260px] focus:outline-none focus:border-[#38bdf8]"
            >
              <option value="saved">
                保存済みスナップショット ({targetTab.isDirty ? "未保存変更あり" : "変更なし"})
              </option>
              {otherTabs.map((t) => (
                <option key={t.id} value={`tab:${t.id}`}>
                  タブ: {t.fileName}
                </option>
              ))}
              <option value="file">
                {externalFile ? `ファイル: ${externalFile.fileName}` : "ローカルファイルを選択..."}
              </option>
            </select>
            <button
              type="button"
              onClick={() => void handlePickExternalFile()}
              className="px-2 py-1 rounded-md bg-[#1c202b] hover:bg-[#262b3a] border border-[#2f3545] text-[#cbd5e1] text-[10.5px] inline-flex items-center gap-1 transition-colors"
              title="比較する別ファイルをディスクから選択"
            >
              <FolderOpen className="w-3 h-3" />
              ファイル選択
            </button>

            <button
              type="button"
              onClick={() => setSwapped((v) => !v)}
              className="p-1 rounded-md bg-[#1c202b] hover:bg-[#262b3a] border border-[#2f3545] text-[#94a3b8] hover:text-white transition-colors"
              title="Before と After を入れ替え"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <span className="inline-flex items-center gap-1.5 font-mono text-[#fdba74] text-[10.5px] truncate max-w-[240px]">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#fb923c] shrink-0" />
              After: <span className="truncate">{resolvedPair.afterLabel}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-[10.5px] text-[#cbd5e1] cursor-pointer px-2 py-0.5 rounded bg-[#1c202b] border border-[#2b3140]">
              <input
                type="checkbox"
                checked={onlyChanges}
                onChange={(e) => setOnlyChanges(e.target.checked)}
                className="accent-[#38bdf8]"
              />
              変更箇所のみ
            </label>
            <button
              type="button"
              disabled={diffStats.hunks === 0}
              onClick={() => jumpHunk(-1)}
              className="px-1.5 py-1 rounded-md bg-[#1c202b] hover:bg-[#262b3a] disabled:opacity-35 border border-[#2f3545] text-[#cbd5e1] transition-colors"
              title="前の変更箇所へ"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={diffStats.hunks === 0}
              onClick={() => jumpHunk(1)}
              className="px-1.5 py-1 rounded-md bg-[#1c202b] hover:bg-[#262b3a] disabled:opacity-35 border border-[#2f3545] text-[#cbd5e1] transition-colors"
              title="次の変更箇所へ"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 加工数値差分サマリー */}
        <div className="px-4 py-1.5 border-b border-[#252a37] bg-[#161922] grid grid-cols-3 gap-2 text-[10.5px] font-mono shrink-0">
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-[#1c202b] border border-[#292f3e]">
            <span className="font-sans text-[#8e95a2]">サイクルタイム</span>
            <span className="truncate">
              {beforeCt && afterCt ? (
                <>
                  <span className="text-[#7dd3fc]">{formatDurationShort(beforeCt.totalTimeSec)}</span>
                  <span className="text-[#64748b] mx-1">→</span>
                  <span className="text-[#fdba74]">{formatDurationShort(afterCt.totalTimeSec)}</span>
                  {dtTime !== null && (
                    <span
                      className={`ml-1.5 ${
                        Math.abs(dtTime) < 0.05
                          ? "text-[#64748b]"
                          : dtTime < 0
                            ? "text-[#4ade80]"
                            : "text-[#f87171]"
                      }`}
                    >
                      ({formatSignedDelta(dtTime, "s", 1)})
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[#64748b]">—</span>
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-[#1c202b] border border-[#292f3e]">
            <span className="font-sans text-[#8e95a2]">切削距離</span>
            <span className="truncate">
              {beforeCt && afterCt ? (
                <>
                  <span className="text-[#7dd3fc]">{beforeCt.totalCutDistanceMm.toFixed(1)}</span>
                  <span className="text-[#64748b] mx-1">→</span>
                  <span className="text-[#fdba74]">{afterCt.totalCutDistanceMm.toFixed(1)}mm</span>
                  {dtCut !== null && (
                    <span className="ml-1.5 text-[#cbd5e1]">
                      ({formatSignedDelta(dtCut, "mm", 1)})
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[#64748b]">—</span>
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-[#1c202b] border border-[#292f3e]">
            <span className="font-sans text-[#8e95a2]">最深 Z</span>
            <span className="truncate">
              {beforeMinZ !== null && afterMinZ !== null ? (
                <>
                  <span className="text-[#7dd3fc]">{beforeMinZ.toFixed(3)}</span>
                  <span className="text-[#64748b] mx-1">→</span>
                  <span className="text-[#fdba74]">{afterMinZ.toFixed(3)}</span>
                  {dtMinZ !== null && (
                    <span
                      className={`ml-1.5 ${
                        Math.abs(dtMinZ) < 1e-4 ? "text-[#64748b]" : "text-[#fbbf24]"
                      }`}
                    >
                      ({formatSignedDelta(dtMinZ, "mm", 3)})
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[#64748b]">—</span>
              )}
            </span>
          </div>
        </div>

        {/* メイン領域：左＝コード差分 / 右＝パス重ね合わせ */}
        <div className="flex-1 min-h-0 flex divide-x divide-[#252a37]">
          {/* コード Diff ペイン */}
          {viewMode !== "path" && (
            <div
              className={`${
                viewMode === "split" ? "w-1/2" : "w-full"
              } flex flex-col min-h-0 bg-[#12141b]`}
            >
              <div className="px-3 py-1.5 border-b border-[#232834] bg-[#171a23] flex items-center justify-between text-[10.5px] text-[#94a3b8] shrink-0">
                <span className="flex items-center gap-1.5 font-medium text-[#cbd5e1]">
                  <GitCompareArrows className="w-3.5 h-3.5 text-[#38bdf8]" />
                  Gコード行差分
                </span>
                <span className="font-mono text-[10px] truncate max-w-[260px]">
                  {resolvedPair.beforeLabel} → {resolvedPair.afterLabel}
                </span>
              </div>
              <div className="flex-1 overflow-auto font-mono text-[11.5px] leading-[1.5] select-text">
                {diffStats.added === 0 && diffStats.removed === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center gap-1.5 text-[#64748b] text-[12px] font-sans p-6">
                    <span className="text-[#4ade80] font-semibold">差分はありません</span>
                    <span className="text-[11px]">
                      Before と After のコード内容は完全に一致しています
                    </span>
                  </div>
                ) : (
                  displayRows.map((entry, idx) => {
                    if (entry.type === "gap") {
                      return (
                        <div
                          key={`gap-${idx}`}
                          className="px-3 py-0.5 bg-[#181c26] border-y border-[#232834] text-[10px] text-[#64748b] font-sans text-center select-none"
                        >
                          ⋯ {entry.skippedCount} 行一致（省略） ⋯
                        </div>
                      );
                    }
                    const row = entry.row!;
                    const rowBg =
                      row.kind === "add"
                        ? "bg-[#14532d]/28 text-[#dcfce7]"
                        : row.kind === "del"
                          ? "bg-[#7f1d1d]/30 text-[#fee2e2]"
                          : "text-[#cbd5e1]";
                    const signChar = row.kind === "add" ? "+" : row.kind === "del" ? "-" : " ";
                    const signColor =
                      row.kind === "add"
                        ? "text-[#4ade80]"
                        : row.kind === "del"
                          ? "text-[#f87171]"
                          : "text-[#475569]";
                    const jumpLine = swapped ? row.oldLine : row.newLine;

                    return (
                      <div
                        key={`r-${idx}`}
                        ref={(el) => {
                          if (entry.hunkIndex !== undefined) {
                            if (el) hunkRowRefs.current.set(entry.hunkIndex, el);
                            else hunkRowRefs.current.delete(entry.hunkIndex);
                          }
                        }}
                        onDoubleClick={() => {
                          if (jumpLine && onJumpToLine) {
                            onJumpToLine(jumpLine);
                            onClose();
                          }
                        }}
                        title={jumpLine && onJumpToLine ? "ダブルクリックでエディタの該当行へ移動" : undefined}
                        className={`flex items-stretch hover:brightness-110 ${rowBg}`}
                      >
                        <span className="w-11 shrink-0 px-1.5 text-right text-[10px] text-[#64748b] border-r border-[#202430] select-none">
                          {row.oldLine ?? ""}
                        </span>
                        <span className="w-11 shrink-0 px-1.5 text-right text-[10px] text-[#64748b] border-r border-[#202430] select-none">
                          {row.newLine ?? ""}
                        </span>
                        <span className={`w-5 shrink-0 text-center font-bold select-none ${signColor}`}>
                          {signChar}
                        </span>
                        <span className="flex-1 pr-3 whitespace-pre">{row.text || " "}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* パス重ね合わせプレビュー ペイン */}
          {viewMode !== "text" && (
            <div
              className={`${
                viewMode === "split" ? "w-1/2" : "w-full"
              } flex flex-col min-h-0 bg-[#0e1117]`}
            >
              <div className="px-3 py-1.5 border-b border-[#232834] bg-[#171a23] flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] shrink-0">
                <div className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#fb923c]" />
                  <span className="font-medium text-[#cbd5e1]">パス重ね合わせ</span>
                  {simLoading && <Loader2 className="w-3 h-3 animate-spin text-[#38bdf8]" />}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowBeforePath((v) => !v)}
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
                      showBeforePath
                        ? "bg-[#0c4a6e]/55 border-[#38bdf8]/60 text-[#bae6fd]"
                        : "bg-[#1c202b] border-[#2d3342] text-[#64748b]"
                    }`}
                  >
                    Before
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAfterPath((v) => !v)}
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
                      showAfterPath
                        ? "bg-[#7c2d12]/55 border-[#fb923c]/60 text-[#fed7aa]"
                        : "bg-[#1c202b] border-[#2d3342] text-[#64748b]"
                    }`}
                  >
                    After
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRapidPath((v) => !v)}
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors inline-flex items-center gap-0.5 ${
                      showRapidPath
                        ? "bg-[#312e81]/55 border-[#818cf8]/60 text-[#e0e7ff]"
                        : "bg-[#1c202b] border-[#2d3342] text-[#64748b]"
                    }`}
                    title="G00 早送りパスも重ね表示"
                  >
                    <Eye className="w-2.5 h-2.5" />
                    早送り
                  </button>
                  <div className="inline-flex rounded bg-[#12151d] border border-[#2a3040] p-0.5 ml-1">
                    {(["xy", "xz", "yz"] as const).map((pl) => (
                      <button
                        key={pl}
                        type="button"
                        onClick={() => {
                          setPlaneView(pl);
                          setCamState({ zoom: 1, panX: 0, panY: 0 });
                        }}
                        className={`px-1.5 py-0 rounded text-[9.5px] font-mono uppercase ${
                          planeView === pl
                            ? "bg-[#0284c7] text-white font-semibold"
                            : "text-[#8e95a2] hover:text-white"
                        }`}
                      >
                        {pl}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCamState({ zoom: 1, panX: 0, panY: 0 })}
                    className="p-1 rounded bg-[#1c202b] hover:bg-[#2a3040] border border-[#2d3342] text-[#94a3b8] hover:text-white"
                    title="表示を全体フィットへリセット"
                  >
                    <Maximize2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div
                className="flex-1 relative min-h-0 overflow-hidden cursor-grab active:cursor-grabbing"
                onWheel={(e) => {
                  e.preventDefault();
                  const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
                  setCamState((prev) => ({
                    ...prev,
                    zoom: Math.min(40, Math.max(0.25, prev.zoom * factor)),
                  }));
                }}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  dragPanRef.current = {
                    x: e.clientX,
                    y: e.clientY,
                    panX: camState.panX,
                    panY: camState.panY,
                  };
                }}
                onMouseMove={(e) => {
                  if (!dragPanRef.current) return;
                  const dx = e.clientX - dragPanRef.current.x;
                  const dy = e.clientY - dragPanRef.current.y;
                  setCamState((prev) => ({
                    ...prev,
                    panX: dragPanRef.current!.panX + dx,
                    panY: dragPanRef.current!.panY + dy,
                  }));
                }}
                onMouseUp={() => {
                  dragPanRef.current = null;
                }}
                onMouseLeave={() => {
                  dragPanRef.current = null;
                }}
              >
                <canvas ref={canvasRef} className="w-full h-full block" />
                <div className="pointer-events-none absolute bottom-2 left-2.5 text-[10px] text-[#64748b] font-sans">
                  ホイールで拡大縮小 · ドラッグで移動 · コード行ダブルクリックでエディタへ移動
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
