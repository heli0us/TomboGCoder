import React from "react";
import { Ruler, Undo2, X } from "lucide-react";
import {
  type PathSegment,
  type Point3,
  compModeLabel,
  motionTypeLabel,
} from "../../types/nc";
import {
  type MeasureLabelMode,
  type OutlineRole,
  type SnapPoint,
  snapKindLabel,
} from "../../utils/toolpathGeometry";
import {
  AXIS_COLORS,
  HOVER_COLORS,
  MEASURE_COLORS,
  getMotionColorHex,
} from "../../utils/viewportColors";

export interface HoverInfo {
  segment: PathSegment;
  hitRole: "center" | OutlineRole;
  x: number;
  y: number;
}

export interface ActiveSnapHover {
  snap: SnapPoint;
  x: number;
  y: number;
}

export interface MeasurementSegmentStat {
  index: number;
  a: Point3;
  b: Point3;
  dx: number;
  dy: number;
  dz: number;
  dist3d: number;
  distXY: number;
  angleDeg: number;
}

export interface MeasurementStats {
  segments: MeasurementSegmentStat[];
  lastSegment: MeasurementSegmentStat;
  totalLength: number;
  directDist3d: number;
  lastCornerAngleDeg: number | null;
}

interface ViewportTooltipsProps {
  containerWidth: number;
  containerHeight: number;
  showToolWidthFill: boolean;
  measureMode: boolean;
  measurePoints: SnapPoint[];
  measureLabelMode: MeasureLabelMode;
  onChangeMeasureLabelMode: (mode: MeasureLabelMode) => void;
  measurementStats: MeasurementStats | null;
  snapHover: ActiveSnapHover | null;
  hoverInfo: HoverInfo | null;
  onUndoMeasurePoint: () => void;
  onClearMeasurePoints: () => void;
}

const formatSnapBadgeLabel = (sp: SnapPoint): string => {
  const base = snapKindLabel(sp.kind);
  if (sp.kind === "center") {
    const r = sp.sourceSegments?.find((s) => s.arcRadius !== null)?.arcRadius;
    if (r !== null && r !== undefined) {
      return `${base} R${r.toFixed(2)}`;
    }
  }
  return base;
};

/** CAD 標準スナップ記号（3D マーカーと色・形を完全一致） */
const SnapKindIcon: React.FC<{ kind: SnapPoint["kind"]; size?: number }> = ({
  kind,
  size = 11,
}) => {
  const color = MEASURE_COLORS.snap[kind].hex;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className="shrink-0"
      aria-hidden="true"
    >
      {kind === "endpoint" && (
        <>
          <rect x="2.5" y="2.5" width="11" height="11" stroke={color} strokeWidth="2" />
          <circle cx="8" cy="8" r="1.4" fill={color} />
        </>
      )}
      {kind === "midpoint" && (
        <polygon
          points="8,2 14,13.2 2,13.2"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
        />
      )}
      {kind === "center" && (
        <>
          <circle cx="8" cy="8" r="4.5" stroke={color} strokeWidth="1.8" />
          <line x1="1" y1="8" x2="15" y2="8" stroke={color} strokeWidth="1.6" />
          <line x1="8" y1="1" x2="8" y2="15" stroke={color} strokeWidth="1.6" />
        </>
      )}
      {kind === "onpath" && (
        <>
          <circle cx="8" cy="8" r="4.8" stroke={color} strokeWidth="2" />
          <circle cx="8" cy="8" r="1.8" fill={color} />
        </>
      )}
    </svg>
  );
};

