import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  type AutoBreakConfig,
  type BoundingBox,
  type CameraPreset,
  type Diagnostic,
  type DisplayOptions,
  type PathSegment,
  type Point3,
  type ToolShape,
  compModeLabel,
  formatDuration,
  getToolColor,
} from "../types/nc";
import {
  type MeasureLabelMode,
  type OutlineRole,
  type SnapPoint,
  buildClippedToolWidthLines,
  buildOriginUcsGizmo,
  buildPartialToolWidthPositions,
  buildToolWidthFillMesh,
  createMeasureLabelSprite,
  createSnapMarkerSprite,
  disposeGroupChildren,
  extractSnapPoints,
  getMotionColor,
  getSegmentOutlinePolylines,
  getSegmentSnapPoints,
  getSegmentTypedOutlines,
  projectToSegment2D,
  rebuildToolMeshes,
  samplePolylineAt,
  segmentMatchesZSlice,
  updateScreenSpaceMarkers,
} from "../utils/toolpathGeometry";
import {
  type ActiveSnapHover,
  type DroRefs,
  type HoverInfo,
  type MeasurementStats,
  type NavMode,
  type ViewportContextMenuState,
  ViewportOverlays,
  type ZoomBox,
} from "./viewport/ViewportOverlays";
import {
  ALL_PANE_IDS,
  type PaneViewAngle,
  type SavedPaneCameraMap,
  type ViewPaneId,
  cameraPresetToPaneAngle,
  computeFitCameraMetrics,
  computeLayoutPaneRects,
  computeOrthoFitMetrics,
  defaultSavedPaneCameras,
  getPresetDirection,
  isOrthographicAngle,
  loadSavedPaneCameras,
  savePaneCamerasToStorage,
} from "../utils/viewportCameras";
import {
  type AppPreferences,
  getViewportBgPreset,
} from "../types/preferences";
import {
  HELPER_COLORS,
  HOVER_COLORS,
  MEASURE_COLORS,
  MOTION_COLORS,
  TOOL_OUTLINE_COLORS,
  getToolOutlineColor,
  getToolOutlineOpacity,
} from "../utils/viewportColors";
import { animateTomboToolMesh, rebuildTomboToolMesh } from "../utils/tomboEasterEgg";
import { TraceBar } from "./viewport/TraceBar";
import type { ToastItem } from "./ToastContainer";

interface ToolpathViewportProps {
  /** タブごとの計測オーバーレイ分離用ID */
  documentId?: string;
  /** 同一タブで別ファイルを開き直した際の計測クリア用シーケンス */
  documentKey?: number;
  programSegments: PathSegment[];
  compensatedSegments: PathSegment[];
  diagnostics: Diagnostic[];
  boundingBox: BoundingBox;
  displayOptions: DisplayOptions;
  onUpdateDisplayOptions: (patch: Partial<DisplayOptions>) => void;
  appPreferences: AppPreferences;
  /** アプリ全体の解決済みカラーテーマ（ライトモード時に3Dビューポート背景・グリッドも自動連動） */
  resolvedUiTheme?: "dark" | "light";
  activeSegmentIndex: number;
  onSelectSegmentIndex: (idx: number, keepPlaying?: boolean) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  playbackSpeed: number;
  onChangePlaybackSpeed: (speed: number) => void;
  skipToolChangeTime: boolean;
  breakpoints: number[];
  onToggleBreakpoint?: (lineNumber: number) => void;
  onJumpToLine?: (lineNumber: number) => void;
  onNotify?: (message: string) => void;
  autoBreak: AutoBreakConfig;
  breakReason: string | null;
  onBreakHit: (idx: number, reason: string) => void;
  isViewportMaximized: boolean;
  onToggleMaximizeViewport: () => void;
  /** AutoCADコマンドライン風通知（ヘルプボタン左側に表示） */
  toasts?: ToastItem[];
  onDismissToast?: (id: number) => void;
  cameraCommand: { preset: CameraPreset | "fit" | "fitAll" | "resetAll"; seq: number } | null;
  toggleMeasureSeq?: number;
  /** イースターエッグ：3D工具モデルがオニヤンマに変身するトンボ降臨モード */
  tomboMode?: boolean;
}

interface PathBufferHandles {
  cutActiveLine: THREE.LineSegments | null;
  cutDimLine: THREE.LineSegments | null;
  rapidActiveLine: THREE.LineSegments | null;
  rapidDimLine: THREE.LineSegments | null;
  toolWidthActiveLine: THREE.LineSegments | null;
  toolWidthDimLine: THREE.LineSegments | null;
  cutVertsBefore: Int32Array;
  cutVertsAfter: Int32Array;
  rapidVertsBefore: Int32Array;
  rapidVertsAfter: Int32Array;
  toolWidthVertsBefore: Int32Array;
  toolWidthVertsAfter: Int32Array;
}

interface PaneCameraSystem {
  perspCamera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  isOrtho: boolean;
  controls: OrbitControls;
}

function getActivePaneCamera(
  sys: PaneCameraSystem,
): THREE.PerspectiveCamera | THREE.OrthographicCamera {
  return sys.isOrtho ? sys.orthoCamera : sys.perspCamera;
}

const PANE_FOV_DEG = 38;
const MEASURE_LABEL_MODE_STORAGE_KEY = "tombo_gcoder_measure_label_mode_v1";

function loadSavedMeasureLabelMode(): MeasureLabelMode {
  try {
    const raw = window.localStorage.getItem(MEASURE_LABEL_MODE_STORAGE_KEY);
    if (raw === "delta" || raw === "length" || raw === "both") return raw;
  } catch {
    // ignore
  }
  return "delta";
}