export const ViewportTooltips: React.FC<ViewportTooltipsProps> = ({
  containerWidth,
  containerHeight,
  showToolWidthFill,
  measureMode,
  measurePoints,
  measureLabelMode,
  onChangeMeasureLabelMode,
  measurementStats,
  snapHover,
  hoverInfo,
  onUndoMeasurePoint,
  onClearMeasurePoints,
}) => {
  return (
    <>
      {/* 連続チェーン計測サマリーカード（操作の邪魔にならない右上固定・リキッドグラス配置） */}
      {measureMode && measurePoints.length >= 1 && (
        <div
          className="liquid-glass pointer-events-auto absolute top-[46px] right-3 z-30 w-[280px] rounded-[9px] px-2.5 py-2 text-[10.5px] font-mono space-y-1.5"
          style={{ borderColor: "rgba(249, 115, 22, 0.48)" }}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
        >
          <div className="lg-divider flex items-center justify-between gap-1.5 border-b pb-1">
            <span className="text-[#fb923c] font-bold flex items-center gap-1.5 text-[11px] min-w-0">
              <Ruler className="w-3.5 h-3.5 shrink-0" />
              {measurementStats ? (
                <span className="truncate">
                  {measurementStats.segments.length === 1
                    ? "計測"
                    : `計測 (${measurementStats.segments.length}区間)`}{" "}
                  <span className="text-[#fdba74] text-xs">
                    {measurementStats.totalLength.toFixed(3)} mm
                  </span>
                </span>
              ) : (
                <span className="font-sans text-[11px]">計測 1点目を設定済</span>
              )}
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={onUndoMeasurePoint}
                className="lg-btn-muted p-1 rounded-[5px] transition-colors"
                title="直前の1点を取り消す (Backspace)"
              >
                <Undo2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onClearMeasurePoints}
                className="lg-btn-muted p-1 rounded-[5px] transition-colors"
                title="計測チェーンをクリア（余白クリックでも解除）"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* 3D線上の寸法ラベル表示モード切替（ΔXYZ / 長さ / 両方） */}
          <div className="flex items-center justify-between gap-2 text-[9.5px]">
            <span className="font-sans text-[#7c8594]">線上ラベル</span>
            <div className="lg-inset inline-flex rounded-[6px] p-0.5 font-sans">
              {(
                [
                  ["delta", "ΔXYZ"],
                  ["length", "長さ"],
                  ["both", "両方"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeMeasureLabelMode(mode)}
                  className={`px-1.5 py-0.5 rounded-[4px] transition-colors ${
                    measureLabelMode === mode
                      ? "bg-[#ea580c] text-white font-semibold"
                      : "lg-btn-muted"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {measurementStats ? (
            <>
              {/* 最新区間の ΔX / ΔY / ΔZ & XY / 角度 */}
              <div className="space-y-0.5">
                {measurementStats.segments.length > 1 && (
                  <div className="text-[9.5px] text-[#94a3b8] font-sans flex items-center justify-between">
                    <span>最新区間 #{measurementStats.lastSegment.index}</span>
                    <span className="font-mono text-[#f8fafc] font-semibold">
                      {measurementStats.lastSegment.dist3d.toFixed(3)} mm
                    </span>
                  </div>
                )}
                <div className="text-[#f1f5f9] flex items-center gap-2.5">
                  <span>
                    <span style={{ color: AXIS_COLORS.x }}>ΔX</span>{" "}
                    {measurementStats.lastSegment.dx.toFixed(3)}
                  </span>
                  <span>
                    <span style={{ color: AXIS_COLORS.y }}>ΔY</span>{" "}
                    {measurementStats.lastSegment.dy.toFixed(3)}
                  </span>
                  <span>
                    <span style={{ color: AXIS_COLORS.z }}>ΔZ</span>{" "}
                    {measurementStats.lastSegment.dz.toFixed(3)}
                  </span>
                </div>
                <div className="text-[#94a3b8] text-[10px]">
                  XY{" "}
                  <span className="text-[#f1f5f9] font-semibold">
                    {measurementStats.lastSegment.distXY.toFixed(3)}
                  </span>
                  mm
                  <span className="text-[#4b5563] mx-1.5">|</span>
                  角度{" "}
                  <span className="text-[#f1f5f9]">
                    {measurementStats.lastSegment.angleDeg.toFixed(2)}°
                  </span>
                </div>
              </div>

              {/* 3点以上のとき：折れ角・始終点直線距離・各区間長さリスト */}
              {measurementStats.segments.length > 1 && (
                <div className="lg-divider border-t pt-1 space-y-1 text-[10px]">
                  <div className="flex items-center justify-between text-[#94a3b8]">
                    <span>
                      始→終 直線{" "}
                      <span className="text-[#f1f5f9] font-semibold">
                        {measurementStats.directDist3d.toFixed(3)}
                      </span>
                    </span>
                    {measurementStats.lastCornerAngleDeg !== null && (
                      <span>
                        折れ角{" "}
                        <span className="text-[#f1f5f9] font-semibold">
                          {measurementStats.lastCornerAngleDeg.toFixed(2)}°
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="max-h-[96px] overflow-y-auto space-y-0.5 pr-0.5 text-[9.5px] text-[#94a3b8]">
                    {measurementStats.segments.map((seg) => (
                      <div
                        key={seg.index}
                        className="lg-inset flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded-[5px]"
                      >
                        <span className="text-[#8e95a2] shrink-0">
                          P{seg.index}→{seg.index + 1}
                        </span>
                        {measureLabelMode === "length" ? (
                          <span className="text-[#fdba74] font-semibold">
                            {seg.dist3d.toFixed(3)} mm
                          </span>
                        ) : (
                          <span className="flex items-center gap-1.5 truncate">
                            {Math.abs(seg.dx) >= 0.0005 && (
                              <span>
                                <span className="text-[#f87171]">X</span>
                                <span className="text-[#f1f5f9]">{seg.dx.toFixed(2)}</span>
                              </span>
                            )}
                            {Math.abs(seg.dy) >= 0.0005 && (
                              <span>
                                <span className="text-[#4ade80]">Y</span>
                                <span className="text-[#f1f5f9]">{seg.dy.toFixed(2)}</span>
                              </span>
                            )}
                            {Math.abs(seg.dz) >= 0.0005 && (
                              <span>
                                <span className="text-[#60a5fa]">Z</span>
                                <span className="text-[#f1f5f9]">{seg.dz.toFixed(2)}</span>
                              </span>
                            )}
                            {measureLabelMode === "both" && (
                              <span className="text-[#fdba74]">L{seg.dist3d.toFixed(2)}</span>
                            )}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 2点のみのとき：P1 / P2 のスナップ種別・座標 */}
              {measurementStats.segments.length === 1 && (
                <div className="lg-divider text-[9.5px] text-[#94a3b8] border-t pt-1 space-y-0.5 leading-tight">
                  <div className="truncate">
                    P1[{formatSnapBadgeLabel(measurePoints[0])}] X
                    {measurementStats.lastSegment.a.x.toFixed(3)} Y
                    {measurementStats.lastSegment.a.y.toFixed(3)} Z
                    {measurementStats.lastSegment.a.z.toFixed(3)}
                  </div>
                  <div className="truncate">
                    P2[{formatSnapBadgeLabel(measurePoints[1])}] X
                    {measurementStats.lastSegment.b.x.toFixed(3)} Y
                    {measurementStats.lastSegment.b.y.toFixed(3)} Z
                    {measurementStats.lastSegment.b.z.toFixed(3)}
                  </div>
                </div>
              )}
              <div className="lg-divider text-[9.5px] font-sans text-[#6e7789] border-t pt-1">
                クリックで連続追加 · Alt/Cで円弧→直接中心 · Backspace戻す · Esc解除
              </div>
            </>
          ) : (
            <div className="text-[10px] text-[#cbd5e1] space-y-0.5">
              <div className="truncate text-[#94a3b8]">
                P1[{formatSnapBadgeLabel(measurePoints[0])}] X{measurePoints[0].pos.x.toFixed(3)} Y
                {measurePoints[0].pos.y.toFixed(3)} Z{measurePoints[0].pos.z.toFixed(3)}
              </div>
              <div className="font-sans text-[9.5px] text-[#7c8594]">
                次の点をクリック（外形ホバーで中心⊕ハイライト / Alt・Cで円弧→直接中心）
              </div>
            </div>
          )}
          {/* CAD 標準スナップ記号のコンパクト凡例 */}
          <div className="lg-divider border-t pt-1 flex items-center justify-between gap-1 text-[9px] font-sans text-[#8e95a2]">
            {(
              [
                ["endpoint", "端点"],
                ["midpoint", "中点"],
                ["center", "中心"],
                ["onpath", "線上"],
              ] as const
            ).map(([kind, label]) => (
              <span key={kind} className="inline-flex items-center gap-1">
                <SnapKindIcon kind={kind} size={9} />
                <span style={{ color: MEASURE_COLORS.snap[kind].textHex }}>{label}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* スナップカーソルバッジ（1点目以降は最後の点からのライブ長さ・ΔX/ΔY/ΔZ・合計を常時表示） */}
      {measureMode && snapHover && (() => {
        const lastPt =
          measurePoints.length >= 1 ? measurePoints[measurePoints.length - 1].pos : null;
        const p2 = snapHover.snap.pos;
        const dx = lastPt ? p2.x - lastPt.x : 0;
        const dy = lastPt ? p2.y - lastPt.y : 0;
        const dz = lastPt ? p2.z - lastPt.z : 0;
        const dist3d = lastPt ? Math.hypot(dx, dy, dz) : 0;
        const distXY = lastPt ? Math.hypot(dx, dy) : 0;
        const angleDeg = lastPt ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;
        const runningTotal = (measurementStats?.totalLength ?? 0) + dist3d;
        const isArcCenter = snapHover.snap.kind === "center";
        const snapColor = MEASURE_COLORS.snap[snapHover.snap.kind];
        const boxW = lastPt ? 280 : isArcCenter ? 255 : 225;
        const boxH = lastPt ? 76 : 28;
        return (
          <div
            className="liquid-glass pointer-events-none absolute z-30 rounded-[8px] px-2.5 py-1 text-[10.5px] font-mono space-y-0.5"
            style={{
              borderColor: `${snapColor.hex}99`,
              left: Math.min(snapHover.x + 14, Math.max(12, containerWidth - boxW - 12)),
              top: Math.max(12, Math.min(snapHover.y - boxH - 8, containerHeight - boxH - 12)),
            }}
          >
            <div className="flex items-center gap-1.5" style={{ color: snapColor.textHex }}>
              <SnapKindIcon kind={snapHover.snap.kind} size={11} />
              <span>
                [{formatSnapBadgeLabel(snapHover.snap)}] X{p2.x.toFixed(3)} Y{p2.y.toFixed(3)} Z
                {p2.z.toFixed(3)}
              </span>
            </div>
            {lastPt && (
              <>
                <div className="lg-divider text-[#f1f5f9] border-t pt-0.5 flex items-center gap-2">
                  <span>
                    <span style={{ color: AXIS_COLORS.x }}>ΔX</span> {dx.toFixed(3)}
                  </span>
                  <span>
                    <span style={{ color: AXIS_COLORS.y }}>ΔY</span> {dy.toFixed(3)}
                  </span>
                  <span>
                    <span style={{ color: AXIS_COLORS.z }}>ΔZ</span> {dz.toFixed(3)}
                  </span>
                </div>
                <div className="text-[#94a3b8] text-[10px]">
                  長さ <span className="text-[#fdba74] font-semibold">{dist3d.toFixed(3)}</span>mm
                  {measurePoints.length >= 2 ? (
                    <>
                      <span className="text-[#4b5563] mx-1">|</span>
                      計 <span className="text-[#f1f5f9] font-semibold">{runningTotal.toFixed(3)}</span>mm
                    </>
                  ) : (
                    <>
                      <span className="text-[#4b5563] mx-1">|</span>
                      XY <span className="text-[#f1f5f9] font-semibold">{distXY.toFixed(3)}</span>mm (
                      <span className="text-[#f1f5f9]">{angleDeg.toFixed(1)}°</span>)
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* マウスホバー・ナビゲーション ツールチップ（画面端クランプ付き・リキッドグラス仕様） */}
      {!measureMode && hoverInfo && (() => {
        const motionHex = getMotionColorHex(hoverInfo.segment.motionType);
        const isRapid =
          hoverInfo.segment.motionType === "rapid" ||
          hoverInfo.segment.motionType === "canned_rapid";
        return (
        <div
          className="liquid-glass-menu pointer-events-none absolute z-30 w-80 rounded-[9px] p-2.5 text-[11px] font-mono text-[#e2e8f0]"
          style={{
            borderColor: `${motionHex}88`,
            left: Math.min(hoverInfo.x + 16, Math.max(12, containerWidth - 332)),
            top: Math.min(
              Math.max(48, hoverInfo.y - 16),
              Math.max(48, containerHeight - 320),
            ),
          }}
        >
          <div className="lg-divider flex items-center justify-between border-b pb-1 mb-1.5">
            <span className="font-bold flex items-center gap-1.5" style={{ color: motionHex }}>
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: motionHex }}
              />
              <span>
                行 {hoverInfo.segment.lineNumber} — {motionTypeLabel(hoverInfo.segment.motionType)}
              </span>
            </span>
            <span className="text-[#fbbf24]">
              T{String(hoverInfo.segment.toolNumber).padStart(2, "0")}
              {hoverInfo.segment.modalState.toolDiameter > 0
                ? ` (Ø${hoverInfo.segment.modalState.toolDiameter})`
                : ""}
            </span>
          </div>
          <div className="lg-inset text-[#9cdcfe] truncate mb-1.5 px-1.5 py-0.5 rounded-[5px] text-[10.5px]">
            {hoverInfo.segment.rawLine.trim()}
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10.5px]">
            <span className="text-[#94a3b8]">プログラム:</span>
            <span className="text-[#dcdcaa]">{hoverInfo.segment.programNumber}</span>
            <span className="text-[#94a3b8]">始点:</span>
            <span>
              {hoverInfo.segment.start.x.toFixed(2)}, {hoverInfo.segment.start.y.toFixed(2)},{" "}
              {hoverInfo.segment.start.z.toFixed(2)}
            </span>
            <span className="text-[#94a3b8]">終点:</span>
            <span>
              {hoverInfo.segment.end.x.toFixed(2)}, {hoverInfo.segment.end.y.toFixed(2)},{" "}
              {hoverInfo.segment.end.z.toFixed(2)}
            </span>
            <span className="text-[#94a3b8]">距離 / 時間:</span>
            <span>
              {hoverInfo.segment.lengthMm.toFixed(2)}mm / {hoverInfo.segment.durationSec.toFixed(2)}s
            </span>
            <span className="text-[#94a3b8]">長補正 / H:</span>
            <span
              className={
                hoverInfo.segment.modalState.lengthComp === "G49"
                  ? "text-[#94a3b8]"
                  : "text-[#6ee7b7]"
              }
            >
              {hoverInfo.segment.modalState.lengthComp === "G49"
                ? "G49 (無効)"
                : `${hoverInfo.segment.modalState.lengthComp} (H${String(hoverInfo.segment.hNumber).padStart(2, "0")})`}
            </span>
            <span className="text-[#94a3b8]">径補正 / D:</span>
            <span>
              {compModeLabel(hoverInfo.segment.compMode)} (D
              {String(hoverInfo.segment.dNumber).padStart(2, "0")})
            </span>
            <span className="text-[#94a3b8]">送り / 回転:</span>
            <span>
              {isRapid ? (
                <span className="text-[#38bdf8]">
                  F{hoverInfo.segment.feedRate.toFixed(0)} (早送り)
                </span>
              ) : (
                <>F{hoverInfo.segment.feedRate.toFixed(0)}</>
              )}{" "}
              / S{hoverInfo.segment.spindleSpeed.toFixed(0)}
            </span>
            {hoverInfo.segment.modalState.hasCAxisCmd && (
              <>
                <span className="text-[#94a3b8]">C 軸角度:</span>
                <span className="text-[#fb923c] font-semibold">
                  C{(hoverInfo.segment.modalState.cAngleDeg ?? 0).toFixed(1)}°
                </span>
              </>
            )}
            {hoverInfo.segment.arcRadius !== null && (() => {
              const arcR = hoverInfo.segment.arcRadius;
              const arcD = arcR * 2;
              const toolDia = hoverInfo.segment.modalState.toolDiameter;
              const outerD = arcD + toolDia;
              const outerR = outerD * 0.5;
              const innerD = arcD - toolDia;
              const innerR = innerD * 0.5;
              const hitRole = hoverInfo.hitRole;
              return (
                <div className="lg-divider col-span-2 mt-1 pt-1 border-t space-y-0.5">
                  <div
                    className={`flex items-center justify-between px-1.5 py-0.5 rounded ${
                      hitRole === "center" ? "bg-white/10" : ""
                    }`}
                  >
                    <span className="text-[#cbd5e1] flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-white shrink-0" />
                      円弧 R / Ø
                    </span>
                    <span className="text-white font-semibold">
                      R{arcR.toFixed(3)} / Ø{arcD.toFixed(3)}
                    </span>
                  </div>
                  {showToolWidthFill && toolDia > 0 && (
                    <>
                      <div
                        className={`flex items-center justify-between px-1.5 py-0.5 rounded ${
                          hitRole === "outer"
                            ? "bg-[#38bdf8]/20 ring-1 ring-[#38bdf8]/60"
                            : ""
                        }`}
                      >
                        <span
                          className="flex items-center gap-1.5"
                          style={{ color: HOVER_COLORS.arcOuterText }}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: HOVER_COLORS.arcOuter }}
                          />
                          工具込 外径
                        </span>
                        <span className="font-semibold" style={{ color: HOVER_COLORS.arcOuter }}>
                          Ø{outerD.toFixed(3)}{" "}
                          <span className="text-[#94a3b8] font-normal">(R{outerR.toFixed(3)})</span>
                        </span>
                      </div>
                      <div
                        className={`flex items-center justify-between px-1.5 py-0.5 rounded ${
                          hitRole === "inner"
                            ? "bg-[#fb923c]/20 ring-1 ring-[#fb923c]/60"
                            : ""
                        }`}
                      >
                        <span
                          className="flex items-center gap-1.5"
                          style={{ color: HOVER_COLORS.arcInnerText }}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: HOVER_COLORS.arcInner }}
                          />
                          工具込 内径
                        </span>
                        <span className="font-semibold" style={{ color: HOVER_COLORS.arcInner }}>
                          {innerD > 1e-4 ? (
                            <>
                              Ø{innerD.toFixed(3)}{" "}
                              <span className="text-[#94a3b8] font-normal">
                                (R{innerR.toFixed(3)})
                              </span>
                            </>
                          ) : (
                            <span className="text-[#787878] font-normal">— (中心削切)</span>
                          )}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}
            {hoverInfo.segment.arcCenter && (
              <>
                <span className="text-[#94a3b8]">円中心 (XYZ):</span>
                <span style={{ color: HOVER_COLORS.arcCenter }}>
                  {hoverInfo.segment.arcCenter.x.toFixed(3)},{" "}
                  {hoverInfo.segment.arcCenter.y.toFixed(3)},{" "}
                  {hoverInfo.segment.arcCenter.z.toFixed(3)}
                </span>
                <span className="text-[#94a3b8]">中心増分 (IJK):</span>
                <span style={{ color: HOVER_COLORS.arcGuide }}>
                  I{(hoverInfo.segment.arcCenter.x - hoverInfo.segment.start.x).toFixed(3)} J
                  {(hoverInfo.segment.arcCenter.y - hoverInfo.segment.start.y).toFixed(3)}
                </span>
              </>
            )}
          </div>
        </div>
        );
      })()}
    </>
  );
};