export const ToolpathViewport: React.FC<ToolpathViewportProps> = ({
  documentId = "default",
  documentKey = 0,
  programSegments,
  compensatedSegments,
  diagnostics,
  boundingBox,
  displayOptions,
  onUpdateDisplayOptions,
  appPreferences,
  resolvedUiTheme = "dark",
  activeSegmentIndex,
  onSelectSegmentIndex,
  isPlaying,
  onTogglePlay,
  onStopPlay,
  playbackSpeed,
  onChangePlaybackSpeed,
  skipToolChangeTime,
  breakpoints,
  onToggleBreakpoint,
  onJumpToLine,
  onNotify,
  autoBreak,
  breakReason,
  onBreakHit,
  isViewportMaximized,
  onToggleMaximizeViewport,
  toasts = [],
  onDismissToast,
  cameraCommand,
  toggleMeasureSeq = 0,
  tomboMode = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const paneDivRefs = useRef<Record<ViewPaneId, HTMLDivElement | null>>({
    main: null,
    sub1: null,
    sub2: null,
    sub3: null,
  });
  const paneSystemsRef = useRef<Record<ViewPaneId, PaneCameraSystem> | null>(null);
  const savedCamerasRef = useRef<SavedPaneCameraMap>(loadSavedPaneCameras());
  const [paneAngles, setPaneAngles] = useState<Record<ViewPaneId, PaneViewAngle>>(() => ({
    main: savedCamerasRef.current.main.angle,
    sub1: savedCamerasRef.current.sub1.angle,
    sub2: savedCamerasRef.current.sub2.angle,
    sub3: savedCamerasRef.current.sub3.angle,
  }));
  const activePaneRef = useRef<ViewPaneId>("main");
  const suppressAutoPerspRef = useRef<boolean>(false);

  const pathGroupRef = useRef<THREE.Group | null>(null);
  const activeTipLineRef = useRef<THREE.Line | null>(null);
  const activeToolWidthLineRef = useRef<THREE.LineSegments | null>(null);
  const hoverGroupRef = useRef<THREE.Group | null>(null);
  const toolGroupRef = useRef<THREE.Group | null>(null);
  const toolBuiltKeyRef = useRef<string>("");
  const helperGroupRef = useRef<THREE.Group | null>(null);
  const stockGroupRef = useRef<THREE.Group | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const pathHandlesRef = useRef<PathBufferHandles | null>(null);
  const traceBarRef = useRef<HTMLDivElement | null>(null);
  const liveTimeTextRef = useRef<HTMLSpanElement | null>(null);

  // シークバーの 60fps/120fps GPU合成アニメーション用 Refs（React再レンダリング負荷ゼロ）
  const seekFillRef = useRef<HTMLDivElement | null>(null);
  const seekKnobTrackRef = useRef<HTMLDivElement | null>(null);
  const seekScrubRatioRef = useRef<number | null>(null);
  const seekAnimRef = useRef({
    currentRatio: 1,
    targetRatio: 1,
    isOverview: true,
    hasData: false,
    initialized: false,
    lastAppliedRatio: -1,
    lastAppliedVisible: false,
  });

  // 実機CNC風 DRO の60fps直接更新用 DOM Refs（React再レンダリング負荷ゼロ）
  const droXRef = useRef<HTMLSpanElement | null>(null);
  const droYRef = useRef<HTMLSpanElement | null>(null);
  const droZRef = useRef<HTMLSpanElement | null>(null);
  const droCRowRef = useRef<HTMLDivElement | null>(null);
  const droCRef = useRef<HTMLSpanElement | null>(null);
  const droFeedRef = useRef<HTMLSpanElement | null>(null);
  const droSpindleRef = useRef<HTMLSpanElement | null>(null);
  const droToolRef = useRef<HTMLSpanElement | null>(null);
  const droMotionRef = useRef<HTMLSpanElement | null>(null);
  const droRefs = useMemo<DroRefs>(
    () => ({
      x: droXRef,
      y: droYRef,
      z: droZRef,
      cRow: droCRowRef,
      c: droCRef,
      feed: droFeedRef,
      spindle: droSpindleRef,
      tool: droToolRef,
      motion: droMotionRef,
    }),
    [],
  );

  const [viewportSize, setViewportSize] = useState({ width: 800, height: 600 });
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [measureHoverSeg, setMeasureHoverSeg] = useState<PathSegment | null>(null);
  const [navMode, setNavMode] = useState<NavMode>(() => appPreferences.defaultNavMode);
  const [zoomBox, setZoomBox] = useState<ZoomBox | null>(null);
  const [measureMode, setMeasureMode] = useState<boolean>(false);
  const measureModeRef = useRef<boolean>(false);
  measureModeRef.current = measureMode;
  const [measurePoints, setMeasurePoints] = useState<SnapPoint[]>([]);
  const measurePointsRef = useRef<SnapPoint[]>(measurePoints);
  measurePointsRef.current = measurePoints;
  const [measureLabelMode, setMeasureLabelMode] = useState<MeasureLabelMode>(() =>
    loadSavedMeasureLabelMode(),
  );
  const [snapHover, setSnapHover] = useState<ActiveSnapHover | null>(null);
  // ビューポート右クリック・コンテキストメニュー状態
  const [viewportCtxMenu, setViewportCtxMenu] = useState<ViewportContextMenuState | null>(null);
  const rightDownPosRef = useRef<{ x: number; y: number } | null>(null);
  // タブごとの計測オーバーレイ・モードを分離保持するマップ
  const measureStateByDocRef = useRef<
    Map<string, { mode: boolean; points: SnapPoint[]; centerOnly: boolean }>
  >(new Map());
  const prevDocIdRef = useRef<string>(documentId);
  const prevDocKeyRef = useRef<number>(documentKey);
  // 円弧中心スナップ強化：中心のみロック（Cキー/ボタン）＋ Alt一時強制 ＋ 円弧ホバー記憶（AutoCAD方式）
  const [measureCenterOnly, setMeasureCenterOnly] = useState<boolean>(false);
  const measureCenterOnlyRef = useRef<boolean>(false);
  measureCenterOnlyRef.current = measureCenterOnly;
  const [altCenterActive, setAltCenterActive] = useState<boolean>(false);
  const altCenterActiveRef = useRef<boolean>(false);
  altCenterActiveRef.current = altCenterActive;
  const [wokenArcCenter, setWokenArcCenter] = useState<SnapPoint | null>(null);
  const wokenArcCenterRef = useRef<SnapPoint | null>(null);
  wokenArcCenterRef.current = wokenArcCenter;
  const wokenArcTimerRef = useRef<number | null>(null);
  const lastPointerClientRef = useRef<{ x: number; y: number } | null>(null);

  const clearWokenArcCenter = () => {
    if (wokenArcTimerRef.current !== null) {
      window.clearTimeout(wokenArcTimerRef.current);
      wokenArcTimerRef.current = null;
    }
    if (wokenArcCenterRef.current !== null) {
      wokenArcCenterRef.current = null;
      setWokenArcCenter(null);
    }
  };

  const wakeArcCenter = (centerSnap: SnapPoint) => {
    if (wokenArcTimerRef.current !== null) {
      window.clearTimeout(wokenArcTimerRef.current);
    }
    const prev = wokenArcCenterRef.current;
    const isSame =
      prev !== null &&
      Math.abs(prev.pos.x - centerSnap.pos.x) < 1e-3 &&
      Math.abs(prev.pos.y - centerSnap.pos.y) < 1e-3 &&
      Math.abs(prev.pos.z - centerSnap.pos.z) < 1e-3;
    if (!isSame) {
      wokenArcCenterRef.current = centerSnap;
      setWokenArcCenter(centerSnap);
    }
    wokenArcTimerRef.current = window.setTimeout(() => {
      wokenArcTimerRef.current = null;
      wokenArcCenterRef.current = null;
      setWokenArcCenter(null);
    }, 6000);
  };

  const resetMeasureTransientState = () => {
    setMeasurePoints([]);
    setSnapHover(null);
    setMeasureHoverSeg(null);
    setMeasureCenterOnly(false);
    setAltCenterActive(false);
    clearWokenArcCenter();
  };

  useEffect(() => {
    return () => {
      if (wokenArcTimerRef.current !== null) {
        window.clearTimeout(wokenArcTimerRef.current);
      }
    };
  }, []);

  // タブ切替時：計測モード・計測点オーバーレイをタブごとに完全分離して保存／復元
  useEffect(() => {
    const prevId = prevDocIdRef.current;
    if (prevId === documentId) return;
    measureStateByDocRef.current.set(prevId, {
      mode: measureModeRef.current,
      points: measurePointsRef.current,
      centerOnly: measureCenterOnlyRef.current,
    });
    prevDocIdRef.current = documentId;

    const restored = measureStateByDocRef.current.get(documentId);
    setMeasureMode(restored?.mode ?? false);
    setMeasurePoints(restored?.points ?? []);
    setMeasureCenterOnly(restored?.centerOnly ?? false);
    setAltCenterActive(false);
    setSnapHover(null);
    setMeasureHoverSeg(null);
    setHoverInfo(null);
    setViewportCtxMenu(null);
    clearWokenArcCenter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // 同一タブ内で別ファイルを開き直したときは計測オーバーレイを自動クリア
  useEffect(() => {
    if (prevDocKeyRef.current === documentKey) return;
    prevDocKeyRef.current = documentKey;
    measureStateByDocRef.current.delete(documentId);
    setMeasurePoints([]);
    setSnapHover(null);
    setMeasureHoverSeg(null);
    setViewportCtxMenu(null);
    clearWokenArcCenter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentKey, documentId]);

  const availableTools = useMemo(() => {
    const s = new Set<number>();
    for (const seg of compensatedSegments) {
      if (seg.toolNumber > 0) s.add(seg.toolNumber);
    }
    return Array.from(s).sort((a, b) => a - b);
  }, [compensatedSegments]);

  const handleChangeMeasureLabelMode = (mode: MeasureLabelMode) => {
    setMeasureLabelMode(mode);
    try {
      window.localStorage.setItem(MEASURE_LABEL_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  };

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const appPrefsRef = useRef<AppPreferences>(appPreferences);
  appPrefsRef.current = appPreferences;

  // ファンクションキー等から外部トリガーで計測モードを ON/OFF
  const prevMeasureSeqRef = useRef(toggleMeasureSeq);
  useEffect(() => {
    if (toggleMeasureSeq === prevMeasureSeqRef.current) return;
    prevMeasureSeqRef.current = toggleMeasureSeq;
    setMeasureMode((prev) => {
      if (prev) {
        resetMeasureTransientState();
      } else {
        setZoomBox(null);
      }
      return !prev;
    });
  }, [toggleMeasureSeq]);

  // 設定画面で「左ドラッグの既定操作」が変更されたら即座に反映（窓ズーム中は維持）
  const prevDefaultNavRef = useRef(appPreferences.defaultNavMode);
  useEffect(() => {
    if (prevDefaultNavRef.current !== appPreferences.defaultNavMode) {
      prevDefaultNavRef.current = appPreferences.defaultNavMode;
      setNavMode((cur) => (cur === "windowZoom" ? cur : appPreferences.defaultNavMode));
    }
  }, [appPreferences.defaultNavMode]);

  const hasAutoFittedRef = useRef(false);
  const lastMiddleClickRef = useRef<Record<ViewPaneId, number>>({
    main: 0,
    sub1: 0,
    sub2: 0,
    sub3: 0,
  });
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  // 60fps ループ参照用 Refs
  const viewLayoutRef = useRef(displayOptions.viewLayout);
  viewLayoutRef.current = displayOptions.viewLayout;
  const traceClipRef = useRef(displayOptions.traceClipFuture);
  traceClipRef.current = displayOptions.traceClipFuture;
  const showToolModelRef = useRef(displayOptions.showToolModel);
  showToolModelRef.current = displayOptions.showToolModel;
  const tomboModeRef = useRef(tomboMode);
  tomboModeRef.current = tomboMode;
  const tomboHeadingRef = useRef<number | null>(null);
  // C-SAW (丸ノコ) の C 軸旋回角度（現在角・目標角・初期化フラグ）
  const sawYawRef = useRef({ current: 0, target: 0, initialized: false, active: false });
  const showToolWidthRef = useRef(displayOptions.showToolWidthFill);
  showToolWidthRef.current = displayOptions.showToolWidthFill;
  const showCompPathRef = useRef(displayOptions.showCompensatedPath);
  showCompPathRef.current = displayOptions.showCompensatedPath;
  const colorByToolRef = useRef(displayOptions.colorByTool);
  colorByToolRef.current = displayOptions.colorByTool;
  const snapToolOutlineRef = useRef(displayOptions.snapToolOutline);
  snapToolOutlineRef.current = displayOptions.snapToolOutline;
  const navModeRef = useRef<NavMode>(navMode);
  navModeRef.current = navMode;
  const bboxRef = useRef(boundingBox);
  bboxRef.current = boundingBox;
  const compSegsRef = useRef(compensatedSegments);
  compSegsRef.current = compensatedSegments;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const speedRef = useRef(playbackSpeed);
  speedRef.current = playbackSpeed;
  const skipAtcRef = useRef(skipToolChangeTime);
  skipAtcRef.current = skipToolChangeTime;
  const breakpointsRef = useRef(breakpoints);
  breakpointsRef.current = breakpoints;
  const autoBreakRef = useRef(autoBreak);
  autoBreakRef.current = autoBreak;
  const diagnosticsRef = useRef(diagnostics);
  diagnosticsRef.current = diagnostics;
  const callbacksRef = useRef({ onSelectSegmentIndex, onStopPlay, onBreakHit });
  callbacksRef.current = { onSelectSegmentIndex, onStopPlay, onBreakHit };

  const simRef = useRef({ segIdx: 0, simTimeSec: 0, lastReportedIdx: -1 });

  // フィルタ適用済みセグメント
  const visibleCompSegments = useMemo(() => {
    const hiddenT = new Set(displayOptions.hiddenTools);
    const hiddenH = new Set(displayOptions.hiddenHNumbers);
    const hiddenD = new Set(displayOptions.hiddenDNumbers);
    const hiddenP = new Set(displayOptions.hiddenPrograms);
    return compensatedSegments.filter((s) => {
      if (hiddenT.has(s.toolNumber)) return false;
      if (s.hNumber > 0 && hiddenH.has(s.hNumber)) return false;
      if (s.dNumber > 0 && hiddenD.has(s.dNumber)) return false;
      if (hiddenP.has(s.programNumber)) return false;
      if (
        !displayOptions.showRapid &&
        (s.motionType === "rapid" || s.motionType === "canned_rapid")
      ) {
        return false;
      }
      if (!segmentMatchesZSlice(s, displayOptions)) return false;
      return s.points.length >= 2;
    });
  }, [compensatedSegments, displayOptions]);

  const visibleProgramSegments = useMemo(() => {
    const hiddenT = new Set(displayOptions.hiddenTools);
    const hiddenH = new Set(displayOptions.hiddenHNumbers);
    const hiddenD = new Set(displayOptions.hiddenDNumbers);
    const hiddenP = new Set(displayOptions.hiddenPrograms);
    return programSegments.filter((s) => {
      if (hiddenT.has(s.toolNumber)) return false;
      if (s.hNumber > 0 && hiddenH.has(s.hNumber)) return false;
      if (s.dNumber > 0 && hiddenD.has(s.dNumber)) return false;
      if (hiddenP.has(s.programNumber)) return false;
      if (s.compMode === "Off") return false;
      if (!segmentMatchesZSlice(s, displayOptions)) return false;
      return s.points.length >= 2;
    });
  }, [programSegments, displayOptions]);

  const snapPoints = useMemo(() => extractSnapPoints(visibleCompSegments), [visibleCompSegments]);
  const visibleCompIdSet = useMemo(
    () => new Set(visibleCompSegments.map((s) => s.id)),
    [visibleCompSegments],
  );
  const visibleCompIdSetRef = useRef<ReadonlySet<number>>(visibleCompIdSet);
  visibleCompIdSetRef.current = visibleCompIdSet;
  const pickableRef = useRef<PathSegment[]>([]);
  pickableRef.current = visibleCompSegments;
  const snapPointsRef = useRef<SnapPoint[]>([]);
  snapPointsRef.current = snapPoints;

  /** シークバーの進捗バーとプレイヘッドを GPU transform で直接更新 */
  const applySeekBarDom = (ratio: number, showFill: boolean) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    const fillEl = seekFillRef.current;
    if (fillEl) {
      fillEl.style.transform = `scaleX(${clamped.toFixed(5)})`;
      fillEl.style.opacity = showFill ? "1" : "0";
    }
    const knobEl = seekKnobTrackRef.current;
    if (knobEl) {
      knobEl.style.transform = `translate3d(${(clamped * 100).toFixed(4)}%, 0, 0)`;
    }
  };

  /** O(1) GPU setDrawRange + 3D工具座標更新（step=0 は加工終了後の全軌道表示、1..N は各ブロック） */
  const applyVisualFrame = (step: number, progress: number, displayTimeSec: number) => {
    const segs = compSegsRef.current;
    const handles = pathHandlesRef.current;
    const toolGroup = toolGroupRef.current;
    const tipLine = activeTipLineRef.current;
    const activeTwLine = activeToolWidthLineRef.current;
    const sa = seekAnimRef.current;

    if (segs.length === 0) {
      sa.hasData = false;
      sa.isOverview = true;
      sa.initialized = false;
      sa.targetRatio = 0;
      sa.currentRatio = 0;
      sa.lastAppliedRatio = -1;
      sa.lastAppliedVisible = false;
      applySeekBarDom(0, false);
      if (liveTimeTextRef.current) liveTimeTextRef.current.textContent = formatDuration(0);
      if (toolGroup) toolGroup.visible = false;
      if (tipLine) tipLine.visible = false;
      if (activeTwLine) activeTwLine.visible = false;
      return;
    }

    // step === 0: 加工終了後（全軌道表示・工具非表示で全体見やすく）
    if (step <= 0) {
      sa.hasData = true;
      sa.isOverview = true;
      sa.targetRatio = 1;
      if (!sa.initialized) {
        sa.currentRatio = 1;
        sa.initialized = true;
        sa.lastAppliedRatio = 1;
        sa.lastAppliedVisible = false;
        applySeekBarDom(1, false);
      }
      const lastIdx = segs.length - 1;
      const lastSeg = segs[lastIdx];
      if (liveTimeTextRef.current) {
        liveTimeTextRef.current.textContent = formatDuration(lastSeg.cumulativeTimeSec);
      }
      if (handles) {
        handles.cutActiveLine?.geometry.setDrawRange(0, handles.cutVertsAfter[lastIdx]);
        handles.rapidActiveLine?.geometry.setDrawRange(0, handles.rapidVertsAfter[lastIdx]);
        handles.toolWidthActiveLine?.geometry.setDrawRange(0, handles.toolWidthVertsAfter[lastIdx]);
        if (handles.cutDimLine) handles.cutDimLine.visible = false;
        if (handles.rapidDimLine) handles.rapidDimLine.visible = false;
        if (handles.toolWidthDimLine) handles.toolWidthDimLine.visible = false;
      }
      if (tipLine) tipLine.visible = false;
      if (activeTwLine) activeTwLine.visible = false;
      if (toolGroup) toolGroup.visible = false;
      sawYawRef.current.initialized = false;
      sawYawRef.current.active = false;

      const lastIsRapid =
        lastSeg.motionType === "rapid" || lastSeg.motionType === "canned_rapid";
      if (droXRef.current) droXRef.current.textContent = lastSeg.end.x.toFixed(3);
      if (droYRef.current) droYRef.current.textContent = lastSeg.end.y.toFixed(3);
      if (droZRef.current) droZRef.current.textContent = lastSeg.end.z.toFixed(3);
      if (droCRowRef.current) {
        const showC = Boolean(lastSeg.modalState.hasCAxisCmd || lastSeg.modalState.toolShape === "saw");
        droCRowRef.current.style.display = showC ? "" : "none";
        if (showC && droCRef.current) {
          droCRef.current.textContent = `${(lastSeg.modalState.cAngleDeg ?? 0).toFixed(1)}°`;
          droCRef.current.style.color = "";
        }
      }
      if (droFeedRef.current) {
        droFeedRef.current.textContent = `F${lastSeg.feedRate.toFixed(0)}`;
        droFeedRef.current.style.color = lastIsRapid ? "#38bdf8" : "";
      }
      if (droSpindleRef.current) {
        droSpindleRef.current.textContent = `S${lastSeg.spindleSpeed.toFixed(0)}`;
      }
      if (droToolRef.current) {
        droToolRef.current.textContent = `T${String(lastSeg.toolNumber).padStart(2, "0")}`;
      }
      if (droMotionRef.current) {
        droMotionRef.current.textContent = "完了";
      }
      return;
    }

    const continuousRatio = Math.max(0, Math.min(1, (step - 1 + progress) / segs.length));
    const wasOverview = sa.isOverview;
    sa.hasData = true;
    sa.isOverview = false;
    sa.targetRatio = continuousRatio;
    // 初回描画時や全景から再生開始した瞬間は逆走させず即座に開始位置へ合わせる
    if (!sa.initialized || (wasOverview && isPlayingRef.current)) {
      sa.currentRatio = continuousRatio;
      sa.initialized = true;
      sa.lastAppliedRatio = continuousRatio;
      sa.lastAppliedVisible = true;
      applySeekBarDom(continuousRatio, true);
    }

    if (liveTimeTextRef.current) {
      liveTimeTextRef.current.textContent = formatDuration(displayTimeSec);
    }

    const clampedIdx = Math.max(0, Math.min(segs.length - 1, step - 1));
    const seg = segs[clampedIdx];
    const isComplete = clampedIdx === segs.length - 1 && progress >= 0.999;

    if (handles) {
      const cutCount = isComplete
        ? handles.cutVertsAfter[clampedIdx]
        : handles.cutVertsBefore[clampedIdx];
      const rapidCount = isComplete
        ? handles.rapidVertsAfter[clampedIdx]
        : handles.rapidVertsBefore[clampedIdx];
      const toolWidthCount =
        isComplete || progress >= 0.999
          ? handles.toolWidthVertsAfter[clampedIdx]
          : handles.toolWidthVertsBefore[clampedIdx];

      handles.cutActiveLine?.geometry.setDrawRange(0, cutCount);
      handles.rapidActiveLine?.geometry.setDrawRange(0, rapidCount);
      handles.toolWidthActiveLine?.geometry.setDrawRange(0, toolWidthCount);

      const showDim = !traceClipRef.current && !isComplete;
      if (handles.cutDimLine) handles.cutDimLine.visible = showDim;
      if (handles.rapidDimLine) handles.rapidDimLine.visible = showDim;
      if (handles.toolWidthDimLine) handles.toolWidthDimLine.visible = showDim;
    }

    const { pos, partial } = samplePolylineAt(seg.points, progress);

    const isSegVisible = visibleCompIdSetRef.current.has(seg.id);
    const isRapidSeg = seg.motionType === "rapid" || seg.motionType === "canned_rapid";

    // 実機CNC風 DRO を 60fps リアルタイム更新（G00早送り時は実効早送り速度をシアン色で強調）
    if (droXRef.current) droXRef.current.textContent = pos.x.toFixed(3);
    if (droYRef.current) droYRef.current.textContent = pos.y.toFixed(3);
    if (droZRef.current) droZRef.current.textContent = pos.z.toFixed(3);
    if (droFeedRef.current) {
      droFeedRef.current.textContent = `F${seg.feedRate.toFixed(0)}`;
      droFeedRef.current.style.color = isRapidSeg ? "#38bdf8" : "";
    }
    if (droSpindleRef.current) {
      droSpindleRef.current.textContent = `S${seg.spindleSpeed.toFixed(0)}`;
    }
    if (droToolRef.current) {
      droToolRef.current.textContent = `T${String(seg.toolNumber).padStart(2, "0")}`;
    }
    if (droMotionRef.current) {
      droMotionRef.current.textContent =
        seg.modalState.compMode !== "Off"
          ? `${seg.modalState.motionCode} ${seg.modalState.compMode === "Left" ? "G41" : "G42"}`
          : seg.modalState.motionCode;
    }

    if (tipLine) {
      if (partial.length >= 2 && isSegVisible && showCompPathRef.current) {
        tipLine.geometry.setFromPoints(partial);
        const mat = tipLine.material as THREE.LineBasicMaterial;
        if (isPlayingRef.current) {
          // 再生中はブロック本来の色でシームレスにリアルタイム伸長（終了時の色パチつきを防止）
          const nativeCol = colorByToolRef.current
            ? new THREE.Color(getToolColor(seg.toolNumber))
            : getMotionColor(seg.motionType);
          mat.color.copy(nativeCol);
          mat.opacity = isRapidSeg ? 0.65 : 1.0;
          mat.depthTest = true;
          tipLine.renderOrder = 3;
        } else {
          // 一時停止・ステップ確認時は選択中ブロックをソフトイエローで明瞭ハイライト
          mat.color.setHex(HOVER_COLORS.activeSelectedBlockNum);
          mat.opacity = 1.0;
          mat.depthTest = false;
          tipLine.renderOrder = 10;
        }
        tipLine.visible = true;
      } else {
        tipLine.visible = false;
      }
    }

    if (activeTwLine) {
      // 再生中かつブロック途中のとき、現在進行中1ブロック分の工具径輪郭をリアルタイム伸長
      if (
        showToolWidthRef.current &&
        isSegVisible &&
        progress > 0.001 &&
        progress < 0.999 &&
        partial.length >= 2
      ) {
        const partialPos = buildPartialToolWidthPositions(seg, partial);
        if (partialPos && partialPos.length > 0) {
          activeTwLine.geometry.setAttribute(
            "position",
            new THREE.BufferAttribute(partialPos, 3),
          );
          activeTwLine.geometry.setDrawRange(0, partialPos.length / 3);
          activeTwLine.geometry.computeBoundingSphere();
          const twMat = activeTwLine.material as THREE.LineBasicMaterial;
          twMat.color.copy(getToolOutlineColor(seg.toolNumber, colorByToolRef.current));
          twMat.opacity = getToolOutlineOpacity(colorByToolRef.current);
          activeTwLine.visible = true;
        } else {
          activeTwLine.visible = false;
        }
      } else {
        activeTwLine.visible = false;
      }
    }

    if (toolGroup) {
      const showTool = showToolModelRef.current || tomboModeRef.current;
      toolGroup.visible = showTool;
      if (showTool) {
        const dia = seg.modalState.toolDiameter > 0 ? seg.modalState.toolDiameter : 6.0;
        const shape: ToolShape = seg.modalState.toolShape || "endmill";
        const sawOffset = shape === "saw" ? (seg.modalState.toolCenterOffset ?? 0) : 0;
        const key = tomboModeRef.current
          ? `tombo:${dia.toFixed(3)}`
          : `${dia.toFixed(3)}:${shape}:${sawOffset.toFixed(3)}`;
        if (toolBuiltKeyRef.current !== key) {
          if (tomboModeRef.current) {
            rebuildTomboToolMesh(toolGroup, dia);
          } else {
            rebuildToolMeshes(toolGroup, dia, shape, sawOffset);
          }
          toolBuiltKeyRef.current = key;
        }
        // トンボ降臨モード時は進行方向の水平角度を更新
        if (tomboModeRef.current) {
          sawYawRef.current.active = false;
          toolGroup.rotation.z = 0;
          if (partial.length >= 2) {
            const pA = partial[partial.length - 2];
            const pB = partial[partial.length - 1];
            const dx = pB.x - pA.x;
            const dy = pB.y - pA.y;
            if (Math.hypot(dx, dy) > 1e-3) {
              tomboHeadingRef.current = Math.atan2(dy, dx);
            }
          } else {
            const dx = seg.end.x - seg.start.x;
            const dy = seg.end.y - seg.start.y;
            if (Math.hypot(dx, dy) > 1e-3) {
              tomboHeadingRef.current = Math.atan2(dy, dx);
            }
          }
        } else if (shape === "saw") {
          // C-SAW (丸ノコ)：Gコードに C 軸指令（C0./C90./G28C0. 等）がある場合は実角度を忠実に再現
          // C 軸指令が存在しないプログラムでは従来の切削方向自動追従へフォールバック
          const normalizeSawYaw = (dx: number, dy: number): number => {
            let a = Math.atan2(dy, dx);
            while (a < -Math.PI * 0.25) a += Math.PI;
            while (a >= Math.PI * 0.75) a -= Math.PI;
            return a;
          };
          const isCutMotion = (m: PathSegment["motionType"]) =>
            m === "linear" || m === "arc_cw" || m === "arc_ccw";

          let resolvedYaw: number | null = null;
          let isAngleMismatch = false;

          if (seg.modalState.hasCAxisCmd) {
            const cmdDeg = seg.modalState.cAngleDeg ?? 0;
            resolvedYaw = (cmdDeg * Math.PI) / 180;
            // 実角度指令と XY 切削方向のズレ（横当て・こじり）をリアルタイム検知して警告色に
            if (seg.motionType === "linear") {
              const dx = seg.end.x - seg.start.x;
              const dy = seg.end.y - seg.start.y;
              if (Math.hypot(dx, dy) > 1.0) {
                const moveDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                const rem = (((moveDeg - cmdDeg) % 180) + 180) % 180;
                const errDeg = Math.min(rem, 180 - rem);
                if (errDeg > 5.0) {
                  isAngleMismatch = true;
                }
              }
            } else if (seg.motionType === "arc_cw" || seg.motionType === "arc_ccw") {
              isAngleMismatch = true;
            }
          } else {
            if (isCutMotion(seg.motionType)) {
              if (partial.length >= 2) {
                const pA = partial[partial.length - 2];
                const pB = partial[partial.length - 1];
                const dx = pB.x - pA.x;
                const dy = pB.y - pA.y;
                if (Math.hypot(dx, dy) > 1e-3) {
                  resolvedYaw = normalizeSawYaw(dx, dy);
                }
              }
              if (resolvedYaw === null) {
                const dx = seg.end.x - seg.start.x;
                const dy = seg.end.y - seg.start.y;
                if (Math.hypot(dx, dy) > 0.05) {
                  resolvedYaw = normalizeSawYaw(dx, dy);
                }
              }
            }
            // プランジ（Z切込）や早送りアプローチ中は次の同工具水平切削方向を先読みして向きを揃える
            if (resolvedYaw === null) {
              for (let look = clampedIdx + 1; look < Math.min(segs.length, clampedIdx + 10); look++) {
                const nextSeg = segs[look];
                if (nextSeg.toolNumber !== seg.toolNumber) break;
                if (!isCutMotion(nextSeg.motionType)) continue;
                const dx = nextSeg.end.x - nextSeg.start.x;
                const dy = nextSeg.end.y - nextSeg.start.y;
                if (Math.hypot(dx, dy) > 0.05) {
                  resolvedYaw = normalizeSawYaw(dx, dy);
                  break;
                }
              }
            }
          }

          // 横当て・こじり検知時はブレード＆底面スリットマーカーを警告赤色へ点灯
          const bladeMesh = toolGroup.getObjectByName("saw_blade_body") as THREE.Mesh | undefined;
          if (bladeMesh) {
            const mat = bladeMesh.material as THREE.MeshStandardMaterial;
            const normalHex = (bladeMesh.userData.normalColor as number | undefined) ?? 0x38bdf8;
            mat.color.setHex(isAngleMismatch ? 0xef4444 : normalHex);
          }
          const footMarker = toolGroup.getObjectByName("saw_foot_marker") as THREE.Mesh | undefined;
          if (footMarker) {
            const mat = footMarker.material as THREE.MeshBasicMaterial;
            const normalHex =
              (footMarker.userData.normalColor as number | undefined) ??
              HOVER_COLORS.activeSelectedBlockNum;
            mat.color.setHex(isAngleMismatch ? 0xef4444 : normalHex);
          }

          const sy = sawYawRef.current;
          sy.active = true;
          if (resolvedYaw !== null) {
            sy.target = resolvedYaw;
            if (!sy.initialized || !isPlayingRef.current) {
              sy.current = resolvedYaw;
              sy.initialized = true;
            }
          } else if (!sy.initialized) {
            sy.current = 0;
            sy.target = 0;
            sy.initialized = true;
          }
          toolGroup.rotation.z = sy.current;

          if (droCRowRef.current && droCRef.current) {
            droCRowRef.current.style.display = "";
            const dispDeg = seg.modalState.hasCAxisCmd
              ? (seg.modalState.cAngleDeg ?? 0)
              : (sy.target * 180) / Math.PI;
            droCRef.current.textContent = isAngleMismatch
              ? `${dispDeg.toFixed(1)}° ⚠`
              : `${dispDeg.toFixed(1)}°`;
            droCRef.current.style.color = isAngleMismatch ? "#f87171" : "";
          }
        } else {
          sawYawRef.current.active = false;
          sawYawRef.current.initialized = false;
          toolGroup.rotation.z = 0;
          if (droCRowRef.current) {
            const showC = Boolean(seg.modalState.hasCAxisCmd);
            droCRowRef.current.style.display = showC ? "" : "none";
            if (showC && droCRef.current) {
              droCRef.current.textContent = `${(seg.modalState.cAngleDeg ?? 0).toFixed(1)}°`;
              droCRef.current.style.color = "";
            }
          }
        }
        toolGroup.position.set(pos.x, pos.y, pos.z);
      }
    }
  };

  useEffect(() => {
    const segs = compensatedSegments;
    if (segs.length === 0) {
      applyVisualFrame(0, 1.0, 0);
      return;
    }
    const step = Math.max(0, Math.min(segs.length, activeSegmentIndex));
    if (isPlayingRef.current && simRef.current.lastReportedIdx === step) return;

    if (step === 0) {
      simRef.current.segIdx = 0;
      simRef.current.lastReportedIdx = 0;
      simRef.current.simTimeSec = 0;
      applyVisualFrame(0, 1.0, segs[segs.length - 1].cumulativeTimeSec);
      return;
    }

    const idx = step - 1;
    const seg = segs[idx];
    simRef.current.segIdx = idx;
    simRef.current.lastReportedIdx = step;
    simRef.current.simTimeSec = seg.cumulativeTimeSec;
    applyVisualFrame(step, 1.0, seg.cumulativeTimeSec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSegmentIndex, compensatedSegments]);

  useEffect(() => {
    if (!isPlaying) return;
    const segs = compensatedSegments;
    if (segs.length === 0) return;
    // step=0 または終端から再生するときは 1ブロック目 (idx=0, 時刻0) から開始
    const step =
      activeSegmentIndex <= 0 || activeSegmentIndex >= segs.length ? 1 : activeSegmentIndex;
    const idx = step - 1;
    simRef.current.segIdx = idx;
    simRef.current.lastReportedIdx = step;
    simRef.current.simTimeSec = idx === 0 ? 0 : segs[idx - 1].cumulativeTimeSec;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  /** ペインの現在ピクセルサイズを取得（非表示ペインでも想定アスペクトを返す） */
  const getPaneDimensions = (paneId: ViewPaneId): { w: number; h: number } => {
    const container = containerRef.current;
    const totalW = Math.max(1, container?.clientWidth ?? 800);
    const totalH = Math.max(1, container?.clientHeight ?? 600);
    const rects = computeLayoutPaneRects(viewLayoutRef.current, totalW, totalH);
    const found = rects.find((r) => r.id === paneId);
    if (found) return { w: found.w, h: found.h };
    if (paneId === "main") return { w: totalW, h: Math.max(1, Math.floor(totalH * 0.66)) };
    return { w: Math.max(1, Math.floor(totalW * 0.5)), h: Math.max(1, Math.floor(totalH * 0.34)) };
  };

  /** 平行投影中のペインで自由回転が始まった際、見かけスケールを保ったまま透視投影へシームレス切替 */
  const switchPaneToPerspective = (paneId: ViewPaneId) => {
    const systems = paneSystemsRef.current;
    if (!systems) return;
    const sys = systems[paneId];
    if (!sys.isOrtho) return;

    const { orthoCamera, perspCamera, controls } = sys;
    const { w, h } = getPaneDimensions(paneId);
    const aspect = w / Math.max(1, h);
    const dir = orthoCamera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-6) {
      dir.copy(getPresetDirection("iso"));
    } else {
      dir.normalize();
    }

    const curHalfH = Math.max(0.5, orthoCamera.top / Math.max(1e-5, orthoCamera.zoom));
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5));
    const dist = Math.max(1, curHalfH / Math.max(1e-4, tanHalfFov));

    suppressAutoPerspRef.current = true;
    try {
      perspCamera.position.copy(controls.target).addScaledVector(dir, dist);
      perspCamera.near = Math.max(0.1, dist * 0.001);
      perspCamera.far = Math.max(10000, dist * 25);
      perspCamera.aspect = aspect;
      perspCamera.updateProjectionMatrix();
      sys.isOrtho = false;
      controls.object = perspCamera;
      controls.update();
    } finally {
      suppressAutoPerspRef.current = false;
    }

    savedCamerasRef.current[paneId] = {
      angle: "custom",
      dir: [dir.x, dir.y, dir.z],
    };
    setPaneAngles((prev) => (prev[paneId] === "custom" ? prev : { ...prev, [paneId]: "custom" }));
  };

  /** 指定ペインを指定方向ベクトルでワーク全体へフィット（直交6面は平行投影・3D視点は透視投影） */
  const applyPaneDirectionFit = (
    paneId: ViewPaneId,
    dirVec: THREE.Vector3,
    angleLabel: PaneViewAngle,
    persist: boolean,
  ) => {
    const systems = paneSystemsRef.current;
    if (!systems) return;
    const sys = systems[paneId];
    const { perspCamera, orthoCamera, controls } = sys;
    const { w, h } = getPaneDimensions(paneId);
    const aspect = w / Math.max(1, h);
    const useOrtho = isOrthographicAngle(angleLabel);

    const dir = dirVec.clone();
    if (dir.lengthSq() < 1e-6) {
      dir.copy(getPresetDirection("iso"));
    } else {
      dir.normalize();
    }

    // main ペイン下部にはシークバー (TraceBar) がオーバーレイ表示されるため、
    // 見えない下部領域として除外し、可視領域の中央へ正確にセンタリングする
    const isMainPane = paneId === "main";
    const traceBarH = isMainPane ? (traceBarRef.current?.offsetHeight ?? 74) : 0;
    const bottomInset = isMainPane ? Math.min(h * 0.42, traceBarH + 16) : 0;
    const topInset = isMainPane ? Math.min(h * 0.1, 18) : 0;
    const effectiveH = Math.max(80, h - bottomInset - topInset);
    const shiftPx = (bottomInset - topInset) * 0.5;

    // カメラの画面上方向ベクトル (camUp) を算出（全アングルで共通）
    const worldUp = new THREE.Vector3(0, 0, 1);
    const rightVec = new THREE.Vector3().crossVectors(worldUp, dir);
    if (rightVec.lengthSq() < 1e-10) {
      rightVec.set(1, 0, 0);
    } else {
      rightVec.normalize();
    }
    const camUpVec = new THREE.Vector3().crossVectors(dir, rightVec).normalize();

    suppressAutoPerspRef.current = true;
    try {
      if (useOrtho) {
        const margin = isMainPane ? 1.16 : 1.14;
        const { center, halfHeight: effHalfHeight, camDist } = computeOrthoFitMetrics(
          bboxRef.current,
          dir,
          w,
          effectiveH,
          margin,
        );
        // 有効可視高さ effectiveH にフィットする表示半高さをペイン全高 h 基準へ換算
        const fullHalfHeight = effHalfHeight * (h / effectiveH);
        const worldShift = shiftPx * ((2 * fullHalfHeight) / Math.max(1, h));
        const shiftedTarget = center.clone().addScaledVector(camUpVec, -worldShift);

        controls.target.copy(shiftedTarget);
        orthoCamera.position.copy(shiftedTarget).addScaledVector(dir, camDist);
        orthoCamera.top = fullHalfHeight;
        orthoCamera.bottom = -fullHalfHeight;
        orthoCamera.left = -fullHalfHeight * aspect;
        orthoCamera.right = fullHalfHeight * aspect;
        orthoCamera.zoom = 1;
        orthoCamera.near = 0.1;
        orthoCamera.far = Math.max(25000, camDist * 4);
        orthoCamera.updateProjectionMatrix();
        sys.isOrtho = true;
        controls.object = orthoCamera;
        controls.update();
      } else {
        const margin = isMainPane ? 1.22 : 1.18;
        const { center, dist } = computeFitCameraMetrics(
          bboxRef.current,
          perspCamera.fov,
          w,
          h,
          margin,
          effectiveH,
        );
        const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5));
        const worldShift = shiftPx * ((2 * dist * tanHalfFov) / Math.max(1, h));
        const shiftedTarget = center.clone().addScaledVector(camUpVec, -worldShift);

        controls.target.copy(shiftedTarget);
        perspCamera.position.copy(shiftedTarget).addScaledVector(dir, dist);
        perspCamera.near = Math.max(0.1, dist * 0.001);
        perspCamera.far = Math.max(10000, dist * 25);
        perspCamera.aspect = aspect;
        perspCamera.updateProjectionMatrix();
        sys.isOrtho = false;
        controls.object = perspCamera;
        controls.update();
      }
    } finally {
      suppressAutoPerspRef.current = false;
    }

    savedCamerasRef.current[paneId] = {
      angle: angleLabel,
      dir: [dir.x, dir.y, dir.z],
    };
    setPaneAngles((prev) => (prev[paneId] === angleLabel ? prev : { ...prev, [paneId]: angleLabel }));
    if (persist) {
      savePaneCamerasToStorage(savedCamerasRef.current);
    }
  };

  /** ペイン個別に角度プリセットまたは全体フィットを適用 */
  const applyPaneAngle = (paneId: ViewPaneId, action: Exclude<PaneViewAngle, "custom"> | "fit") => {
    const systems = paneSystemsRef.current;
    if (!systems) return;
    if (action === "fit") {
      const sys = systems[paneId];
      const cam = getActivePaneCamera(sys);
      const prevDir = cam.position.clone().sub(sys.controls.target);
      const saved = savedCamerasRef.current[paneId];
      const useDir =
        prevDir.lengthSq() > 1e-6
          ? prevDir.normalize()
          : new THREE.Vector3(saved.dir[0], saved.dir[1], saved.dir[2]);
      applyPaneDirectionFit(paneId, useDir, saved.angle, true);
      return;
    }
    applyPaneDirectionFit(paneId, getPresetDirection(action), action, true);
  };

  /** 全ペインの角度・位置を設定済みのデフォルト視点へリセット */
  const resetAllViewsToDefault = () => {
    const prefs = appPrefsRef.current;
    const defaults = defaultSavedPaneCameras({
      main: prefs.defaultMainView,
      sub1: prefs.defaultSub1View,
      sub2: prefs.defaultSub2View,
      sub3: prefs.defaultSub3View,
    });
    for (const paneId of ALL_PANE_IDS) {
      const def = defaults[paneId];
      const dir = new THREE.Vector3(def.dir[0], def.dir[1], def.dir[2]);
      applyPaneDirectionFit(paneId, dir, def.angle, false);
    }
    savePaneCamerasToStorage(savedCamerasRef.current);
  };

  /** ツールバー・ショートカットからの視点コマンドを現在アクティブなペインへ適用 */
  const applyCameraPreset = (preset: CameraPreset | "fit" | "fitAll" | "resetAll") => {
    if (preset === "resetAll") {
      resetAllViewsToDefault();
      return;
    }
    if (preset === "fitAll") {
      // 全4ペインをそれぞれ記憶済みの角度（グリグリ自由角度含む）のまま全体フィット
      for (const paneId of ALL_PANE_IDS) {
        const saved = savedCamerasRef.current[paneId];
        const dir = new THREE.Vector3(saved.dir[0], saved.dir[1], saved.dir[2]);
        applyPaneDirectionFit(paneId, dir, saved.angle, false);
      }
      return;
    }
    const layout = viewLayoutRef.current;
    const visibleIds: ViewPaneId[] =
      layout === "single"
        ? ["main"]
        : layout === "triple"
          ? ["sub1", "sub2", "main"]
          : ["sub1", "sub2", "sub3", "main"];
    const targetPane = visibleIds.includes(activePaneRef.current) ? activePaneRef.current : "main";
    if (preset === "fit") {
      applyPaneAngle(targetPane, "fit");
    } else {
      applyPaneAngle(targetPane, cameraPresetToPaneAngle(preset));
    }
  };

  const applyWindowZoom = (box: ZoomBox) => {
    const container = containerRef.current;
    const systems = paneSystemsRef.current;
    if (!container || !systems) return;

    const rects = computeLayoutPaneRects(
      viewLayoutRef.current,
      container.clientWidth,
      Math.max(1, container.clientHeight),
    );
    const paneRect = rects.find((r) => r.id === box.paneId) ?? rects[0];
    if (!paneRect) return;

    const sys = systems[paneRect.id];
    const camera = getActivePaneCamera(sys);
    const { controls } = sys;
    const bw = Math.abs(box.x1 - box.x0);
    const bh = Math.abs(box.y1 - box.y0);
    if (bw < 12 || bh < 12) return;

    const localCx = (box.x0 + box.x1) * 0.5 - paneRect.x;
    const localCy = (box.y0 + box.y1) * 0.5 - paneRect.y;
    const ndcX = (localCx / Math.max(1, paneRect.w)) * 2 - 1;
    const ndcY = -(localCy / Math.max(1, paneRect.h)) * 2 + 1;

    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const targetPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, controls.target);

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const newTarget = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(targetPlane, newTarget)) return;

    const scale = Math.max(bw / Math.max(1, paneRect.w), bh / Math.max(1, paneRect.h), 0.08);
    if (sys.isOrtho) {
      const offset = sys.orthoCamera.position.clone().sub(controls.target);
      controls.target.copy(newTarget);
      sys.orthoCamera.position.copy(newTarget).add(offset);
      sys.orthoCamera.zoom = Math.min(500, Math.max(0.02, sys.orthoCamera.zoom / scale));
      sys.orthoCamera.updateProjectionMatrix();
      controls.update();
    } else {
      const offset = sys.perspCamera.position.clone().sub(controls.target).multiplyScalar(scale);
      controls.target.copy(newTarget);
      sys.perspCamera.position.copy(newTarget).add(offset);
      controls.update();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.closest(".cm-editor"))
      ) {
        return;
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        setMeasureMode((prev) => {
          if (prev) {
            resetMeasureTransientState();
          } else {
            setZoomBox(null);
          }
          return !prev;
        });
        return;
      }

      if (measureMode && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        const next = !measureCenterOnlyRef.current;
        measureCenterOnlyRef.current = next;
        setMeasureCenterOnly(next);
        // カーソルを動かさなくても即座にスナップ結果を更新
        const lastPtr = lastPointerClientRef.current;
        if (lastPtr) {
          const res = pickMeasureTargetAt(lastPtr.x, lastPtr.y, next || altCenterActiveRef.current);
          setMeasureHoverSeg(res.hoverSeg);
          setSnapHover(res.snap);
        }
        return;
      }

      if (measureMode && e.key === "Alt") {
        if (!altCenterActiveRef.current) {
          altCenterActiveRef.current = true;
          setAltCenterActive(true);
          const lastPtr = lastPointerClientRef.current;
          if (lastPtr) {
            const res = pickMeasureTargetAt(lastPtr.x, lastPtr.y, true);
            setMeasureHoverSeg(res.hoverSeg);
            setSnapHover(res.snap);
          }
        }
        return;
      }

      if (measureMode && e.key === "Backspace") {
        e.preventDefault();
        setMeasurePoints((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
        return;
      }

      if (e.key !== "Escape") return;
      if (measureMode) {
        e.preventDefault();
        if (measurePointsRef.current.length > 0) {
          // 1回目: 選択中の計測点のみ解除（計測モードとシーク位置は維持してすぐ次の計測へ）
          setMeasurePoints([]);
          return;
        }
        // 2回目（計測点未選択時）: 計測モードを終了
        setMeasureMode(false);
        resetMeasureTransientState();
        return;
      }
      if (navModeRef.current === "windowZoom") {
        setZoomBox(null);
        setNavMode("pan");
        return;
      }
      // 3D画面で ESC を押したら状態を 0（加工終了後の全体表示）へ戻す
      callbacksRef.current.onSelectSegmentIndex(0, false);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt" && altCenterActiveRef.current) {
        altCenterActiveRef.current = false;
        setAltCenterActive(false);
        if (measureMode) {
          const lastPtr = lastPointerClientRef.current;
          if (lastPtr) {
            const res = pickMeasureTargetAt(lastPtr.x, lastPtr.y, measureCenterOnlyRef.current);
            setMeasureHoverSeg(res.hoverSeg);
            setSnapHover(res.snap);
          }
        }
      }
    };
    const onWindowBlur = () => {
      if (altCenterActiveRef.current) {
        altCenterActiveRef.current = false;
        setAltCenterActive(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [measureMode]);

  useEffect(() => {
    const systems = paneSystemsRef.current;
    if (!systems) return;
    const leftAction =
      navMode === "windowZoom" ? null : navMode === "orbit" ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    for (const id of ALL_PANE_IDS) {
      systems[id].controls.mouseButtons.LEFT = leftAction;
    }
  }, [navMode]);

  // アプリ設定の 3D 操作パラメータ（慣性・感度・カーソル基準ズーム等）を全4ペインへリアルタイム反映
  useEffect(() => {
    const systems = paneSystemsRef.current;
    if (!systems) return;
    for (const id of ALL_PANE_IDS) {
      const ctrl = systems[id].controls;
      ctrl.enableDamping = appPreferences.enableCameraInertia;
      ctrl.dampingFactor = appPreferences.cameraDamping;
      ctrl.zoomSpeed = appPreferences.zoomSpeed;
      ctrl.rotateSpeed = appPreferences.rotateSpeed;
      ctrl.panSpeed = appPreferences.panSpeed;
      ctrl.zoomToCursor = appPreferences.zoomToCursor;
    }
  }, [
    appPreferences.enableCameraInertia,
    appPreferences.cameraDamping,
    appPreferences.zoomSpeed,
    appPreferences.rotateSpeed,
    appPreferences.panSpeed,
    appPreferences.zoomToCursor,
  ]);

  // 高解像度レンダリング (HiDPI / Retina) 設定をリアルタイム反映
  useEffect(() => {
    const renderer = rendererRef.current;
    const container = containerRef.current;
    if (!renderer || !container) return;
    renderer.setPixelRatio(appPreferences.highDpi ? Math.min(window.devicePixelRatio, 2) : 1);
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
  }, [appPreferences.highDpi]);

  // 1. Three.js 初期化 & 4ペイン独立カメラ・OrbitControls & 60fps シミュレーションループ
  useEffect(() => {
    const container = containerRef.current;
    const mountEl = mountRef.current;
    if (!container || !mountEl) return;

    const scene = new THREE.Scene();

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(
      appPrefsRef.current.highDpi ? Math.min(window.devicePixelRatio, 2) : 1,
    );
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    mountEl.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // 各ペインのホイールスクロール慣性バッファ（rAF で滑らかに減衰適用）
    const wheelInertia: Record<
      ViewPaneId,
      { pendingDeltaY: number; clientX: number; clientY: number }
    > = {
      main: { pendingDeltaY: 0, clientX: 0, clientY: 0 },
      sub1: { pendingDeltaY: 0, clientX: 0, clientY: 0 },
      sub2: { pendingDeltaY: 0, clientX: 0, clientY: 0 },
      sub3: { pendingDeltaY: 0, clientX: 0, clientY: 0 },
    };
    let isDispatchingWheel = false;

    const systems = {} as Record<ViewPaneId, PaneCameraSystem>;
    const cleanups: Array<() => void> = [];

    for (const paneId of ALL_PANE_IDS) {
      const paneEl = paneDivRefs.current[paneId] ?? container;
      const saved = savedCamerasRef.current[paneId];
      const initDir = new THREE.Vector3(saved.dir[0], saved.dir[1], saved.dir[2]).normalize();
      const initAspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
      const initOrtho = isOrthographicAngle(saved.angle);

      const perspCam = new THREE.PerspectiveCamera(PANE_FOV_DEG, initAspect, 0.1, 10000);
      perspCam.up.set(0, 0, 1);
      perspCam.position.set(50 + initDir.x * 260, 40 + initDir.y * 260, initDir.z * 260);

      const initHalfH = 110;
      const orthoCam = new THREE.OrthographicCamera(
        -initHalfH * initAspect,
        initHalfH * initAspect,
        initHalfH,
        -initHalfH,
        0.1,
        25000,
      );
      orthoCam.up.set(0, 0, 1);
      orthoCam.position.set(50 + initDir.x * 2000, 40 + initDir.y * 2000, initDir.z * 2000);

      const initPrefs = appPrefsRef.current;
      const ctrl = new OrbitControls(initOrtho ? orthoCam : perspCam, paneEl);
      ctrl.enableDamping = initPrefs.enableCameraInertia;
      ctrl.dampingFactor = initPrefs.cameraDamping;
      ctrl.screenSpacePanning = true;
      ctrl.zoomToCursor = initPrefs.zoomToCursor;
      ctrl.zoomSpeed = initPrefs.zoomSpeed;
      ctrl.panSpeed = initPrefs.panSpeed;
      ctrl.rotateSpeed = initPrefs.rotateSpeed;
      ctrl.minZoom = 0.02;
      ctrl.maxZoom = 500;
      ctrl.mouseButtons = {
        LEFT:
          navModeRef.current === "windowZoom"
            ? null
            : navModeRef.current === "orbit"
              ? THREE.MOUSE.ROTATE
              : THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      ctrl.target.set(50, 40, 0);
      ctrl.update();

      const sys: PaneCameraSystem = {
        perspCamera: perspCam,
        orthoCamera: orthoCam,
        isOrtho: initOrtho,
        controls: ctrl,
      };
      systems[paneId] = sys;

      // 平行投影の直交面からユーザーが自由回転を始めた瞬間に、自動で透視投影(3D)へ切替
      const onControlChange = () => {
        if (suppressAutoPerspRef.current || !sys.isOrtho) return;
        const curAngle = savedCamerasRef.current[paneId].angle;
        if (curAngle === "custom") return;
        const diff = sys.orthoCamera.position.clone().sub(ctrl.target);
        if (diff.lengthSq() < 1e-6) return;
        diff.normalize();
        const presetDir = getPresetDirection(curAngle);
        if (diff.dot(presetDir) < 0.9994) {
          switchPaneToPerspective(paneId);
        }
      };
      ctrl.addEventListener("change", onControlChange);

      // グリグリ回転・操作終了時に現在のカメラ角度を自動記憶（慣性停止後の最終角度も保存）
      let saveTimer: number | null = null;
      const persistCurrentAngle = () => {
        const activeCam = getActivePaneCamera(sys);
        const diff = activeCam.position.clone().sub(ctrl.target);
        if (diff.lengthSq() < 1e-6) return;
        diff.normalize();

        const prevSaved = savedCamerasRef.current[paneId];
        let nextAngle: PaneViewAngle = prevSaved.angle;
        if (prevSaved.angle !== "custom") {
          const presetDir = getPresetDirection(prevSaved.angle);
          // プリセット方向から約2.5°以上回転されていたら自由視点へ切替
          if (diff.dot(presetDir) < 0.999) {
            nextAngle = "custom";
            if (sys.isOrtho) {
              switchPaneToPerspective(paneId);
            }
          }
        }
        savedCamerasRef.current[paneId] = {
          angle: nextAngle,
          dir: [diff.x, diff.y, diff.z],
        };
        savePaneCamerasToStorage(savedCamerasRef.current);
        setPaneAngles((prev) =>
          prev[paneId] === nextAngle ? prev : { ...prev, [paneId]: nextAngle },
        );
      };
      const onControlEnd = () => {
        persistCurrentAngle();
        if (saveTimer !== null) window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          saveTimer = null;
          persistCurrentAngle();
        }, 320);
      };
      ctrl.addEventListener("end", onControlEnd);

      const onPaneMouseDownCapture = (ev: MouseEvent) => {
        activePaneRef.current = paneId;
        if (ev.button === 1) {
          ev.preventDefault();
          const now = performance.now();
          if (now - lastMiddleClickRef.current[paneId] < 340) {
            lastMiddleClickRef.current[paneId] = 0;
            applyPaneAngle(paneId, "fit");
          } else {
            lastMiddleClickRef.current[paneId] = now;
          }
        }
      };
      const onPaneWheelCapture = (ev: WheelEvent) => {
        if (isDispatchingWheel) return;
        const p = appPrefsRef.current;
        // deltaMode 正規化（行・ページ単位ホイールでも一貫したズーム量へ）
        let dy = ev.deltaY;
        if (ev.deltaMode === 1) dy *= 32;
        else if (ev.deltaMode === 2) dy *= 120;
        if (Math.abs(dy) < 1e-4) return;

        const signedDy = p.invertZoom ? -dy : dy;

        if (!p.enableZoomInertia) {
          if (!p.invertZoom) return;
          ev.preventDefault();
          ev.stopImmediatePropagation();
          isDispatchingWheel = true;
          try {
            paneEl.dispatchEvent(
              new WheelEvent("wheel", {
                deltaY: signedDy,
                deltaMode: 0,
                clientX: ev.clientX,
                clientY: ev.clientY,
                ctrlKey: ev.ctrlKey,
                shiftKey: ev.shiftKey,
                altKey: ev.altKey,
                metaKey: ev.metaKey,
                bubbles: false,
                cancelable: true,
              }),
            );
          } finally {
            isDispatchingWheel = false;
          }
          return;
        }

        // スクロール慣性ON：入力デルタを蓄積して 60fps/120fps で滑らかに減衰ズーム
        ev.preventDefault();
        ev.stopImmediatePropagation();
        const st = wheelInertia[paneId];
        st.pendingDeltaY = Math.max(-1800, Math.min(1800, st.pendingDeltaY + signedDy));
        st.clientX = ev.clientX;
        st.clientY = ev.clientY;
      };
      const onContextMenu = (ev: MouseEvent) => ev.preventDefault();
      paneEl.addEventListener("mousedown", onPaneMouseDownCapture, { capture: true });
      paneEl.addEventListener("wheel", onPaneWheelCapture, { capture: true, passive: false });
      paneEl.addEventListener("contextmenu", onContextMenu);

      cleanups.push(() => {
        if (saveTimer !== null) window.clearTimeout(saveTimer);
        ctrl.removeEventListener("change", onControlChange);
        ctrl.removeEventListener("end", onControlEnd);
        paneEl.removeEventListener("mousedown", onPaneMouseDownCapture, { capture: true });
        paneEl.removeEventListener("wheel", onPaneWheelCapture, { capture: true });
        paneEl.removeEventListener("contextmenu", onContextMenu);
        ctrl.dispose();
      });
    }
    paneSystemsRef.current = systems;

    const ambient = new THREE.AmbientLight(0xffffff, 0.78);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight.position.set(120, -100, 200);
    scene.add(ambient, dirLight);

    const helperGroup = new THREE.Group();
    const stockGroup = new THREE.Group();
    const pathGroup = new THREE.Group();
    const hoverGroup = new THREE.Group();
    const toolGroup = new THREE.Group();
    const measureGroup = new THREE.Group();

    const tipGeo = new THREE.BufferGeometry();
    const tipMat = new THREE.LineBasicMaterial({
      color: HOVER_COLORS.activeSelectedBlockNum,
      transparent: true,
      opacity: 1.0,
      depthTest: false,
    });
    const tipLine = new THREE.Line(tipGeo, tipMat);
    tipLine.renderOrder = 10;
    tipLine.visible = false;

    const activeTwGeo = new THREE.BufferGeometry();
    const activeTwMat = new THREE.LineBasicMaterial({
      color: TOOL_OUTLINE_COLORS.defaultNum,
      transparent: true,
      opacity: TOOL_OUTLINE_COLORS.defaultOpacity,
    });
    const activeTwLine = new THREE.LineSegments(activeTwGeo, activeTwMat);
    activeTwLine.renderOrder = 1;
    activeTwLine.visible = false;

    scene.add(
      helperGroup,
      stockGroup,
      pathGroup,
      activeTwLine,
      tipLine,
      hoverGroup,
      toolGroup,
      measureGroup,
    );

    helperGroupRef.current = helperGroup;
    stockGroupRef.current = stockGroup;
    pathGroupRef.current = pathGroup;
    activeTipLineRef.current = tipLine;
    activeToolWidthLineRef.current = activeTwLine;
    hoverGroupRef.current = hoverGroup;
    toolGroupRef.current = toolGroup;
    measureGroupRef.current = measureGroup;

    const checkBreak = (prevSeg: PathSegment | undefined, nextSeg: PathSegment): string | null => {
      if (
        breakpointsRef.current.includes(nextSeg.lineNumber) &&
        prevSeg?.lineNumber !== nextSeg.lineNumber
      ) {
        return `行 ${nextSeg.lineNumber} (手動ブレイクポイント)`;
      }
      const ab = autoBreakRef.current;
      if (
        ab.onErrorLine &&
        prevSeg?.lineNumber !== nextSeg.lineNumber &&
        diagnosticsRef.current.some(
          (d) => d.severity === "error" && d.lineNumber === nextSeg.lineNumber,
        )
      ) {
        return `行 ${nextSeg.lineNumber} (診断エラー検出行)`;
      }
      if (ab.onM00 && nextSeg.hasM00) {
        return `行 ${nextSeg.lineNumber} (M00 プログラムストップ)`;
      }
      if (
        ab.onToolChange &&
        (nextSeg.motionType === "tool_change" ||
          (prevSeg && prevSeg.toolNumber !== nextSeg.toolNumber))
      ) {
        return `行 ${nextSeg.lineNumber} (工具交換 T${String(nextSeg.toolNumber).padStart(2, "0")})`;
      }
      if (ab.onZPlunge && prevSeg && prevSeg.end.z >= 0 && nextSeg.end.z < 0) {
        return `行 ${nextSeg.lineNumber} (Zマイナス突入 Z${nextSeg.end.z.toFixed(2)})`;
      }
      if (ab.onCompChange && prevSeg && prevSeg.compMode !== nextSeg.compMode) {
        return `行 ${nextSeg.lineNumber} (径補正切替: ${compModeLabel(nextSeg.compMode)})`;
      }
      return null;
    };

    let rafId = 0;
    let lastTs = performance.now();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (isPlayingRef.current) {
        const segs = compSegsRef.current;
        if (segs.length > 0) {
          const sim = simRef.current;
          const totalTime = segs[segs.length - 1].cumulativeTimeSec;
          let nextTime = Math.min(totalTime, sim.simTimeSec + dt * speedRef.current);

          let idx = sim.segIdx;
          let broke = false;

          // ATCスキップON時：現在位置が工具交換ブロックなら待ち時間を瞬間通過
          if (skipAtcRef.current && segs[idx]?.motionType === "tool_change") {
            nextTime = Math.max(nextTime, segs[idx].cumulativeTimeSec);
          }

          while (idx < segs.length - 1 && segs[idx].cumulativeTimeSec <= nextTime) {
            const nextIdx = idx + 1;
            const hit = checkBreak(segs[idx], segs[nextIdx]);
            idx = nextIdx;
            if (hit) {
              const prevEnd = segs[idx - 1].cumulativeTimeSec;
              const hitStep = idx + 1;
              sim.segIdx = idx;
              sim.simTimeSec = prevEnd;
              sim.lastReportedIdx = hitStep;
              applyVisualFrame(hitStep, 0.0, prevEnd);
              callbacksRef.current.onBreakHit(hitStep, hit);
              broke = true;
              break;
            }
            // ATCスキップON時：新しく入った工具交換ブロックも即スキップ
            if (skipAtcRef.current && segs[idx].motionType === "tool_change") {
              nextTime = Math.max(nextTime, segs[idx].cumulativeTimeSec);
            }
          }

          if (!broke) {
            sim.segIdx = idx;
            sim.simTimeSec = nextTime;
            const curStep = idx + 1;
            const seg = segs[idx];
            const prevCum = idx > 0 ? segs[idx - 1].cumulativeTimeSec : 0;
            const progress =
              seg.durationSec > 1e-6
                ? Math.max(0, Math.min(1, (nextTime - prevCum) / seg.durationSec))
                : 1;

            applyVisualFrame(curStep, progress, nextTime);

            if (seg.spindleSpeed > 0 && toolGroup.visible && !tomboModeRef.current) {
              const flute = toolGroup.getObjectByName("spindle_flute");
              if (flute) {
                const spinStep = dt * Math.min(45, (seg.spindleSpeed / 60) * 0.25 + 6);
                if (flute.userData.spinAxis === "y") {
                  // 丸ノコ (C-SAW) はブレードの車軸（ローカル Y 軸）周りに回転
                  flute.rotation.y += spinStep;
                } else {
                  flute.rotation.z -= spinStep;
                }
              }
            }

            // C-SAW の C 軸旋回を最短角度差で滑らかに補間追従
            if (sawYawRef.current.active && toolGroup.visible && !tomboModeRef.current) {
              const sy = sawYawRef.current;
              let diff = sy.target - sy.current;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              if (Math.abs(diff) > 1e-4) {
                sy.current += diff * (1 - Math.exp(-dt * 18));
              } else {
                sy.current = sy.target;
              }
              toolGroup.rotation.z = sy.current;
            }

            if (sim.lastReportedIdx !== curStep) {
              sim.lastReportedIdx = curStep;
              callbacksRef.current.onSelectSegmentIndex(curStep, true);
            }

            if (nextTime >= totalTime - 1e-6 && idx >= segs.length - 1) {
              applyVisualFrame(segs.length, 1.0, totalTime);
              callbacksRef.current.onStopPlay();
            }
          }
        }
      }

      // トンボ降臨モード時は 60fps で羽ばたき＆ホバリングを更新
      if (tomboModeRef.current && toolGroup.visible) {
        animateTomboToolMesh(toolGroup, now, isPlayingRef.current, tomboHeadingRef.current);
      }

      // シークバーの 60fps/120fps スムーズ補間（ドラッグ追従・再生中補間・ジャンプ減速イージング）
      const sa = seekAnimRef.current;
      if (sa.hasData) {
        const scrubRatio = seekScrubRatioRef.current;
        const isScrub = scrubRatio !== null;
        const effectiveTarget = isScrub ? scrubRatio : sa.targetRatio;
        const showFill = !sa.isOverview || isScrub;
        const diff = effectiveTarget - sa.currentRatio;

        if ((!appPrefsRef.current.smoothSeekBar && !isScrub) || Math.abs(diff) < 0.00015) {
          sa.currentRatio = effectiveTarget;
        } else {
          // ドラッグ中は指先に吸い付く高応答、再生中は速度ムラを吸収、クリック・工具ジャンプは滑らかな減速カーブ
          const sharpness = isScrub ? 45 : isPlayingRef.current ? 30 : 18;
          const alpha = 1 - Math.exp(-sharpness * dt);
          sa.currentRatio += diff * alpha;
        }

        if (
          Math.abs(sa.currentRatio - sa.lastAppliedRatio) > 0.00005 ||
          sa.lastAppliedVisible !== showFill
        ) {
          sa.lastAppliedRatio = sa.currentRatio;
          sa.lastAppliedVisible = showFill;
          applySeekBarDom(sa.currentRatio, showFill);
        }
      }

      // 3D ビューポートのホイールスクロール慣性（各ペインの蓄積デルタを滑らかに減衰ズーム）
      const curPrefs = appPrefsRef.current;
      if (curPrefs.enableZoomInertia) {
        const zoomSharpness = Math.max(4, Math.min(36, curPrefs.zoomDamping * 120));
        const zoomFactor = 1 - Math.exp(-zoomSharpness * dt);
        for (const id of ALL_PANE_IDS) {
          const st = wheelInertia[id];
          if (Math.abs(st.pendingDeltaY) < 0.25) {
            st.pendingDeltaY = 0;
            continue;
          }
          const stepDy = st.pendingDeltaY * zoomFactor;
          st.pendingDeltaY -= stepDy;
          const paneEl = paneDivRefs.current[id] ?? container;
          isDispatchingWheel = true;
          try {
            paneEl.dispatchEvent(
              new WheelEvent("wheel", {
                deltaY: stepDy,
                deltaMode: 0,
                clientX: st.clientX,
                clientY: st.clientY,
                bubbles: false,
                cancelable: true,
              }),
            );
          } finally {
            isDispatchingWheel = false;
          }
        }
      } else {
        for (const id of ALL_PANE_IDS) {
          wheelInertia[id].pendingDeltaY = 0;
        }
      }

      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      const layout = viewLayoutRef.current;
      const rects = computeLayoutPaneRects(layout, w, h);

      renderer.setScissorTest(layout !== "single");

      for (const rect of rects) {
        const sys = systems[rect.id];
        sys.controls.update();
        const aspect = rect.w / Math.max(1, rect.h);
        const activeCam = getActivePaneCamera(sys);
        if (sys.isOrtho) {
          const halfH = sys.orthoCamera.top;
          sys.orthoCamera.left = -halfH * aspect;
          sys.orthoCamera.right = halfH * aspect;
          sys.orthoCamera.updateProjectionMatrix();
        } else {
          sys.perspCamera.aspect = aspect;
          sys.perspCamera.updateProjectionMatrix();
        }

        updateScreenSpaceMarkers(helperGroup, activeCam, rect.h);
        updateScreenSpaceMarkers(hoverGroup, activeCam, rect.h);
        updateScreenSpaceMarkers(measureGroup, activeCam, rect.h);
        renderer.setViewport(rect.glX, rect.glY, rect.w, rect.h);
        if (layout !== "single") {
          renderer.setScissor(rect.glX, rect.glY, rect.w, rect.h);
        }
        renderer.render(scene, activeCam);
      }
    };
    rafId = requestAnimationFrame(animate);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      setViewportSize({ width: w, height: h });
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      for (const fn of cleanups) fn();
      paneSystemsRef.current = null;
      rendererRef.current = null;
      tipGeo.dispose();
      tipMat.dispose();
      activeTwGeo.dispose();
      activeTwMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. グリッド・座標軸・バウンディングボックス
  useEffect(() => {
    const helperGroup = helperGroupRef.current;
    if (!helperGroup) return;
    disposeGroupChildren(helperGroup);

    const span = boundingBox.valid
      ? Math.max(
          boundingBox.max.x - boundingBox.min.x,
          boundingBox.max.y - boundingBox.min.y,
          100,
        )
      : 200;
    const gridSize = Math.ceil((span * 1.8) / 50) * 50;
    const divisions = Math.max(10, Math.min(80, Math.round(gridSize / 10)));

    const isLightBg = resolvedUiTheme === "light" || appPreferences.viewportBg === "light_cad";
    if (displayOptions.showGrid) {
      const grid = isLightBg
        ? new THREE.GridHelper(gridSize, divisions, 0x94a3b8, 0xcbd5e1)
        : new THREE.GridHelper(gridSize, divisions, 0x2c374a, 0x1c212c);
      grid.rotation.x = Math.PI / 2;
      if (boundingBox.valid) {
        grid.position.set(
          Math.round(((boundingBox.min.x + boundingBox.max.x) * 0.5) / 10) * 10,
          Math.round(((boundingBox.min.y + boundingBox.max.y) * 0.5) / 10) * 10,
          0,
        );
      }
      helperGroup.add(grid);
    }

    helperGroup.add(buildOriginUcsGizmo(48));

    if (displayOptions.showBoundingBox && boundingBox.valid) {
      const box3 = new THREE.Box3(
        new THREE.Vector3(boundingBox.min.x, boundingBox.min.y, boundingBox.min.z),
        new THREE.Vector3(boundingBox.max.x, boundingBox.max.y, boundingBox.max.z),
      );
      helperGroup.add(new THREE.Box3Helper(box3, new THREE.Color(HELPER_COLORS.boundingBox)));
    }

    if (boundingBox.valid && !hasAutoFittedRef.current) {
      hasAutoFittedRef.current = true;
      // 記憶されている各ペインの角度（グリグリした角度含む）を保ったまま初回フィット
      for (const paneId of ALL_PANE_IDS) {
        const saved = savedCamerasRef.current[paneId];
        const dir = new THREE.Vector3(saved.dir[0], saved.dir[1], saved.dir[2]);
        applyPaneDirectionFit(paneId, dir, saved.angle, false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    boundingBox,
    displayOptions.showGrid,
    displayOptions.showBoundingBox,
    resolvedUiTheme,
    appPreferences.viewportBg,
  ]);

  // 2.5. 透過ストック（四角：直方体 / 丸：円柱）描画
  useEffect(() => {
    const sg = stockGroupRef.current;
    if (!sg) return;
    disposeGroupChildren(sg);

    const stock = displayOptions.stock;
    if (!stock.enabled) return;

    const sz = Math.max(0.5, stock.sizeZ);
    const centerZ = stock.topZ - sz * 0.5;
    let geom: THREE.BufferGeometry;
    let cx: number;
    let cy: number;

    if (stock.shape === "cylinder") {
      const r = Math.max(0.5, stock.diameter * 0.5);
      geom = new THREE.CylinderGeometry(r, r, sz, 48);
      geom.rotateX(Math.PI / 2);
      cx = stock.originX;
      cy = stock.originY;
    } else {
      const sx = Math.max(0.5, stock.sizeX);
      const sy = Math.max(0.5, stock.sizeY);
      geom = new THREE.BoxGeometry(sx, sy, sz);
      cx = stock.originX + sx * 0.5;
      cy = stock.originY + sy * 0.5;
    }

    const meshMat = new THREE.MeshStandardMaterial({
      color: HELPER_COLORS.stockFill,
      metalness: 0.15,
      roughness: 0.55,
      transparent: true,
      opacity: Math.max(0.05, Math.min(0.6, stock.opacity)),
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, meshMat);
    mesh.position.set(cx, cy, centerZ);
    mesh.renderOrder = 1;

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geom, 18),
      new THREE.LineBasicMaterial({
        color: HELPER_COLORS.stockEdge,
        transparent: true,
        opacity: Math.min(0.85, stock.opacity + 0.35),
      }),
    );
    edges.position.set(cx, cy, centerZ);
    edges.renderOrder = 1;

    sg.add(mesh, edges);
  }, [displayOptions.stock]);

  useEffect(() => {
    if (!cameraCommand) return;
    applyCameraPreset(cameraCommand.preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCommand]);

  // 3. ツールパス GPU バッファ 1回構築
  useEffect(() => {
    const pathGroup = pathGroupRef.current;
    if (!pathGroup) return;
    disposeGroupChildren(pathGroup);
    pathHandlesRef.current = null;

    const totalCount = compensatedSegments.length;
    const visibleIdSet = new Set(visibleCompSegments.map((s) => s.id));
    const cutVertsBefore = new Int32Array(totalCount);
    const cutVertsAfter = new Int32Array(totalCount);
    const rapidVertsBefore = new Int32Array(totalCount);
    const rapidVertsAfter = new Int32Array(totalCount);

    let toolWidthActiveLine: THREE.LineSegments | null = null;
    let toolWidthDimLine: THREE.LineSegments | null = null;
    let toolWidthVertsBefore: Int32Array = new Int32Array(totalCount);
    let toolWidthVertsAfter: Int32Array = new Int32Array(totalCount);

    if (displayOptions.showToolWidthFill && totalCount > 0) {
      const tw = buildClippedToolWidthLines(
        compensatedSegments,
        visibleIdSet,
        displayOptions.colorByTool,
      );
      toolWidthActiveLine = tw.activeLine;
      toolWidthDimLine = tw.dimLine;
      toolWidthVertsBefore = tw.vertsBefore;
      toolWidthVertsAfter = tw.vertsAfter;
      if (toolWidthDimLine) pathGroup.add(toolWidthDimLine);
      if (toolWidthActiveLine) pathGroup.add(toolWidthActiveLine);
    }

    let cutActiveLine: THREE.LineSegments | null = null;
    let cutDimLine: THREE.LineSegments | null = null;
    let rapidActiveLine: THREE.LineSegments | null = null;
    let rapidDimLine: THREE.LineSegments | null = null;

    if (displayOptions.showCompensatedPath && totalCount > 0) {
      const cutPos: number[] = [];
      const cutCol: number[] = [];
      const cutDimCol: number[] = [];
      const rapidPos: number[] = [];
      const rapidCol: number[] = [];
      const rapidDimCol: number[] = [];
      let cutVertCursor = 0;
      let rapidVertCursor = 0;

      for (let idx = 0; idx < totalCount; idx++) {
        const seg = compensatedSegments[idx];
        cutVertsBefore[idx] = cutVertCursor;
        rapidVertsBefore[idx] = rapidVertCursor;

        if (visibleIdSet.has(seg.id) && seg.points.length >= 2) {
          const isRapid = seg.motionType === "rapid" || seg.motionType === "canned_rapid";
          const col = displayOptions.colorByTool
            ? new THREE.Color(getToolColor(seg.toolNumber))
            : getMotionColor(seg.motionType);
          const dim = col.clone().multiplyScalar(0.26);

          const targetPos = isRapid ? rapidPos : cutPos;
          const targetCol = isRapid ? rapidCol : cutCol;
          const targetDim = isRapid ? rapidDimCol : cutDimCol;

          for (let i = 0; i < seg.points.length - 1; i++) {
            const p0 = seg.points[i];
            const p1 = seg.points[i + 1];
            targetPos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
            targetCol.push(col.r, col.g, col.b, col.r, col.g, col.b);
            targetDim.push(dim.r, dim.g, dim.b, dim.r, dim.g, dim.b);
          }

          const addedVerts = (seg.points.length - 1) * 2;
          if (isRapid) rapidVertCursor += addedVerts;
          else cutVertCursor += addedVerts;
        }

        cutVertsAfter[idx] = cutVertCursor;
        rapidVertsAfter[idx] = rapidVertCursor;
      }

      if (cutPos.length > 0) {
        const posAttr = new THREE.Float32BufferAttribute(cutPos, 3);
        const dimGeo = new THREE.BufferGeometry();
        dimGeo.setAttribute("position", posAttr);
        dimGeo.setAttribute("color", new THREE.Float32BufferAttribute(cutDimCol, 3));
        cutDimLine = new THREE.LineSegments(
          dimGeo,
          new THREE.LineBasicMaterial({ vertexColors: true }),
        );
        pathGroup.add(cutDimLine);

        const actGeo = new THREE.BufferGeometry();
        actGeo.setAttribute("position", posAttr);
        actGeo.setAttribute("color", new THREE.Float32BufferAttribute(cutCol, 3));
        cutActiveLine = new THREE.LineSegments(
          actGeo,
          new THREE.LineBasicMaterial({ vertexColors: true }),
        );
        cutActiveLine.renderOrder = 2;
        pathGroup.add(cutActiveLine);
      }

      if (rapidPos.length > 0) {
        const posAttr = new THREE.Float32BufferAttribute(rapidPos, 3);
        const dimGeo = new THREE.BufferGeometry();
        dimGeo.setAttribute("position", posAttr);
        dimGeo.setAttribute("color", new THREE.Float32BufferAttribute(rapidDimCol, 3));
        rapidDimLine = new THREE.LineSegments(
          dimGeo,
          new THREE.LineDashedMaterial({
            vertexColors: true,
            dashSize: 3.5,
            gapSize: 2.5,
            transparent: true,
            opacity: 0.32,
          }),
        );
        rapidDimLine.computeLineDistances();
        pathGroup.add(rapidDimLine);

        const actGeo = new THREE.BufferGeometry();
        actGeo.setAttribute("position", posAttr);
        actGeo.setAttribute("color", new THREE.Float32BufferAttribute(rapidCol, 3));
        rapidActiveLine = new THREE.LineSegments(
          actGeo,
          new THREE.LineDashedMaterial({
            vertexColors: true,
            dashSize: 3.5,
            gapSize: 2.5,
            transparent: true,
            opacity: 0.65,
          }),
        );
        rapidActiveLine.computeLineDistances();
        rapidActiveLine.renderOrder = 2;
        pathGroup.add(rapidActiveLine);
      }
    }

    pathHandlesRef.current = {
      cutActiveLine,
      cutDimLine,
      rapidActiveLine,
      rapidDimLine,
      toolWidthActiveLine,
      toolWidthDimLine,
      cutVertsBefore,
      cutVertsAfter,
      rapidVertsBefore,
      rapidVertsAfter,
      toolWidthVertsBefore,
      toolWidthVertsAfter,
    };

    if (displayOptions.showProgramPath && visibleProgramSegments.length > 0) {
      const progPos: number[] = [];
      for (const seg of visibleProgramSegments) {
        for (let i = 0; i < seg.points.length - 1; i++) {
          const p0 = seg.points[i];
          const p1 = seg.points[i + 1];
          progPos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        }
      }
      if (progPos.length > 0) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute("position", new THREE.Float32BufferAttribute(progPos, 3));
        const mat = new THREE.LineDashedMaterial({
          color: MOTION_COLORS.programPathNum,
          dashSize: 2.0,
          gapSize: 1.5,
          transparent: true,
          opacity: 0.72,
        });
        const lines = new THREE.LineSegments(geom, mat);
        lines.computeLineDistances();
        pathGroup.add(lines);
      }
    }

    const step = Math.max(0, Math.min(compensatedSegments.length, activeSegmentIndex));
    const tSec =
      step === 0
        ? (compensatedSegments[compensatedSegments.length - 1]?.cumulativeTimeSec ?? 0)
        : (compensatedSegments[step - 1]?.cumulativeTimeSec ?? 0);
    applyVisualFrame(step, 1.0, tSec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visibleCompSegments,
    visibleProgramSegments,
    compensatedSegments,
    displayOptions.showCompensatedPath,
    displayOptions.showProgramPath,
    displayOptions.showToolWidthFill,
    displayOptions.colorByTool,
  ]);

  useEffect(() => {
    const step = Math.max(0, Math.min(compensatedSegments.length, activeSegmentIndex));
    const tSec =
      step === 0
        ? (compensatedSegments[compensatedSegments.length - 1]?.cumulativeTimeSec ?? 0)
        : (compensatedSegments[step - 1]?.cumulativeTimeSec ?? 0);
    applyVisualFrame(step, isPlaying ? 0.5 : 1.0, tSec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayOptions.traceClipFuture, displayOptions.showToolModel, tomboMode]);

  /** 円弧中心スナップ（ホバー中／確定後）に対応する円弧本体・十字クロス・半径ガイド破線を描画 */
  const addArcCenterOverlay = (
    targetGroup: THREE.Group,
    centerPos: Point3,
    arcSegments: PathSegment[],
    colorHex: number,
    showToolWidth: boolean,
    baseOrder: number,
  ) => {
    const validSegs = arcSegments.filter((s) => s.points.length >= 2);
    if (validSegs.length === 0) return;

    for (const seg of validSegs) {
      const pts = seg.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
      const arcLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: colorHex, depthTest: false }),
      );
      arcLine.renderOrder = baseOrder;
      targetGroup.add(arcLine);
    }

    if (showToolWidth) {
      const outlineHighlight = buildToolWidthFillMesh(validSegs, false, {
        overrideColor: colorHex,
        opacity: 0.62,
        depthTest: false,
      });
      if (outlineHighlight) {
        outlineHighlight.renderOrder = baseOrder - 1;
        targetGroup.add(outlineHighlight);
      }
    }

    const cVec = new THREE.Vector3(centerPos.x, centerPos.y, centerPos.z);
    const crossPts = [
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 1, 0),
    ];
    const crossLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(crossPts),
      new THREE.LineBasicMaterial({ color: colorHex, depthTest: false }),
    );
    crossLines.position.copy(cVec);
    crossLines.userData.screenPx = 10.5;
    crossLines.renderOrder = baseOrder + 1;

    // 中心から円弧への半径ガイド破線（代表円弧の始点・終点、全周円なら始点＋中点へ引く）
    const primary = validSegs[0];
    const rLen = Math.max(
      1,
      Math.hypot(
        primary.start.x - centerPos.x,
        primary.start.y - centerPos.y,
        primary.start.z - centerPos.z,
      ),
    );
    const isClosedSingle =
      Math.hypot(
        primary.start.x - primary.end.x,
        primary.start.y - primary.end.y,
        primary.start.z - primary.end.z,
      ) < 1e-3;
    const secondRef = isClosedSingle ? samplePolylineAt(primary.points, 0.5).pos : primary.end;
    const guidePts = [
      cVec,
      new THREE.Vector3(primary.start.x, primary.start.y, primary.start.z),
      cVec,
      new THREE.Vector3(secondRef.x, secondRef.y, secondRef.z),
    ];
    const guideLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(guidePts),
      new THREE.LineDashedMaterial({
        color: colorHex,
        dashSize: Math.max(0.8, rLen * 0.08),
        gapSize: Math.max(0.6, rLen * 0.06),
        transparent: true,
        opacity: 0.72,
        depthTest: false,
      }),
    );
    guideLines.computeLineDistances();
    guideLines.renderOrder = baseOrder - 1;

    targetGroup.add(crossLines, guideLines);
  };

  // 4. マウスオーバー中パス（通常＆計測モード共通）のハイライト描画（ボッチは画面相対サイズ）
  useEffect(() => {
    const hg = hoverGroupRef.current;
    if (!hg) return;
    disposeGroupChildren(hg);

    // 計測モードで「円弧中心」にスナップしているときは、通常ホバーと同色のイエローで対象円弧全体（分割円弧含む）を明瞭にハイライト
    if (
      measureMode &&
      snapHover?.snap.kind === "center" &&
      snapHover.snap.sourceSegments &&
      snapHover.snap.sourceSegments.length > 0
    ) {
      addArcCenterOverlay(
        hg,
        snapHover.snap.pos,
        snapHover.snap.sourceSegments,
        MEASURE_COLORS.snap.center.num,
        displayOptions.showToolWidthFill,
        16,
      );
      return;
    }

    const seg = measureMode ? measureHoverSeg : hoverInfo?.segment;
    if (!seg || seg.points.length < 2) return;

    const pts = seg.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    const lineColor = measureMode ? MEASURE_COLORS.hoverSegmentNum : HOVER_COLORS.segmentNum;
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: lineColor, depthTest: false }),
    );
    line.renderOrder = 15;
    hg.add(line);

    const isArcWithTool =
      !measureMode &&
      displayOptions.showToolWidthFill &&
      seg.arcRadius !== null &&
      seg.modalState.toolDiameter > 0;
    const hitRole = hoverInfo?.hitRole ?? "center";

    if (isArcWithTool) {
      // 円弧ホバー時はツールチップの色と1対1連動（外径＝シアン、内径＝ローズピンク）でハイライト
      for (const outline of getSegmentTypedOutlines(seg)) {
        if (outline.points.length < 2) continue;
        const isOuter = outline.role === "outer";
        const isInner = outline.role === "inner";
        const color = isOuter
          ? HOVER_COLORS.arcOuterNum
          : isInner
            ? HOVER_COLORS.arcInnerNum
            : HOVER_COLORS.segmentNum;
        const opacity =
          hitRole === "outer"
            ? isOuter
              ? 1.0
              : 0.42
            : hitRole === "inner"
              ? isInner
                ? 1.0
                : 0.42
              : displayOptions.showToolWidthFill
                ? 0.96
                : 0.78;
        const oPts = outline.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
        const oLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(oPts),
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity,
            depthTest: false,
          }),
        );
        oLine.renderOrder = 16;
        hg.add(oLine);
      }
    } else if (displayOptions.showToolWidthFill) {
      // 直線・穴・計測モード時：工具径輪郭表示ONなら外周ラインも同色でハイライト
      const outlineHighlight = buildToolWidthFillMesh([seg], false, {
        overrideColor: lineColor,
        opacity: 0.92,
        depthTest: false,
      });
      if (outlineHighlight) {
        outlineHighlight.renderOrder = 15;
        hg.add(outlineHighlight);
      }
    }

    const addRelDot = (pos: Point3, color: number, screenPx: number, order: number) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(1, 14, 14),
        new THREE.MeshBasicMaterial({ color, depthTest: false }),
      );
      mesh.position.set(pos.x, pos.y, pos.z);
      mesh.userData.screenPx = screenPx;
      mesh.renderOrder = order;
      hg.add(mesh);
    };

    if (!measureMode) {
      addRelDot(seg.start, HOVER_COLORS.startDotNum, 3.6, 16);
      addRelDot(seg.end, HOVER_COLORS.endDotNum, 4.0, 16);
    } else {
      // 計測モード中はハイライト中の軌道の特徴点（端点=□白・中点=△ライム緑）をCAD標準記号でガイド表示
      const sStart = createSnapMarkerSprite("endpoint", 11, 16);
      sStart.position.set(seg.start.x, seg.start.y, seg.start.z);
      const sEnd = createSnapMarkerSprite("endpoint", 11, 16);
      sEnd.position.set(seg.end.x, seg.end.y, seg.end.z);
      const mid = samplePolylineAt(seg.points, 0.5).pos;
      const sMid = createSnapMarkerSprite("midpoint", 12, 16);
      sMid.position.set(mid.x, mid.y, mid.z);
      hg.add(sStart, sEnd, sMid);
    }

    // 円弧補間 (G02/G03) の場合は円の中心マーカー（相対サイズ十字クロス＋球）と半径ガイド破線を表示
    if (seg.arcCenter) {
      const c = seg.arcCenter;
      const cVec = new THREE.Vector3(c.x, c.y, c.z);

      addRelDot(c, HOVER_COLORS.arcCenterNum, 4.0, 17);

      // 中心十字クロス（原点基準の単位長 1.0 で作り screenPx で相対スケール）
      const crossPts = [
        new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, -1, 0),
        new THREE.Vector3(0, 1, 0),
      ];
      const crossLines = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(crossPts),
        new THREE.LineBasicMaterial({ color: HOVER_COLORS.arcCenterNum, depthTest: false }),
      );
      crossLines.position.copy(cVec);
      crossLines.userData.screenPx = 10.5;
      crossLines.renderOrder = 17;

      const radiusLen = Math.max(
        1,
        Math.hypot(seg.start.x - c.x, seg.start.y - c.y, seg.start.z - c.z),
      );
      const guidePts = [
        cVec,
        new THREE.Vector3(seg.start.x, seg.start.y, seg.start.z),
        cVec,
        new THREE.Vector3(seg.end.x, seg.end.y, seg.end.z),
      ];
      const guideLines = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(guidePts),
        new THREE.LineDashedMaterial({
          color: HOVER_COLORS.arcGuideNum,
          dashSize: Math.max(0.8, radiusLen * 0.08),
          gapSize: Math.max(0.6, radiusLen * 0.06),
          transparent: true,
          opacity: 0.72,
          depthTest: false,
        }),
      );
      guideLines.computeLineDistances();
      guideLines.renderOrder = 14;

      hg.add(crossLines, guideLines);
    }
  }, [
    hoverInfo?.segment,
    hoverInfo?.hitRole,
    measureHoverSeg,
    snapHover,
    measureMode,
    displayOptions.showToolWidthFill,
  ]);

  // 5. スナップ計測3Dオーバーレイ（全ボッチを画面ピクセル基準の相対サイズに統一）
  useEffect(() => {
    const mg = measureGroupRef.current;
    if (!mg) return;
    disposeGroupChildren(mg);

    const addCadMarker = (
      pos: Point3,
      kind: SnapPoint["kind"] | "committed",
      screenPx: number,
    ) => {
      const sprite = createSnapMarkerSprite(kind, screenPx, 20);
      sprite.position.set(pos.x, pos.y, pos.z);
      mg.add(sprite);
    };

    if (snapHover && measureMode) {
      addCadMarker(snapHover.snap.pos, snapHover.snap.kind, 16);
    }

    // 外形／円弧フォーカス後に一定期間（6秒間）中心 ⊕ をくっきりハイライト維持（通常モード・計測モード共通）
    if (wokenArcCenter) {
      const alreadySnappingSame =
        measureMode &&
        snapHover?.snap.kind === "center" &&
        Math.abs(snapHover.snap.pos.x - wokenArcCenter.pos.x) < 1e-3 &&
        Math.abs(snapHover.snap.pos.y - wokenArcCenter.pos.y) < 1e-3 &&
        Math.abs(snapHover.snap.pos.z - wokenArcCenter.pos.z) < 1e-3;
      if (!alreadySnappingSame) {
        addCadMarker(wokenArcCenter.pos, "center", 17.5);
        const cVec = new THREE.Vector3(
          wokenArcCenter.pos.x,
          wokenArcCenter.pos.y,
          wokenArcCenter.pos.z,
        );
        // 中心を見失わないよう外周リングを画面相対サイズで強調表示
        const ringPts: THREE.Vector3[] = [];
        const ringDivs = 32;
        for (let i = 0; i < ringDivs; i++) {
          const ang = (i / ringDivs) * Math.PI * 2;
          ringPts.push(new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0));
        }
        const haloRing = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(ringPts),
          new THREE.LineBasicMaterial({
            color: MEASURE_COLORS.snap.center.num,
            transparent: true,
            opacity: 0.82,
            depthTest: false,
          }),
        );
        haloRing.position.copy(cVec);
        haloRing.userData.screenPx = 14.0;
        haloRing.renderOrder = 19;
        mg.add(haloRing);

        const validSources = (wokenArcCenter.sourceSegments ?? []).filter((s) => s.points.length >= 2);
        if (validSources.length > 0) {
          // 対象円弧の輪郭も淡くハイライト維持し、どの円弧の中心か一目で判別可能に
          for (const arcSeg of validSources) {
            const arcPts = arcSeg.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
            const arcGlow = new THREE.Line(
              new THREE.BufferGeometry().setFromPoints(arcPts),
              new THREE.LineBasicMaterial({
                color: MEASURE_COLORS.snap.center.num,
                transparent: true,
                opacity: 0.55,
                depthTest: false,
              }),
            );
            arcGlow.renderOrder = 17;
            mg.add(arcGlow);
          }

          const primary = validSources[0];
          const rLen = Math.max(
            1,
            Math.hypot(
              primary.start.x - wokenArcCenter.pos.x,
              primary.start.y - wokenArcCenter.pos.y,
              primary.start.z - wokenArcCenter.pos.z,
            ),
          );
          const isClosedSingle =
            Math.hypot(
              primary.start.x - primary.end.x,
              primary.start.y - primary.end.y,
              primary.start.z - primary.end.z,
            ) < 1e-3;
          const secondRef = isClosedSingle ? samplePolylineAt(primary.points, 0.5).pos : primary.end;
          const guideLines = new THREE.LineSegments(
            new THREE.BufferGeometry().setFromPoints([
              cVec,
              new THREE.Vector3(primary.start.x, primary.start.y, primary.start.z),
              cVec,
              new THREE.Vector3(secondRef.x, secondRef.y, secondRef.z),
            ]),
            new THREE.LineDashedMaterial({
              color: MEASURE_COLORS.snap.center.num,
              dashSize: Math.max(0.8, rLen * 0.08),
              gapSize: Math.max(0.6, rLen * 0.06),
              transparent: true,
              opacity: 0.62,
              depthTest: false,
            }),
          );
          guideLines.computeLineDistances();
          guideLines.renderOrder = 17;
          mg.add(guideLines);
        }
      }
    }

    // 確定済みの計測点が「円弧中心」の場合、どの円弧の中心を取ったか分かるよう対象円弧をオレンジでハイライト維持
    for (const mp of measurePoints) {
      if (mp.kind === "center" && mp.sourceSegments && mp.sourceSegments.length > 0) {
        addArcCenterOverlay(
          mg,
          mp.pos,
          mp.sourceSegments,
          MEASURE_COLORS.committedArcOverlayNum,
          displayOptions.showToolWidthFill,
          18,
        );
      }
      addCadMarker(mp.pos, "committed", 13.5);
    }

    // 確定済みチェーンの各線分（P[i]→P[i+1]）と、中点に浮かぶ長さラベルを描画
    if (measurePoints.length >= 2) {
      const chainPts = measurePoints.map((mp) => new THREE.Vector3(mp.pos.x, mp.pos.y, mp.pos.z));
      const chainLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(chainPts),
        new THREE.LineBasicMaterial({ color: MEASURE_COLORS.chainNum, depthTest: false }),
      );
      chainLine.renderOrder = 19;
      mg.add(chainLine);

      for (let i = 0; i < measurePoints.length - 1; i++) {
        const a = measurePoints[i].pos;
        const b = measurePoints[i + 1].pos;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist3d = Math.hypot(dx, dy, dz);
        const label = createMeasureLabelSprite({ dx, dy, dz, dist3d }, measureLabelMode);
        label.position.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5);
        mg.add(label);
      }
    }

    // 最後の確定点から現在のホバー点へのライブプレビュー破線
    if (measurePoints.length >= 1 && snapHover && measureMode) {
      const p0 = measurePoints[measurePoints.length - 1].pos;
      const p1 = snapHover.snap.pos;
      const segDist = Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z));
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(p0.x, p0.y, p0.z),
          new THREE.Vector3(p1.x, p1.y, p1.z),
        ]),
        new THREE.LineDashedMaterial({
          color: MEASURE_COLORS.previewNum,
          dashSize: Math.max(0.8, segDist * 0.04),
          gapSize: Math.max(0.6, segDist * 0.03),
          depthTest: false,
        }),
      );
      line.computeLineDistances();
      line.renderOrder = 19;
      mg.add(line);
    }
  }, [
    measurePoints,
    snapHover,
    wokenArcCenter,
    measureMode,
    measureLabelMode,
    displayOptions.showToolWidthFill,
  ]);

  // ピッキングヘルパー（現在マウス下のペインID・カメラ・矩形を解決）
  const resolveActiveViewport = (clientX: number, clientY: number) => {
    const container = containerRef.current;
    const systems = paneSystemsRef.current;
    if (!container || !systems) return null;

    const rect = container.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    const paneRects = computeLayoutPaneRects(viewLayoutRef.current, rect.width, rect.height);
    const hit =
      paneRects.find((r) => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) ??
      paneRects[0];
    if (!hit) return null;

    return {
      paneId: hit.id,
      cam: getActivePaneCamera(systems[hit.id]) as THREE.Camera,
      vx: hit.x,
      vy: hit.y,
      vw: hit.w,
      vh: hit.h,
      mx,
      my,
    };
  };

  /** マウス直下の最も近い軌道セグメントと、その軌道上の正確な3D最近点を検出 */
  const pickSegmentWithNearestAt = (
    clientX: number,
    clientY: number,
    maxPx = 12.0,
    forceIncludeOutline = false,
  ): {
    segment: PathSegment;
    nearestPos: Point3;
    hitRole: "center" | OutlineRole;
    distPx: number;
    mx: number;
    my: number;
  } | null => {
    const vp = resolveActiveViewport(clientX, clientY);
    if (!vp) return null;

    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    let bestSeg: PathSegment | null = null;
    let bestPos: Point3 | null = null;
    let bestRole: "center" | OutlineRole = "center";
    let bestDist = maxPx;

    const segs = pickableRef.current;
    const stride = segs.length > 25000 ? Math.ceil(segs.length / 25000) : 1;
    const includeOutline =
      showToolWidthRef.current && (forceIncludeOutline || snapToolOutlineRef.current);

    const testPolyline = (
      seg: PathSegment,
      pts: Point3[],
      role: "center" | OutlineRole,
      distBias = 0,
    ) => {
      const ptStride = pts.length > 64 ? Math.ceil(pts.length / 64) : 1;
      for (let i = 0; i < pts.length - 1; i += ptStride) {
        const j = Math.min(pts.length - 1, i + ptStride);
        const p0 = pts[i];
        const p1 = pts[j];
        v0.set(p0.x, p0.y, p0.z).project(vp.cam);
        v1.set(p1.x, p1.y, p1.z).project(vp.cam);
        if (v0.z > 1 && v1.z > 1) continue;

        const sx0 = vp.vx + (v0.x * 0.5 + 0.5) * vp.vw;
        const sy0 = vp.vy + (-v0.y * 0.5 + 0.5) * vp.vh;
        const sx1 = vp.vx + (v1.x * 0.5 + 0.5) * vp.vw;
        const sy1 = vp.vy + (-v1.y * 0.5 + 0.5) * vp.vh;

        const { dist, t } = projectToSegment2D(vp.mx, vp.my, sx0, sy0, sx1, sy1);
        const score = dist + distBias;
        if (dist < maxPx && score < bestDist) {
          bestDist = score;
          bestSeg = seg;
          bestRole = role;
          bestPos = {
            x: p0.x + (p1.x - p0.x) * t,
            y: p0.y + (p1.y - p0.y) * t,
            z: p0.z + (p1.z - p0.z) * t,
          };
        }
      }
    };

    for (let sIdx = 0; sIdx < segs.length; sIdx += stride) {
      const seg = segs[sIdx];
      testPolyline(seg, seg.points, "center", 0);
      if (includeOutline) {
        // 工具径外周ライン上でもホバー・ハイライト・計測スナップに反応（中心軌跡をわずかに優先）
        for (const outline of getSegmentTypedOutlines(seg)) {
          testPolyline(seg, outline.points, outline.role, 0.5);
        }
      }
    }
    return bestSeg && bestPos
      ? {
          segment: bestSeg,
          nearestPos: bestPos,
          hitRole: bestRole,
          distPx: bestDist,
          mx: vp.mx,
          my: vp.my,
        }
      : null;
  };

  /** 円弧セグメントから、同一中心の分割円弧すべてを束ねた中心スナップ点を引き当てる */
  const resolveArcCenterSnapPoint = (seg: PathSegment): SnapPoint | null => {
    if (!seg.arcCenter) return null;
    const c = seg.arcCenter;
    const matchedCenter = snapPointsRef.current.find(
      (sp) =>
        sp.kind === "center" &&
        Math.abs(sp.pos.x - c.x) < 1e-3 &&
        Math.abs(sp.pos.y - c.y) < 1e-3 &&
        Math.abs(sp.pos.z - c.z) < 1e-3,
    );
    if (matchedCenter?.sourceSegments?.length) {
      return matchedCenter;
    }
    return { pos: c, kind: "center", sourceSegments: [seg] };
  };

  /** 二点間計測ピッカー：中心強制モード・記憶中円弧中心・ハイライト軌道特徴点・全体特徴点・軌道上最近点 */
  const pickMeasureTargetAt = (
    clientX: number,
    clientY: number,
    forceCenterOverride?: boolean,
  ): { hoverSeg: PathSegment | null; snap: ActiveSnapHover | null } => {
    const vp = resolveActiveViewport(clientX, clientY);
    if (!vp) return { hoverSeg: null, snap: null };

    const centerOnly =
      forceCenterOverride ?? (measureCenterOnlyRef.current || altCenterActiveRef.current);
    const v = new THREE.Vector3();

    const projectDist = (pos: Point3): number => {
      v.set(pos.x, pos.y, pos.z).project(vp.cam);
      if (v.z > 1) return Infinity;
      const sx = vp.vx + (v.x * 0.5 + 0.5) * vp.vw;
      const sy = vp.vy + (-v.y * 0.5 + 0.5) * vp.vh;
      return Math.hypot(vp.mx - sx, vp.my - sy);
    };

    const segHit = pickSegmentWithNearestAt(clientX, clientY, centerOnly ? 16.0 : 13.0, true);

    // 円弧の線（中心軌跡・工具幅の外形円弧の両方）にカーソルが乗ったら、その円弧の中心を一定期間ハイライト記憶
    if (segHit?.segment.arcCenter) {
      const arcCenterSnap = resolveArcCenterSnapPoint(segHit.segment);
      if (arcCenterSnap) {
        wakeArcCenter(arcCenterSnap);
      }
    }

    // === 中心スナップ強制モード（ツールバー「中心のみ」ON / Cキー / Alt押下中） ===
    if (centerOnly) {
      // 1) 円弧の線上にカーソルがあるだけで即座にその円弧の中心をスナップ
      if (segHit?.segment.arcCenter) {
        const arcCenterSnap = resolveArcCenterSnapPoint(segHit.segment);
        if (arcCenterSnap) {
          return {
            hoverSeg: segHit.segment,
            snap: { snap: arcCenterSnap, x: vp.mx, y: vp.my },
          };
        }
      }

      // 2) 記憶中の円弧中心が近くにあれば広い範囲（36px）で優先吸着
      const woken = wokenArcCenterRef.current;
      if (woken && projectDist(woken.pos) < 36.0) {
        return {
          hoverSeg: woken.sourceSegments?.[0] ?? segHit?.segment ?? null,
          snap: { snap: woken, x: vp.mx, y: vp.my },
        };
      }

      // 3) 全円弧中心から 32px 以内の最寄り中心をスナップ
      let centerBest: SnapPoint | null = null;
      let centerDist = 32.0;
      for (const sp of snapPointsRef.current) {
        if (sp.kind !== "center") continue;
        const d = projectDist(sp.pos);
        if (d < centerDist) {
          centerDist = d;
          centerBest = sp;
        }
      }
      if (centerBest) {
        wakeArcCenter(centerBest);
        return {
          hoverSeg: centerBest.sourceSegments?.[0] ?? segHit?.segment ?? null,
          snap: { snap: centerBest, x: vp.mx, y: vp.my },
        };
      }

      return { hoverSeg: segHit?.segment ?? null, snap: null };
    }

    // === 通常計測モード ===
    // 1) ホバー中軌道自身の特徴点（端点・円弧実中点・円弧中心＋工具径輪郭の端点/中点）
    let localBest: SnapPoint | null = null;
    let localBestRawDist = Infinity;
    if (segHit) {
      let localBestScore = Infinity;
      const candidates: SnapPoint[] = [...getSegmentSnapPoints(segHit.segment)];
      if (showToolWidthRef.current && snapToolOutlineRef.current) {
        for (const poly of getSegmentOutlinePolylines(segHit.segment)) {
          if (poly.length >= 2) {
            candidates.push({ pos: poly[0], kind: "endpoint" });
            candidates.push({ pos: poly[poly.length - 1], kind: "endpoint" });
            candidates.push({ pos: samplePolylineAt(poly, 0.5).pos, kind: "midpoint" });
          }
        }
      }
      for (const sp of candidates) {
        const d = projectDist(sp.pos);
        const radius = sp.kind === "center" ? 22.0 : 16.0;
        if (d >= radius) continue;
        // 円弧中心は少し優先スコアを与えて小さい穴でも端点に負けにくくする
        const score = sp.kind === "center" ? d - 4.0 : d;
        if (score < localBestScore) {
          localBestScore = score;
          localBestRawDist = d;
          localBest = sp;
        }
      }
    }

    // 2) ホバー記憶中の円弧中心（外形フォーカス後 6 秒間ハイライト保持）：
    //    端点・中点の超至近距離（9px以内）を狙っていない限り、記憶中心を広い範囲（34px）で最優先吸着
    const woken = wokenArcCenterRef.current;
    if (woken) {
      const wokenDist = projectDist(woken.pos);
      const localPinpointNonCenter =
        localBest !== null && localBest.kind !== "center" && localBestRawDist < 9.0;
      if (wokenDist < 34.0 && !localPinpointNonCenter) {
        wakeArcCenter(woken);
        return {
          hoverSeg: woken.sourceSegments?.[0] ?? segHit?.segment ?? null,
          snap: { snap: woken, x: vp.mx, y: vp.my },
        };
      }
    }

    if (localBest && segHit) {
      if (localBest.kind === "center") {
        const bundled = resolveArcCenterSnapPoint(segHit.segment);
        if (bundled) {
          localBest = bundled;
          wakeArcCenter(bundled);
        }
      }
      return {
        hoverSeg: segHit.segment,
        snap: { snap: localBest, x: vp.mx, y: vp.my },
      };
    }

    // 3) 全セグメントの特徴点（円弧中心は 20px、それ以外は 15px で吸着）
    let globalBest: SnapPoint | null = null;
    let globalBestScore = Infinity;
    for (const sp of snapPointsRef.current) {
      const d = projectDist(sp.pos);
      const radius = sp.kind === "center" ? 20.0 : 15.0;
      if (d >= radius) continue;
      const score = sp.kind === "center" ? d - 3.0 : d;
      if (score < globalBestScore) {
        globalBestScore = score;
        globalBest = sp;
      }
    }
    if (globalBest) {
      if (globalBest.kind === "center") {
        wakeArcCenter(globalBest);
      }
      return {
        hoverSeg: globalBest.sourceSegments?.[0] ?? segHit?.segment ?? null,
        snap: { snap: globalBest, x: vp.mx, y: vp.my },
      };
    }

    // 4) 軌道上にポインタがあれば軌道上の最近点を取得（外形線ヒット時は工具径輪郭スナップON時のみ）
    if (segHit && (segHit.hitRole === "center" || snapToolOutlineRef.current)) {
      return {
        hoverSeg: segHit.segment,
        snap: { snap: { pos: segHit.nearestPos, kind: "onpath" }, x: vp.mx, y: vp.my },
      };
    }

    return { hoverSeg: null, snap: null };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    lastPointerClientRef.current = { x: e.clientX, y: e.clientY };
    const container = containerRef.current;
    if (zoomBox && container) {
      const rect = container.getBoundingClientRect();
      setZoomBox((prev) =>
        prev ? { ...prev, x1: e.clientX - rect.left, y1: e.clientY - rect.top } : null,
      );
      return;
    }
    if (e.buttons !== 0) {
      if (hoverInfo) setHoverInfo(null);
      if (snapHover) setSnapHover(null);
      if (measureHoverSeg) setMeasureHoverSeg(null);
      return;
    }
    if (measureMode) {
      if (hoverInfo) setHoverInfo(null);
      if (e.altKey !== altCenterActiveRef.current) {
        altCenterActiveRef.current = e.altKey;
        setAltCenterActive(e.altKey);
      }
      const res = pickMeasureTargetAt(
        e.clientX,
        e.clientY,
        measureCenterOnlyRef.current || e.altKey,
      );
      setMeasureHoverSeg(res.hoverSeg);
      setSnapHover(res.snap);
      return;
    }
    const segHit = pickSegmentWithNearestAt(e.clientX, e.clientY, 11.0, true);
    if (segHit) {
      if (segHit.segment.arcCenter) {
        const arcCenterSnap = resolveArcCenterSnapPoint(segHit.segment);
        if (arcCenterSnap) {
          wakeArcCenter(arcCenterSnap);
        }
      }
      setHoverInfo({
        segment: segHit.segment,
        hitRole: segHit.hitRole,
        x: segHit.mx,
        y: segHit.my,
      });
    } else if (hoverInfo) {
      setHoverInfo(null);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (viewportCtxMenu) {
      setViewportCtxMenu(null);
    }
    if (e.button === 2) {
      rightDownPosRef.current = { x: e.clientX, y: e.clientY };
      return;
    }
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    const container = containerRef.current;
    if (navMode === "windowZoom" && e.button === 0 && !measureMode && container) {
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const vp = resolveActiveViewport(e.clientX, e.clientY);
      setZoomBox({ paneId: vp?.paneId ?? "main", x0: x, y0: y, x1: x, y1: y });
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    // 右クリック（ドラッグ移動 < 5px）のときだけビューポート便利メニューを表示（右ドラッグ回転と完全共存）
    if (e.button === 2) {
      const rStart = rightDownPosRef.current;
      rightDownPosRef.current = null;
      if (rStart && Math.hypot(e.clientX - rStart.x, e.clientY - rStart.y) < 5) {
        const vp = resolveActiveViewport(e.clientX, e.clientY);
        if (vp) {
          const picked = measureMode
            ? pickMeasureTargetAt(e.clientX, e.clientY)
            : (() => {
                const hit = pickSegmentWithNearestAt(e.clientX, e.clientY, 13.0);
                return {
                  hoverSeg: hit?.segment ?? null,
                  snap: hit
                    ? {
                        snap: { pos: hit.nearestPos, kind: "onpath" as const },
                        x: vp.mx,
                        y: vp.my,
                      }
                    : null,
                };
              })();
          const hitSeg = picked.hoverSeg;
          const arcCenterSnap = hitSeg?.arcCenter ? resolveArcCenterSnapPoint(hitSeg) : null;
          setViewportCtxMenu({
            x: vp.mx,
            y: vp.my,
            paneId: vp.paneId,
            segment: hitSeg,
            pointSnap: picked.snap?.snap ?? null,
            arcCenterSnap,
          });
        }
      }
      return;
    }
    if (zoomBox) {
      const finished = zoomBox;
      setZoomBox(null);
      applyWindowZoom(finished);
      pointerDownPosRef.current = null;
      return;
    }
    const start = pointerDownPosRef.current;
    pointerDownPosRef.current = null;
    if (!start || e.button !== 0 || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 4) {
      return;
    }
    if (measureMode) {
      const res = pickMeasureTargetAt(
        e.clientX,
        e.clientY,
        measureCenterOnlyRef.current || e.altKey,
      );
      if (res.snap) {
        const pickedSnap = res.snap.snap;
        setMeasurePoints((prev) => {
          // 直前の点と同一座標を誤連打した場合は無視
          const last = prev[prev.length - 1];
          if (
            last &&
            Math.hypot(
              pickedSnap.pos.x - last.pos.x,
              pickedSnap.pos.y - last.pos.y,
              pickedSnap.pos.z - last.pos.z,
            ) < 1e-4
          ) {
            return prev;
          }
          return [...prev, pickedSnap];
        });
      } else {
        // 軌道・スナップ点以外の余白をクリックしたら計測チェーンと記憶中心をクリア
        setMeasurePoints([]);
        clearWokenArcCenter();
      }
      return;
    }
    const segHit = pickSegmentWithNearestAt(e.clientX, e.clientY, 11.0);
    if (segHit) {
      const idx = compensatedSegments.findIndex((s) => s.id === segHit.segment.id);
      if (idx >= 0) onSelectSegmentIndex(idx + 1, false);
    }
  };

  const measurementStats = useMemo<MeasurementStats | null>(() => {
    if (measurePoints.length < 2) return null;
    const segments = [];
    let totalLength = 0;
    for (let i = 0; i < measurePoints.length - 1; i++) {
      const a = measurePoints[i].pos;
      const b = measurePoints[i + 1].pos;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const dist3d = Math.hypot(dx, dy, dz);
      totalLength += dist3d;
      segments.push({
        index: i + 1,
        a,
        b,
        dx,
        dy,
        dz,
        dist3d,
        distXY: Math.hypot(dx, dy),
        angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
      });
    }

    const first = measurePoints[0].pos;
    const last = measurePoints[measurePoints.length - 1].pos;
    const directDist3d = Math.hypot(last.x - first.x, last.y - first.y, last.z - first.z);

    // 3点以上のとき、直前の頂点での折れ角（内角 0°〜180°）を計算
    let lastCornerAngleDeg: number | null = null;
    if (measurePoints.length >= 3) {
      const pA = measurePoints[measurePoints.length - 3].pos;
      const pB = measurePoints[measurePoints.length - 2].pos;
      const pC = measurePoints[measurePoints.length - 1].pos;
      const u = [pA.x - pB.x, pA.y - pB.y, pA.z - pB.z];
      const v = [pC.x - pB.x, pC.y - pB.y, pC.z - pB.z];
      const lu = Math.hypot(u[0], u[1], u[2]);
      const lv = Math.hypot(v[0], v[1], v[2]);
      if (lu > 1e-6 && lv > 1e-6) {
        const cos = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv)));
        lastCornerAngleDeg = (Math.acos(cos) * 180) / Math.PI;
      }
    }

    return {
      segments,
      lastSegment: segments[segments.length - 1],
      totalLength,
      directDist3d,
      lastCornerAngleDeg,
    };
  }, [measurePoints]);

  const paneCursorClass = measureMode
    ? "cursor-crosshair"
    : navMode === "windowZoom"
      ? "cursor-zoom-in"
      : navMode === "orbit"
        ? "cursor-move"
        : "cursor-grab active:cursor-grabbing";

  const getPaneBoxStyle = (paneId: ViewPaneId): React.CSSProperties => {
    const layout = displayOptions.viewLayout;
    if (layout === "single") {
      return paneId === "main"
        ? { left: 0, top: 0, width: "100%", height: "100%" }
        : { display: "none" };
    }
    if (layout === "triple") {
      if (paneId === "sub1") return { left: 0, top: 0, width: "50%", height: "34%" };
      if (paneId === "sub2") return { left: "50%", top: 0, width: "50%", height: "34%" };
      if (paneId === "main") return { left: 0, top: "34%", width: "100%", height: "66%" };
      return { display: "none" };
    }
    // quad (4面図)
    if (paneId === "sub1") return { left: 0, top: 0, width: "33.3333%", height: "32%" };
    if (paneId === "sub2") return { left: "33.3333%", top: 0, width: "33.3334%", height: "32%" };
    if (paneId === "sub3") return { left: "66.6667%", top: 0, width: "33.3333%", height: "32%" };
    return { left: 0, top: "32%", width: "100%", height: "68%" };
  };

  const isLightViewport =
    resolvedUiTheme === "light" || appPreferences.viewportBg === "light_cad";
  const bgPreset =
    resolvedUiTheme === "light"
      ? getViewportBgPreset("light_cad")
      : getViewportBgPreset(appPreferences.viewportBg);

  return (
    <div
      ref={containerRef}
      data-viewport-theme={isLightViewport ? "light" : "dark"}
      className="viewport-3d-root relative h-full w-full overflow-hidden transition-colors duration-200"
      style={{
        backgroundColor: bgPreset.backgroundColor,
        backgroundImage: bgPreset.backgroundImage,
      }}
    >
      {/* WebGL キャンバス本体（描画専用） */}
      <div ref={mountRef} className="pointer-events-none absolute inset-0" />

      {/* 4ペイン独立操作レイヤー（マウスオーバー中のペインをそのまま回転・パン・ズーム可能） */}
      <div
        className="absolute inset-0"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setHoverInfo(null);
          setMeasureHoverSeg(null);
          setSnapHover(null);
          setZoomBox(null);
        }}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
      >
        {ALL_PANE_IDS.map((paneId) => (
          <div
            key={paneId}
            ref={(el) => {
              paneDivRefs.current[paneId] = el;
            }}
            style={getPaneBoxStyle(paneId)}
            onMouseEnter={() => {
              activePaneRef.current = paneId;
            }}
            className={`absolute ${paneCursorClass}`}
          />
        ))}
      </div>

      <ViewportOverlays
        containerWidth={viewportSize.width}
        containerHeight={viewportSize.height}
        displayOptions={displayOptions}
        onUpdateDisplayOptions={onUpdateDisplayOptions}
        paneAngles={paneAngles}
        onSelectPaneAngle={(paneId, action) => {
          activePaneRef.current = paneId;
          applyPaneAngle(paneId, action);
        }}
        navMode={navMode}
        onSelectNavMode={(mode) => {
          setMeasureMode(false);
          resetMeasureTransientState();
          setNavMode(mode);
        }}
        measureMode={measureMode}
        onToggleMeasureMode={() =>
          setMeasureMode((v) => {
            if (v) {
              resetMeasureTransientState();
            }
            return !v;
          })
        }
        measureCenterOnly={measureCenterOnly}
        altCenterActive={altCenterActive}
        onToggleMeasureCenterOnly={() => {
          setMeasureCenterOnly((v) => {
            const next = !v;
            measureCenterOnlyRef.current = next;
            return next;
          });
        }}
        measurePoints={measurePoints}
        measureLabelMode={measureLabelMode}
        onChangeMeasureLabelMode={handleChangeMeasureLabelMode}
        onUndoMeasurePoint={() => setMeasurePoints((prev) => prev.slice(0, -1))}
        onClearMeasurePoints={() => {
          setMeasurePoints([]);
        }}
        measurementStats={measurementStats}
        snapHover={snapHover}
        hoverInfo={hoverInfo}
        zoomBox={zoomBox}
        droRefs={droRefs}
        isViewportMaximized={isViewportMaximized}
        onToggleMaximizeViewport={onToggleMaximizeViewport}
        onApplyCameraPreset={applyCameraPreset}
        onResetViews={resetAllViewsToDefault}
        contextMenu={viewportCtxMenu}
        onCloseContextMenu={() => setViewportCtxMenu(null)}
        breakpoints={breakpoints}
        availableTools={availableTools}
        onJumpToLine={(lineNumber) => {
          onJumpToLine?.(lineNumber);
        }}
        onToggleBreakpoint={(lineNumber) => {
          onToggleBreakpoint?.(lineNumber);
        }}
        onStartMeasureFromSnap={(snap) => {
          setMeasureMode(true);
          setMeasurePoints([snap]);
          if (snap.kind === "center") {
            wakeArcCenter(snap);
          }
        }}
        onCopyCoordinates={(pos) => {
          const text = `X${pos.x.toFixed(3)} Y${pos.y.toFixed(3)} Z${pos.z.toFixed(3)}`;
          void navigator.clipboard?.writeText(text).then(
            () => onNotify?.(`座標をコピー: ${text}`),
            () => onNotify?.(`座標コピーに失敗しました`),
          );
        }}
        toasts={toasts}
        onDismissToast={onDismissToast}
      />

      <TraceBar
        segments={compensatedSegments}
        breakpoints={breakpoints}
        diagnostics={diagnostics}
        totalSteps={compensatedSegments.length}
        activeSegmentIndex={activeSegmentIndex}
        currentSegment={
          activeSegmentIndex === 0
            ? (compensatedSegments[compensatedSegments.length - 1] ?? null)
            : (compensatedSegments[activeSegmentIndex - 1] ?? null)
        }
        isPlaying={isPlaying}
        playbackSpeed={playbackSpeed}
        breakReason={breakReason}
        barRef={traceBarRef}
        liveTimeTextRef={liveTimeTextRef}
        seekFillRef={seekFillRef}
        seekKnobTrackRef={seekKnobTrackRef}
        seekScrubRatioRef={seekScrubRatioRef}
        onSelectSegmentIndex={onSelectSegmentIndex}
        onTogglePlay={onTogglePlay}
        onChangePlaybackSpeed={onChangePlaybackSpeed}
      />
    </div>
  );
};
